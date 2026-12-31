import test from 'node:test';
import assert from 'node:assert/strict';
import {db} from './helper.mjs';
const {readingGuide,profileChanges,readingPreview} = await import('../dashboard/player-reader.js');
const {setWarehouseRunner} = await import('../lib/warehouse.mjs');
const {terminalProfile} = await import('../lib/player-terminal.mjs');

const verified=(text,url='https://example.org/source')=>({text,url,autoPopulated:true,
  jevCheck:{statement:text,verbatim:false,url,verdict:'supports',excerpt:'Evidence for '+text}});
function sample(){
  const lines=[{scope:'Regular',yr:1972,tm:'AAA',pts:200,g:10},{scope:'Regular',yr:1972,tm:'BBB',pts:90,g:5},
    {scope:'Regular',yr:1973,tm:'BBB',pts:810,g:30},{scope:'Playoffs',yr:1973,tm:'BBB',pts:700,g:10}];
  return {name:'Sample Guard',bio:{position:'Guard'},terminal:{stats:{lines},mentions:[],discovery:[],ref:{facts:{
    Training:verified('Practiced before school.'),Tactics:verified('Found the cutter.','https://example.org/game'),
    Habits:verified('Practiced before school.'),Disputes:{...verified('Old claim.'),text:'New allegation.'},
    Equipment:{text:'An unchecked shoe story.'},Rules:{text:'Statistical fallback.',offlineFallback:true},
  }},sectionsStatus:{voice_history:{status:'timeout'}}}};
}

test('the opening uses complete regular season totals, distinct checked accounts and inline evidence',()=>{
  const profile=sample();
  const guide=readingGuide(profile);
  assert.match(guide.summary,/45 regular.season games/);
  assert.match(guide.summary,/24\.4 points/);
  assert.equal(guide.highlights[0].excerpt,'Evidence for Found the cutter.');
  assert.equal(guide.highlights.filter(h=>h.text==='Practiced before school.').length,1);
  assert.ok(guide.highlights.some(h=>h.text.includes('27.0') && h.excerpt.includes('810')));
  assert.equal(guide.unfinished,1);
  assert.doesNotMatch(JSON.stringify(guide),/allegation|shoe story|Statistical fallback/);
  const preview=readingPreview(profile,profile.terminal.stats);
  assert.equal(preview.seasons.length,2);
  assert.equal(preview.seasons[0].games,15);
  assert.doesNotMatch(JSON.stringify(preview),/jev|allegation/);
  profile.terminal.stats.lines[1].pts=null;
  assert.doesNotMatch(readingGuide(profile).summary,/points/);
});

test('changes show new verified work, withdrawn support, newspaper leads and corrections without stale claims',()=>{
  const profile=sample(), before=structuredClone(profile.terminal),next=profile.terminal;
  before.mentions=[{url:'https://example.org/1',title:'First',summary:'Old'}];
  next.mentions=[{...before.mentions[0],summary:'Correction'},{url:'https://example.org/2',title:'New'}];
  next.discovery=[{url:'https://example.org/scan',title:'Gazette',ocr:true}];
  next.ref.facts.Training.jevCheck.verdict='contradicts';
  next.ref.facts.Mentor=verified('Coached the rookies.');
  const delta=profileChanges(next,before);
  assert.deepEqual(delta.map(d=>d.label).sort(),['Coverage added','Coverage revised','Newspaper scan','Support withdrawn','Verified']);
  assert.doesNotMatch(JSON.stringify(delta),/Practiced before school/);
  assert.deepEqual(profileChanges(next,structuredClone(next)),[]);
  assert.deepEqual(profileChanges(next,null),[]);
});

test('the profile stream exposes readable records before completion and shows saved data before an update',async t=>{
  const pid=940001;
  setWarehouseRunner(async action=>{
    if (action==='status') return {available:true};
    if (action==='player_dossier') return {found:true,player:{name:'Sample Guard',personId:pid,fromYear:1971,toYear:1973},career:{Regular:{games:45,ppg:24.4}}};
    if (action==='player_ledger') return {names:[],stints:[{yr:1973,tm:'BBB',g:30,pts:810,mp:730}],games:[]};
  });
  t.after(()=>setWarehouseRunner(null));
  const events=[], options={includeBref:false,allowExternal:false,onProgress:e=>events.push(e)};
  await terminalProfile(pid,options);
  const records=events.findIndex(e=>e.preview?.seasons?.length===1);
  assert.ok(records>0 && records<events.findIndex(e=>e.stage==='saving'));
  assert.ok(events[records].detail.includes('30'));
  assert.ok(db.getSavedPlayerProfile(pid));
  events.length=0;
  await terminalProfile(pid,{...options,refresh:true});
  assert.equal(events.find(e=>e.preview).preview.saved,true);
});

test('partial season coverage cannot masquerade as a complete career or an all-time peak',()=>{
  const p=sample();
  p.career={Regular:{games:300,ppg:17.5}};
  const guide=readingGuide(p);
  assert.match(guide.summary,/300 regular-season games, averaging 17.5/);
  assert.ok(guide.highlights.some(h=>h.label==='Best recorded season'));
  assert.equal(guide.highlights.some(h=>h.label==='Scoring peak'),false);
  p.terminal.stats.lines=[];
  p.terminal.ref.facts={};
  assert.deepEqual(readingGuide(p).highlights,[]);
});
