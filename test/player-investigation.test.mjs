import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './helper.mjs';
import { tone } from '../dashboard/player-pulse.js';
import { evidenceStatus, sections } from '../dashboard/player-slots.js';
const { playerTranscripts } = await import('../lib/player-transcripts.mjs');
const { setProfileLlmRunner } = await import('../lib/profile-llm.mjs');
const { planResearch, investigate, researchStatus, startResearch, newspaperSearch } = await import('../lib/player-investigation.mjs');

const name = 'Test Wing';
const prepare = (id, active=false) => {
  const profileKey='person:'+id;
  db.savePlayerProfile({profileKey,playerName:name,personId:id,profile:{found:true,name,personId:id,bio:{college:'Test University'},
    teams:[{team:'New Orleans Jazz'}],terminal:{state:active?'ACTIVE':'RETIRED',start:1971,end:1980,stats:{lines:[]},
      ref:{facts:{Tactics:{text:'An unsupported claim',autoPopulated:true,jevCheck:{verdict:'contradicts'}}}},
      mentions:[],discovery:[],peerStories:{},comentionStories:{},clusterStories:{}}}});
  return profileKey;
};
const text = 'Test Wing ran the high pick and roll with his center. He waited for the switch before passing to the corner. '.repeat(3);
const lead = {title:'Test Wing season review',url:'https://local.example.org/game',text,date:'1977-02-10'};
const mock = {allowExternal:true,jevAsk:null, searchWeb:async()=>({results:[lead]}), archiveReader:async()=>({results:[],response:{docs:[]}}),pageReader:async()=>lead};
const answer = async (state,questions) => ({answers:Object.fromEntries(Object.entries(questions).map(([k,q])=>[k,q.type==='noul'
  ? {type:q.type,noul:/dup|conflict|^f_/.test(k)?.01:.99}
  : {type:q.type,choice:'supports',probabilities:{supports:.99,contradicts:0,partial:.01,unsupported:0}}])),tokens:10,cost:.002});

test('the plan prioritizes disputed statements, rotates strategies and limits searches to public context',async()=>{
  const key=prepare(8501), plan=planResearch(key);
  assert.equal(plan.slot,'Tactics');
  assert.match(plan.queries.join(' '),/New Orleans Jazz/);
  assert.match(plan.queries.join(' '),/1971|1980/);
  assert.doesNotMatch(plan.queries.join(' '),/unsupported claim/i);
  const active=planResearch(prepare(8502,true));
  assert.match(active.queries.join(' '),/press conference|beat writer/);
  const result=await investigate(key,{...mock,searchWeb:async()=>({results:[]})});
  assert.equal(result.verified,0);
  assert.match(result.message,/no new/i);
  const next=planResearch(key);
  assert.ok(next.queries.every(q=>!plan.queries.includes(q)));
  assert.ok(db.getPlayerResearch(key,{kind:'attempt'}).some(r=>r.data.outcome==='empty'));
});

test('archive lookup uses date bounds and saves permanent item links as leads only',async()=>{
  const plan=planResearch(prepare(8503));
  const results=await newspaperSearch(name,plan,async url=>{
    const src=new URL(url);
    assert.equal(src.host,'www.loc.gov');
    assert.equal(src.searchParams.get('dates'),'1971/1980');
    return {results:[{title:'New Orleans newspaper',url:'https://www.loc.gov/item/123/',date:'1977-02-01',description:[name+' played well']},
      {title:'Broken link',url:'javascript:bad'}]};
  });
  assert.equal(results.length,1);
  assert.equal(results[0].archiveLead,true);
});

test('a bounded Jev investigation verifies only the selected slot and persists its passage',async t=>{
  const key=prepare(8504), calls=[];
  setProfileLlmRunner(async input=>{
    assert.equal(input.provider,'opencode-go');
    assert.equal(input.model,'deepseek-v4.1-flash');
    assert.equal(input.reasoning.effort,'high');
    return {data:{text:'Test Wing ran the high pick and roll with his center.',sourceId:'S1'}};
  });
  t.after(()=>setProfileLlmRunner(null));
  const r=await investigate(key,{...mock,jevAsk:async(s,q)=>{calls.push(s);return answer(s,q);}});
  assert.equal(r.verified,1);
  assert.ok(calls.length>=3 && calls.length<=4);
  assert.equal(r.reads,1);
  assert.ok(r.searches<=3);
  const saved=db.getSavedPlayerProfile(key).profile.terminal;
  assert.equal(evidenceStatus(saved.ref.facts.Tactics),'Verified');
  assert.ok(saved.earlier.some(x=>x.label==='Tactics'));
  assert.equal(db.getPlayerResearch(key,{kind:'evidence',current:true})[0].data.verdict,'supports');
  assert.notEqual(planResearch(key).slot,'Tactics');
  assert.equal(researchStatus(key).status,'done');
});

