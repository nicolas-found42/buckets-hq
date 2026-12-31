import { act, api, esc, href, shortDay, toast, reload } from './app.js';
import { readingGuide } from './player-reader.js';
import { aggregate, best, distinct, finite, ledgerRows, ratio } from './player-stats.js';
import { axes, lenses, periods, pulse, tiers, tone, triggers } from './player-pulse.js';
import { categories, sections, evidenceStatus } from './player-slots.js';
import { behaviorRecord, careerChapters, coverageTimeline, gameRelationships, peerModes, rankPeers } from './player-analysis.js';
import { buttons, ledger, num, season, select, signed, timeline } from './player-charts.js';

const modules = [
  ['DES','Player dossier'],['BIO','Executive dossier'],['TONE','Tone & perception'],['SIG','Signatures & craft'],
  ['CHAR','Actions & accounts'],['VOX','Voice & oral history'],['GP','Performance & attention'],
  ['PERF','Quantitative ledger'],['WIRE','Important mentions'],['TREND','Narrative history'],
  ['NET','Peers & lineage'],['ARCH','Tenure, honors & sources'],
];
const DIM_LABELS = {
  scoring: 'Scoring volume (per 75)',
  boards: 'Rebounding (per 75)',
  creation: 'Playmaking (per 75)',
  efficiency: 'Shooting efficiency (rTS%)',
  rate: 'Impact rate (WS/48)',
  rating: 'Overall efficiency (PER)',
  age_center: 'Prime age curve',
  peak_age: 'Peak season age',
};
const SECTION_FRIENDLY = {
  impact_craft: 'Impact, scouting & craft',
  persona: 'Actions & accounts',
  voice_history: 'Voice & oral history',
  narrative_comentions: 'Storylines, co-mentions & lineage',
  peers_enrichment: 'Statistical peer comparisons',
};
const heading = s => '<h4>'+esc(s)+'</h4>';
const link = (url,title) => url ? `<a href="${href(url)}" target="_blank" rel="noopener">${esc(title)} ↗</a>` : esc(title);
const jump = (key,label) => `<button data-jump="${esc(key)}" type="button">${esc(label)}</button>`;
const fact = (label,value,detail='') => `<div class="pt-fact"><small>${esc(label)}</small><b>${esc(value ?? '—')}</b><small>${esc(detail)}</small></div>`;
const section = i => `<section data-part="${modules[i][0]}"><h3><b>${String(i).padStart(2,'0')}</b> ${modules[i][1]}</h3><div class="pt-body"></div></section>`;
const span = row => row.yr===row.end ? season(row.yr) : (row.yr-1)+'–'+row.end;
const line = r => r?.g ? `${num(r.g,0)} G · ${num(r.pts_pg)} PPG · ${num(r.trb_pg)} RPG · ${num(r.ast_pg)} APG` : 'No recorded games';
const join = parts => parts.filter(x=>x!=null && x!=='').join(' · ');
const fill = (value,color='var(--chunks)') => `<i style="width:${Math.max(0,Math.min(100,value || 0))}%;background:${color}"></i>`;
const chartColors = ['#996100','#167142','#b24515','#bc2243','#7244b0','#075eb2'];

function toneWord(net) {
  if (net == null) return 'neutral coverage';
  if (net >= 40) return 'strongly positive';
  if (net >= 12) return 'mostly positive';
  if (net <= -40) return 'strongly critical';
  if (net <= -12) return 'mostly critical';
  return 'balanced / mixed';
}

function formatInches(inches) {
  if (!Number.isFinite(inches) || inches <= 0) return '';
  return `${Math.floor(inches / 12)}-${Math.round(inches % 12)}`;
}

function retryBanner(p, sectionKey) {
  const st = p.terminal.sectionsStatus?.[sectionKey];
  if (!st || st.status === 'ok') return '';
  const isTimeout = st.status === 'timeout';
  return `<div class="pt-retry-box" role="alert">
    <div>
      <b>${esc(SECTION_FRIENDLY[sectionKey] || sectionKey)} ${isTimeout ? 'timed out' : 'needs a retry'}</b>
      <p>${esc(st.error || 'This section did not finish populating in time. Click Retry to populate it now.')}</p>
    </div>
    <button type="button" class="main" data-retry-section="${esc(sectionKey)}">Retry this section</button>
  </div>`;
}

const navNames=['Overview','Career','Tone','Craft','Actions','Interviews','Timeline','Stats','Reports','Trends','Peers','Sources'];
const countLabel=(n,one,many=one+'s')=>n+' '+(n===1?one:many);

function evidenceRow(item) {
  const source=item.target ? jump(item.target,'Inspect season totals') : link(item.url,item.source || 'Open source');
  return `<details class="pt-discovery"><summary><b>${esc(item.label)}</b> · ${esc(item.text)}</summary>
    <div class="pt-account">${item.excerpt?`<p>${esc(item.excerpt)}</p>`:''}
    ${item.date?esc(item.date)+' · ':''}${source}</div></details>`;
}

function latestChanges(t) {
  const changes=t.changes || [];
  if (!changes.length) return '';
  const row=c=>c.excerpt ? evidenceRow(c) : `<p><b>${esc(c.label)}</b> · ${c.target?jump(c.target,c.text):link(c.url,c.text)}${c.date?' · '+esc(c.date):''}</p>`;
  return `<details class="pt-changes"><summary>Changes from the last update (${changes.length})</summary>
    ${changes.map(row).join('')}</details>`;
}

function updateBanner(p) {
  const u = p.terminal.updateSummary;
  if (!u || u.mode === 'initial' || p.terminal.persistence?.fromCache) return '';
  if (u.mode==='tone') {
    const result=u.searchUnavailable?'Search unavailable. Saved reports are still here.':
      u.newArticles || u.revisedArticles ? join([u.newArticles && countLabel(u.newArticles,'new report'),u.revisedArticles && countLabel(u.revisedArticles,'revised report')].filter(Boolean)):'No new reports found.';
    return `<div class="pt-notice" role="status"><span><b>Tone search</b> · ${esc(result)}</span>
      <button type="button" class="plain" data-dismiss-notice>Dismiss</button></div>`;
  }
  if (u.upToDate && !p.terminal.changes?.length) {
    return `<div class="pt-notice pt-notice-ok" role="status">
      <span><b>Already up to date.</b> No new games or news coverage were found since the last save.</span>
      <button type="button" class="plain" data-dismiss-notice>Dismiss</button>
    </div>`;
  }
  if (u.mode === 'incremental') {
    const changes = [
      u.statsChanged ? (u.newGames > 0 ? `+${u.newGames} new games` : 'updated career stats') : null,
      u.revisedArticles > 0 ? `${u.revisedArticles} revised ${u.revisedArticles === 1 ? 'story' : 'stories'}` : null,
      u.newArticles > 0 ? `+${u.newArticles} new ${u.newArticles === 1 ? 'story' : 'stories'}` : null,
    ].filter(Boolean).join(', ') || 'checked latest records';
    const updated = (u.sectionsUpdated || []).filter(k=>p.terminal.sectionsStatus?.[k]?.status==='ok').map(k => SECTION_FRIENDLY[k] || k).join(', ');
    const kept = (u.sectionsKept || []).length;
    return `<div class="pt-notice pt-notice-ok" role="status">
      <span><b>Profile updated</b> (${esc(changes)}).${updated ? ` Refreshed: ${esc(updated)}.` : ''}${kept ? ` Kept ${kept} unchanged ${kept === 1 ? 'section' : 'sections'}.` : ''}</span>
      <button type="button" class="plain" data-dismiss-notice>Dismiss</button>
    </div>`;
  }
  return '';
}

