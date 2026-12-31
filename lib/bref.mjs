// Polite, robots.txt-compliant, cache-first Basketball-Reference scraper & structured HTML parser.
// Always strips <script>/<style> before uncommenting <!-- ... --> tables, decodes HTML entities,
// and produces compact inline-labeled box-score summaries so review.mjs's 500-char excerpt() windows
// keep player names, dates, opponents, and stats together.
import { callWorker, localBrefCacheDir, sharedBrefCacheDir } from './warehouse.mjs';

const ORIGIN = 'https://www.basketball-reference.com';
const HARD_DISALLOW = [
  '/gamelog/', '/splits/', '/on-off/', '/lineups/', '/shooting/',
  '/play-index/', '/basketball/', '/blazers/', '/dump/', '/fc/',
  '/my/', '/7103', '/req/', '/short/', '/nocdn/',
];
const ALLOWED_PATTERNS = [
  /^\/boxscores\/\d{8}[0-9A-Z][A-Z]{2,4}\.html$/,
  /^\/boxscores\/(?:\?month=\d{1,2}&day=\d{1,2}&year=\d{4})?$/,
  /^\/players\/[a-z]\/[a-z0-9']+\.html$/,
  /^\/teams\/[A-Z]{2,4}\/\d{4}\.html$/,
  /^\/leagues\/(?:NBA|BAA|ABA)_\d{4}(?:_games(?:-[a-z]+)?|_transactions|_per_game|_totals)?\.html$/,
  /^\/awards\/awards_\d{4}\.html$/,
  /^\/playoffs\/(?:NBA|BAA|ABA)_\d{4}[a-z0-9_-]*\.html$/,
];

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…',
};

export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#(\d+);|&#x([\da-f]+);/gi, (_, d, x) => {
      try { return String.fromCodePoint(d ? +d : parseInt(x, 16)); } catch { return ''; }
    })
    .replace(/&([a-z]+);/gi, (m, k) => ENTITIES[k.toLowerCase()] ?? m);
}