test('offline and failed lookups never invent a verified answer or expose provider errors',async()=>{
  const key=prepare(8505);
  const offline=await investigate(key,{allowExternal:false});
  assert.match(offline.message,/offline|unavailable/i);
  const result=await investigate(key,{...mock,searchWeb:async()=>{throw Error('token secret')},archiveReader:async()=>{throw Error('token secret')}});
  assert.match(result.message,/unavailable/i);
  assert.doesNotMatch(JSON.stringify(result),/token secret/);
  assert.equal(result.verified,0);
  assert.equal(db.getSavedPlayerProfile(key).profile.terminal.ref.facts.Tactics.text,'An unsupported claim');
});

test('a background pass survives interruption, coalesces starts and resumes after saved searches',async()=>{
  const key=prepare(8506), seen=[];
  const controller=new AbortController();
  const options={...mock,searchWeb:async q=>{seen.push(q);controller.abort();return {results:[lead]};},signal:controller.signal};
  const paused=await investigate(key,options);
  assert.equal(paused.status,'paused');
  db.closeDb();
  assert.equal(researchStatus(key).status,'paused');
  const run=startResearch(key,{...options,signal:undefined});
  const again=startResearch(key,options);
  assert.equal(run.id,again.id);
  for(let i=0;i<100 && researchStatus(key).status==='running';i++) await new Promise(r=>setTimeout(r,10));
  const result=researchStatus(key);
  assert.equal(result.status,'done');
  assert.equal(new Set(seen).size,seen.length);
  assert.equal(result.verified,0);
  assert.match(result.message,/verif/i);
  assert.ok(db.getSavedPlayerProfile(key).profile.terminal.discovery.some(d=>d.url===lead.url));
});

test('syndication retains observations but cannot inflate tone confidence',()=>{
  const items=Array.from({length:100},(_,i)=>({url:'https://site'+i+'.example.org/a',summary:text,net:50,jevScored:true,mix:[100,0,0,0,0,0]}));
  assert.equal(tone(items).classified,100);
  assert.equal(tone(items).independent,1);
  assert.equal(tone(items).confidence,'LOW');
});

test('named speaker cues survive extraction without guessing from mentions or anonymous speakers',async()=>{
  let sequence=0;
  const run=async label=>(await playerTranscripts({name},[{url:'https://www.youtube.com/watch?v=abcde12345'+sequence++,title:name+' oral history'}],{
    allowExternal:true,pageReader:null,loadVideo:async()=> 'WEBVTT\n\n00:01:12.000 --> 00:01:19.000\n'+label+'Test Wing used the pick and roll.'
  }))[0];
  const named=await run('<v Coach Gray>');
  assert.equal(named.speaker,'Coach Gray');
  assert.equal(named.seconds,72);
  assert.equal((await run('Speaker 1: ')).speaker,undefined);
  assert.equal((await run('')).speaker,undefined);
});

test('tone refinement chooses a sparse source tier and rotates local searches after an empty pass',async()=>{
  const {expandSourcesForProfile}=await import('../lib/player-sources.mjs');
  const p=db.getSavedPlayerProfile(prepare(8507)).profile;
  p.terminal.mentions=['T1','T3','T4'].map(tier=>({tier}));
  const run=round=>expandSourcesForProfile(p,{refresh:true,allowExternal:true,refineTone:true,previous:p.terminal,
    toneRound:round,searchWeb:async()=>({results:[]})});
  const first=await run(0), second=await run(1);
  assert.equal(first.focus,'Peer & coach');
  assert.equal(first.attempts.length,4);
  assert.ok(first.attempts.some(a=>a.query.includes('New Orleans Jazz') && /teammate|coach/i.test(a.query)));
  assert.notDeepEqual(first.attempts.map(a=>a.query),second.attempts.map(a=>a.query));
});

