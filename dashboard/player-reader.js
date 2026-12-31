import { ledgerRows, best } from './player-stats.js';
import { evidenceStatus, statement } from './player-slots.js';

const season=year=>(year-1)+'–'+String(year).slice(-2);
const checked=f=>evidenceStatus(f)==='Verified' && f.text?.trim();
const evidence=f=>({text:f.text,excerpt:f.jevCheck.excerpt,url:f.url,source:f.title || 'Original report',date:f.date});

// Send a small, read-only preview before the analysis and verification calls.
// Never stream unchecked generated material or an entire saved profile.
export function readingPreview(p,stats,saved=false) {
  const {career,rows}=ledgerRows(stats?.lines || [],'Regular','Seasons');
  const total=p.career?.Regular;
  const partial=total?.games>(career.g || 0);
  const games=partial ? total.games : career.g;
  const points=partial ? total.ppg : career.pts_pg;
  const summary=games ? p.name+' played '+games.toLocaleString('en-US')+' regular-season '+(games===1?'game':'games')+
    (Number.isFinite(points)?', averaging '+points.toFixed(1)+' points per game.':'.') : p.name;
  const seasons=rows.map(r=>({season:season(r.yr),team:r.tm,games:r.g,points:r.pts_pg,rebounds:r.trb_pg,assists:r.ast_pg}));
  return {name:p.name,saved,summary,seasons,partial};
}

export function readingGuide(p) {
  const t=p.terminal, facts=t.ref?.facts || {};
  const preview=readingPreview(p,t.stats);
  const honors=[p.mvps>0 && p.mvps+' MVP '+(p.mvps===1?'award':'awards'),p.allStars>0 && p.allStars+' All-Star '+(p.allStars===1?'selection':'selections')].filter(Boolean);
  const summary=preview.summary+(honors.length?' Career honors include '+honors.join(' and ')+'.':'');
  const unfinished=Object.values(t.sectionsStatus || {}).filter(s=>s?.status && s.status!=='ok').length;
  const priority=['Signature move','Tactics','Public contrast','Witness 1','Self 1','Mentor','Running mate','Rules'];
  const highlights=[], seen=new Set();
  for (const slot of new Set([...priority,...Object.keys(facts)])) {
    const f=facts[slot];
    if (!checked(f) || seen.has(f.text.trim().toLowerCase())) continue;
    seen.add(f.text.trim().toLowerCase());
    highlights.push({...evidence(f),label:slot.split(' · ')[0]});
  }
  const verified=highlights.length;
  const rows=ledgerRows(t.stats.lines,'Regular','Seasons').rows;
  const peak=best(rows,'pts_pg');
  if (peak) highlights.splice(2,0,{
    label:preview.partial || rows.some(r=>!Number.isFinite(r.pts_pg))?'Best recorded season':'Scoring peak',text:peak.pts_pg.toFixed(1)+' points per game in '+season(peak.yr)+' with '+peak.tm+'.',
    excerpt:peak.pts+' points in '+peak.g+' regular-season games. Based on '+rows.length+(rows.length===1?' recorded season.':' recorded seasons.'),
    source:'Season totals',target:'PERF',
  });
  const high=p.regularHighs?.[0];
  if (high?.pts && high.date && high.opponent && high.brefUrl) highlights.push({
    label:'Game high',text:high.pts+' points against '+high.opponent+'.',date:high.date,
    excerpt:[high.team,high.date,high.pts+' points'].filter(Boolean).join(' · '),source:'Box score',url:high.brefUrl,
  });
  return {summary,verified,unfinished,highlights:highlights.slice(0,4),
    scans:(t.discovery || []).filter(s=>s.ocr).length,reports:t.mentions?.length || 0};
}

// Compare current evidence with the previous saved revision. Old statements
// remain in research history and cannot appear here as current findings.
export function profileChanges(next,previous) {
  if (!previous) return [];
  const changes=[], before=previous.ref?.facts || {}, after=next.ref?.facts || {};
  for (const slot of new Set([...Object.keys(before),...Object.keys(after)])) {
    const old=before[slot], f=after[slot];
    if (checked(old) && !checked(f)) changes.push({label:'Support withdrawn',text:slot+' needs another check.'});
    else if (checked(f) && (!checked(old) || statement(old)!==statement(f) || old.url!==f.url || old.jevCheck.excerpt!==f.jevCheck.excerpt))
      changes.push({label:checked(old)?'Finding revised':'Verified',...evidence(f)});
  }
  const reports=new Map((previous.mentions || []).map(m=>[m.url,m]));
  for (const m of next.mentions || []) {
    const old=reports.get(m.url);
    if (old && old.title===m.title && old.summary===m.summary) continue;
    changes.push({label:old?'Coverage revised':'Coverage added',text:m.title,url:m.url,date:m.date});
  }
  const pages=new Set((previous.discovery || []).map(s=>s.url));
  for (const s of next.discovery || []) if (s.ocr && !pages.has(s.url))
    changes.push({label:'Newspaper scan',text:s.title,url:s.url,date:s.date});
  const years=lines=>ledgerRows(lines || [],'Regular','Seasons').rows;
  const prior=new Map(years(previous.stats?.lines).map(r=>[r.yr,r]));
  for (const row of years(next.stats?.lines)) {
    const old=prior.get(row.yr);
    if (old && old.pts===row.pts && old.g===row.g) continue;
    if (row.g && Number.isFinite(row.pts)) changes.push({label:season(row.yr),target:'PERF',
      text:row.pts+' points in '+row.g+' regular-season games'+(old?.g && Number.isFinite(old.pts)?' (previously '+old.pts+' in '+old.g+')':'')+'.'});
  }
  return changes;
}
