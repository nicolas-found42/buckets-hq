// Shared by the profile endpoint and interactive ledger. Rates always come from
// underlying totals. An unrecorded statistic must never contribute a fake zero.
export const finite = Number.isFinite;
export const ratio = (a, b, scale = 1) => finite(a) && finite(b) && b > 0 ? scale * a / b : null;
export const sum = (rows, key) => rows.length && rows.every(r => finite(r[key])) ? rows.reduce((n, r) => n + r[key], 0) : null;
export const best = (rows, key) => rows.filter(r => finite(r[key])).sort((a,b) => b[key] - a[key])[0];
export const distinct = values => [...new Set(values.filter(x => x != null && x !== ''))];
export function groups(rows, key) {
  const out = new Map();
  for (const row of rows) {
    const id = key(row);
    if (!out.has(id)) out.set(id, []);
    out.get(id).push(row);
  }
  return [...out.values()];
}

const counts = ['mp','fg','fga','ft','fta','trb','ast','pf','pts'];
export const highKeys = ['pts','trb','ast','fg','ft','mp'];
export function prepareStats({ games = [], context = [], stints = [], honors = [], votes = [], ...rest }, bref = []) {
  const lines = stints.map(r => ({ ...r, scope: 'Regular' }));
  const records = {};
  for (const scope of ['Regular','Playoffs']) {
    const log = games.filter(g => g.scope === scope);
    records[scope] = {
      highs: Object.fromEntries(highKeys.map(k => [k, best(log,k)])),
      thresholds: [30,40,50].map(n => log.filter(g => finite(g.pts) && g.pts >= n).length),
      games: log.length,
      dates: log.map(g => g.date ?? null),
      // Store gaps rather than duplicating every complete game for each stat.
      missingDates: Object.fromEntries(highKeys.map(k => [k,
        log.filter(g => !finite(g[k])).map(g => g.date ?? null),
      ])),
    };
    for (const stint of groups(log, g => [g.yr,g.franchise ?? g.tm].join('/'))) {
      const { yr, franchise, tm } = stint[0];
      const reg = stints.filter(r => r.yr === yr);
      const match = reg.find(r => r.franchise != null && r.franchise === franchise || r.tm === tm);
      // Historical team abbreviations differ between providers. Prefer the
      // complete BRef season, even if game logs use a different code.
      if (scope === 'Regular' && reg.length) continue;
      const ref = match || reg[0] || {};
      const team = context.find(c => c.yr===yr && c.scope===scope && c.franchise===franchise);
      const row = { ...team, scope, yr, franchise, tm: match?.tm || tm, pos: ref.pos, age: ref.age,
        g: stint.length, lg_pace: team?.lg_pace ?? ref.lg_pace, pace:team?.pace ?? match?.pace ?? ref.lg_pace,
        lg_ts: ref.lg_ts ?? team?.lg_ts, lg_fg: ref.lg_fg ?? team?.lg_fg, lg_ft: ref.lg_ft ?? team?.lg_ft };
      for (const k of counts) row[k] = sum(stint,k);
      lines.push(row);
    }
  }
  const updatedSeasons = new Set();
  for (const ref of bref) {
    const matches = lines.filter(r => r.yr === ref.yr && r.scope === ref.scope);
    const oneTeam = matches.length===1 && bref.filter(r=>r.scope===ref.scope && r.yr===ref.yr).length===1;
    const row = matches.find(r => r.tm === ref.tm) || (oneTeam ? matches[0] : null);
    if (row) {
      // The player page supplies complete playoff boxes, including old years
      // where individual game logs omit attempts, rebounds or minutes.
      const newer = ref.g > row.g;
      if ((row.scope==='Playoffs' || newer) && finite(ref.pts) && finite(ref.mp)) {
        if (newer && row.scope==='Regular' && stints.some(r => r.yr===row.yr)) {
          // Only identity survives a warehouse cutoff change. Team totals,
          // pace, league baselines and missing advanced stats cannot carry over.
          lines[lines.indexOf(row)] = { ...ref, franchise:row.franchise,
            age:ref.age ?? row.age, pos:ref.pos || row.pos };
          updatedSeasons.add(row.yr);
          continue;
        }
        // Replace the entire box. Combining 10 games of points with a newer
        // 19-game minute total would quietly corrupt every per-minute rate.
        for (const key of counts) row[key]=ref[key] ?? null;
        if (ref.g!==row.g) {
          for (const key of ['team_pts','team_trb','team_ast','w','l']) row[key]=null;
        }
        Object.assign(row,ref);
      }
      if (ref.g!==row.g) continue;
      for (const [k,v] of Object.entries(ref)) if (finite(v) && !finite(row[k])) row[k] = v;
      row.pos ||= ref.pos;
    } else if (!matches.length || !stints.some(r => r.yr === ref.yr)) {
      lines.push({...ref});
    } else {
      // A new team after the warehouse cutoff is safe only when all known
      // teams can be accounted for. A code mismatch could duplicate a stint.
      const season = bref.filter(r => r.yr === ref.yr && r.scope === ref.scope);
      if (ref.g > 0 && finite(ref.pts) && finite(ref.mp) &&
          matches.every(m => season.some(r => r.tm === m.tm && r.g >= m.g))) {
        lines.push({...ref});
        if (ref.scope === 'Regular') updatedSeasons.add(ref.yr);
      }
    }
  }
  for (const r of lines) {
    // Annual ranks repeat on every traded stint. Career ranks repeat on
    // every season, including the ones whose boxes did not change.
    if (updatedSeasons.size) {
      for (const key of ['points_rank','ppg_rank','wins_rank']) delete r[key];
      if (updatedSeasons.has(r.yr)) {
        for (const key of Object.keys(r)) if (key.endsWith('_rank') || key==='cohort') delete r[key];
      }
    }
    if (!(r.pace>0)) r.pace = r.lg_pace;
    if (!(r.lg_ts>0 && r.lg_ts<1)) r.lg_ts = null;
    r.last = games.findLast(g => g.yr===r.yr && g.scope===r.scope && (r.franchise!=null && g.franchise===r.franchise || g.tm===r.tm))?.date || '';
    r.honors = honors.filter(h => h.yr === r.yr).map(h => [h.honor,h.honor_team].filter(Boolean).join(' '));
    r.mvp = votes.find(v => v.yr === r.yr)?.share ?? (r.yr >= 1956 && stints.length ? 0 : null);
    r.poss = finite(r.mp) && finite(r.pace) ? r.mp*r.pace/48 : null;
    r.tsa = finite(r.fga) && finite(r.fta) ? r.fga + .44*r.fta : null;
  }
  lines.sort((a,b) => a.yr-b.yr || (a.last || '9999').localeCompare(b.last || '9999'));
  const series = groups(games.filter(g => g.scope === 'Playoffs'), g => g.yr+'-'+g.rival).map(log => {
    const last = log.at(-1);
    return { yr:last.yr, team:last.tm, opponent:last.opponent, stage:last.stage, date:last.date,
      wins:log.filter(g => g.won).length, games:log.length };
  });
  return { ...rest, lines, records, series, votes, honors };
}

