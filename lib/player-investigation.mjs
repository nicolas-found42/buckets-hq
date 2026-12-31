import { profileChanges } from '../dashboard/player-reader.js';
// A single user-initiated research pass. Persist each reservation before
// dispatch so restarting HQ cannot reset a partly spent provider budget.
import { randomUUID } from 'node:crypto';
import { getKv, setKv, getPlayerResearch, listPlayerRevisions, getSavedPlayerProfile, savePlayerProfile, withTx } from './db.mjs';
import { storyUrl, readBody } from './feeds.mjs';
import { askProfile, noul, validateAnswers } from './jev.mjs';
import { PROFILE_Q } from './jev-prompts.mjs';
import { hasProfileLlm } from './profile-llm.mjs';
import { read, search, samePage } from './web.mjs';
import { buildPlayerMatcher } from './player-profile.mjs';
import { GAMBLING_RX, SPAM_DOMAINS } from './player-sources.mjs';
import { checkInvestigatedFact, discussion, writeInvestigatedFact } from './player-jev-pipeline.mjs';
import { withPlayer } from './player-terminal.mjs';
import { discoveryArchive, retainFindings } from './player-retention.mjs';
import { evidenceStatus, sections, statement } from '../dashboard/player-slots.js';

const running = new Map();
export const activeResearchCount = () => running.size;
const storage = key => 'player_investigation/'+key;
const limits = {searches:3,reads:2,jev:4,writes:1};
const slots = Object.values(sections).flat();
const priority = {Contradicted:0,Unsupported:1,Partial:2,Pending:3,Missing:4,Context:5};
const missing = () => Object.assign(Error('Open a saved player first.'),{code:404});
const clean = s => String(s || '').replace(/\s+/g,' ').trim();

function topicFor(slot) {
  if (/^Self /.test(slot)) return 'first person interview';
  if (/^Witness /.test(slot)) return 'teammate or coach interview';
  if (/^Claim /.test(slot)) return 'origins of a disputed account';
  if (/^Lexicon /.test(slot)) return 'interview phrases';
  return slot.split(' · ')[0].toLowerCase();
}

export function planResearch(key) {
  const saved=getSavedPlayerProfile(key);
  if (!saved?.profile?.terminal || saved.profileKey!==key) throw missing();
  const {profile:p}=saved, t=p.terminal;
  const past=getPlayerResearch(key,{kind:'attempt',subject:'investigation'});
  const counts=new Map();
  for (const {data} of past) counts.set(data.slot,(counts.get(data.slot)||0)+1);
  const rank = r => (counts.get(r.subject)||0)*10 + (priority[r.data.reason] ?? 6);
  const gap=getPlayerResearch(key,{kind:'question',current:true}).filter(r=>slots.includes(r.subject))
    .sort((a,b)=>rank(a)-rank(b))[0];
  if (!gap) return null;
  const slot=gap.subject, topic=topicFor(slot);
  const round=past.filter(r=>topicFor(r.data.slot)===topic).length;
  const active=t.state==='ACTIVE';
  const teams=(p.teams || []).map(r=>r.team).filter(Boolean);
  const local=clean(teams[active ? teams.length-1 : round%teams.length] || p.bio?.currentTeam || '').slice(0,65);
  const school=clean(p.bio?.college).slice(0,65);
  const span=[t.start,t.end].filter(Number.isInteger).join(' ');
  const focus=active ? ['beat writer press conference','team interview','game film scouting'] :
    ['local newspaper archive '+span,'oral history team media guide','basketball documentary transcript'];
  const person='"'+p.name+'" ';
  const terms=focus[round%focus.length];
  const alternative=['',' coaching staff',' local sports column',' game notes'][round%4];
  // Never send a private observation, unresolved claim or model output as a query.
  const queries=[person+local+' '+topic+' '+terms,
    person+(school || local)+' '+topic+' '+(active?'postgame interview':'university archives oral history'),
    person+topic+' '+(active?'coach practice report':'basketball hall of fame interview')+' '+local,
    person+topic+' '+local+' '+(active?'team statement correction':'contemporary account newspaper '+span)];
  const archive=active ? null : ['Internet Archive','Library of Congress',null][past.length%3];
  return {slot,archive,reason:gap.data.reason,active,start:t.start,end:t.end,queries:queries.map(q=>clean(q+alternative)),
    objective:'Find evidence about '+p.name+' — '+topic};
}