function identity(p) {
  const { bio:b, terminal:{ ref, stats, state, start, end, today, persistence, sectionsStatus } }=p;
  const meta=stats.bio || {};
  const birth=ref.born || b.birthDate, death=ref.died || b.died;
  const date=death || today;
  const iso=Number.isFinite(Date.parse(date)) ? new Date(date).toISOString().slice(0,10) : '';
  const age=birth && iso ? Number(iso.slice(0,4))-Number(birth.slice(0,4))-Number(iso.slice(5)<birth.slice(5)) : null;
  const vital=join([death ? [birth,iso || death].filter(Boolean).join(' – ') : birth && 'b. '+birth,age!=null ? (death?'Lived ':'Age ')+age : '',ref.hometown || b.born?.split(' in ')[1]]);
  const numbers=distinct([b.currentJersey,ref.jersey,...stats.jerseys || []].map(n=>n==null?'':String(n)));
  const tag=p.name.split(' ').at(-1).slice(0,5).toUpperCase()+'-'+(numbers[0]?.padStart(2,'0') || p.personId || 'HQ');
  const franchises=ledgerRows(stats.lines,'Regular','Franchises').rows;
  const aliases=distinct([...(ref.aliases||[]),...(p.bref?.bio?.nicknames||[]).map(n=>n+' [BRef]'),...(p.bio.aliases||[]).slice(1).map(n=>n+' [HQ]')]).filter((n,i,a)=>a.findIndex(v=>v.split(' [')[0].toLowerCase()===n.split(' [')[0].toLowerCase())===i);
  const team=stats.lines.at(-1)?.tm || b.currentTeam;
  const failedSections = Object.entries(sectionsStatus || {}).filter(([, v]) => v?.status && v.status !== 'ok').map(([k]) => k);
  const savedLabel = persistence?.updatedAt
    ? `${persistence.fromCache ? 'Saved locally' : 'Saved'} · Updated ${shortDay(persistence.updatedAt)}`
    : 'Saved locally';
  const guide=readingGuide(p);
  const coverage=[countLabel(guide.verified,'verified finding'),countLabel(guide.reports,'report'),
    guide.scans && countLabel(guide.scans,'newspaper scan')].filter(Boolean);
  const seasons=stats.lines.filter(r=>r.scope==='Regular');
  const years=distinct(seasons.map(s=>s.yr)).length;
  const partial=p.career?.Regular?.games>seasons.reduce((n,r)=>n+r.g,0);
  const primary=best(franchises,'g')?.tm;
  const about=join([b.position || meta.primary_position,start+'–'+(state==='ACTIVE'?'Present':end),
    years ? countLabel(years,partial?'recorded season':'season'):'',!partial && primary ? 'Most games with '+primary:'']);
  return `<div class="pt-id"><div>
    <h2>${esc(p.name)} <em data-state="${esc(state)}">${esc(state)}</em></h2>
    <b>${esc(about)}</b>
    <p class="pt-summary">${esc(guide.summary)}</p>
    <details class="pt-personal"><summary>Player details</summary>
      <div>${esc(vital)}</div><div>${esc(join([b.height || formatInches(meta.height_inches),b.weight || (meta.body_weight_lbs && meta.body_weight_lbs+' lb'),b.shoots && b.shoots+' hand']))}</div>
      <div>Entry · ${esc(ref.entry || b.draft || b.nbaDebut || stats.moves?.[0]?.description || 'League archive')}</div>
      <div>${esc(join([team && 'Latest team '+team,numbers.map(n=>'#'+n).join(' ')]))}</div>
      <div>${esc(aliases.slice(0,5).join(' · '))}</div>
      <small>${esc(join([tag,p.personId && 'NBA '+p.personId,meta.bref_player_id || b.brefUrl?.split('/').pop()?.split('.')[0]]))}</small>
    </details>
    <div class="pt-saved-bar">
      <span class="pt-saved-pill">${esc(savedLabel)}</span>
      <button type="button" data-action="update-profile" title="Check for new games or news and update only what changed">Update profile</button>
      <button type="button" class="plain" data-action="rebuild-profile" title="Search again and rewrite every section using saved and new research">Full rebuild</button>
      ${guide.unfinished ? `<button type="button" class="main" data-action="retry-all-failed">Retry ${countLabel(guide.unfinished,'unfinished section')}</button>` : ''}
    </div>
  </div><div class="pt-findings">
    <b>Worth a closer look</b> <small>Open a finding to see its evidence</small>
    ${guide.highlights.map(evidenceRow).join('') || '<p>No checked highlights yet. Use Update profile to look for records and reporting.</p>'}
    <small>${esc(join(coverage))}</small>
    ${guide.unfinished?`<p role="status">Partial coverage · ${esc(failedSections.map(k=>SECTION_FRIENDLY[k] || k).join(', '))} unfinished.</p>`:''}
    ${!guide.unfinished && p.terminal.pipeline?.mode==='local'?'<p>Local analysis · Some accounts still need source checks.</p>':''}
    ${latestChanges(p.terminal)}
  </div></div>`;
}

function awards(p) {
  const {stats,ref}=p.terminal, selections=stats.honors.filter(h=>/all-nba/i.test(h.honor));
  const finals=stats.series.filter(s=>/^(NBA Finals|FIN|Finals)$/i.test(s.stage));
  const titles=p.bio.accolades.find(a=>/NBA Champ/i.test(a));
  return { rings:titles ? parseInt(titles,10) || 1 : ref.rings ?? (finals.every(s=>s.result) && finals.length ? finals.filter(s=>s.result.startsWith('W')).length : null),
    selections:stats.honors.length || p.terminal.warehouse ? selections.length : null, first:selections.filter(h=>/^1/.test(h.honor_team)).length, finals };
}

function ticker(p,regular,current) {
  const c=regular.career, peak=best(regular.rows,'per'), ranks=p.terminal.stats.lines.find(r=>r.wins_rank)||{};
  const a=awards(p);
  return fact('Career PPG',num(c.pts_pg),num(c.pts75)+' / 75* · #'+num(ranks.ppg_rank,0))+
    fact('Career rTS%',signed(c.rts),num(c.tsPlus,0)+' TS+')+
    fact('Win shares',num(c.ws),num(c.rate,3)+' / 48 · #'+num(ranks.wins_rank,0))+
    fact('Career PER',num(c.per),peak ? num(peak.per)+' · '+season(peak.yr) : 'Peak unrecorded')+
    fact('Titles · All-NBA · AS',[a.rings,a.selections,p.terminal.warehouse?p.allStars:null].map(n=>num(n,0)).join(' · '),num(c.mvp,3)+' MVP share')+
    fact('Pulse & tone',signed(current.net),join([current.attention != null ? 'Attn '+num(current.attention,0) : '',current.delta != null ? 'Δ '+signed(current.delta) : '']) || current.classified+' classified');
}

function evidenceIndex(p) {
  const {ref,discovery,mentions}=p.terminal;
  const sources=[], byUrl=new Map();
  const cite = s => {
    if (!s?.url) return '';
    if (!byUrl.has(s.url)) byUrl.set(s.url,sources.push(s)-1);
    const i=byUrl.get(s.url);
    return jump('source-'+i,'['+(i+1)+']');
  };
  const data=cite({title:'Basketball-Reference · '+p.name,url:p.bio.brefUrl,category:categories[3]}) ||
    cite({title:'NBA player record',url:p.personId && 'https://www.nba.com/stats/player/'+p.personId+'/career',category:categories[3]});
  const wiki=cite({title:'Wikipedia · '+p.name,url:p.bio.wikipediaUrl,category:categories[0]});
  const primary=cite(ref.source);
  for (const source of [...Object.values(ref.facts || {}),...(discovery || [])]) cite(source);
  for (const m of (mentions || [])) cite({...m,category:m.tier==='T3'?categories[2]:categories[1]});
  for (const m of (p.history?.milestones || [])) cite({url:m.url,title:'NBA · On this day',category:categories[3]});

  function slots(sectionName, sectionKey) {
    const st = sectionKey ? p.terminal.sectionsStatus?.[sectionKey] : null;
    const isFailed = st && st.status !== 'ok';
    const items = sections[sectionName].map(slot => {
      const note = ref.facts?.[slot];
      if (!note) {
        if (isFailed) return '';
        return `<div class="pt-entry"><b class="pt-slot-label">${esc(slot)}</b><div>Research in progress.</div></div>`;
      }
      const status = evidenceStatus(note);
      const verified = status === 'Verified';
      const rejected = ['Unsupported', 'Contradicted'].includes(status);
      const isQuote = verified && note.verbatim;
      const verifiedTag = verified
        ? '<span class="pt-verified">✓ Verified</span>'
        : `<span class="pt-unverified">${status}</span>`;
      const isClaim = slot.startsWith('Claim');
      const verdictPill = isClaim && verified && note.detail
        ? `<span class="pt-verdict" data-verdict="${esc(note.detail)}">${esc(note.detail)}</span>` : '';
      const passage = note.jevCheck?.excerpt;
      const context = note.offlineFallback && (/^(Self|Witness|Lexicon|Claim) /.test(slot) || sections.Behavior.includes(slot));
      const content = rejected ? 'Excluded from writing because the source did not support this entry.'
        : context ? 'Research continues. No verified account is available yet.'
        : isQuote ? '“' + note.text + '”' : note.text;
      return `<div class="pt-entry">
        <div class="pt-entry-head"><b class="pt-slot-label">${esc(slot)}</b> ${verdictPill} ${cite(note)} ${verifiedTag}</div>
        <div>${esc(content)}</div>
        ${!rejected && !context ? `<small>${esc(join([note.speaker, !isClaim ? note.detail : '', note.evidence, note.date]))}</small>` : ''}
        ${passage ? `<details><summary>Checked passage</summary><p>${esc(passage)}</p></details>` : ''}
      </div>`;
    }).filter(Boolean).join('');
    if (!items && isFailed) return '';
    return heading(sectionName) + items;
  }
  const transcripts = new Map((discovery || []).filter(s => s.transcriptOf).map(s => [s.url, s]));
  return { sources, cite, data, wiki, primary, slots, transcripts };
}