function weighted(rows, key, weight) {
  const numerator = sum(rows.map(r => ({ x: finite(r[key]) && finite(r[weight]) ? r[key]*r[weight] : null })), 'x');
  return ratio(numerator, sum(rows,weight));
}

export function aggregate(rows) {
  if (!rows.length) return { g:0, tm:'', honors:[] };
  const first = rows[0], last = rows.at(-1);
  const years = groups(rows, r => r.yr).map(g => g[0]);
  const r = { yr:first.yr, end:last.yr, tm:distinct(rows.map(s => s.tm)).join('/'),
    age:first.age, pos:distinct(rows.map(s => s.pos)).join('/'), honors:distinct(years.flatMap(s => s.honors || [])),
    mvp:sum(years,'mvp'), seasons:years.length };
  for (const k of ['g',...counts,'ows','dws','ws','poss','tsa','w','l']) r[k] = sum(rows,k);
  for (const k of counts) r[k+'_pg'] = ratio(r[k],r.g);
  for (const k of ['pts','trb','ast','fga','fta']) {
    r[k+'36'] = ratio(r[k],r.mp,36);
    r[k+'75'] = ratio(r[k],r.poss,75);
    r[k+'Share'] = ratio(r[k],sum(rows,'team_'+k),100);
  }
  r.win = finite(r.w) && finite(r.l) ? ratio(r.w,r.w+r.l,100) : null;
  r.lg_pace = weighted(rows,'lg_pace','g');
  r.per = weighted(rows,'per','mp');
  r.rate = ratio(r.ws,r.mp,48);
  r.ftr = ratio(r.fta,r.fga);
  for (const k of ['ts','fg','ft']) {
    const attempts = k+'a';
    r[k+'Pct'] = ratio(k==='ts' ? r.pts : r[k],r[attempts],k==='ts' ? 50 : 100);
    const league = weighted(rows,'lg_'+k,attempts);
    r[k+'Plus'] = ratio(r[k+'Pct'],league);
    if (k==='ts' && finite(league)) {
      r.lgTs = 100*league;
      r.rts = finite(r.tsPct) ? r.tsPct-r.lgTs : null;
    }
  }
  if (years.length === 1 && rows.every(s => s.scope==='Regular')) {
    for (const k of Object.keys(first)) if (k.endsWith('_rank') || k==='cohort') r[k] = first[k];
  }
  return r;
}

export function ledgerRows(lines, scope, view) {
  const rows = lines.filter(r => scope === 'Combined' || r.scope === scope);
  const career = aggregate(rows);
  if (view === 'Franchises') return { career, rows:groups(rows, r => r.franchise ?? r.tm).map(aggregate) };
  const seasons = groups(rows, r => r.yr);
  if (view === 'Seasons') return { career, rows:seasons.map(aggregate) };
  const width = parseInt(view,10);
  const windows = seasons.map((_,i) => seasons.slice(i,i+width))
    .filter(w => w.length === width && w.at(-1)[0].yr-w[0][0].yr === width-1)
    .map(w => aggregate(w.flat()));
  const order = windows.every(r=>finite(r.ws)) ? 'ws' : 'pts';
  return { career, rows:windows.sort((a,b) => b[order]-a[order]) };
}
