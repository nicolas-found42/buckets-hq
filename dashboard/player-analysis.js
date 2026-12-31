// Shared by the reader and the profile pipeline. A season is identified by
// its ending year. These comparisons describe changes without assigning cause.
import { tone } from './player-pulse.js';
import { finite, groups } from './player-stats.js';
import { sections, evidenceStatus } from './player-slots.js';

export function careerChapters(rows, {moves=[],series=[],votes=[]}) {
  const chapters=[];
  const finals=new Set(series.filter(s=>/^(FIN|NBA Finals|Finals)$/i.test(s.stage)).map(s=>s.yr));
  const mvps=new Set(votes.filter(v=>v.winner).map(v=>v.yr));
  const firstPlayoff=Math.min(...series.map(s=>s.yr).filter(finite));
  for (const [i,row] of rows.entries()) {
    const prev=rows[i-1];
    const gap=prev && row.yr>prev.yr+1;
    const changed=prev && row.tm && prev.tm && !row.tm.split('/').some(tm=>prev.tm.split('/').includes(tm));
    // April and earlier transactions belong to the ending season. Offseason moves open the next one.
    const move=moves.find(m=>{
      if (!/^\d{4}-\d\d-/.test(m.date) || !/trade|waiv|sign|acquir/i.test(m.kind)) return false;
      const year=Number(m.date.slice(0,4)), month=Number(m.date.slice(5,7));
      return year+(month>=5 ? 1 : 0)===row.yr &&
        (changed || row.tm.includes('/') || /trade|waiv/i.test(m.kind));
    });
    const sameRun=prev && !gap && prev.tm===row.tm && !move;
    const finalsStart=finals.has(row.yr) && !(sameRun && finals.has(prev.yr));
    const mvpStart=mvps.has(row.yr) && !finals.has(row.yr) && !(sameRun && mvps.has(prev.yr));
    const role=prev && Math.min(prev.g,row.g)>=20 && finite(prev.mp_pg) && finite(row.mp_pg) &&
      Math.abs(row.mp_pg-prev.mp_pg)>=8;
    const title=gap ? 'After a gap in the season record' :
      finalsStart ? 'Reached the '+row.yr+' Finals' :
      mvpStart ? 'Won MVP in '+row.yr :
      move ? move.kind[0].toUpperCase()+move.kind.slice(1) :
      changed ? 'Team change' :
      row.yr===firstPlayoff ? 'First recorded postseason' :
      role ? (row.mp_pg>prev.mp_pg?'More minutes':'Fewer minutes') :
      !i ? 'First recorded season' : '';
    if (title) chapters.push({title,years:[],event:move,previous:gap ? null : prev || null});
    chapters.at(-1).years.push(row);
  }
  return chapters;
}

export function behaviorRecord(facts, name) {
  const slots=[...sections.Behavior,...sections.Rituals,...sections.Friction,
    ...sections['In their words'],...sections.Witnesses];
  return slots.flatMap(slot=>{
    const f=facts[slot];
    if (evidenceStatus(f)!=='Verified') return [];
    const self=slot.startsWith('Self '), witness=slot.startsWith('Witness ');
    if ((self && f.speaker!==name) || (witness && (!f.speaker || f.speaker===name))) return [];
    return [{by:f.speaker || slot.split(' · ')[0],kind:self?'Self':witness?'Witness':'Reported',
      date:f.date, text:f.text, passage:f.jevCheck.excerpt, url:f.url, title:f.title, verbatim:f.verbatim}];
  }).sort((a,b)=>(a.date || '9999').localeCompare(b.date || '9999'));
}

const modes={
  Overall:[],
  Role:['scoring','creation','boards'],
  'Relative shooting':['efficiency'],
  'Career timing':['age_center','peak_age'],
};
export const peerModes=Object.keys(modes);
export function rankPeers(peers,mode) {
  const keys=modes[mode] || [];
  return peers.flatMap(peer=>{
    const values=keys.map(k=>peer.dims?.[k]);
    if (!values.every(finite)) return [];
    const match=keys.length ? 100/(1+Math.hypot(...values)/Math.sqrt(keys.length)) : peer.similarity;
    return finite(match) ? [{...peer,match}] : [];
  }).sort((a,b)=>b.match-a.match || b.similarity-a.similarity).slice(0,5);
}

export function gameRelationships({teammates=[],opponents=[]}) {
  const records=[...teammates.map(r=>({...r,role:'Teammate'})),...opponents.map(r=>({...r,role:'Opponent'}))];
  return groups(records.filter(r=>r.games>0 && r.name),r=>r.pid ?? r.name).map(events=>{
    events.sort((a,b)=>(a.first_yr ?? Infinity)-(b.first_yr ?? Infinity));
    return {name:events[0].name,pid:events[0].pid,events};
  }).sort((a,b)=>b.events.length-a.events.length || b.events[0].games-a.events[0].games);
}

// Calendar buckets describe the dates of coverage, not the date an event
// occurred. Show a representative report and retain every link for inspection.
export function coverageTimeline(items) {
  const sorted=items.filter(m=>m.date).sort((a,b)=>a.at-b.at);
  if (!sorted.length) return [];
  const a=sorted[0].date, b=sorted.at(-1).date;
  const width=a.slice(0,4)!==b.slice(0,4) ? 4 : a.slice(0,7)!==b.slice(0,7) ? 7 : 10;
  return groups(sorted,m=>m.date.slice(0,width)).map(reports=>({
    date:reports[0].date.slice(0,width),reports,net:tone(reports).net,
    source:reports.reduce((best,m)=>m.impact>best.impact?m:best),
  }));
}
