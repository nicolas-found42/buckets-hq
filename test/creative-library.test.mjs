import test from 'node:test';
import assert from 'node:assert/strict';
import { root } from './helper.mjs';
import { MEDIA, GENRES, choicesFor } from '../studio/genres.mjs';
import { coverage } from '../tools/creative-benchmark.mjs';
const {principlesFor} = await import('../lib/creative-lessons.mjs');

test('each production route has compatible guidance even without a private catalog',()=>{
  const briefs = Object.keys(GENRES).map(genre=>({id:genre,genre,sentence:'A surprising finish',mediaMode:'auto'}));
  const report = coverage(briefs,principlesFor,choicesFor,Object.keys(MEDIA));
  for (const [mode,{total,...misses}] of Object.entries(report)) {
    assert.equal(total,6);
    assert.deepEqual(Object.values(misses),[0,0,0,0,0],mode);
  }
  const task={genre:'meme',mediaMode:'mixed'};
  const areas = (stage,slides)=>principlesFor({...task,slides},{stage}).map(r=>r.area);
  assert.deepEqual([...new Set(areas('caption'))],['humor','voice']);
  assert.ok(!areas('storyboard',1).includes('carousel'));
  assert.ok(areas('storyboard',3).includes('carousel'));
  assert.deepEqual([...new Set(areas('video'))],['video']);
});

import { mkdirSync, writeFileSync, symlinkSync } from 'node:fs';
import path from 'node:path';
const { referenceFile, searchReferences, rateReference, referenceAdvice } = await import('../lib/creative-library.mjs');
const folder='nba-corpus/rounds/round-01/demo/carousel_fake';
const catalog=path.join(root,'research/corpus/creative-index.json');
test('only indexed local references can be viewed and ratings never turn them into writer assets',()=>{
  assert.equal(searchReferences(new URLSearchParams()).available,false);
  mkdirSync(path.dirname(catalog),{recursive:true});
  mkdirSync(path.join(root,folder),{recursive:true});
  writeFileSync(path.join(root,folder,'01.jpg'),'demo');
  symlinkSync(path.join(root,'config.json'),path.join(root,folder,'02.jpg'));
  const entry={code:'fake',account:'privateaccount',kind:'carousel',labels:{story_shape:'reveal',reaction:true},
    media:[{path:folder+'/01.jpg'},{path:folder+'/02.jpg'},{path:'../../config.json'}]};
  writeFileSync(catalog,JSON.stringify({version:1,fingerprint:'v1',posts:[entry]}));
  const q=new URLSearchParams('q=reaction&kind=carousel');
  const result=searchReferences(q);
  assert.equal(result.total,1);
  assert.ok(!JSON.stringify(result).includes(folder));
  assert.ok(referenceFile('fake','0').endsWith('01.jpg'));
  for (const pos of ['1','2','3','-1','0.0',null]) assert.throws(()=>referenceFile('fake',pos));
  assert.throws(()=>referenceFile('../','0'));
  const topic={title:'A reaction'};
  const advice=referenceAdvice(topic,'concept');
  assert.ok(advice.length && !JSON.stringify(advice).includes(entry.account));
  const rating={code:'fake',preference:'Avoid',selected:true,fingerprint:'v1'};
  assert.throws(()=>rateReference({...rating,fingerprint:'stale'}));
  assert.throws(()=>rateReference({...rating,preference:'arbitrary text'}));
  rateReference(rating);
  assert.deepEqual(rateReference(rating).selected,['Avoid']);
  assert.deepEqual(referenceAdvice(topic,'concept'),[]);
  assert.deepEqual(searchReferences(q).results[0].selected,['Avoid']);
  rateReference({...rating,selected:false});
  assert.deepEqual(referenceAdvice(topic,'concept'),advice);
});

import { scoringLeads, investigate, conceptRoutes } from '../lib/story-discovery.mjs';
test('only reconciled finals generate a scoring contrast and three investigation routes',()=>{
  const game={final:true,id:42,home:{abbr:'A',score:100},away:{abbr:'B',score:109},
    players:[{team:'A',name:'A One',pts:53},{team:'A',name:'A Two',pts:47}]};
  const [lead]=scoringLeads([game]);
  assert.match(lead.line,/53 points.*47 in a loss/);
  const story=investigate({title:lead.line},[]);
  assert.equal(story.mechanism,'reversal');
  assert.equal(new Set(conceptRoutes(story).map(x=>x.shape)).size,3);
  assert.deepEqual(scoringLeads([{...game,final:false},{...game,players:game.players.slice(1)}]),[]);
});

import { coverPlans, planBeats } from '../lib/art-direction.mjs';
test('cover studies require inspected assets and different treatments, with slide-by-slide cut checks',()=>{
  const looks=[{look:'reaction',ink:'sample'}], photos=new Map([['photo',{photo:'photo',credit:'Agency',target:{archive:true}}]]);
  const one={headline:'The last shot',photo:'photo',look:'reaction'};
  const two={...one,headline:'Inside the timeout'};
  assert.throws(()=>coverPlans([one,one],photos,looks),/identical/);
  assert.throws(()=>coverPlans([one,{...two,photo:'reference'}],photos,looks),/saved photograph/);
  assert.equal(coverPlans([one,two],photos,looks)[0].slide.archivePhoto,true);
  assert.throws(()=>planBeats(['First'],[],{}),/complete beat/);
  const plan=planBeats(['Same','Same!'],null,{genre:'meme'});
  assert.match(plan.notes.join(' '),/repeats.*laugh/);
});

