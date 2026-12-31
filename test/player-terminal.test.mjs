import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './helper.mjs';
import { aggregate, ledgerRows, prepareStats } from '../dashboard/player-stats.js';
import { confidence, pulse } from '../dashboard/player-pulse.js';
import { sections } from '../dashboard/player-slots.js';

const { buildWire, classify, terminalProfile } = await import('../lib/player-terminal.mjs');
const { identity, discover } = await import('../lib/player-sources.mjs');
const { savePlayerEvidence, referenceFor } = await import('../lib/player-references.mjs');
const { setWarehouseRunner } = await import('../lib/warehouse.mjs');
const { parsePlayerPage } = await import('../lib/bref.mjs');

const sample = { name:'Stephen Curry', personId:201939, bio:{birthDate:'1988-03-14',brefUrl:'https://www.basketball-reference.com/players/c/curryst01.html'} };
const stint = { yr:2001,tm:'A',franchise:1,g:10,mp:200,pts:100,fg:40,fga:100,ft:20,fta:25,ast:20,trb:10,
  pace:96,lg_ts:.5,per:10,ws:1 };
test('separate stints, franchise changes and scopes aggregate from denominators',()=>{
  const stats=prepareStats({stints:[stint,{...stint,tm:'B',franchise:2,g:30,pts:200,mp:400,per:25},
    {...stint,yr:2002,tm:'C'},{...stint,yr:2003},{...stint,yr:2005}],
    votes:[{yr:2001,share:.5}],
    games:[{...stint,scope:'Regular',date:'2001-01-01'},{...stint,pts:50,scope:'Playoffs',date:'2001-05-01'}]});
  const {rows,career}=ledgerRows(stats.lines,'Regular','Seasons');
  assert.equal(rows.length,4);
  assert.equal(rows[0].g,40);
  assert.equal(rows[0].pts_pg,7.5);
  assert.equal(rows[0].per,20);
  assert.equal(rows[0].mvp,.5);
  assert.equal(rows[0].pts75,18.75);
  assert.equal(rows[0].tsPct,300*50/222);
  assert.equal(career.g,70);
  assert.equal(ledgerRows(stats.lines,'Combined','Seasons').career.g,71);
  assert.equal(ledgerRows(stats.lines,'Regular','Franchises').rows.length,2);
  assert.equal(ledgerRows(stats.lines,'Regular','3Y').rows.length,1);
  assert.equal(stats.records.Playoffs.highs.pts.pts,50);
  assert.deepEqual(stats.records.Playoffs.thresholds,[1,1,1]);
  assert.equal(aggregate([{...stint,mp:null}]).pts36,null);
  assert.equal(aggregate([{...stint,mp:null}]).rate,null);
  assert.equal(ledgerRows([], 'Playoffs','Seasons').career.g,0);
});

test('real player-page table names include postseason advanced, series and pre-NBA rows',()=>{
  const table=(id,values)=>'<table id="'+id+'"><tbody><tr>'+Object.entries(values).map(([k,v])=>'<td data-stat="'+k+'">'+v+'</td>').join('')+'</tr></tbody></table>';
  const base={year_id:'1961-62',team_name_abbr:'PHW',games:12};
  const r=parsePlayerPage('<!--'+table('totals_stats_post',{...base,pts:420,mp:500})+
    table('advanced_post',{...base,ws:'2.4',per:21})+table('totals_stats',{...base,team_name_abbr:'2TM'})+
    table('playoffs_series',{...base,ps_round:'FIN',series_result:'L (1-4)'})+
    table('all_college_stats',{college_id:'KANSAS',season:'1956-57',pts_per_g:29.6})+'-->');
  assert.equal(r.ledger.length,1);
  assert.equal(r.series[0].result,'L (1-4)');
  assert.match(r.preNBA[0],/29.6/);
  const row=prepareStats({games:[{yr:1962,tm:'PHW',scope:'Playoffs'}]},r.ledger).lines[0];
  assert.equal(row.ws,2.4);
  assert.equal(row.pts,420);
  assert.equal(row.g,12);
});