function biography(p,regular,index) {
  const {stats,ref,state}=p.terminal, rows=regular.rows, peak=best(rows,'pts_pg');
  const chapters=[];
  const parts=careerChapters(rows,stats), count=parts.length;
  for (const [i,{years,event,previous,title}] of parts.entries()) {
    const a=aggregate(stats.lines.filter(r=>r.scope==='Regular' && r.yr>=years[0].yr && r.yr<=years.at(-1).yr));
    const high=best(years,'pts_pg');
    const series=stats.series.filter(s=>s.yr>=a.yr && s.yr<=a.end);
    const finish=series.at(-1);
    const moment=event || p.history.milestones.find(m=>m.year>=a.yr && m.year<=a.end);
    const first=years[0], last=years.at(-1), workload=best(years,'mp_pg');
    const finals=series.filter(s=>/^(FIN|NBA Finals|Finals)$/i.test(s.stage));
    const championship=finals.filter(s=>s.result?.startsWith('W'));
    const mvps=stats.votes.filter(v=>v.winner && v.yr>=a.yr && v.yr<=a.end);
    const playoff=aggregate(stats.lines.filter(r=>r.scope==='Playoffs' && r.yr>=a.yr && r.yr<=a.end));
    const honor=distinct(years.flatMap(r=>r.honors));
    const changes=previous && [['pts_pg','PPG'],['ast_pg','APG'],['mp_pg','MPG']]
      .filter(([k])=>finite(previous[k]) && finite(first[k]))
      .map(([k,label])=>label+' '+num(previous[k])+' → '+num(first[k]));
    const story=[
      years.length>1 && `Across ${years.length} seasons, scoring moved from ${num(first.pts_pg)} points per game with ${first.tm} to ${num(last.pts_pg)} with ${last.tm}.`,
      high && `The busiest scoring season in this stretch was ${season(high.yr)}, with ${num(high.pts_pg)} points per game across ${high.g} appearances.`,
      workload && `The heaviest minutes came in ${season(workload.yr)} at ${num(workload.mp_pg)} a night.`,
      finite(a.rts) && `True shooting was ${num(a.tsPct)}%, against an attempt-weighted league average of ${num(a.lgTs)}%.`,
      honor.length && 'Selections included '+honor.join(', ')+'.',
      playoff.g && `In ${playoff.g} playoff games, the scoring average was ${num(playoff.pts_pg)}, alongside ${num(playoff.trb_pg)} rebounds and ${num(playoff.ast_pg)} assists.`,
      finals.length && 'Finals opponents · '+finals.map(s=>s.yr+' vs '+s.opponent).join(', ')+'.',
      mvps.length && 'MVP awards · '+mvps.map(v=>v.yr).join(', ')+'.',
      championship.length && 'Title seasons ended in '+championship.map(s=>s.yr).join(', ')+'.',
      finish && 'Last recorded series in this chapter · '+join([finish.yr,finish.stage,finish.opponent,finish.result])+'.',
    ].filter(Boolean);
    chapters.push(`<div class="pt-entry"><b>${i+1} · ${esc(title)} · ${span(a)} · ${esc(a.tm)} ${i===count-1 && state==='ACTIVE'?'[ONGOING]':''}</b>
      <small> Age ${esc(a.age ?? '—')}–${esc(last.age ?? '—')}</small>
      <div>${line(a)} · ${signed(a.rts)} rTS · ${num(a.rate,3)} WS/48</div>
      ${changes?.length?`<p class="pt-change">${season(previous.yr)} → ${season(first.yr)} · ${esc(join(changes))} ${index.data}</p>`:''}
      <details><summary>${esc(story[0] || 'Season record')}</summary>
      <p>${esc(story.slice(1).join(' '))} ${index.data}</p></details>
      ${moment ? '<p>'+esc(moment.date+' · '+(moment.text || moment.description))+(index.cite(moment) || jump('ARCH','Transactions'))+'</p>' : ''}</div>`);
  }
  if (state!=='ACTIVE') {
    const legacy=[ref.facts.Ventures,ref.facts.Institutions].find(f=>f && ['Verified','Reference'].includes(evidenceStatus(f)));
    chapters.push(`<div class="pt-entry"><b>${count+1} · After the NBA</b><p>${esc(p.bio.hallOfFame || (ref.hof ? 'Hall of Fame class of '+ref.hof : 'Post-playing legacy and basketball footprint tracked in public records.'))} ${index.primary}
    ${legacy ? esc(legacy.text)+index.cite(legacy) : ''}</p></div>`);
  }
  const scoutAxes=[['Volume & gravity','pts','Scoring load','Points per game'],['Shot efficiency','ts','Shot economy','True shooting'],['Playmaking','ast','Pass creation','Assists per game'],['Defense','defense','Defensive impact','Defensive win shares'],['Motor & durability','minutes','Court time','Minutes played'],['Off-ball portability','rate','Lineup contribution','Win shares per 48']];
  return `<p class="pt-lead">${esc(ref.tagline || p.bio.description || p.name)} ${index.primary || index.wiki}</p>
    <p>${peak ? 'Peak scoring · '+num(peak.pts_pg)+' PPG in '+season(peak.yr)+' · '+signed(peak.rts)+' points vs league TS.' : line(regular.career)} ${index.data}</p>
    <p>${esc(p.bio.summary || p.history.milestones[0]?.text || '')} ${p.bio.summary?index.wiki:index.primary}</p>
    ${heading('Origins & entry')}<p>${esc(ref.origin || join([p.bio.highSchool,p.bio.college || stats.bio?.colleges,p.bio.draft]) || 'Career entry tracked in league archive')} ${index.data}</p>
    <small>${esc(p.bref?.preNBA?.join(' · '))}</small>
    ${heading('Career chapters') + '<small>Season changes follow the game and transaction records. Minutes shifts require at least 8 MPG and 20 games in both seasons.</small>'} ${chapters.join('')}
    ${heading('Scouting · peak scoring season')}<small>Percentiles are statistical proxies within the season. They cannot isolate off-ball play or defensive assignments.</small>
    ${scoutAxes.map(([label,k,tag,metric])=>{
      const val=ratio(peak?.cohort-peak?.[k+'_rank'],peak?.cohort-1,100);
      return `<div class="pt-axis"><span>${label}<small>${tag} · ${metric}</small></span><div>${fill(val)}</div><b>${num(val,0)}</b></div>`;
    }).join('')}
    ${retryBanner(p, 'impact_craft')}
    ${index.slots('Tactical and cultural impact', 'impact_craft')}`;
}

function signatures(p,regular,index) {
  const {stats}=p.terminal, {records}=stats;
  const game=g=>g ? join([g.pts+' PTS',g.date,'vs '+g.opponent]) : '—';
  const peak=k=>{const r=best(regular.rows,k);return r?num(r[k])+' · '+season(r.yr):'—';};
  const best3=best(stats.lines.filter(r=>r.scope==='Regular'),'threes');
  const signature=best3?.threes>=300 ? fact('Season threes',best3.threes,season(best3.yr)) : fact('Peak PPG',peak('pts_pg'));
  return `<div class="pt-grid">${signature}${fact('Scoring high',game(records.Regular.highs.pts))}
    ${fact('Best rTS%',peak('rts'))}${fact('Playoff high',game(records.Playoffs.highs.pts))}
    ${fact('Peak MPG',peak('mp_pg'))}${fact('Career points',num(regular.career.pts,0))}</div>
    ${retryBanner(p, 'impact_craft')}
    ${index.slots('Craft', 'impact_craft')}`;
}

function shareLabel(value, digits = 1) {
  if (!(value > 0)) return '—';
  const minimum = 10 ** -digits;
  return value < minimum ? '&lt;' + num(minimum, digits) + '%' : num(value, digits) + '%';
}