test('two conflicting accounts stay as research leads without a writing call',async t=>{
  const key=prepare(8508);
  let written=0;
  setProfileLlmRunner(async()=>{written++;return {data:{}};});
  t.after(()=>setProfileLlmRunner(null));
  const other={...lead,url:'https://other.example.com/report',text:'According to several players, Test Wing always passed early. '.repeat(4)};
  const result=await investigate(key,{...mock,searchWeb:async()=>({results:[lead,other]}),
    pageReader:async url=>url===lead.url?lead:other,jevAsk:async(s,q)=>{
      const r=await answer(s,q);
      if (s.second) r.answers.conflict.noul=.94;
      return r;
    }});
  assert.equal(written,0);
  assert.equal(result.verified,0);
  assert.match(result.message,/disagree/);
  assert.equal(result.added,2);
  assert.equal(db.getSavedPlayerProfile(key).profile.terminal.ref.facts.Tactics.text,'An unsupported claim');
});

test('retired-player archive metadata is deduplicated and never passed off as testimony',async()=>{
  const key=prepare(8509);
  const {buildSourceManifest}=await import('../lib/player-jev-pipeline.mjs');
  const {archiveSearch}=await import('../lib/player-investigation.mjs');
  const reader=async u=>{
    const parsed=new URL(u);
    assert.equal(parsed.hostname,'archive.org');
    assert.equal(parsed.searchParams.get('output'),'json');
    return {response:{docs:[{identifier:'test-oral-history',title:name+' recollections',description:'Records',date:'2001-01-01'},
      {identifier:'bad?/../x',title:'Invalid item'}]}};
  };
  const data=await archiveSearch(name,reader);
  assert.equal(data.length,1);
  const result=await investigate(key,{...mock,archiveReader:reader,searchWeb:async()=>({results:[]})});
  assert.equal(result.added,1);
  const p=db.getSavedPlayerProfile(key).profile;
  assert.equal(p.terminal.discovery[0].url,'https://archive.org/details/test-oral-history');
  assert.ok(!buildSourceManifest(p,null,p.terminal.discovery).some(s=>s.url.includes('archive.org')));
  assert.notEqual(planResearch(key).archive,'Internet Archive');
});

test('a missing or mismatched page never reaches verification and a failed Jev call cannot authorize a claim',async t=>{
  const key=prepare(8510);
  let writes=0;
  setProfileLlmRunner(async()=>{writes++;return {data:{sourceId:'S1',text:'Not a verified finding'}};});
  t.after(()=>setProfileLlmRunner(null));
  const result=await investigate(key,{...mock,pageReader:async()=>({...lead,url:'https://other.org/article'}),jevAsk:answer});
  assert.equal(writes,0);
  assert.equal(result.verified,0);
  const other=prepare(8511);
  const failed=await investigate(other,{...mock,jevAsk:async(s,q)=>{if(q.g_0)throw Error('Jev unavailable');return answer(s,q);}});
  assert.equal(writes,1);
  assert.equal(failed.verified,0);
  assert.equal(db.getSavedPlayerProfile(other).profile.terminal.ref.facts.Tactics.text,'An unsupported claim');
});

test('a saved verification cannot supersede a profile changed while research was paused',async t=>{
  const key=prepare(8512), controller=new AbortController();
  setProfileLlmRunner(async()=>{controller.abort();return {data:{sourceId:'S1',text:'Superseded analysis.'}};});
  t.after(()=>setProfileLlmRunner(null));
  const paused=await investigate(key,{...mock,signal:controller.signal,jevAsk:answer});
  assert.equal(paused.status,'paused');
  const saved=db.getSavedPlayerProfile(key);
  saved.profile.terminal.ref.facts.Tactics={text:'More recent analysis',autoPopulated:true};
  db.savePlayerProfile({...saved,updatedAt:'2027-02-10'});
  const resumed=await investigate(key,{...mock,jevAsk:answer});
  assert.equal(resumed.verified,0);
  assert.equal(db.getSavedPlayerProfile(key).profile.terminal.ref.facts.Tactics.text,'More recent analysis');
});

function prepareTactics(id) {
  const key=prepare(id);
  const rec=db.getSavedPlayerProfile(key);
  for(const slot of Object.values(sections).flat()) if(slot!=='Tactics') rec.profile.terminal.ref.facts[slot]={text:'Reference',url:'https://reference.example.org'};
  db.savePlayerProfile(rec);
  return key;
}

