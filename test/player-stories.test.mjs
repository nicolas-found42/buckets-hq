import test from 'node:test';
import assert from 'node:assert/strict';
import { db, store } from './helper.mjs';
import { statement } from '../dashboard/player-slots.js';
const { newspaperPages } = await import('../lib/player-newspapers.mjs');
const { profileStories, saveStory, storyBrief } = await import('../lib/player-stories.mjs');

const key='person:491', name='Test Wing';
const page={title:'City Courier',id:'/lccn/sn1234/1974-03-10/ed-1/seq-8/',date:'19740310',page:'Page 7',
  ocr_eng:'Scores and standings '.repeat(140)+'Test Wing passed over the trap for the winning basket. Other games followed.'};
const subject={name,bio:{fromYear:1971,toYear:1980}};
test('state archives isolate real career pages, preserve scan attribution and tolerate an outage',async()=>{
  const calls=[];
  const results=await newspaperPages(subject,{},async url=>{
    calls.push(new URL(url));
    if (!url.includes('digitalnc')) throw Error('busy');
    return {totalItems:63,items:[page,page,{...page,id:'https://other.test/'},{...page,date:'19700102'},
      {...page,id:page.id.replace('1974','1999'),date:'19990310'},
      {...page,id:page.id.replace('8/','9/'),ocr_eng:'Test Wingfield got the ball.'},
      {...page,id:page.id.replace('8/','11/'),ocr_eng:'Test Wing, Jr. had ten rebounds.'},
      {...page,id:page.id.replace('8/','10/'),ocr_eng:'Test Wing won a seat on the town council.'}]};
  });
  assert.equal(calls.length,3);
  assert.ok(calls.every(u=>u.searchParams.get('phrasetext')===name));
  assert.equal(results.pages.length,1);
  const [r]=results.pages;
  assert.equal(r.url,'https://newspapers.digitalnc.org'+page.id);
  assert.equal(r.date,'1974-03-10');
  assert.match(r.title,/City Courier.*Page 7/);
  assert.match(r.passage,/Test Wing passed/);
  assert.ok(page.ocr_eng.includes(r.passage));
  assert.ok(r.archiveLead && r.ocr && !r.fetchedPage);
  assert.equal(results.next['newspapers.digitalnc.org'],2);
  let n=0;
  await newspaperPages(subject,results.next,async url=>{
    if (url.includes('digitalnc')) { n++;assert.equal(new URL(url).searchParams.get('page'),'2'); }
    return {items:[]};
  });
  assert.equal(n,1);
  assert.equal((await newspaperPages({name,bio:{fromYear:2015}}, {},()=>{n++})).pages.length,0);
  assert.equal(n,1);
});

test('split surnames match without silently repairing what the scan says',async()=>{
  const ocr_eng='Test Wi-\nng had nine rebounds in the basketball tournament.';
  const {pages}=await newspaperPages(subject,{},async()=>({items:[{...page,ocr_eng}]}));
  assert.equal(pages[0].passage,ocr_eng);
});

function prepare(){
  const fact={autoPopulated:true,url:'https://example.org/court',text:'He passed over the trap.',date:'1974-03-02'};
  fact.jevCheck={statement:statement(fact),url:fact.url,excerpt:'He passed over the trap to the corner.',verdict:'supports',verbatim:false};
  const bad={...fact,text:'This is stale.'};
  const lines=[1973,1974,1975].map((yr,i)=>({scope:'Regular',yr,tm:'ATL',g:60,pts:[600,1200,840][i],mp:[900,2100,1350][i]}));
  const profile={found:true,...subject,personId:491,terminal:{ref:{facts:{Tactics:fact,Training:bad}},stats:{lines},discovery:[],mentions:[]}};
  const persist=()=>db.savePlayerProfile({profileKey:key,playerName:name,personId:491,profile});
  persist();
  return {profile,persist};
}
test('opportunities bind exact evidence, distinguish a scoring jump from more minutes and flag previous work',async()=>{
  prepare();
  await store.addIdea({title:'Test Wing passed over the trap',pillar:'talk'});
  const cards=await profileStories(key);
  assert.equal(cards.filter(x=>x.slot).length,1);
  assert.doesNotMatch(JSON.stringify(cards),/This is stale/);
  const finding=cards.find(c=>c.slot==='Tactics');
  assert.equal(finding.evidence[0].excerpt,'He passed over the trap to the corner.');
  assert.equal(finding.similar.title,'Test Wing passed over the trap');
  const swing=cards.find(c=>c.kind==='Turning point');
  assert.match(swing.counter,/36 minutes.*24\.0.*20\.6/);
  assert.equal(swing.evidence.length,2);
  assert.ok(swing.question);
  await assert.rejects(saveStory(key,'invented'),{code:409});
});