function cockpit(c, p, lens, refining) {
  const peer=tone(c.items.filter(m=>m.voice==='Peer')), press=tone(c.items.filter(m=>m.voice==='Press'));
  const self=tone(c.items.filter(m=>m.voice==='Self'));
  const jevCount = c.items.filter(m => m.jevScored).length;
  const saved = p.terminal.mentions;
  const added = p.terminal.updateSummary?.mode === 'tone' ? p.terminal.updateSummary.newArticles : null;
  const revised = p.terminal.updateSummary?.revisedArticles;
  const outcome = added == null ? '' : added || revised ? join([added ? `Added ${added}` : '',revised ? `Revised ${revised}` : '']) :
    p.terminal.updateSummary.searchUnavailable ? 'Web search unavailable · Try again' : 'No new stories';
  const summary = refining ? 'Searching for interviews, broadcasts, news and fan discussions…'
    : join([p.terminal.updateSummary?.focus, outcome, `${c.n} in ${lens}`, `${saved.length} saved`]);
  return `<div class="pt-line pt-refine"><span role="status">${esc(summary)}</span>
      <button type="button" data-action="refine-tone" title="Search all years for more coverage and keep every saved story" ${refining ? 'disabled' : ''}>${refining ? 'Refining…' : 'Refine'}</button></div>
    ${added!=null?latestChanges(p.terminal):''}
    <div class="pt-grid pt-three">${fact('Net tone',signed(c.net),c.delta == null ? '' : 'Δ '+signed(c.delta))}${fact('Polarization',num(c.split))}${c.attention == null
      ? fact('Feed mentions',c.share == null ? '—' : num(c.monitored,0),'Shared news feed')
      : fact('Attention',num(c.attention,0),'z '+signed(c.z))}</div>
    <p>${c.n ? `${c.classified} of ${c.n} classified${c.classified ? ' (' + toneWord(c.net) + ')' : ''}` : 'No dated stories in this window'}</p>
    <small>${c.share == null ? (p.terminal.monitoredCounts ? 'No shared feed coverage in this window.' : 'Update profile to measure shared feed coverage.')
      : `${c.monitored} shared feed ${c.monitored === 1 ? 'mention' : 'mentions'}${c.share > 0 ? ' · ' + shareLabel(c.share,2) + ' of player mentions in that feed' : ''}. Player searches are excluded.`}</small>
    <details><summary>How the scores work</summary>
      <p>Tone uses classified stories from all saved research. ${c.reviewed} were scored by Jev and ${c.classified-c.reviewed} by keyword. ${c.outlets} source ${c.outlets === 1 ? 'site' : 'sites'} contributed.</p>
      <p>Grouping repeated recordings, long quotes and identical openings gives an estimate of ${c.independent} distinct ${c.independent===1?'account':'accounts'}. All stories stay in the source split.</p>
      <p>Medium confidence needs 20 distinct accounts from 2 sites. High needs 100 from 5 sites, including 20 scored by Jev.</p>
      <p>Attention compares mentions in the shared feed with earlier windows of the same length. When there is too little history or no variation, the feed count appears instead.</p>
    </details>
    <div class="pt-bar">${c.mix.map((v,i)=>fill(v,chartColors[i])).join('')}</div>
    <div class="pt-grid">${axes.map((a,i)=>`<div style="color:${chartColors[i]}">${a} ${shareLabel(c.mix[i])}</div>`).join('')}</div>
    ${heading('Source split · share / net')}
    ${tiers.map((t,i)=>{
      const items = c.items.filter(m => m.tier === t);
      const count = saved.filter(m => m.tier === t).length;
      const label = t + ' · ' + ['Press & wire','Peer & coach','Broadcast & longform','Public discussion'][i];
      const name = count ? `<button type="button" class="pt-slot" data-filter-tier="${t}"
        title="Show ${items.length ? 'matching' : 'all saved'} stories">${label}</button> <small>· ${count} saved</small>` : label;
      const score = items.length ? `<b>${shareLabel(ratio(items.length, c.n, 100))} / ${signed(tone(items).net)}</b>`
        : `<small>${count ? 'Outside ' + esc(lens) : refining ? 'Searching…' : 'No dated matches yet'}</small>`;
      return `<div class="pt-line"><span>${name}</span>${score}</div>`;
    }).join('')}
    <p>Self ${signed(self.net)} · Press/public ${signed(press.net)} · Peer ${signed(peer.net)}</p>
    <small>${peer.net!=null && press.net!=null?'Peer coverage differs by '+signed(peer.net-press.net)+' points.':'Voice split reflects currently indexed coverage.'} ${jevCount ? `Jev classified ${jevCount} ${jevCount === 1 ? 'story' : 'stories'}.` : 'Neutral wire notices stay unclassified.'}</small>
    ${assessments(c,lens)}`;
}

const sorts=['Impact','Recent','Polarizing','Amplification'];
function wire(c,s,index) {
  const filters={period:periods,tier:tiers,trigger:triggers,axis:axes};
  let items=c.items.filter(m=>Object.keys(filters).every(k=>s[k]==='All' || s[k]===m[k]));
  if (s.entity) items = items.filter(m => (m.entities || []).includes(s.entity));
  const score=m=>[m.impact,m.at,Math.abs(m.net || 0),m.pickups][sorts.indexOf(s.sort)];
  items.sort((a,b)=>score(b)-score(a));
  const entityPill = s.entity
    ? `<div class="pt-filter-pill">Filtered to co-mentions with <b>${esc(s.entity)}</b> (${items.length}) <button type="button" data-clear-entity>Show all</button></div>`
    : '';
  return `<div class="pt-controls">${Object.entries(filters).map(([k,opts],i)=>select(['Period','Tier','Trigger','Tone'][i],k,['All',...opts],s[k])).join('')}${select('Sort','sort',sorts,s.sort)}</div>
    ${entityPill}
    <div class="pt-feed">${items.map(m=>{
      const cluster=c.clusters.find(g=>g.trigger===m.trigger);
      const transcript = index.transcripts.get(m.transcriptUrl);
      const summary = (m.summary || '').replace(/(?:&nbsp;)+/gi, ' ').trim();
      const duplicate = !transcript && (summary === m.title || summary.startsWith(m.title) && summary.endsWith(' ' + m.source));
      return `<article data-target="${m.id}"><small>${esc(join([m.id,m.date,m.period,m.tier,m.source,m.trigger]))} · Impact ${m.impact}</small>
        <b>${link(m.url,m.title)} ${index.cite(m)}</b>
        ${summary && !duplicate ? `<p>${transcript ? link(transcript.url, transcript.title.split(' · ').slice(0,2).join(' · ')) + ' ' : ''}${esc(summary)}</p>` : ''}
        <div>${signed(m.net)} · ${m.axis} · ${m.pickups} pickups ${cluster ? jump(c.clusters.indexOf(cluster)<5?cluster.id:'TREND',cluster.id) : ''} ${m.entities.map(e=>jump(c.entities.slice(0,8).some(x=>x.name===e)?'peer-'+e:'NET',e)).join(' ')}</div></article>`;
    }).join('') || '<p>No matched stories in this window. Try widening the time lens to 5Y or Full lifecycle.</p>'}</div>`;
}

function behavior(p) {
  const rows=behaviorRecord(p.terminal.ref.facts,p.name);
  const notes=['Tension','Behavior','Rituals','Friction'].flatMap(k=>sections[k]).flatMap(slot=>{
    const note=p.terminal.ref.facts[slot];
    const status=evidenceStatus(note);
    if (!note?.text || note.offlineFallback || (status==='Verified' && slot!=='Public contrast')) return [];
    const excluded=['Unsupported','Contradicted'].includes(status);
    return [`<p><b>${esc(slot.split(' · ')[0])}</b> · ${esc(status)} · ${excluded?'Excluded after source review.':esc(note.text)}
      ${link(note.url,note.title || 'Source')}</p>`];
  });
  return heading('On the record · career')+
    (rows.length ? '<small>Dates refer to the source. Open an account to check the passage.</small>'+
      rows.map(r=>`<div class="pt-account">
        <small>${esc(join([r.date,r.kind]))}</small><b>${esc(r.by)}</b>
        <p>${esc(r.verbatim?'“'+r.text+'”':r.text)}</p>
        <details><summary>Checked passage</summary><p>${esc(r.passage)}</p>${link(r.url,r.title || 'Read source')}</details>
      </div>`).join('') :
      '<p>There are no checked accounts yet. Research next gap can look for interviews and reports.</p>')+
    (notes.length ? `<details><summary>Additional notes and source checks (${notes.length})</summary>${notes.join('')}</details>`:'');
}

function assessments(c,lens) {
  if (!c.aspects.length) return '';
  return heading('Views by topic · '+lens)+
    '<small>Jev classifies individual statements about the player. Repeated accounts count once per topic.</small>'+
    c.aspects.map(({aspect,entries,positions})=>{
      const counts=positions.map(pos=>pos+' '+entries.filter(m=>m.assessment.position===pos).length);
      const split=positions.includes('Praise') && positions.includes('Criticism');
      return `<details class="pt-aspect"><summary><b>${esc(aspect)}</b> · ${esc(counts.join(' · '))}${split?' · Differing views':''}</summary>
        ${entries.map(m=>`<div class="pt-account"><small>${esc(join([m.date,m.assessment.voice==='Unclear'?'Speaker unclear':m.assessment.voice]))}</small>
          <b>${esc(m.assessment.position)}</b> · ${link(m.url,m.source || m.title)}
          <p>${esc(m.assessment.passage)}</p></div>`).join('')}</details>`;
    }).join('');
}

function coverage(items) {
  const periods=coverageTimeline(items);
  if (!periods.length) return '';
  const first=periods[0],last=periods.at(-1);
  const comparison=periods.length>1 && finite(first.net) && finite(last.net)
    ? `Coverage tone went from ${signed(first.net)} in ${first.date} to ${signed(last.net)} in ${last.date}.` : '';
  const sample=periods.length>1 ? [first,last] : [first];
  return `${comparison ? '<p>'+esc(comparison)+'</p>' : ''}
    ${sample.map(g=>`<div class="pt-account"><small>${esc(g.date)} · ${g.reports.length} ${g.reports.length===1?'story':'stories'}</small>
      ${link(g.source.url,g.source.title)}</div>`).join('')}
    ${items.length>sample.length ? `<details><summary>Coverage history (${items.length})</summary>
      ${periods.flatMap(g=>g.reports).map(r=>`<p>${esc(join([r.date,r.source]))} · ${link(r.url,r.title)} ${jump(r.id,r.id)}</p>`).join('')}</details>` : ''}`;
}