async function archiveReader(url) {
  const res=await fetch(url,{signal:AbortSignal.timeout(6500),headers:{'User-Agent':'BucketsHQ/1.0'}});
  if (!res.ok) throw Error('Archive unavailable');
  return JSON.parse(await readBody(res,2*1024*1024));
}

export async function archiveSearch(name,reader=archiveReader) {
  const params=new URLSearchParams({q:'"'+name+'" AND (mediatype:texts OR mediatype:audio)'});
  for (const field of ['identifier','title','date','description']) params.append('fl[]',field);
  params.set('rows','5');
  params.set('output','json');
  const response=await reader('https://archive.org/advancedsearch.php?'+params);
  return response.response.docs.flatMap(item=>{
    if (!/^[a-z0-9][a-z0-9._-]+$/i.test(item.identifier || '')) return [];
    return [{url:'https://archive.org/details/'+item.identifier,title:item.title,date:item.date,
      text:[item.description || []].flat().join(' '),archiveLead:true,source:'Internet Archive'}];
  });
}

export async function newspaperSearch(name,plan,reader=archiveReader) {
  const params=new URLSearchParams({q:'"'+name+'"',fo:'json',c:'10'});
  if (Number.isInteger(plan.start) && Number.isInteger(plan.end)) params.set('dates',plan.start+'/'+plan.end);
  const response=await reader('https://www.loc.gov/newspapers/?'+params);
  return (response.results || []).flatMap(item=>{
    const url=storyUrl(item.url);
    if (!url || !/(^|\.)loc\.gov$/.test(new URL(url).hostname)) return [];
    const year=Number(String(item.date||'').slice(0,4));
    if (year && (year<plan.start || year>plan.end)) return [];
    return [{url,title:item.title,date:item.date,text:[item.description || []].flat().join(' '),
      archiveLead:true,source:'Library of Congress'}];
  });
}

function summary(job) {
  const {id,status,message,verified,reads,searches,jev,writes,step,objective,added,cost}=job;
  return {id,status,message,verified,reads,searches,jev,writes,step,objective,added,cost,total:7,slot:job.plan?.slot || job.slot};
}

export function researchStatus(key) {
  const job=getKv(storage(key),null);
  if (!job) return {status:'idle',objective:planResearch(key)?.objective};
  if (job.status==='running' && !running.has(key)) job.status='paused';
  if (job.status==='done') return {...summary(job),next:planResearch(key)?.objective};
  return summary(job);
}

function launch(key, options) {
  if (running.has(key)) return running.get(key);
  const prev=getKv(storage(key),null);
  let job;
  if (prev && ['running','paused'].includes(prev.status)) job=prev;
  else {
    const plan=planResearch(key);
    job={id:randomUUID(),plan,objective:plan?.objective,step:0,attempts:[],leads:[],pages:[],
      verified:0,reads:0,searches:0,jev:0,writes:0,cost:0};
  }
  job.status='running';
  job.message='Reviewing saved evidence…';
  setKv(storage(key),job);
  const task=withPlayer(key,()=>run(key,job,options)).catch(()=>{
    job.status='paused';
    job.message='Research interrupted. Resume from the last saved step.';
    setKv(storage(key),job);
    return summary(job);
  }).finally(()=>running.delete(key));
  running.set(key,task);
  return task;
}

export function startResearch(key, options={}) {
  launch(key,options);
  return researchStatus(key);
}
export function investigate(key,options={}) { return launch(key,options); }