test('rolling windows keep late coverage separate from a retired career and collapse syndication',async()=>{
  const story={published:'2026-12-30',title:'Tracy McGrady and Kobe Bryant legacy debate',url:'https://example.org/story'};
  const wire=await buildWire({name:'Tracy McGrady'},['Kobe Bryant'],[{items:[story,
    {...story,url:story.url+'?utm_campaign=x'}, {...story,url:'https://example.net/copy'},
    {...story,title:'Tracy McGrady wins',url:story.url+'2',published:'2003-04-05'},
    {...story,title:'Tracy McGrady future',published:'2027-01-01'},
    {...story,title:'Tracy McGrady legacy',url:'javascript:alert(1)'}]}],'2026-12-30',2013,false);
  const data={...wire,start:1997,end:2013,today:'2026-12-30'};
  const recent=pulse(data,'30D');
  assert.equal(recent.n,1);
  assert.equal(recent.items[0].pickups,1);
  assert.equal(recent.items[0].period,'Retrospective');
  assert.equal(recent.entities[0].name,'Kobe Bryant');
  assert.equal(recent.share,50);
  assert.equal(recent.comparison,'lifecycle baseline');
  assert.equal(pulse(data,'Career').n,1);
  assert.equal(pulse(data,'Full lifecycle').n,2);
  assert.deepEqual([0,19,20,99,100].map(confidence),['LOW','LOW','MED','MED','HIGH']);
  assert.equal(classify('wins but criticized').mix.reduce((a,b)=>a+b),100);
  assert.equal(classify('Practice report').net,null);
});

test('Wikidata needs a matching identifier and compatible birth record',()=>{
  const statement=value=>[{mainsnak:{datavalue:{value}}}];
  const row={id:'Q123',claims:{P2685:statement('c/curryst01'),P569:statement({precision:11,time:'+1988-03-14T00:00:00Z'})}};
  assert.equal(identity(sample,[row]).born,'1988-03-14');
  assert.equal(identity({...sample,bio:{...sample.bio,birthDate:'1964-01-01'}},[row]),null);
  assert.equal(identity(sample,[{...row,claims:{P3647:statement('999')}}]),null);
});
test('catalog matches are leads only, and an unavailable provider does not erase the rest', async ()=>{
  const result=await discover(sample,{allowExternal:true,refresh:true,reader:async url=>{
    if (url.includes('openlibrary')) return {docs:[{key:'/works/OL123W',title:'Stephen Curry'}]};
    throw Error('offline');
  }});
  assert.equal(result.sources.length,1);
  assert.equal(result.items.length,0);
  assert.equal(result.status.filter(s=>s.includes('unavailable')).length,3);
});

test('evidence requires a primary citation, valid slot, date, bounded score and quote',()=>{
  const note={personId:sample.personId,slot:'Self 3',text:'Test observation',url:'https://example.org/archive',
    title:'Test source',date:'2020',category:'Press & oral history',primary:true,detail:'Test interview'};
  for (const patch of [{primary:false},{slot:'bad'},{date:'2025-02-30'},{url:'javascript:void(0)'},{text:'word '.repeat(36)},
    {slot:sections.Behavior[1],score:51},{slot:'Claim 1',detail:'True'}]) {
    assert.throws(()=>savePlayerEvidence({...note,...patch}),{code:400});
  }
  savePlayerEvidence(note);
  assert.equal(referenceFor(sample).facts[note.slot].text,note.text);
  assert.equal(referenceFor({...sample,personId:23}).facts[note.slot],undefined);
  assert.equal(db.getKv('queue',null),null);
});