function trends(c, p, lens) {
  const summaries = lens==='Full lifecycle' ? p.terminal.clusterStories : null;
  return heading('How coverage changed · '+lens)+
    (c.clusters.map(g=>{
      const story=summaries?.[g.trigger];
      const delta=g.velocity==null ? '' : 'Δ '+signed(g.velocity)+' stories';
      return `<article data-target="${esc(g.id)}">
        <small>${esc(join([g.id,g.state.toUpperCase(),delta]))}</small> <b>${esc(g.trigger)}</b>
        <p>${esc(join([shareLabel(g.share),g.net==null?'Unclassified':'Tone '+signed(g.net),g.dominant]))}</p>
        ${story ? `<details><summary>Saved career context</summary><p>${esc(story)}</p></details>`:''}
        ${coverage(g.evidence)}</article>`;
    }).join('') || '<p>No dated coverage in this window. Try Full lifecycle.</p>');
}

function connections(pairs,index) {
  if (!pairs.length) return '';
  return heading('Shared game history · career')+
    `<small>Frequent teammates and opponents in the regular season and playoffs. Open a name for season records. ${index.data}</small>
    <div class="pt-comentions-grid">${pairs.map(({name,events})=>
      `<details class="pt-games"><summary><b>${esc(name)}</b> · ${events.map(e=>e.role+' ('+e.games+')').join(' · ')}</summary>
        ${events.map(e=>`<p><b>${e.role}</b> · ${esc(join([e.first_yr && span({yr:e.first_yr,end:e.last_yr}),
          finite(e.playoff_games) && e.playoff_games+' playoff games', finite(e.wins) && e.wins+' wins'].filter(Boolean)))}</p>
          ${(e.seasons||[]).map(s=>`<div class="pt-line"><span>${season(s.yr)}</span><span>${s.games} G · ${s.wins} W · ${s.playoffs} playoffs</span></div>`).join('')}`).join('')}
      </details>`).join('')}</div>`;
}

const peerHints={
  Overall:'Eight career measures, including production, efficiency and age.',
  Role:'Points, rebounds and assists per 75 possessions. These numbers describe production. They cannot identify assignments.',
  'Relative shooting':'True shooting relative to the league in each season, weighted by minutes.',
  'Career timing':'Age weighted by minutes and age in the highest-minute season.',
};

function peerDetailPanel(p, peer, ideaBtn, mode) {
  if (!peer) {
    return `<div class="pt-peer-hint">Click any statistical peer on the left to see what they have in common with <b>${esc(p.name)}</b>, where they differ, and side-by-side numbers.</div>`;
  }
  const c = peer.career || {};
  const t = p.terminal.stats?.targetCareer || {};
  const story = p.terminal.peerStories?.[peer.player] || {};
  const sharedList = (peer.sharedTop || [peer.shared]).map(k => DIM_LABELS[k] || k);
  const diffList = (peer.differentTop || [peer.different]).map(k => DIM_LABELS[k] || k);
  const h2h = peer.h2h;
  const h2hText = h2h?.games
    ? `Played ${h2h.games} head-to-head ${h2h.games === 1 ? 'game' : 'games'}: ${p.name} went ${h2h.wins}–${h2h.losses} (${h2h.playerPpg} PPG vs ${h2h.peerPpg} PPG).`
    : 'No head-to-head games found in the available records.';
  const bioBits = join([
    `${peer.debut - 1}–${peer.finale}`,
    c.teams?.length ? c.teams.join(' / ') : '',
    c.position,
    formatInches(c.heightInches),
    c.weightLbs ? `${c.weightLbs} lb` : '',
    c.mvps ? `${c.mvps}× MVP` : '',
    c.allStars ? `${c.allStars}× All-Star` : '',
    c.allNba ? `${c.allNba}× All-NBA` : '',
    c.isHof ? 'Hall of Fame' : '',
  ]);
  const measures={
    Role:`${num(t.pts75)} vs ${num(c.pts75)} points, ${num(t.ast75)} vs ${num(c.ast75)} assists and ${num(t.trb75)} vs ${num(c.trb75)} rebounds per 75 possessions.`,
    'Relative shooting':`${signed(t.rts)} vs ${signed(c.rts)} percentage points above or below league true shooting.`,
    'Career timing':`Most minutes at age ${num(t.peakAge,0)} vs ${num(c.peakAge,0)}. Minutes-weighted average age of ${num(t.ageCenter)} vs ${num(c.ageCenter)}.`,
  };
  const statRows = [
    ['Career PPG', num(t.ppg), num(c.ppg), null],
    ['Career RPG',num(t.rpg),num(c.rpg),null],
    ['Career APG',num(t.apg),num(c.apg),null],
    ['REB / 75 poss',num(t.trb75),num(c.trb75),peer.dims?.boards],
    ['AST / 75 poss',num(t.ast75),num(c.ast75),peer.dims?.creation],
    ['PTS / 75 poss', num(t.pts75), num(c.pts75), peer.dims?.scoring],
    ['Relative TS%', signed(t.rts), signed(c.rts), peer.dims?.efficiency],
    ['Career PER', num(t.per), num(c.per), peer.dims?.rating],
    ['WS / 48', num(t.ws48, 3), num(c.ws48, 3), peer.dims?.rate],
    ['Career WS', num(t.ws), num(c.ws), null],
    ['Games played', num(t.games, 0), num(c.games, 0), null],
    ['Age by minutes',num(t.ageCenter),num(c.ageCenter),peer.dims?.age_center],
    ['Most minutes · age', num(t.peakAge, 0), num(c.peakAge, 0), peer.dims?.peak_age],
  ];
  const closeness = d => {
    if (!Number.isFinite(d)) return '—';
    const pct = Math.max(0, Math.min(100, Math.round(100 / (1 + d))));
    return `<div class="pt-closeness" title="Match closeness ${pct}%"><i style="width:${pct}%"></i></div>`;
  };
  const ideaText = [
    `${p.name} vs ${peer.player} (${num(peer.match)}% · ${mode})`,
    measures[mode],
    story.inCommon || `Shared strengths: ${sharedList.join(', ')}`,
    story.differences || `Key differences: ${diffList.join(', ')}`,
    `${p.name}: ${num(t.ppg)}/${num(t.rpg)}/${num(t.apg)} (${num(t.pts75)} PTS/75, ${signed(t.rts)} rTS, ${num(t.per)} PER)`,
    `${peer.player}: ${num(c.ppg)}/${num(c.rpg)}/${num(c.apg)} (${num(c.pts75)} PTS/75, ${signed(c.rts)} rTS, ${num(c.per)} PER)`,
    h2hText,
  ].filter(Boolean).join('\n');

  return `<div class="pt-peer-card" role="region" aria-label="Peer comparison with ${esc(peer.player)}">
    <div class="pt-peer-head">
      <div>
        <h5>${esc(peer.player)} <span class="pt-match-pill">${num(peer.match)}% · ${esc(mode)}</span></h5>
        <small>${esc(bioBits)}</small>
      </div>
      <div class="pt-peer-actions">
        <button type="button" class="main" data-open-peer="${esc(peer.player)}" data-open-peer-id="${esc(peer.pid ?? '')}">Open full profile</button>
        <a class="btn" href="#vault/compare">Compare tab</a>
        ${ideaBtn(`${p.name} vs ${peer.player} (${num(peer.match)}% · ${mode})`, ideaText, 'talk', 'Save as idea', mode === 'Role' && p.personId && peer.pid ? [+p.personId, +peer.pid] : undefined)}
      </div>
    </div>
    ${measures[mode] ? `<p class="pt-change"><b>${esc(mode)}</b> · ${esc(measures[mode])} Overall match ${num(peer.similarity)}%.</p>`:''}
    ${story.whoIsPeer ? `<p class="pt-peer-bio">${esc(story.whoIsPeer)}</p>` : ''}
    <div class="pt-peer-insights">
      <div>
        <b>What they have in common</b>
        <p>${esc(story.inCommon || `Closest statistical overlap in ${sharedList.join(', ')}.`)}</p>
        <div class="pt-chips">${sharedList.map(x => `<span class="pt-chip pt-chip-same">${esc(x)}</span>`).join('')}</div>
      </div>
      <div>
        <b>Where they differ</b>
        <p>${esc(story.differences || `Largest gaps show up in ${diffList.join(', ')}.`)}</p>
        <div class="pt-chips">${diffList.map(x => `<span class="pt-chip pt-chip-diff">${esc(x)}</span>`).join('')}</div>
      </div>
    </div>
    <p class="pt-peer-h2h"><b>Head-to-head</b> · ${esc(h2hText)}</p>
    <div class="pt-peer-table-wrap">
      <table class="pt-peer-table">
        <thead><tr><th>Metric</th><th>${esc(p.name)}</th><th>${esc(peer.player)}</th><th>Match</th></tr></thead>
        <tbody>${statRows.map(([lbl, va, vb, dist]) => `<tr><th>${esc(lbl)}</th><td>${esc(va)}</td><td>${esc(vb)}</td><td>${closeness(dist)}</td></tr>`).join('')}</tbody>
      </table>
    </div>
  </div>`;
}