const stripTags = h => decodeEntities(String(h || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').replace(/\s+([,.;:)])/g, '$1').replace(/\(\s+/g, '(').trim();

/** Returns true if the URL belongs to basketball-reference.com (including mobile m. subdomain). */
export function isBrefUrl(raw) {
  try {
    const u = new URL(raw);
    return u.hostname === 'basketball-reference.com' || u.hostname.endsWith('.basketball-reference.com');
  } catch {
    return false;
  }
}

/** Validates and canonicalizes an allowed Basketball-Reference URL; throws on SSRF or robots-disallowed paths. */
export function canonicalBrefUrl(raw) {
  if (!raw || /[\r\n]/.test(raw) || /\.\.|%2e/i.test(raw)) throw new Error('Invalid Basketball-Reference URL');
  const u = raw.startsWith('/') ? new URL(ORIGIN + raw) : new URL(raw);
  if (u.protocol !== 'https:' || !['www.basketball-reference.com', 'basketball-reference.com', 'm.basketball-reference.com'].includes(u.hostname) || u.port || u.username || u.password) {
    throw new Error('Only https://www.basketball-reference.com URLs are allowed');
  }
  const path = u.pathname + u.search;
  const low = path.toLowerCase();
  if (HARD_DISALLOW.some(bad => low.includes(bad))) {
    throw new Error(`Basketball-Reference robots.txt disallows ${path}`);
  }
  if (!ALLOWED_PATTERNS.some(rx => rx.test(path))) {
    throw new Error(`Unsupported Basketball-Reference path: ${path}`);
  }
  return { url: ORIGIN + path, path };
}

/** Strips <script>/<style> first, then reveals Basketball-Reference's HTML-commented tables. */
export function revealBrefHtml(html) {
  return String(html || '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '')
    .replace(/<!--/g, '')
    .replace(/-->/g, '');
}

/** Extracts all HTML tables keyed by exact `id="..."` attribute (never matching `data-id=`). */
export function extractTables(html) {
  const clean = revealBrefHtml(html);
  const tables = new Map();
  for (const m of clean.matchAll(/<table\b([^>]*)>([\s\S]*?)<\/table>/gi)) {
    const attrs = m[1];
    const idMatch = /(?:^|\s)id\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (!idMatch) continue;
    const id = idMatch[1];
    if (!tables.has(id)) tables.set(id, m[2]);
  }
  return tables;
}

function parseTableRows(tableInner, section = 'tbody') {
  const secRx = section === 'all' ? null : new RegExp(`<${section}\\b[^>]*>([\\s\\S]*?)<\\/${section}>`, 'i');
  const chunk = secRx ? (secRx.exec(tableInner)?.[1] || '') : tableInner;
  const rows = [];
  for (const rm of chunk.matchAll(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi)) {
    const trClass = /(?:^|\s)class\s*=\s*["']([^"']*)["']/i.exec(rm[1])?.[1] || '';
    if (/\b(?:thead|over_header|spacer)\b/i.test(trClass)) continue;
    const cells = {};
    for (const cm of rm[2].matchAll(/<(?:td|th)\b([^>]*)>([\s\S]*?)<\/(?:td|th)>/gi)) {
      const stat = /(?:^|\s)data-stat\s*=\s*["']([^"']+)["']/i.exec(cm[1])?.[1];
      if (!stat) continue;
      cells[stat] = stripTags(cm[2]);
      if (stat === 'player') {
        const csv = /(?:^|\s)data-append-csv\s*=\s*["']([^"']+)["']/i.exec(cm[1])?.[1];
        const href = /href\s*=\s*["']\/players\/[a-z]\/([^"'.]+)\.html["']/i.exec(cm[2])?.[1];
        if (csv || href) cells._slug = csv || href;
      }
      if (stat === 'box_score_text') {
        const href = /href\s*=\s*["'](\/boxscores\/[^"']+\.html)["']/i.exec(cm[2])?.[1];
        if (href) cells._boxUrl = ORIGIN + href;
      }
    }
    if (Object.keys(cells).length) rows.push(cells);
  }
  return rows;
}

const fmtStat = (v, label) => (v !== undefined && v !== '' ? `${v} ${label}` : '');

/** Parses a Basketball-Reference box score page into structured data + compact inline-labeled text. */
export function parseBoxScore(html, url = '') {
  const clean = revealBrefHtml(html);
  const title = stripTags(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(clean)?.[1] || /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(clean)?.[1] || '');
  const tables = extractTables(clean);
  const dateMatch = /\/boxscores\/(\d{4})(\d{2})(\d{2})/.exec(url);
  const date = dateMatch ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}` : '';

  // Line score (handles 1..4 + 1OT, 2OT, ...)
  const lineScore = [];
  if (tables.has('line_score')) {
    for (const r of parseTableRows(tables.get('line_score'), 'all')) {
      const team = r.team || r.team_id;
      if (!team || /^team$/i.test(team) || !r.T) continue;
      const periods = Object.entries(r)
        .filter(([k]) => /^(\d+|\d*OT)$/i.test(k))
        .map(([k, v]) => `${k}:${v}`);
      lineScore.push({ team, periods, total: Number(r.T) });
    }
  }

  // Team basic box scores
  const teams = [];
  for (const [id, inner] of tables.entries()) {
    const bm = /^box-([A-Z]{2,4})-game-basic$/i.exec(id);
    if (!bm) continue;
    const code = bm[1].toUpperCase();
    const players = [];
    for (const r of parseTableRows(inner, 'tbody')) {
      if (!r.player || /^reserves$/i.test(r.player)) continue;
      if (r.reason) {
        players.push({ player: r.player, slug: r._slug, dnp: r.reason });
        continue;
      }
      players.push({
        player: r.player, slug: r._slug, mp: r.mp || '',
        pts: r.pts !== '' && r.pts !== undefined ? Number(r.pts) : null,
        trb: r.trb !== '' && r.trb !== undefined ? Number(r.trb) : null,
        ast: r.ast !== '' && r.ast !== undefined ? Number(r.ast) : null,
        stl: r.stl !== '' && r.stl !== undefined ? Number(r.stl) : null,
        blk: r.blk !== '' && r.blk !== undefined ? Number(r.blk) : null,
        tov: r.tov !== '' && r.tov !== undefined ? Number(r.tov) : null,
        fg: r.fg, fga: r.fga, fg3: r.fg3, fg3a: r.fg3a, ft: r.ft, fta: r.fta,
        gameScore: r.game_score, plusMinus: r.plus_minus,
      });
    }
    const totals = parseTableRows(inner, 'tfoot')[0] || null;
    teams.push({ team: code, players, totals });
  }

  // Officials
  const offBlock = /Officials:<\/strong>([\s\S]*?)<\/div>/i.exec(clean)?.[1] || '';
  const officials = [...offBlock.matchAll(/<a[^>]+href="\/referees\/[^"]+"[^>]*>([^<]+)<\/a>/gi)].map(m => stripTags(m[1]));

  // Build compact inline-labeled summary text so 500-char excerpt() windows always preserve context
  const headerScore = lineScore.length >= 2
    ? `${lineScore[0].team} ${lineScore[0].total} at ${lineScore[1].team} ${lineScore[1].total} (Quarters: ${lineScore.map(l => `${l.team} ${l.periods.join(' ')}`).join(' | ')})`
    : '';
  const lines = [`Basketball-Reference Box Score: ${title}${date ? ` (${date})` : ''}`];
  if (headerScore) lines.push(`Final Score: ${headerScore}`);
  if (officials.length) lines.push(`Officials: ${officials.join(', ')}`);
  for (const t of teams) {
    lines.push(`\n${t.team} Box Score (${date || title}):`);
    for (const p of t.players) {
      if (p.dnp) { lines.push(`- ${p.player} (${t.team}): ${p.dnp}`); continue; }
      const parts = [
        p.pts != null ? `${p.pts} PTS` : '',
        p.trb != null ? `${p.trb} REB` : '',
        p.ast != null ? `${p.ast} AST` : '',
        p.stl != null ? `${p.stl} STL` : '',
        p.blk != null ? `${p.blk} BLK` : '',
        p.fg !== undefined && p.fga ? `${p.fg}-${p.fga} FG` : '',
        p.fg3 !== undefined && p.fg3a ? `${p.fg3}-${p.fg3a} 3P` : '',
        p.ft !== undefined && p.fta ? `${p.ft}-${p.fta} FT` : '',
        p.plusMinus ? `${p.plusMinus} +/-` : '',
        p.mp ? `${p.mp} MP` : '',
      ].filter(Boolean);
      lines.push(`- ${p.player} (${t.team}, ${date}): ${parts.join(', ')}`);
    }
  }
  return { kind: 'boxscore', url, title, date, lineScore, teams, officials, text: lines.join('\n') };
}

function parsePlayerBio(clean) {
  const metaBlock = /<div\b[^>]*id=["']meta["'][^>]*>([\s\S]*?)(?:<ul\b[^>]*id=["']bling["']|<div\b[^>]*id=["'](?:bottom_nav|info)|<div\b[^>]*class=["']stats_pullout)/i.exec(clean)?.[1] || '';
  const paras = [...metaBlock.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)]
    .map(m => stripTags(m[1]))
    .filter(Boolean);
  const bio = {};
  const field = rx => {
    const line = paras.find(p => rx.test(p));
    return line ? line.replace(rx, '').trim() : '';
  };
  for (const p of paras) {
    if (!bio.nicknames && /^\([^)]+\)$/.test(p)) {
      bio.nicknames = p.slice(1, -1).split(/\s*,\s*/).map(s => s.trim()).filter(Boolean);
    }
    if (!bio.height) {
      const hm = /\b(\d-\d{1,2})\s*,\s*(\d{2,3}lb)\b/i.exec(p);
      if (hm) { bio.height = hm[1]; bio.weight = hm[2]; }
    }
  }
  const posLine = paras.find(p => /^Position:/i.test(p));
  if (posLine) {
    const pm = /Position:\s*([^▪•|]+?)(?:\s*[▪•|]\s*Shoots:\s*(.+))?$/i.exec(posLine);
    if (pm?.[1]) bio.position = pm[1].trim();
    if (pm?.[2]) bio.shoots = pm[2].trim();
  }
  const born = field(/^Born:\s*/i).replace(/\s+[a-z]{2}$/i, '').trim();
  if (born) bio.born = born;
  const died = field(/^Died:\s*/i);
  if (died) bio.died = died;
  const relatives = field(/^Relatives\s*:\s*/i);
  if (relatives) bio.relatives = relatives;
  const college = field(/^Colleges?:\s*/i);
  if (college) bio.college = college;
  const highSchool = field(/^High Schools?:\s*/i);
  if (highSchool) bio.highSchool = highSchool;
  const draft = field(/^Draft:\s*/i);
  if (draft) bio.draft = draft;
  const nbaDebut = field(/^NBA Debut:\s*/i);
  if (nbaDebut) bio.nbaDebut = nbaDebut;
  const hof = field(/^Hall of Fame:\s*/i).replace(/\s*\(\s*Full List\s*\)\s*$/i, '').trim();
  if (hof) bio.hallOfFame = hof;
  const careerLength = field(/^Career Length:\s*/i);
  if (careerLength) bio.careerLength = careerLength;
  const blingBlock = /<ul\b[^>]*id=["']bling["'][^>]*>([\s\S]*?)<\/ul>/i.exec(clean)?.[1] || '';
  const accolades = [...blingBlock.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)]
    .map(m => stripTags(m[1]))
    .filter(Boolean);
  if (accolades.length) bio.accolades = accolades;
  return Object.keys(bio).length ? bio : null;
}

/** Parses a Basketball-Reference player page (/players/{l}/{slug}.html) including bio, career highs & per-game stats. */
export function parsePlayerPage(html, url = '') {
  const clean = revealBrefHtml(html);
  const name = stripTags(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(clean)?.[1] || '');
  const bio = parsePlayerBio(clean);
  const tables = extractTables(clean);

  // Comment-wrapped playoff tables carry PER and Win Shares that game logs lack.
  const ledger = [];
  for (const scope of ['Regular', 'Playoffs']) {
    const prefix = scope === 'Regular' ? '' : 'playoffs_';
    for (const type of ['totals', 'advanced']) {
      const suffix = prefix ? '_post' : '';
      const inner = tables.get(type+'_stats'+suffix) || tables.get(type+suffix) ||
        tables.get(prefix+type+'_stats') || tables.get(prefix+type);
      if (!inner) continue;
      for (const row of parseTableRows(inner)) {
        const year = /^(\d{4})-\d{2}/.exec(row.year_id || row.season);
        const tm = row.team_name_abbr || row.team_id;
        if (!year || !tm || /^(?:TOT|\d+TM)$/.test(tm) || !['NBA','BAA'].includes(row.comp_name_abbr || row.lg_id || 'NBA')) continue;
        const yr = Number(year[1])+1;
        let line = ledger.find(r => r.yr === yr && r.tm === tm && r.scope === scope);
        if (!line) ledger.push(line = { scope, yr, tm, pos: row.pos || row.pos_name });
        for (const k of ['age','g','mp','fg','fga','ft','fta','trb','ast','pf','pts','per','ows','dws','ws']) {
          const value = k === 'g' ? row.games || row.g : row[k];
          if (value && Number.isFinite(+value)) line[k] = +value;
        }
      }
    }
  }

  const series = parseTableRows(tables.get('playoffs_series') || '').filter(r => r.series_result && r.ps_round)
    .map(r => ({ yr:Number(r.year_id.slice(0,4))+1, team:r.team_name_abbr, opponent:r.opp_name_abbr,
      stage:r.ps_round, result:r.series_result, games:Number(r.games) }));
  const preNBA = parseTableRows(tables.get('all_college_stats') || '').filter(r => r.season && r.college_id)
    .map(r => [r.season,r.college_id,r.pts_per_g && r.pts_per_g+' PPG'].filter(Boolean).join(' · '));
  const readHighs = id => {
    if (!tables.has(id)) return null;
    const foot = parseTableRows(tables.get(id), 'tfoot')[0];
    const body = parseTableRows(tables.get(id), 'tbody');
    const row = foot || body.at(-1);
    if (!row) return null;
    return { pts: row.pts, trb: row.trb, ast: row.ast, stl: row.stl, blk: row.blk, fg: row.fg, fg3: row.fg3, ft: row.ft, gameScore: row.game_score };
  };

  const regHighs = readHighs('highs-reg-season');
  const poHighs = readHighs('highs-playoffs');
  const perGameFoot = tables.has('per_game_stats') ? parseTableRows(tables.get('per_game_stats'), 'tfoot')[0] : null;
  const seasons = tables.has('per_game_stats')
    ? parseTableRows(tables.get('per_game_stats'), 'tbody')
        .filter(r => r.year_id && /^\d{4}-\d{2}/.test(r.year_id) && !/^\d+TM$|^TOT$/i.test(r.team_name_abbr || ''))
        .slice(0, 25)
    : [];

  const lines = [`Basketball-Reference Player Profile: ${name}`];
  if (bio) {
    const bioParts = [
      bio.nicknames?.length && `Nicknames: ${bio.nicknames.join(', ')}`,
      bio.position && `Position: ${bio.position}`,
      bio.height && `${bio.height}${bio.weight ? ', ' + bio.weight : ''}`,
      bio.born && `Born: ${bio.born}`,
      bio.died && `Died: ${bio.died}`,
      bio.college && `College: ${bio.college}`,
      bio.draft && `Draft: ${bio.draft}`,
      bio.hallOfFame && `Hall of Fame: ${bio.hallOfFame}`,
      bio.accolades?.length && `Accolades: ${bio.accolades.join(', ')}`,
    ].filter(Boolean);
    if (bioParts.length) lines.push(`Bio: ${bioParts.join(' · ')}`);
  }
  if (perGameFoot) {
    lines.push(`Career Per Game (${perGameFoot.games || '?'} G): ${[fmtStat(perGameFoot.pts_per_g, 'PPG'), fmtStat(perGameFoot.trb_per_g, 'RPG'), fmtStat(perGameFoot.ast_per_g, 'APG'), fmtStat(perGameFoot.fg_pct, 'FG%'), fmtStat(perGameFoot.fg3_pct, '3P%')].filter(Boolean).join(', ')}`);
  }
  if (regHighs) {
    lines.push(`${name} Regular-Season Career Highs (Basketball-Reference highs-reg-season): ${[fmtStat(regHighs.pts, 'PTS'), fmtStat(regHighs.trb, 'REB'), fmtStat(regHighs.ast, 'AST'), fmtStat(regHighs.stl, 'STL'), fmtStat(regHighs.blk, 'BLK'), fmtStat(regHighs.fg3, '3PM')].filter(Boolean).join(', ')}.`);
  }
  if (poHighs) {
    lines.push(`${name} Playoff Career Highs (Basketball-Reference highs-playoffs): ${[fmtStat(poHighs.pts, 'PTS'), fmtStat(poHighs.trb, 'REB'), fmtStat(poHighs.ast, 'AST')].filter(Boolean).join(', ')}.`);
  }
  for (const s of seasons) {
    lines.push(`- ${s.year_id} (${s.team_name_abbr || ''}): ${s.games || '?'} G, ${s.pts_per_g || '?'} PPG, ${s.trb_per_g || '?'} RPG, ${s.ast_per_g || '?'} APG${s.awards ? ' · ' + s.awards : ''}`);
  }
  return { kind: 'player', url, title: name, date: '', name, bio, series, preNBA, ledger: ledger.filter(r => r.g > 0), regHighs, poHighs, careerPerGame: perGameFoot, text: lines.join('\n') };
}

/** Parses a Basketball-Reference schedule or daily scoreboard page for box-score links. */
export function parseSchedulePage(html, url = '') {
  const clean = revealBrefHtml(html);
  const title = stripTags(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(clean)?.[1] || '');
  const tables = extractTables(clean);
  const games = [];
  if (tables.has('schedule')) {
    for (const r of parseTableRows(tables.get('schedule'), 'tbody')) {
      if (!r._boxUrl) continue;
      games.push({ date: r.date_game, visitor: r.visitor_team_name, visitorPts: r.visitor_pts, home: r.home_team_name, homePts: r.home_pts, boxUrl: r._boxUrl });
    }
  } else {
    for (const m of clean.matchAll(/href\s*=\s*["'](\/boxscores\/\d{8}[0-9A-Z][A-Z]{2,4}\.html)["']/gi)) {
      const boxUrl = ORIGIN + m[1];
      if (!games.some(g => g.boxUrl === boxUrl)) games.push({ boxUrl });
    }
  }
  const text = [`Basketball-Reference Schedule: ${title}`, ...games.slice(0, 60).map(g => g.visitor ? `- ${g.date}: ${g.visitor} ${g.visitorPts || ''} at ${g.home} ${g.homePts || ''} (${g.boxUrl})` : `- ${g.boxUrl}`)].join('\n');
  return { kind: 'schedule', url, title, date: '', games, text };
}

let customFetcher = null;
/** Test injection seam: mock raw HTML fetches in unit tests without hitting the network. */
export function setBrefFetcher(fn) { customFetcher = fn || null; }

export async function fetchBrefHtml(rawUrl, { refresh = false } = {}) {
  const { url, path: brefPath } = canonicalBrefUrl(rawUrl);
  if (customFetcher) return customFetcher(url, brefPath);
  const shared = sharedBrefCacheDir();
  return callWorker('bref_fetch', {
    path: brefPath,
    cacheDir: localBrefCacheDir(),
    sharedCacheDir: shared || '',
    lockDir: shared || localBrefCacheDir(),
    refresh,
  }, { timeout: 30000 });
}

/** Fetches and parses an allowed Basketball-Reference page in lib/web.mjs's { url, by, title, date, text } contract. */
export async function readBrefPage(rawUrl, opts = {}) {
  const { url, path: brefPath } = canonicalBrefUrl(rawUrl);
  const res = await fetchBrefHtml(url, opts);
  const html = res.html || '';
  const finalUrl = res.url || url;
  let parsed;
  if (/^\/boxscores\/\d{8}/.test(brefPath)) parsed = parseBoxScore(html, finalUrl);
  else if (/^\/players\/[a-z]\//.test(brefPath)) parsed = parsePlayerPage(html, finalUrl);
  else if (/^\/boxscores\/|^\/leagues\/.*_games/.test(brefPath)) parsed = parseSchedulePage(html, finalUrl);
  else {
    const clean = revealBrefHtml(html);
    const title = stripTags(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(clean)?.[1] || '');
    parsed = { kind: 'page', url: finalUrl, title, date: '', text: stripTags(clean).slice(0, 40000) };
  }
  return {
    url: finalUrl,
    by: res.cached ? 'Basketball-Reference (cached)' : 'Basketball-Reference',
    title: parsed.title || 'Basketball-Reference',
    date: parsed.date || '',
    text: parsed.text,
    parsed,
  };
}