test('saving twice creates one editable idea, rechecks its sources on use and keeps the original notes after corrections',async()=>{
  const {profile,persist}=prepare();
  const card=(await profileStories(key)).find(c=>c.slot==='Tactics');
  const [a,b]=await Promise.all([saveStory(key,card.id),saveStory(key,card.id)]);
  assert.equal(a.id,b.id);
  assert.equal(a.status,'new');
  assert.equal((await store.listPosts()).length,0);
  const idea=(await store.listIdeas()).find(i=>i.id===a.id);
  assert.match(storyBrief(idea),/passed over the trap to the corner/);
  assert.match(storyBrief(idea),/example.org\/court/);
  assert.equal((await profileStories(key)).find(c=>c.id===card.id).saved,'new');
  profile.terminal.ref.facts.Tactics.jevCheck.verdict='contradicts';
  persist();
  assert.throws(()=>storyBrief(idea),{code:409});
  await assert.rejects(saveStory(key,card.id),{code:409});
  assert.equal(storyBrief({title:'Ordinary'}),'');
});

test('two views keep opposing passages together and invalidate a saved pitch when reporting changes',async()=>{
  const {profile,persist}=prepare();
  const entries=['Praise','Criticism'].map((position,i)=>({
    url:'https://example.org/'+i,source:'Local paper '+i,summary:position+' of the pass.',date:'1974-01-0'+(i+1),
    assessment:{position,aspect:'Playmaking',passage:position+' of the pass.'},
  }));
  profile.terminal.mentions=entries;
  persist();
  const card=(await profileStories(key)).find(c=>c.kind==='Two views');
  assert.equal(card.evidence[1].excerpt,entries[1].summary);
  const idea=await saveStory(key,card.id);
  entries[1].summary='A corrected account.';
  persist();
  assert.throws(()=>storyBrief(idea),{code:409});
});

test('historical profiles save the OCR passage and the scan as a lead through offline opens and a failed refresh',async t=>{
  const {setWarehouseRunner}=await import('../lib/warehouse.mjs');
  const {terminalProfile}=await import('../lib/player-terminal.mjs');
  const {profileToEvidenceRecords}=await import('../lib/player-profile.mjs');
  const {buildSourceManifest}=await import('../lib/player-jev-pipeline.mjs');
  t.mock.method(globalThis,'fetch',async()=>{throw Error('offline')});
  const {setProfileLlmRunner}=await import('../lib/profile-llm.mjs');
  setProfileLlmRunner(async()=>({}));
  t.after(()=>setProfileLlmRunner(null));
  const pid=499;
  setWarehouseRunner(async action=>{
    if (action==='status') return {available:true};
    if (action==='player_dossier') return {found:true,player:{name,personId:pid,fromYear:1971,toYear:1980},teams:[]};
    if (action==='player_ledger') return {names:[],stints:[{yr:1974,g:55,tm:'ATL',pts:900}],games:[]};
    if (action==='player_directory') return [[pid,name,1971]];
  });
  t.after(()=>setWarehouseRunner(null));
  let calls=0;
  const options={allowExternal:true,jevAsk:async()=>{throw Error('offline')},includeBref:false,includeWiki:false,includeWeb:false,reader:async()=>{throw Error('offline')},
    searchWeb:async()=>({results:[]}),newspaperReader:async url=>{
      calls++;
      if (calls>3) throw Error('offline');
      return {items:url.includes('digitalnc')?[page]:[]};
    }};
  const first=await terminalProfile(pid,options);
  assert.equal(calls,3);
  assert.equal(first.terminal.discovery.filter(s=>s.ocr).length,1);
  const cached=await terminalProfile(pid,options);
  assert.equal(calls,3);
  const refreshed=await terminalProfile(pid,{...options,refresh:true});
  const scan=refreshed.terminal.discovery.find(s=>s.ocr);
  assert.equal(scan.url,cached.terminal.discovery.find(s=>s.ocr).url);
  assert.ok(!refreshed.terminal.mentions.some(m=>m.url===scan.url));
  assert.ok(!buildSourceManifest(refreshed,refreshed.terminal.stats,[scan]).some(s=>s.url===scan.url));
  assert.ok(profileToEvidenceRecords(refreshed).some(r=>r.url===scan.url && r.speculative));
  const id='person:'+pid;
  assert.ok(db.getPlayerResearch(id,{kind:'document',current:true}).some(r=>r.data.ocr && r.data.text===scan.passage));
  const card=(await profileStories(id)).find(c=>c.ocr);
  const idea=await saveStory(id,card.id);
  assert.match(storyBrief(idea),/Unverified newspaper OCR/);
  assert.doesNotMatch(idea.body,/winning basket/);
});