function network(p, c, index, s, ideaBtn) {
  const stats = p.terminal.stats;
  const pairs=gameRelationships(stats);
  const comps = rankPeers(stats.comps || [],s.peerMode);
  const selectedPeer = comps.find(r => r.player === s.selectedPeer) || null;
  const stories = s.lens==='Full lifecycle' ? p.terminal.comentionStories || {} : {};

  const peersHtml = comps.map(r => {
    const active = selectedPeer?.player === r.player;
    const teams = (r.career?.teams || []).slice(0, 3).join('/');
    return `<button type="button" class="pt-peer-btn${active ? ' is-selected' : ''}" data-select-peer="${esc(r.player)}" aria-pressed="${active}">
      <span class="pt-peer-row-top"><b>${esc(r.player)}</b> <span class="pt-match-pill">${num(r.match)}%</span></span>
      <small>${r.debut - 1}–${r.finale}${teams ? ' · ' + esc(teams) : ''} · Shared ${esc(DIM_LABELS[r.shared] || r.shared)} · Differs ${esc(DIM_LABELS[r.different] || r.different)}</small>
    </button>`;
  }).join('') || '<p>No comparable career stat lines found.</p>';

  const comentionsHtml = c.entities.slice(0, 8).map(e => {
    const st = stories[e.name];
    const matches=e.kind==='player' ? pairs.filter(r=>r.name===e.name) : [];
    const pair=matches.length===1 && matches[0];
    const relLabel=pair ? pair.events.map(r=>r.role).join(' / ')+' · career' : 'Shared coverage';
    const kindLabel = e.kind === 'player' ? 'Player' : e.kind === 'team' ? 'Team' : 'Subject';
    const dateSpan = e.firstDate && e.lastDate && e.firstDate !== e.lastDate
      ? `${e.firstDate} – ${e.lastDate}` : (e.lastDate || '');
    const toneDesc = `${signed(e.net)} (${toneWord(e.net)})`;
    return `<article class="pt-comention-card" data-target="peer-${esc(e.name)}">
      <div class="pt-comention-head">
        <div class="pt-comention-title">
          <b>${esc(e.name)}</b>
          <span class="pt-tag pt-tag-${esc(e.kind)}">${esc(kindLabel)}</span>
          <span class="pt-tag pt-tag-rel">${esc(relLabel)}</span>
        </div>
        <button type="button" class="plain" data-filter-entity="${esc(e.name)}">Filter ${e.count} ${e.count === 1 ? 'story' : 'stories'}</button>
      </div>
      <div class="pt-comention-metrics">
        <span><b>${e.count} of ${e.total}</b> stories (${num(e.share)}%)</span>
        <span>Tone <b>${esc(toneDesc)}</b></span>
        ${dateSpan ? `<span>${esc(dateSpan)}</span>` : ''}
      </div>
      <div class="pt-tilt">${fill(Math.abs(e.net || 0)/2, (e.net || 0)<0?'#bd461b':'#279445').replace('width:', 'margin-left:'+(50+Math.min(e.net || 0,0)/2)+'%;width:')}</div>
      ${pair ? `<p>Career record · ${pair.events.map(r=>r.games+' games '+(r.role==='Opponent'?'against each other':'together')).join(' · ')} ${index.data}</p>`:''}
      ${coverage(e.history)}
      ${st?.story ? `<details><summary>Saved career context</summary><p>${esc(st.story)}</p></details>`:''}
    </article>`;
  }).join('') || '<p>No co-mentioned players or teams in this time window. Switch the time lens to 5Y or Full lifecycle to view career-wide storylines.</p>';

  return `
    ${retryBanner(p, 'peers_enrichment')}
    <div class="pt-net-top">
      <div class="pt-peers-col">
        ${heading('Career comparisons')}
        ${buttons('Compare by','peerMode',peerModes,s.peerMode)}
        <small>${esc(peerHints[s.peerMode])} Ranked within the saved pool of ${stats.comps?.length || 0} players. Scores measure closeness.</small>
        <div class="pt-peers-list">${peersHtml}</div>
      </div>
      <div class="pt-lineage-col">
        ${retryBanner(p, 'narrative_comentions')}
        ${index.slots('Lineage', 'narrative_comentions')}
      </div>
    </div>
    <div class="pt-peer-detail-slot">${peerDetailPanel(p, selectedPeer, ideaBtn, s.peerMode)}</div>
    ${connections(pairs,index)}
    <div class="pt-comentions-block">
      ${heading('Co-mentions · '+s.lens)}
      <small>Tone describes coverage of ${esc(p.name)}. Appearing in the same story does not establish a personal relationship.</small>
      <div class="pt-comentions-grid">${comentionsHtml}</div>
    </div>`;
}