async function run(key,job,options) {
  const saved=getSavedPlayerProfile(key);
  if (!saved?.profile?.terminal) throw missing();
  const p=saved.profile, t=p.terminal, plan=job.plan;
  const revision=listPlayerRevisions(key)[0]?.id;
  job.base ||= revision;
  const allowed=options.allowExternal ?? (!process.env.HQ_ROOT || process.env.HQ_PROFILE_EXTERNAL==='1');
  const jev=options.jevAsk === undefined ? process.env.OPENROUTER_API_KEY && askProfile : options.jevAsk;
  const checkpoint=()=>setKv(storage(key),job);
  const finish=message=>{
    job.status='done';
    job.message=message;
    withTx(()=>{
      if (plan) {
        const previous=structuredClone(t);
        const candidates=job.fact ? {[plan.slot]:job.fact} : {};
        if (job.verified) {
          t.ref.facts[plan.slot]=job.fact;
          retainFindings(t,previous);
        }
        const known=new Set((t.discovery || []).map(d=>samePage(d.url)));
        const additions=job.leads.filter(l=>!known.has(samePage(l.url)));
        job.added=additions.length;
        if (job.added) {
          t.discovery=discoveryArchive(additions,[],t.discovery);
          t.pendingLeads=true;
        }
        t.investigation=summary(job);
        t.changes=profileChanges(t,previous);
        t.updateSummary={mode:'investigation'};
        const attempts=[...job.attempts,{topic:'investigation',slot:plan.slot,outcome:message,...t.investigation}];
        savePlayerProfile({...saved,updatedAt:new Date().toISOString()},{sources:job.pages,candidates,attempts});
      }
      setKv(storage(key),summary(job));
    });
    return summary(job);
  };
  if (!plan) return finish('All profile questions have evidence.');
  // Older checkpoints may contain snippets labeled as pages. Keep the
  // leads, but discard checks against ambiguous or superseded evidence.
  const unknownOrigin=job.pages.some(page=>page.fetchedPage!==true);
  if (unknownOrigin || job.base !== revision) {
    job.verified=0;
    job.pages=[];
    delete job.fact;
    return finish(unknownOrigin ? 'The earlier search did not confirm its sources. Run a fresh check.' :
      'The profile changed while research was paused. Run a fresh check.');
  }
  if (!allowed) return finish('Research is offline. Your saved profile is unchanged.');
  const prior=t.ref.facts[plan.slot];
  if (['Verified','Reference'].includes(evidenceStatus(prior)) && prior?.url) return finish('This question already has evidence.');
  const match=buildPlayerMatcher(p.name,p.bref?.bio?.nicknames);
  const known=new Set([...(t.discovery||[]),...(t.mentions||[])].map(d=>samePage(d.url)));
  const reserve=kind=>{
    if (job[kind]>=limits[kind]) throw Error('Budget reached');
    job[kind]++;
    checkpoint();
  };
  async function ask(state,qs) {
    reserve('jev');
    const response=await jev(state,qs,{signal:AbortSignal.timeout(18000)});
    job.cost+=Number(response.cost)||0;
    validateAnswers(qs,response.answers);
    return response;
  }
  async function lookup(query,archive=false) {
    try {
      reserve('searches');
      const results=archive==='Internet Archive' ? await archiveSearch(p.name,options.archiveReader) :
        archive==='Library of Congress' ? await newspaperSearch(p.name,plan,options.archiveReader) :
        (await (options.searchWeb || search)(query,{limit:6,signal:AbortSignal.timeout(18000),excludeDomains:SPAM_DOMAINS,snippetMaxLength:1200,objective:plan.objective})).results;
      let count=0;
      for (const row of results.slice(0,10)) {
        const url=storyUrl(row.url), title=clean(row.title).slice(0,180), snippet=clean(row.text).slice(0,1200);
        if (!url || !title || GAMBLING_RX.test(title+' '+snippet+' '+url) || discussion({...row,url})) continue;
        if ((!row.archiveLead || archive==='Internet Archive') && !match(title+' '+snippet)) continue;
        if (known.has(samePage(url)) || job.leads.some(l=>samePage(l.url)===samePage(url))) continue;
        job.leads.push({url,title,snippet,source:row.source || new URL(url).hostname,date:String(row.date||'').slice(0,10),
          archiveLead:!!row.archiveLead,investigationSlot:plan.slot,topics:['investigation']});
        count++;
      }
      job.attempts.push({topic:plan.slot,query,count,outcome:count?'found':'empty'});
    } catch { job.attempts.push({topic:plan.slot,query,outcome:'unavailable'}); }
  }

  const steps=[
    ['Searching local reporting',()=>lookup(plan.queries[0])],
    [plan.archive?'Checking '+plan.archive:'Checking interviews',()=>plan.archive ? lookup(plan.archive+' · '+p.name,plan.archive) : lookup(plan.queries[1])],
    ['Checking for conflicting accounts',async()=>{
      const leads=job.leads.filter(l=>!l.archiveLead).slice(0,6);
      if (!jev || !leads.length) return;
      const questions={conflict:noul('Does any report in `leads` directly dispute `prior` about this player?')};
      leads.forEach((_,i)=>questions['use_'+i]=noul('Does `leads['+i+']` contain first-hand or specific reporting about `objective`?'));
      const {answers}=await ask({objective:plan.objective,prior:prior?statement(prior):'',leads},questions);
      job.conflict=answers.conflict.noul>=.65;
      leads.forEach((l,i)=>l.relevance=answers['use_'+i].noul);
    }],
    ['Following up with another source',()=>lookup(plan.queries[job.conflict?3:2])],
    ['Reading the strongest accounts',async()=>{
      if (!jev || !hasProfileLlm()) return;
      // Reuse opened pages from the current revision only. An article from
      // before a correction cannot re-enter through an old failed check.
      // Discovery snippets are also archived as documents. Only a successful
      // page read can supply evidence or remove a lead from the retry list.
      const retained=getPlayerResearch(key,{kind:'document',current:true})
        .filter(({data})=>data.fetchedPage===true && data.investigationSlot===plan.slot);
      const candidates=job.leads.filter(l=>!l.archiveLead).sort((a,b)=>(b.relevance??.5)-(a.relevance??.5));
      const reuseLimit=candidates.length ? 1 : limits.reads;
      for (const {data} of retained) {
        if (job.pages.length>=reuseLimit) break;
        if (!job.pages.some(r=>r.url===data.url))
          job.pages.push({...data,id:'S'+(job.pages.length+1)});
      }
      const seen=new Set();
      // Retry previously discovered leads that could not be opened last time.
      for (const l of t.discovery || []) {
        if (l.investigationSlot===plan.slot && !l.archiveLead && !retained.some(r=>r.data.url===l.url)) candidates.push(l);
      }
      for (const l of candidates) {
        if (job.reads>=limits.reads || job.pages.length>=limits.reads) break;
        if (job.pages.some(page=>page.url===l.url)) continue;
        const sample=clean(l.snippet).toLowerCase().slice(0,240);
        if (sample.length>80 && seen.has(sample)) continue;
        seen.add(sample);
        reserve('reads');
        try {
          const page=await (options.pageReader || read)(l.url,{signal:AbortSignal.timeout(16000)});
          const text=clean(page.text).slice(0,6000);
          if (text.length<120 || !match(text) || (page.url && samePage(page.url)!==samePage(l.url))) continue;
          job.pages.push({id:'S'+(job.pages.length+1),url:l.url,title:l.title,date:l.date,text,fetchedPage:true,investigationSlot:plan.slot});
          checkpoint();
        } catch { /* Retain the lead for a future pass. */ }
      }
    }],
    ['Comparing passages and attribution',async()=>{
      if (!job.pages.length || !jev || !hasProfileLlm()) return;
      const [a,b]=job.pages;
      const qs={};
      if (b) qs.dup=PROFILE_Q.sourceDuplicate('second','first');
      for (const k of b?['first','second']:['first']) {
        qs[k]=noul('Does `'+k+'` contain direct evidence answering `objective`, identifying the correct player and any speaker?');
      }
      if (b) qs.conflict=noul('Do `first` and `second` conflict materially on the answer to `objective`?');
      const {answers}=await ask({objective:plan.objective,first:a.text,second:b?.text||''},qs);
      if (answers.conflict?.noul>=.65) { job.disputed=true; return; }
      const sources=job.pages.filter((_,i)=>answers[i?'second':'first'].noul>=.7 && (!i || answers.dup.noul<.7));
      if (!sources.length) return;
      reserve('writes');
      job.fact=await writeInvestigatedFact(p,plan.slot,sources);
    }],
    ['Verifying the proposed finding',async()=>{
      if (!job.fact || !jev) return;
      job.fact=await checkInvestigatedFact(p,plan.slot,job.fact,job.pages,ask);
      if (evidenceStatus(job.fact)==='Verified') job.verified=1;
    }],
  ];
  while (job.step<steps.length) {
    const [label,execute]=steps[job.step];
    job.message=label+'…';
    checkpoint();
    try { await execute(); } catch { job.attempts.push({topic:label,outcome:'unavailable'}); }
    job.step++;
    checkpoint();
    if (options.signal?.aborted) {
      job.status='paused'; checkpoint(); return summary(job);
    }
  }
  if (job.verified) return finish('Verified a new finding about '+topicFor(plan.slot)+'.');
  if (job.disputed) return finish('The sources disagree. The question remains open.');
  if (job.reads && !job.pages.length) return finish('Could not open a matching article. Saved the leads for another attempt.');
  if (!job.leads.length && !job.pages.length) return finish(job.attempts.every(a=>a.outcome==='unavailable') ?
    'Search services were unavailable. Try again later.' : 'No new reporting found. The next pass will try another search.');
  return finish((job.leads.length?'Saved new leads. ':'Rechecked saved reporting. ')+(!jev || !hasProfileLlm() ? 'Verification is unavailable.' : 'No additional claim could be verified.'));
}