test('an unrelated new season and an additional review do not strand saved research',async()=>{
  const {profile,persist}=prepare();
  const review=(position,date)=>({title:position+' on '+date,url:'https://example.org/'+date,date,
    assessment:{position,passage:position+' on '+date,aspect:'Shooting'}});
  profile.terminal.mentions=[review('Praise','1973-02-01'),review('Criticism','1973-02-02')];
  persist();
  const cards=await profileStories(key);
  const old=await Promise.all(cards.filter(c=>['Two views','Turning point'].includes(c.kind)).map(c=>saveStory(key,c.id)));
  assert.equal(old.length,2);
  profile.terminal.stats.lines.push({scope:'Regular',yr:1976,tm:'ATL',g:60,pts:2100,mp:2200});
  profile.terminal.mentions.push(review('Praise','1974-04-01'));
  persist();
  for (const idea of old) assert.ok(storyBrief(idea));
  profile.terminal.stats.lines[0].pts=401;
  persist();
  assert.throws(()=>storyBrief(old.find(i=>i.title.includes('went from'))),{code:409});
});

test('a game pitch survives five better scores only while the underlying regular season log confirms it',async t=>{
  const {setWarehouseRunner}=await import('../lib/warehouse.mjs');
  const {terminalProfile}=await import('../lib/player-terminal.mjs');
  const pid=498, profileKey='person:'+pid;
  const game={gameId:'g1',date:'1974-01-01',pts:51,team:'Team A',opponent:'Team B',brefUrl:'https://example.org/game1'};
  const leaders=Array.from({length:5},(_,i)=>({...game,gameId:'g'+(i+2),date:'1974-01-0'+(i+2),pts:60-i,brefUrl:'https://example.org/game'+(i+2)}));
  let highs=[game], log={...game,scope:'Regular',yr:1974,tm:'AAA',opponent:'BBB',opponentName:game.opponent};
  setWarehouseRunner(async action=>{
    if (action==='status') return {available:true};
    if (action==='player_dossier') return {found:true,player:{name,personId:pid,fromYear:1971,toYear:1980},
      career:{Regular:{games:highs.length+1}},regularHighs:highs};
    if (action==='player_ledger') return {games:[log],stints:[],names:[]};
  });
  t.after(()=>setWarehouseRunner(null));
  const refresh=()=>terminalProfile(pid,{allowExternal:false,includeBref:false,refresh:true});
  await refresh();
  const card=(await profileStories(profileKey)).find(c=>c.kind==='Game story');
  const idea=await saveStory(profileKey,card.id);
  highs=leaders;
  const updated=await refresh();
  assert.ok(updated.highHistory.some(g=>g.gameId===game.gameId));
  assert.ok(!(await profileStories(profileKey)).some(c=>c.id===card.id));
  assert.match(storyBrief(idea),/51 points/);
  assert.equal((await saveStory(profileKey,card.id)).id,idea.id);
  const original=log;
  for (const patch of [{pts:48},{gameId:'other'},{scope:'Playoffs'},{opponentName:'Team C'},{date:'1974-01-10'},{pts:null}]) {
    log={...original,...patch};
    await refresh();
    assert.throws(()=>storyBrief(idea),{code:409});
  }
  log=original;
  highs=[{...game,pts:50},...leaders.slice(0,4)];
  await refresh();
  assert.throws(()=>storyBrief(idea),{code:409});
});