test('an unread search snippet stays a lead until a retry opens the article',async t=>{
  const key=prepareTactics(8515);
  const attempts=[];
  setProfileLlmRunner(async()=>({data:{sourceId:'S1',text:'Test Wing ran the high pick and roll with his center.'}}));
  t.after(()=>setProfileLlmRunner(null));
  const options={...mock,jevAsk:answer,pageReader:async url=>{
    attempts.push(url);
    if (attempts.length<3) throw Error('Article unavailable');
    return lead;
  }};
  const first=await investigate(key,options);
  assert.equal(first.added,1);
  assert.equal(first.verified,0);
  const retry=await investigate(key,options);
  assert.deepEqual([retry.verified,retry.reads,retry.writes],[0,1,0]);
  assert.match(retry.message,/could not open/i);
  assert.equal(db.getSavedPlayerProfile(key).profile.terminal.ref.facts.Tactics.text,'An unsupported claim');
  const recovered=await investigate(key,options);
  assert.deepEqual(attempts,[lead.url,lead.url,lead.url]);
  assert.equal(recovered.verified,1);
  assert.equal(recovered.added,0);
});

test('a failed verification leaves the full article available for reuse without paying to reopen it',async t=>{
  const key=prepareTactics(8513);
  setProfileLlmRunner(async()=>({data:{sourceId:'S1',text:'Test Wing ran the high pick and roll with his center.'}}));
  t.after(()=>setProfileLlmRunner(null));
  const failed=await investigate(key,{...mock,jevAsk:async(s,q)=>{if(q.g_0)throw Error('Jev unavailable');return answer(s,q);}});
  assert.equal(failed.verified,0);
  const retry=await investigate(key,{...mock,jevAsk:answer,pageReader:assert.fail});
  assert.equal(retry.reads,0);
  assert.equal(retry.verified,1);
});

test('fresh reporting gets a place beside archived pages after conflicting reports',async t=>{
  const key=prepareTactics(8514);
  setProfileLlmRunner(async()=>({data:{sourceId:'S1',text:'Test Wing ran the high pick and roll with his center.'}}));
  t.after(()=>setProfileLlmRunner(null));
  const pageReader=async url=>({...lead,url});
  const results=[lead,{...lead,url:lead.url+'2',text:'Other account. '+lead.text}];
  const initial=await investigate(key,{...mock,searchWeb:async()=>({results}),pageReader,jevAsk:async(s,q)=>{
    const r=await answer(s,q);
    if (s.second) r.answers.conflict.noul=.94;
    return r;
  }});
  assert.match(initial.message,/disagree/);
  const next=await investigate(key,{...mock,searchWeb:async()=>({results:[{...lead,url:lead.url+'3'}]}),pageReader,jevAsk:answer});
  assert.equal(next.reads,1);
});

test('catalog descriptions stay out of subsequent verification even when no other leads exist',async t=>{
  const key=prepareTactics(8516);
  const reader=async()=>({response:{docs:[{identifier:'account-1',title:name+' season review',description:text}]},results:[]});
  const options={...mock,archiveReader:reader,searchWeb:async()=>({results:[]}),jevAsk:answer};
  setProfileLlmRunner(async()=>({data:{sourceId:'S1',text:'Test Wing ran the high pick and roll with his center.'}}));
  t.after(()=>setProfileLlmRunner(null));
  assert.equal((await investigate(key,options)).added,1);
  const next=await investigate(key,options);
  assert.deepEqual([next.reads,next.writes,next.verified],[0,0,0]);
});

test('resuming an older checkpoint cannot verify a page with unknown origin',async t=>{
  const key=prepareTactics(8517);
  const plan=planResearch(key);
  // Older jobs stored both snippets and fetched articles as unmarked pages.
  db.setKv('player_investigation/'+key,{id:'legacy',plan,objective:plan.objective,status:'paused',
    step:5,attempts:[],leads:[{...lead,investigationSlot:plan.slot}],pages:[{...lead,id:'S1',investigationSlot:plan.slot}],
    verified:0,reads:0,searches:3,jev:1,writes:0,cost:0});
  setProfileLlmRunner(async()=>({data:{sourceId:'S1',text:'Test Wing ran the high pick and roll with his center.'}}));
  t.after(()=>setProfileLlmRunner(null));
  const resumed=await investigate(key,{...mock,jevAsk:answer,pageReader:async()=>{throw Error('offline');}});
  assert.equal(resumed.verified,0);
  assert.equal(resumed.writes,0);
  assert.equal(resumed.added,1);
  assert.equal(resumed.searches,3);
});