import { tasteFor, captionNotes, voiceFor } from '../lib/editorial-taste.mjs';
test('genre feedback needs distinct decisions and separates editing from disapproval',()=>{
  const one={post:'same',version:'v1',reason:'Weak opening',genre:'news',edits:['Cover']};
  assert.deepEqual(tasteFor(Array(10).fill(one),'news'),[]);
  const rows=Array.from({length:5},(_,i)=>({...one,post:'p'+i}));
  assert.equal(tasteFor(rows,'news')[0].count,5);
  assert.match(tasteFor(rows,'news')[1].signal,/unknown/);
  assert.deepEqual(tasteFor(rows,'history'),[]);
  assert.match(voiceFor('Wrong Number'),/deadpan/);
  assert.equal(captionNotes('The joke is the clock froze',{slides:['clock']},'meme').length,1);
});

import { audit } from '../tools/creative-benchmark.mjs';
test('experimental report carries failures, distinct votes, cost and uncertainty through the denominator',async()=>{
  const assignments=[{id:'a',expected:'draft',genre:'meme'},{id:'b',expected:'hold',genre:'history'}];
  const ok={id:'a',writer:'w',model:'m',date:'d',limits:'x',evidence:'v',assets:'files',outcome:'draft',requests:2,dollars:1,editing:1,seconds:5,
    supported:true,retained:true,reveal:true,media:true,wouldUse:true};
  const hold={...ok,id:'b',outcome:'hold'};
  const runs=[[ok,hold],[{...ok,preference:'after',facets:{cover:'tie',humor:'after'}},{...hold,outcome:'error'}]];
  const report=await audit({assignments,runs});
  assert.equal(report.axes.cover.preference,null);
  assert.equal(report.candidate.failures,1);
  assert.equal(report.axes.humor.votes.after,1);
  assert.equal(report.candidate.perUsable.requests,4);
  assert.ok(report.axes.overall.interval[0]<.5 && report.risks.length);
  runs[1][1].facets={cover:'before'};
  await assert.rejects(audit({assignments,runs}),/Invalid cover/);
});

test('direct drafts keep the requested family, with a genre fallback for a bare pitch',async()=>{
  const {addIdea}=await import('../lib/store.mjs');
  const make=opts=>addIdea({title:'The forgotten substitution',treatment:'history',...opts});
  assert.equal((await make({})).pillar,'history');
  assert.equal((await make({series:'Wrong Number'})).pillar,'meme');
  assert.equal((await make({pillar:'story'})).pillar,'story');
  assert.equal((await make({treatment:undefined})).pillar,'meme');
});

const {careerPair}=await import('../lib/editorial-evidence.mjs');
test('career scoring assignments attach only two exact player records and leave season comparisons alone',async()=>{
  const query='Compare Aaron Sample and Brian Example on career points per 75 possessions';
  const resolve=async names=>({matches:Object.fromEntries(names.map((name,i)=>[name,[{name,personId:i+1}]]))});
  assert.deepEqual(await careerPair(query,resolve),[1,2]);
  assert.equal(await careerPair(query.replace('career','rookie'),resolve),null);
  assert.equal(await careerPair(query,async()=>({matches:{}})),null);
});

test('an unresolved career comparison stays saved for research instead of silently changing periods',async()=>{
  const {addIdea}=await import('../lib/store.mjs');
  const {checkEvidence}=await import('../lib/editorial-evidence.mjs');
  const idea=await addIdea({title:'Compare career scoring per 75 possessions',treatment:'comparison'});
  await assert.rejects(checkEvidence(idea),/Research hold/);
});

test('saving the same idea after correcting names or restoring Warehouse can release a career hold',async t=>{
  const {addIdea,updateIdea,listIdeas}=await import('../lib/store.mjs');
  const {checkEvidence,resolve}=await import('../lib/editorial-evidence.mjs');
  const {setWarehouseRunner}=await import('../lib/warehouse.mjs');
  t.after(()=>setWarehouseRunner(null));
  const title='Compare Aaron Sample and Brian Example on career points per 75 possessions';
  setWarehouseRunner(async()=>{ throw Error('Warehouse unavailable'); });
  const offline=await addIdea({title,treatment:'comparison'});
  const partial=await addIdea({title,treatment:'comparison',comparison:[1,2]});
  const unnamed=await addIdea({title:'Compare career scoring per 75 possessions',treatment:'comparison'});
  const retry=await updateIdea(offline.id,{title});
  assert.equal(retry.evidenceId,offline.evidenceId);
  const players=[1,2].map(pid=>({pid,stints:[{player:'Player '+pid,g:1,pts:20,mp:36,pace:100}],logs:{games:1,points:20}}));
  setWarehouseRunner(async(action,{names,ids})=>{
    if (action==='resolve_players') return {matches:Object.fromEntries(names.map((name,i)=>[name,[{name,personId:i+1}]]))};
    assert.equal(action,'scoring_evidence');
    assert.deepEqual(ids,[1,2]);
    return players;
  });
  for (const idea of [unnamed,offline,partial]) {
    const starred=await updateIdea(idea.id,{starred:'yes'});
    await assert.rejects(checkEvidence(starred),/Research hold/);
    await updateIdea(idea.id,{title});
    const saved=(await listIdeas()).find(i=>i.id===idea.id);
    assert.deepEqual((await checkEvidence(saved)).comparison,[1,2]);
    assert.equal(resolve(idea.evidenceId,'lead').stat,undefined);
    players[0].logs.points--;
    assert.equal((await updateIdea(idea.id,{title})).evidenceId,saved.evidenceId);
    await assert.rejects(checkEvidence(saved),/Research hold/);
    players[0].logs.points++;
  }
});
