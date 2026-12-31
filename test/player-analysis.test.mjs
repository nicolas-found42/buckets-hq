import test from 'node:test';
import assert from 'node:assert/strict';
import { pulse } from '../dashboard/player-pulse.js';
import { sections, statement } from '../dashboard/player-slots.js';
import * as analysis from '../dashboard/player-analysis.js';

const season=(yr,tm='ATL',mp_pg=31)=>({yr,tm,mp_pg,g:70,pts_pg:20,honors:[]});
test('career chapters follow documented turning points, including offseason moves and gaps',()=>{
  const rows=[1971,1972,1973,1974].map(y=>season(y)).concat(season(1975,'NOJ'),season(1976,'NOJ'),season(1977,'NOJ',20),season(1980,'UTA/BOS',17));
  const move={date:'1974-05-18',kind:'Trade',description:'Traded to New Orleans'};
  const parts=analysis.careerChapters(rows,{moves:[move],series:[{yr:1973,stage:'FIN',opponent:'BOS'}]});
  assert.deepEqual(parts.map(p=>p.years[0].yr),[1971,1973,1975,1977,1980]);
  assert.deepEqual(parts.flatMap(p=>p.years),rows);
  assert.match(parts[1].title,/finals/i);
  assert.equal(parts[2].event,move);
  assert.match(parts[3].title,/minutes/i);
  assert.match(parts[4].title,/gap/i);
  assert.equal(parts[4].previous,null);
  assert.equal(analysis.careerChapters(rows.slice(0,4),{}).length,1);
  assert.deepEqual(analysis.careerChapters([],{}),[]);
});

function fact(text,extra={}) {
  const f={text,autoPopulated:true,date:'2002-01-02',url:'https://sample.org/interview',...extra};
  f.jevCheck={statement:statement(f),url:f.url,verdict:'supports',excerpt:text,verbatim:!!f.verbatim};
  return f;
}

test('the behavior record shows checked actions and attributed accounts without inferred scores',()=>{
  const notes={
    [sections.Behavior[1]]:fact('The captain stayed for extra drills.',{score:49}),
    'Self 1':fact('I stayed to work on my shot.',{speaker:'Lee Wing',date:'2000-11-15'}),
    'Witness 1':fact('We practiced after every game.',{speaker:'A. Coach'}),
    'Witness 2':fact('Anonymous report.'),
    Training:{text:'Born leader',score:43,offlineFallback:true},
    Habits:{...fact('He lifted after games.'),text:'A psychological conclusion'},
  };
  const rows=analysis.behaviorRecord(notes,'Lee Wing');
  assert.deepEqual(rows.map(r=>r.by),['Lee Wing','Leadership','A. Coach']);
  assert.ok(rows.every(r=>r.url && r.passage && !('score' in r)));
});

const report=(date,title,who='Peer')=>({
  id:date, date,at:Date.parse(date),title,summary:'',source:'Report',url:'https://sample.org/'+date,
  tier:'T2',voice:who,entities:['Ray Smith'],entityKinds:{'Ray Smith':'player'},context:'Rank',
  trigger:'Legacy / debate',impact:10,net:70,mix:[100,0,0,0,0,0],
});
test('each aspect uses its own statement and stance, including disagreement within a time lens',()=>{
  const earlier=report('2002-03-01','Lee Wing drew criticism for his defense.');
  const recent=report('2026-03-02','Lee Wing defended well.');
  const now=report('2026-03-18','Lee Wing struggled on defense.');
  const changed=report('2026-03-20','Corrected headline');
  for (const m of [earlier,recent,now,changed]) m.assessment={aspect:'Defense',position:m===recent?'Praise':'Criticism',voice:'Peer',passage:m.title};
  changed.title='A neutral notice';
  const t={mentions:[earlier,now,recent,changed],today:'2026-03-23',start:2001,end:2011};
  const c=pulse(t,'30D');
  assert.equal(c.aspects.length,1);
  assert.deepEqual(c.aspects[0].entries.map(e=>e.date),['2026-03-02','2026-03-18']);
  assert.deepEqual(c.aspects[0].positions,['Praise','Criticism']);
  assert.equal(c.entities[0].history.length,3);
  assert.ok(!JSON.stringify(c.aspects).includes(earlier.title));
  assert.equal(pulse(t,'Career').aspects[0].entries.length,1);
  assert.equal(pulse(t,'Full lifecycle').aspects[0].entries.length,3);
});

test('Jev evaluates a named statement separately from overall tone and samples older sources',async()=>{
  await import('./helper.mjs');
  const {stage3aClassifyMentions}=await import('../lib/player-jev-pipeline.mjs');
  const items=Array.from({length:6},(_,i)=>report('2026-03-0'+(i+1),'Lee Wing had a great game.'));
  items[0].summary='A teammate spoke. Lee Wing missed his assignments.';
  items[0].tier='T1';
  items[0].jevScored=true;
  const jev=async (state,qs)=>({answers:Object.fromEntries(Object.entries(qs).map(([k,q])=>{
    if(q.type==='noul') return [k,{type:q.type,noul:.97}];
    if(q.type==='score') return [k,{type:q.type,score:4}];
    const options=Object.keys(q.criteria);
    const choice=k.startsWith('aspect_')?'Defense':k.startsWith('position_')?'Criticism':k.startsWith('speaker_')?'Press':options[0];
    return [k,{type:q.type,choice,probabilities:Object.fromEntries(options.map(o=>[o,o===choice?.96:.01]))}];
  }))});
  await stage3aClassifyMentions('Lee Wing',items,jev,{jevStages:[],mentionsClassified:0},{maxToScore:2});
  assert.equal(items.filter(m=>m.assessment).length,2);
  assert.equal(items[0].assessment.passage,'Lee Wing missed his assignments.');
  assert.equal(items[0].assessment.position,'Criticism');
  assert.equal(items.at(-1).net,100);
});