test('four archetypes use one schema and activity comes from games even with a null end year',async t=>{
  const year=new Date().getFullYear()+1;
  const cases=[
    ['Wilt Chamberlain',76375,'chambwi01',1973,'DECEASED'],
    ['Pete Maravich',77459,'maravpe01',1980,'DECEASED'],
    ['Tracy McGrady',1503,'mcgratr01',2013,'RETIRED'],
    ['Stephen Curry',201939,'curryst01',year,'ACTIVE'],
  ];
  t.after(()=>setWarehouseRunner(null));
  for (const [name,personId,slug,yr,state] of cases) {
    setWarehouseRunner(async action=>{
      if(action==='status') return {available:true};
      if(action==='player_dossier') return {found:true,player:{name,personId,toYear:null,brefUrl:'https://www.basketball-reference.com/players/'+slug[0]+'/'+slug+'.html'}};
      if(action==='player_ledger') return {stints:[{...stint,yr}]};
    });
    const {terminal}=await terminalProfile(name,{allowExternal:false,includeBref:false});
    assert.equal(terminal.state,state);
    assert.equal(terminal.stats.lines[0].yr,yr);
    assert.ok(Object.keys(terminal.ref.facts).length);
    for (const [key,fact] of Object.entries(terminal.ref.facts)) {
      assert.ok(Object.values(sections).flat().includes(key));
      assert.match(fact.url,/^https:\/\//);
    }
  }
});

test('slot search uses only the canonical name and approved field and keeps results as unverified leads',async()=>{
  const {researchSlot}=await import('../lib/player-sources.mjs');
  let calls=0;
  const config={lookup:async()=>({found:true,player:sample}),searchWeb:async q=>{
    calls++;
    assert.equal(q,'"Stephen Curry" interview transcript press conference');
    return {results:[{url:'https://example.org/press',title:'Stephen Curry interview',text:'Interview lead'},
      {url:'javascript:bad',title:'Stephen Curry'},{url:'https://example.org/other',title:'Other player'}]};
  }};
  await assert.rejects(researchSlot(201939,'arbitrary text',config),{code:400});
  const out=await researchSlot(201939,'Self 1',config);
  assert.equal(out.results.length,1);
  await researchSlot(201939,'Self 2',config);
  assert.equal(calls,1);
  assert.notEqual(referenceFor(sample).facts['Self 1'].url,out.results[0].url);
});

test('an updated provider replaces an entire incomplete game-log season without mixing cutoffs',()=>{
  const games=Array.from({length:10},()=>({yr:2027,tm:'GSW',scope:'Regular',mp:null,pts:20,trb:3}));
  const ref={yr:2027,tm:'GSW',scope:'Regular',g:19,mp:541,pts:540,per:30.7,ws:3.3};
  const stats=prepareStats({games},[ref]);
  const career=aggregate(stats.lines);
  assert.equal(career.g,19);
  assert.equal(career.pts_pg,540/19);
  assert.equal(career.trb,null);
  assert.equal(stats.records.Regular.games,10);
  const stale=prepareStats({games},[{...ref,g:8}]);
  assert.equal(stale.lines[0].pts,200);
  assert.equal(stale.lines[0].mp,null);
});

test('newer player-page totals replace a warehouse stint and retire stale ranks and denominators',()=>{
  const old={...stint,yr:2027,tm:'GSW',pts:200,team_pts:1000,w:7,l:3,cohort:400,pts_rank:12,
    points_rank:42,ppg_rank:30,wins_rank:60,threes:30,ows:.5,dws:.5,lg_pace:98};
  const ref={yr:2027,tm:'GSW',scope:'Regular',g:19,mp:541,pts:540,per:30.7,ws:3.3};
  const stints=[{...old,yr:2026},old];
  const {lines}=prepareStats({stints},[ref]);
  const {career,rows}=ledgerRows(lines,'Regular','Seasons');
  assert.equal(rows[1].g,19);
  assert.equal(rows[1].pts_pg,540/19);
  assert.equal(career.pts,740);
  assert.equal(career.g,29);
  assert.equal(lines[1].franchise,old.franchise);
  assert.ok(Math.abs(rows[1].per-ref.per)<1e-10);
  for (const key of ['ptsShare','win','pts75','ows','dws','tsPct']) assert.equal(rows[1][key],null,key);
  for (const key of ['cohort','pts_rank','threes','lg_ts','lg_pace']) assert.ok(lines[1][key]==null,key);
  assert.equal(rows[0].pts_rank,12);
  assert.ok(lines.every(r=>r.points_rank==null && r.ppg_rank==null && r.wins_rank==null));
  const trade=prepareStats({stints:[{...old,tm:'BOS',franchise:2},old]},[ref]);
  assert.equal(aggregate(trade.lines).g,29);
  assert.equal(aggregate(trade.lines).pts_rank,undefined);
  assert.equal(trade.lines[0].team_pts,1000);
  for (const stale of [{...ref,g:8},{...ref,mp:null}]) {
    assert.equal(prepareStats({stints},[stale]).lines[1].pts,200);
  }
});