function archive(p,index) {
  const {stats,ref,state,status,warehouse,pipeline}=p.terminal, a=awards(p);
  const teams=ledgerRows(stats.lines,'Combined','Franchises').rows;
  const records=ledgerRows(stats.lines,'Regular','Franchises').rows;
  const total=teams.reduce((n,r)=>n+r.seasons,0);
  const votes=stats.votes, top=best(votes,'share');
  const finish=votes.slice().sort((a,b)=>a.place-b.place)[0];
  const wins=stats.series.filter(s=>s.result?.startsWith('W')).length;
  const record=stats.series.length && stats.series.every(s=>s.result) ? wins+'–'+(stats.series.length-wins) : stats.series.length+' series logged';
  const hofLine = ref.hof ? 'INDUCTED ('+ref.hof+')' : p.bio.hallOfFame || (stats.bio?.is_hall_of_fame?'INDUCTED':state==='ACTIVE'?'Active — not yet eligible':'Not inducted');
  const pipelineNote = pipeline
    ? `Profile engine · ${pipeline.mode === 'jev+deepseek'
      ? `Chained Jev on OpenRouter (${pipeline.jevStages?.length || 0} stages, ${pipeline.jevCalls || 0} calls, ${pipeline.mentionsClassified || 0} stories scored, ${pipeline.verifiedSlots || 0} entries checked) + OpenCode Go ${pipeline.llmModel || 'deepseek-v4.1-flash'} (${pipeline.llmReasoning || 'high'} reasoning)`
      : 'Local offline archive mode (click Update profile when online to expand with Jev + DeepSeek)'}.`
    : '';
  return `<div class="pt-bar">${teams.map((t,i)=>fill(100*t.seasons/total,chartColors[i%6])).join('')}</div>
    <div class="pt-controls">${teams.map((t,i)=>{
      const codes=t.tm.split('/');
      const reg=records.find(r=>codes.includes(r.tm.split('/')[0]));
      const series=stats.series.filter(s=>codes.includes(s.team));
      const finals=series.filter(s=>/^(FIN|NBA Finals)$/i.test(s.stage));
      const peak=finals.some(s=>s.result?.startsWith('W'))?'Champion':finals.length?'Finals':
        series.find(s=>/CF$|Conf. Finals/i.test(s.stage))?.stage || series.at(-1)?.stage;
      return `<span style="color:${chartColors[i%6]}">${esc(t.tm)} · ${span(t)} · ${t.seasons} seasons · ${t.g} G
        · Team ${num(reg?.w,0)}–${num(reg?.l,0)} · ${esc(peak || 'No series')}</span>`;
    }).join('')}</div>
    ${heading('Transactions')}<div class="pt-feed">${(stats.moves || []).map(m=>`<p><b>${esc(m.date)} · ${esc(m.kind)}</b> ${esc(m.description)}</p>`).join('') || esc(p.bio.draft || 'No indexed moves.')}</div>
    ${heading('Honors & voting')}<div class="pt-grid pt-three">
    ${fact('Titles / Finals / Series',join([a.rings ?? '—',a.finals.length || '—',record]))}
    ${fact('All-NBA · First team',join([a.selections,a.first]),p.allStars+' All-Star selections')}
    ${fact('MVP · Wins / Top 3 / Top 5',[votes.filter(v=>v.winner).length,votes.filter(v=>v.place<=3).length,votes.filter(v=>v.place<=5).length].join(' / '),top?'Best finish #'+finish.place+' ('+finish.yr+') · Peak share '+num(top.share,3):'')}
    </div><p>${esc(join([hofLine,...p.bio.accolades]))}</p>
    <details><summary>Series and MVP ballots</summary>${stats.series.map(s=>`<p>${esc(join([s.yr,s.team,'vs '+s.opponent,s.stage,s.result || s.games+' appearances']))}</p>`).join('')}
    ${votes.map(v=>`<p>${v.yr} · #${v.place} · ${num(v.share,3)} share</p>`).join('')}</details>
    ${p.terminal.earlier?.length ? `<details><summary>Earlier findings (${p.terminal.earlier.length})</summary>
      <p>Previous versions of profile notes. See the sections above for the latest interpretation.</p>
      ${p.terminal.earlier.map(({label,value}) => `<p><b>${esc(label)}</b> · ${esc(typeof value === 'string' ? value :
        join([value.text,value.detail,value.evidence,value.headline,value.story,value.whoIsPeer,value.inCommon,value.differences]))}
        ${value.url ? link(value.url,value.title || 'Source') : ''}</p>`).join('')}</details>` : ''}
    ${heading('Source vault')}<p>${esc(join(status))} · ${esc(p.sourcesConsulted.filter(s=>s.hits).map(s=>s.name).join(' · '))}</p>
    ${pipelineNote ? `<p class="pt-pipeline-note">${esc(pipelineNote)}</p>` : ''}
    <p>${warehouse?'NBA Warehouse · '+esc(stats.through)+' · season totals, team and game logs, award votes and transactions.':'Warehouse unavailable. Coverage limited to accessible sources.'}
    Pace v1 · minutes × team pace / 48. Missing team pace uses possession estimates from attempts, offensive rebounds and turnovers, then league pace. Shooting compares with the same regular season when available. Rates weight league shooting by attempts and PER by minutes.
    PPG ranks require 400 games or 10,000 points. All-time ranks and comparisons use the regular-season archive only.
    Overall similarity uses per-75 scoring, rebounds and assists, relative TS, WS/48, PER, age by minutes and age at peak minutes. Other views use the selected measures only. Each score is 100 divided by one plus the root mean square of scaled differences.</p>
    <div class="pt-grid">${categories.map(cat=>`<div>${heading(cat)}${index.sources.map((s,i)=>s.category===cat?`<p data-target="source-${i}">[${i+1}] ${link(s.url,s.title)} · ${esc(s.date || s.source || '')}${s.ocr?' · Newspaper scan':s.archiveLead?' · Catalog lead':''}</p>`:'').join('') || '<small>No indexed items in this category</small>'}</div>`).join('')}</div>
    <details><summary>News, history and attention sources</summary>
    ${[...p.news.local,...p.news.web,...p.trends.videos,...p.trends.searches,...p.history.milestones].map(m=>`<p>${esc(join([m.date,m.source,m.market,m.traffic]))} ${link(m.url,m.title || m.term || m.text)}</p>`).join('')}
    ${p.trends.playerWikipedia ? esc(num(p.trends.playerWikipedia.views,0)+' Wikipedia views on '+p.trends.playerWikipedia.date) : ''}
    ${p.trends.social.map(m=>`<p>${esc(m.site)} · ${esc(m.accounts)} accounts</p>`).join('')}</details>
    <details><summary>Scoring games and source checks</summary>
    ${[...p.regularHighs,...p.playoffHighs].map(g=>`<p>${esc(join([g.date,g.team,'vs '+g.opponent,g.pts+' PTS',g.reb+' REB',g.ast+' AST']))} ${link(g.brefUrl,'Box score')} ${g.brefUrl?`<button data-bref="${esc(g.brefUrl)}">Verify</button>`:''}</p>`).join('')}
    <div id="bref-out"></div></details>`;
}

const storyPath='player/profile/stories';
function storyRow(card) {
  const {id,kind,title,evidence,question,counter,saved,similar}=card;
  return `<details class="pt-pitch">
    <summary><b>${esc(kind)}</b> · ${esc(title)}${saved?' · Saved':similar?' · Similar idea found':''}</summary>
    ${evidence.map(e=>`<div class="pt-account">
      <small>${link(e.url,e.title)}${e.date?' · '+esc(e.date):''}</small>
      ${e.claim && e.claim!==e.excerpt?`<b>${esc(e.claim)}</b>`:''}
      <p>${card.ocr?'Unverified OCR · ':''}${esc(e.excerpt)}</p></div>`).join('')}
    <p><b>Check</b> · ${esc(counter)}</p>
    <p><b>Follow up</b> · ${esc(question)}</p>
    ${!saved && similar?`<p class="pt-change">Similar work · ${esc(similar.title)} (${esc(similar.status)})</p>`:''}
    <span role="status">${saved?'Saved to Ideas · '+esc(saved):`<button data-story="${esc(id)}" type="button">${card.ocr?'Save research lead':card.slot?'Save finding as idea':'Save as idea'}</button>`}</span>
  </details>`;
}

async function showStories(panel,profileKey) {
  if (!profileKey) return;
  const cards=await act(null,()=>api(storyPath+'?'+new URLSearchParams({key:profileKey})));
  if (!panel.isConnected) return;
  panel.hidden=false;
  if (!cards) {
    panel.innerHTML='<button type="button" data-action="retry-stories">Retry story ideas</button>';
    return;
  }
  const group=(label,rows)=>rows.length ? `<details class="pt-story-group"><summary>${esc(label)} (${rows.length})</summary>${rows.map(storyRow).join('')}</details>` : '';
  const pitches=cards.filter(c=>!c.ocr && !c.slot);
  const findings=cards.filter(c=>c.slot);
  if (!pitches.length && findings.length) pitches.push(findings.shift());
  panel.innerHTML=`<h3>Story ideas <small>Full career</small></h3><div class="pt-body">
    ${pitches.map(storyRow).join('')}
    ${group('Verified findings',findings)}
    ${group('Newspaper scans',cards.filter(c=>c.ocr))}
    ${cards.length?'':'Use Update profile to look for records and reporting.'}
  </div>`;
}

export function mountTerminal(out, initialProfile, ideaBtn, hooks = {}) {
  let p = initialProfile;
  const s = {
    lens: 'Full lifecycle', span: 'Full lifecycle', metric: 'WS/48',
    tab: 'Per game', view: 'Seasons', scope: 'Regular', highs: 'Regular',
    period: 'All', tier: 'All', trigger: 'All', axis: 'All', sort: sorts[0],
    entity: '', selectedPeer: '', peerMode:'Overall',
  };
  // Default to 30D if active player has rich 30-day mentions, otherwise Full lifecycle so historical players immediately show their story!
  const init30 = pulse(p.terminal, '30D');
  if (lenses.includes(hooks.lens)) s.lens = hooks.lens;
  else if (p.terminal.state === 'ACTIVE' && init30.n >= 5) s.lens = '30D';
  if (s.lens === 'Career') s.span = 'Career';
  let refining = false, research, researchTimer;

  function renderShell() {
    const t = p.terminal, regular = ledgerRows(t.stats.lines, 'Regular', 'Seasons');
    const game = p.regularHighs[0];
    const idea = ideaBtn(game ? p.name + ' · ' + game.pts + '-point high' : p.name + ' career spotlight',
      [line(regular.career), game && join([game.date, game.team, 'vs ' + game.opponent, game.pts + ' PTS']), game?.brefUrl || p.bio.brefUrl || p.bio.wikipediaUrl].filter(Boolean).join('\n'), t.state === 'ACTIVE' ? 'spotlight' : 'retired', 'Save career summary');
    out.innerHTML = `<div class="pt">
      ${updateBanner(p)}
      ${identity(p)}
      <div class="pt-investigation" data-investigation hidden></div>
      <div class="pt-sticky"><div class="pt-top"><b>${esc(p.name)}</b><div data-lens></div><span data-confidence aria-live="polite"></span>${idea}</div>
      <details class="pt-advanced"><summary>Career metrics and tone</summary><div class="pt-kpi"></div></details>
      <nav class="pt-nav" aria-label="Player profile sections">${modules.map(([key, title], i) => `<button data-jump="${key}" title="${esc(title)}">${navNames[i]}</button>`).join('')}</nav></div>
      <section data-stories hidden></section>
      <div class="pt-pair">${section(1)}<div>${section(2)}${section(3)}</div></div>
      <div class="pt-pair pt-human">${section(4)}${section(5)}</div>
      ${section(6)}${section(7)}<div class="pt-pair">${section(8)}${section(9)}</div>${section(10)}${section(11)}
    </div>`;
  }

  renderShell();
  let root = out.firstElementChild;
  const el = sel => root.querySelector(sel);
  const part = k => el('[data-part="' + k + '"] .pt-body');
  let index, current;

  function draw(key) {
    const t = p.terminal, regular = ledgerRows(t.stats.lines, 'Regular', 'Seasons');
    if (!key) {
      index = evidenceIndex(p);
      part('BIO').innerHTML = biography(p, regular, index);
      part('SIG').innerHTML = signatures(p, regular, index);
      part('CHAR').innerHTML = retryBanner(p,'persona') + behavior(p) + index.slots('Beyond basketball','persona');
      part('VOX').innerHTML = retryBanner(p, 'voice_history') + ['Voice', 'In their words', 'Witnesses', 'Myth audit'].map(n => index.slots(n, 'voice_history')).join('');
      if (!part('ARCH').firstChild) part('ARCH').innerHTML = archive(p, index);
      else {
        const old = part('ARCH').querySelector('details:last-child');
        part('ARCH').innerHTML = archive(p, index);
        if (old) part('ARCH').querySelector('details:last-child').replaceWith(old);
      }
    }
    if (!key || key === 'lens' || key === 'peer' || key === 'peerMode') {
      current = pulse(t, s.lens);
      if (!key || key === 'lens') {
        el('[data-lens]').innerHTML = buttons('Time lens', 'lens', lenses, s.lens);
        el('[data-confidence]').textContent = join([current.classified ? current.confidence+' tone confidence' : 'Tone unclassified', current.classified+' scored', current.comparison]);
        el('.pt-kpi').innerHTML = ticker(p, regular, current);
        part('TONE').innerHTML = cockpit(current, p, s.lens, refining);
        part('TREND').innerHTML = trends(current, p, s.lens);
      }
      part('NET').innerHTML = network(p, current, index, s, ideaBtn);
      hooks.onRedraw?.(part('NET'));
    }
    if (!key || ['metric', 'span', 'lens'].includes(key)) {
      const chart = timeline(p, current, s);
      part('GP').innerHTML = chart.html;
      chart.wire(part('GP'));
    }
    if (!key || ['scope', 'view', 'tab', 'highs'].includes(key)) part('PERF').innerHTML = ledger(t.stats, s);
    if (!key || ['lens', 'sort', 'axis', 'period', 'tier', 'trigger', 'entity'].includes(key)) part('WIRE').innerHTML = wire(current, s, index);
    if (!key) hooks.onRedraw?.(root);
  }

  function change(target) {
    const key = target.dataset.choice;
    if (!key) return;
    s[key] = target.value;
    if (key==='peerMode') s.selectedPeer='';
    if (key === 'lens') s.span = s.lens === 'Career' ? 'Career' : 'Full lifecycle';
    draw(key);
    const options = [...root.querySelectorAll('[data-choice="' + key + '"]')];
    options.find(o => o.value === s[key])?.focus({ preventScroll: true });
  }

  async function retryOne(sectionKey, btn) {
    const res = await act(btn, () => api('player/profile/retry', {
      profileKey: p.terminal.persistence?.profileKey,
      personId: p.personId,
      name: p.name,
      section: sectionKey,
    }));
    if (root.isConnected && res?.profile) {
      p = res.profile;
      renderShell();
      root = out.firstElementChild;
      bindEvents();
      draw();
      toast(res.ok ? `Populated ${SECTION_FRIENDLY[sectionKey] || sectionKey}` : `${SECTION_FRIENDLY[sectionKey] || sectionKey} still timed out — try again`, !res.ok);
    }
  }

  function showResearch() {
    if (!research) return;
    const panel = el('[data-investigation]');
    const busy = research.status === 'running', paused = research.status === 'paused';
    const count = research.added;
    const focus = research.status==='done' ? research.next : research.objective;
    const fact = research.verified && p.terminal.investigation?.id===research.id && p.terminal.ref.facts[research.slot];
    const finding = fact && evidenceStatus(fact)==='Verified' ? `<a href="${href(fact.url)}" target="_blank" rel="noopener noreferrer">${esc(fact.text)}</a>` : '';
    panel.hidden = false;
    panel.innerHTML = `<button type="button" data-action="investigate" ${busy || !focus ? 'disabled' : ''}
      title="Investigate one open question in the background. Up to 3 searches, 2 page reads, 4 Jev checks and one writing request.">${busy?'Searching…':paused?'Resume research':'Research next gap'}</button>
      <div role="status"><b>${esc(focus || 'No outstanding questions')}</b>
      <div>${count ? count+' new '+(count===1?'lead':'leads')+' · ' : ''}${esc(paused?'Research paused. You can resume from the last saved step.':research.message || 'Runs in the background. You can keep reading.')} ${finding}</div></div>
      ${busy ? `<progress aria-label="Research progress" value="${research.step}" max="${research.total}"></progress>` : ''}`;
  }

  async function followResearch(start = false) {
    const profileKey = p.terminal.persistence?.profileKey;
    if (!profileKey || !root.isConnected) return;
    clearTimeout(researchTimer);
    const path = 'player/profile/investigate';
    const button = el('[data-action="investigate"]');
    const result = await act(start ? button : null, () => start
      ? api(path,{profileKey}) : api(path+'?'+new URLSearchParams({key:profileKey})));
    if (!root.isConnected) return;
    if (!result) {
      if (research?.status==='running') researchTimer=setTimeout(followResearch,4000);
      return;
    }
    const completed = result.status==='done' && (start || research?.status==='running');
    research = result;
    if (completed) {
      const updated = await act(null,()=>api('player/profile?terminal=1&'+new URLSearchParams(p.personId==null?{name:p.name}:{id:p.personId})));
      if (!root.isConnected) return;
      if (updated?.terminal) {
        p=updated;
        renderShell();
        root=out.firstElementChild;
        bindEvents();
        draw();
      }
    }
    showResearch();
    if (result.status==='running') researchTimer=setTimeout(followResearch,1100);
  }

  function bindEvents() {
    const profileKey=p.terminal.persistence?.profileKey;
    showStories(el('[data-stories]'),profileKey);
    showResearch();
    root.onchange = e => change(e.target);
    root.onclick = async e => {
      const button = e.target.closest('button');
      if (!button) return;
      if (button.dataset.action==='retry-stories') return showStories(el('[data-stories]'),profileKey);
      if (button.dataset.story) {
        const idea=await act(button,()=>api(storyPath,{profileKey,storyId:button.dataset.story}));
        if (idea) {
          const details=button.closest('details');
          details.querySelector('summary').append(' · Saved');
          button.replaceWith('Saved to Ideas · '+idea.status);
          await act(null,reload);
        }
        return;
      }
      if (button.dataset.dismissNotice !== undefined) {
        button.closest('.pt-notice')?.remove();
        return;
      }
      if (button.dataset.action === 'investigate') return followResearch(true);
      if (button.dataset.action === 'refine-tone') {
        if (refining) return;
        refining = true;
        part('TONE').innerHTML = cockpit(current, p, s.lens, true);
        const query = new URLSearchParams(p.personId == null ? { name: p.name } : { id: p.personId });
        const result = await act(null, () => api('player/profile?terminal=1&refine=tone&' + query));
        refining = false;
        if (!root.isConnected) return;
        if (result?.terminal) {
          p = result;
          renderShell();
          root = out.firstElementChild;
          bindEvents();
          draw();
        } else part('TONE').innerHTML = cockpit(current, p, s.lens, false);
        const refine=el('[data-action="refine-tone"]');
        refine.focus({preventScroll:true});
        refine.scrollIntoView({block:'center'});
        return;
      }
      if (button.dataset.action === 'update-profile') {
        hooks.onRefresh?.(p.name, p.personId, { refresh: true, rebuild: false, lens: s.lens });
        return;
      }
      if (button.dataset.action === 'rebuild-profile') {
        hooks.onRefresh?.(p.name, p.personId, { refresh: true, rebuild: true, lens: s.lens });
        return;
      }
      if (button.dataset.action === 'retry-all-failed') {
        const failed = Object.entries(p.terminal.sectionsStatus || {}).filter(([, v]) => v?.status && v.status !== 'ok').map(([k]) => k);
        for (const key of failed) await retryOne(key, button);
        return;
      }
      if (button.dataset.retrySection) {
        await retryOne(button.dataset.retrySection, button);
        return;
      }
      if (button.dataset.selectPeer) {
        s.selectedPeer = s.selectedPeer === button.dataset.selectPeer ? '' : button.dataset.selectPeer;
        draw('peer');
        const card = part('NET').querySelector('.pt-peer-card');
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }
      if (button.dataset.openPeer) {
        const pid = /^\d+$/.test(button.dataset.openPeerId || '') ? Number(button.dataset.openPeerId) : null;
        if (hooks.onOpenPlayer) hooks.onOpenPlayer(button.dataset.openPeer, pid);
        else location.hash = `#vault/player/${encodeURIComponent(button.dataset.openPeer)}`;
        return;
      }
      if (button.dataset.filterEntity || button.dataset.filterTier) {
        const tier = button.dataset.filterTier;
        const widen = tier && !current.items.some(m => m.tier === tier);
        if (widen) s.lens = s.span = 'Full lifecycle';
        Object.assign(s, { entity: button.dataset.filterEntity || '', period: 'All', tier: tier || 'All', trigger: 'All', axis: 'All' });
        draw(widen ? 'lens' : 'entity');
        const wireSec = el('[data-part="WIRE"]');
        if (wireSec) {
          wireSec.style.scrollMarginTop = (el('.pt-sticky').offsetHeight + 6) + 'px';
          wireSec.scrollIntoView({ block: 'start' });
        }
        return;
      }
      if (button.dataset.clearEntity !== undefined) {
        s.entity = '';
        draw('entity');
        return;
      }
      if (button.dataset.choice) return change(button);
      const key = button.dataset.jump;
      if (!key) return;
      if (/^W\d+$/.test(key)) {
        Object.assign(s, { period: 'All', tier: 'All', trigger: 'All', axis: 'All', entity: '' });
        draw('tier');
      }
      const target = key === 'DES' ? root : [...root.querySelectorAll('[data-target],[data-part]')].find(n => n.dataset.target === key || n.dataset.part === key)
        || part(key.startsWith('peer-') ? 'NET' : 'TREND');
      target.style.scrollMarginTop = (el('.pt-sticky').offsetHeight + 6) + 'px';
      target.tabIndex = -1;
      target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start' });
    };
  }

  bindEvents();
  draw();
  followResearch();
}