test('peer lenses use measured dimensions and leave incomplete comparisons unranked',()=>{
  const comps=[
    {player:'A',similarity:88,dims:{scoring:0,creation:0,boards:0,efficiency:1,age_center:1,peak_age:1}},
    {player:'B',similarity:77,dims:{scoring:1,creation:1,boards:1,efficiency:0,age_center:.4,peak_age:.2}},
    {player:'C',similarity:74,dims:{age_center:.1,peak_age:0}},
  ];
  const leaders=analysis.peerModes.map(mode=>analysis.rankPeers(comps,mode)[0].player);
  assert.deepEqual(leaders,['A','A','B','C']);
  assert.equal(analysis.rankPeers(comps,'Role').length,2);
  assert.equal(comps[0].similarity,88);
});

test('a teammate who became an opponent has two separately dated records, even without coverage',()=>{
  const common={pid:42,name:'Ray Smith'};
  const rows=analysis.gameRelationships({teammates:[{...common,games:75,first_yr:2003,last_yr:2004}],
    opponents:[{...common,games:5,first_yr:2005,last_yr:2006,playoff_games:3}],
    comps:[{pid:7,player:'A contemporary',h2h:null}]});
  assert.equal(rows.length,1);
  assert.deepEqual(rows[0].events.map(e=>[e.role,e.first_yr,e.games]),[['Teammate',2003,75],['Opponent',2005,5]]);
});

test('a timeline compares dated coverage without claiming a change from unclassified reports',()=>{
  const start=report('2006-03-01','Original account');
  const end=report('2022-10-01','Retrospective');
  const neutral={...report('2019-04-02','News item'),net:null};
  start.net=-50;
  const history=analysis.coverageTimeline([end,neutral,start]);
  assert.deepEqual(history.map(h=>[h.date,h.net]),[['2006',-50],['2019',null],['2022',70]]);
  assert.equal(history[2].source.url,end.url);
  assert.equal(analysis.coverageTimeline([end])[0].date,end.date);
});

test('an incremental update backfills missing topic assessments without replacing earlier tone',async()=>{
  await import('./helper.mjs');
  const {populateProfileWithPipeline}=await import('../lib/player-jev-pipeline.mjs');
  const m={...report('2026-03-20','Lee Wing defended well.'),jevScored:true};
  let requests=0;
  const jevAsk=async(state,qs)=>{
    requests++;
    const answers={};
    for (const [k,q] of Object.entries(qs)) {
      const choice=({aspect_0:'Defense',speaker_0:'Coach',position_0:'Praise'})[k];
      answers[k]={type:'choice',choice,probabilities:Object.fromEntries(Object.keys(q.criteria).map(c=>[c,c===choice?.91:.01]))};
    }
    return {answers};
  };
  const options={profile:{name:'Lee Wing'},stats:{},sectionsToRun:[],mentions:[m],allowExternal:false,jevAsk};
  await populateProfileWithPipeline(options);
  assert.equal(m.assessment?.voice,'Coach');
  assert.equal(m.net,70);
  await populateProfileWithPipeline(options);
  assert.equal(requests,1);
});

test('a corrected or unclear statement drops its earlier assessment even if Jev is unavailable',async()=>{
  await import('./helper.mjs');
  const {stage3aClassifyMentions}=await import('../lib/player-jev-pipeline.mjs');
  const m=report('2026-04-10','Lee Wing was praised for passing.');
  m.jevScored=true;
  m.assessment={passage:m.title,aspect:'Playmaking',position:'Praise',voice:'Coach'};
  m.assessedPassage=m.title;
  m.title='A corrected notice';
  await stage3aClassifyMentions('Lee Wing',[m],null,{});
  assert.equal(m.assessment,undefined);
});

test('a shared surname is insufficient to assign a position about another player',async()=>{
  await import('./helper.mjs');
  const {stage3aClassifyMentions}=await import('../lib/player-jev-pipeline.mjs');
  const m=report('2026-04-10','Lee Winger was praised for passing.');
  m.jevScored=true;
  let calls=0;
  await stage3aClassifyMentions('Lee Wing',[m],async()=>{calls++;throw Error('unexpected call');},{});
  assert.equal(calls,0);
});

test('consecutive Finals and MVP seasons stay together until a team change',()=>{
  const rows=[season(2010,'CLE'),season(2011,'MIA'),season(2012,'MIA'),season(2013,'MIA'),season(2014,'MIA'),season(2015,'CLE')];
  const series=rows.slice(1).map(row=>({yr:row.yr,opponent:row.yr===2011?'DAL':'SAS',stage:'FIN'}));
  const votes=[2012,2013].map(yr=>({yr,winner:true}));
  const chapters=analysis.careerChapters(rows,{series,votes});
  assert.deepEqual(chapters.map(c=>c.years.length),[1,4,1]);
  assert.match(chapters[1].title,/finals/i);
  assert.ok(!chapters[1].title.includes('DAL'));
});
