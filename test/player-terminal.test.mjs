import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './helper.mjs';
import { aggregate, ledgerRows, prepareStats } from '../dashboard/player-stats.js';
import { confidence, pulse } from '../dashboard/player-pulse.js';
import { sections } from '../dashboard/player-slots.js';

const { buildWire, classify, extractCanonicalTeamMentions, retryProfileSection, terminalProfile } = await import('../lib/player-terminal.mjs');
const { identity, discover } = await import('../lib/player-sources.mjs');
const { savePlayerEvidence, referenceFor } = await import('../lib/player-references.mjs');
const { setWarehouseRunner } = await import('../lib/warehouse.mjs');
const { parsePlayerPage } = await import('../lib/bref.mjs');
const { setProfileLlmRunner, PROFILE_LLM_MODEL, PROFILE_LLM_REASONING } = await import('../lib/profile-llm.mjs');
const { profileToEvidenceRecords, summarizeProfile } = await import('../lib/player-profile.mjs');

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
  assert.equal(recent.comparison,'other periods');
  assert.equal(pulse(data,'Career').n,1);
  assert.equal(pulse(data,'Full lifecycle').n,2);
  const laterDebut = { ...data, start: 2004 };
  assert.equal(pulse(laterDebut,'Full lifecycle').n,2);
  assert.equal(pulse(laterDebut,'Career').n,0);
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
  assert.equal(result.status.filter(s=>s.includes('unavailable')).length,5);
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

test('canonical team mentions collapse Nets and Brooklyn Nets into one co-mention entity', async () => {
  assert.deepEqual(extractCanonicalTeamMentions('Nets and Brooklyn Nets eye Pelicans wing New Orleans Pelicans'), ['Brooklyn Nets', 'New Orleans Pelicans']);
  const wire = await buildWire(
    { name: 'Trey Murphy III' },
    ['Michael Porter Jr.'],
    [{
      items: [
        { published: '2026-12-28', title: 'Trey Murphy III draws interest from Nets and Michael Porter Jr. rumors', url: 'https://example.org/a' },
        { published: '2026-12-29', title: 'Brooklyn Nets weigh offer to Pelicans for Trey Murphy III', url: 'https://example.org/b' },
      ],
    }],
    '2026-12-30',
    2027,
    true,
  );
  const p = pulse({ ...wire, start: 2022, end: 2027, today: '2026-12-30' }, '30D');
  const names = p.entities.map(e => e.name);
  assert.ok(names.includes('Brooklyn Nets'));
  assert.ok(!names.includes('Nets'));
  assert.equal(p.entities.find(e => e.name === 'Brooklyn Nets').count, 2);
  assert.equal(p.entities.find(e => e.name === 'Brooklyn Nets').kind, 'team');
  assert.equal(p.entities.find(e => e.name === 'Michael Porter Jr.').kind, 'player');
});

test('chained Jev + DeepSeek V4.1 Flash pipeline populates every slot, handles section timeout + retry, persists to SQLite, and updates incrementally', async t => {
  const pid = 1630530;
  const playerName = 'Trey Murphy III';
  let extraGame = false;
  const newsSnap = {
    items: [
      { published: '2026-12-28', title: 'Trey Murphy III drops 38 points as Brooklyn Nets monitor trade value', summary: 'Murphy buried eight threes for the Pelicans against Brooklyn.', source: 'ESPN', url: 'https://example.org/tm-1' },
      { published: '2026-12-29', title: 'Pelicans coach praises Trey Murphy III work ethic and shooting range', summary: 'Teammates say Murphy lives in the gym.', source: 'The Athletic', url: 'https://example.org/tm-2' },
    ],
  };
  db.setSnapshot('news', '2026-12-29', newsSnap);

  const jevStagesSeen = [];
  const mockJev = async (state, qs) => {
    const answers = {};
    for (const [k, q] of Object.entries(qs)) {
      if (q.type === 'noul') {
        answers[k] = { type: 'noul', noul: k === 'craft' || k === 'persona' || k === 'quote' ? 0.2 : 0.88 };
      } else if (q.type === 'choice') {
        const opts = Object.keys(q.criteria);
        let pick = opts[0];
        if (opts.includes('Analytical')) pick = 'Analytical';
        if (opts.includes('trade_rumor')) pick = 'trade_rumor';
        if (opts.includes('supports')) pick = 'supports';
        if (opts.includes('VERIFIED')) pick = 'VERIFIED';
        if (opts.includes('Press')) pick = 'Press';
        if (opts.includes('Transaction / business')) pick = 'Transaction / business';
        // Simulate one contradiction on k0 if entry contains "FAKE_CONTRADICTION"
        if (k === 'g_0' && JSON.stringify(state).includes('FAKE_CONTRADICTION')) pick = 'contradicts';
        answers[k] = {
          type: 'choice',
          choice: pick,
          probabilities: Object.fromEntries(opts.map(o => [o, o === pick ? 0.88 : (0.12 / Math.max(1, opts.length - 1))])),
          confidence: 0.88,
        };
      } else if (q.type === 'score') {
        const val = k.startsWith('sc_') ? 3.2 : 3.4;
        answers[k] = { type: 'score', score: val, confidence: 0.82 };
      }
    }
    jevStagesSeen.push(Object.keys(qs).join(','));
    return { answers, cost: 0.0001, tokens: 200, model: 'jev-1.16', revision: 'typesafe/jev-1.16-20261216' };
  };

  let failVoiceOnce = true;
  const llmCalls = [];
  setProfileLlmRunner(async req => {
    assert.equal(req.provider, 'opencode-go');
    assert.equal(req.model, PROFILE_LLM_MODEL);
    assert.equal(PROFILE_LLM_MODEL, 'deepseek-v4.1-flash');
    assert.deepEqual(req.reasoning, PROFILE_LLM_REASONING);
    llmCalls.push(req.tag);
    if (req.tag === 'voice_history' && failVoiceOnce) {
      failVoiceOnce = false;
      throw Object.assign(new Error('Timed out generating voice_history section'), { code: 'TIMEOUT' });
    }
    const mk = (text, extra = {}) => ({ text, detail: 'Verified context', sourceId: 'S1', ...extra });
    if (req.tag === 'impact_craft') {
      return {
        model: PROFILE_LLM_MODEL, cost: 0.0002, tokens: { prompt: 300, completion: 200, reasoning: 80 },
        data: {
          tagline: 'High-volume 3-and-D wing stretching defenses past the arc',
          origin: 'Cary Academy → Rice → Virginia → #17 pick in 2021 (NOP)',
          slots: Object.fromEntries([...sections['Tactical and cultural impact'], ...sections.Craft].map((s, i) => [s, mk(i === 0 ? 'FAKE_CONTRADICTION test text' : `${s} grounded detail for ${playerName}`)])),
        },
      };
    }
    if (req.tag === 'persona') {
      return {
        model: PROFILE_LLM_MODEL, cost: 0.0002, tokens: { prompt: 300, completion: 200, reasoning: 80 },
        data: {
          slots: Object.fromEntries([...sections.Tension, ...sections.Behavior, ...sections.Rituals, ...sections.Friction, ...sections['Beyond basketball']].map(s => [s, mk(`${s} documented trait`)])),
        },
      };
    }
    if (req.tag === 'voice_history') {
      return {
        model: PROFILE_LLM_MODEL, cost: 0.0002, tokens: { prompt: 300, completion: 200, reasoning: 80 },
        data: {
          slots: Object.fromEntries([...sections.Voice, ...sections['In their words'], ...sections.Witnesses, ...sections['Myth audit']].map(s => [
            s,
            s.startsWith('Claim') ? mk(`${s} audited`, { verdict: 'VERIFIED', evidence: 'Verified against box score ledger.' }) : mk(`${s} oral history`, { verbatim: false }),
          ])),
        },
      };
    }
    if (req.tag === 'narrative_comentions') {
      return {
        model: PROFILE_LLM_MODEL, cost: 0.0002, tokens: { prompt: 300, completion: 200, reasoning: 80 },
        data: {
          slots: Object.fromEntries(sections.Lineage.map(s => [s, mk(`${s} basketball lineage`)])),
          comentionStories: { 'Brooklyn Nets': { headline: 'Trade deadline wing target', story: 'Brooklyn repeatedly surfaces alongside Trey Murphy III in wing trade chatter.' } },
          clusterStories: { 'Transaction / business': 'Trade interest around Murphy drives current front-office coverage.' },
        },
      };
    }
    if (req.tag === 'peers_enrichment') {
      return {
        model: PROFILE_LLM_MODEL, cost: 0.0002, tokens: { prompt: 300, completion: 200, reasoning: 80 },
        data: {
          peerStories: {
            'Jim Spanarkel': {
              inCommon: 'Both score efficiently on wing touches with similar per-75 output.',
              differences: 'Murphy takes far more threes while Spanarkel lived at the foul line.',
              whoIsPeer: 'Jim Spanarkel (1979–1984) starred at Duke and played five NBA seasons for Philadelphia and Dallas.',
            },
          },
        },
      };
    }
    throw new Error('Unexpected tag ' + req.tag);
  });

  setWarehouseRunner(async action => {
    if (action === 'status') return { available: true };
    if (action === 'player_dossier') {
      return {
        found: true,
        player: { name: playerName, personId: pid, fromYear: 2022, toYear: 2027, brefUrl: 'https://www.basketball-reference.com/players/m/murphtr02.html' },
        career: { Regular: { games: extraGame ? 292 : 291, ppg: 15.6, rpg: 4.3, apg: 2.0, careerHighPts: 44 } },
        teams: [{ team: 'New Orleans Pelicans', from: 2022, to: 2027, games: extraGame ? 292 : 291 }],
        regularHighs: [{ pts: 44, reb: 5, ast: 3, date: '2026-01-24', team: 'NOP', opponent: 'OKC' }],
      };
    }
    if (action === 'player_ledger') {
      return {
        names: ['Michael Porter Jr.', 'Jim Spanarkel'],
        stints: [{ ...stint, yr: 2026, tm: 'NOP', g: extraGame ? 51 : 50, pts: extraGame ? 1020 : 1000 }],
        games: [{ ...stint, yr: 2026, tm: 'NOP', scope: 'Regular', date: extraGame ? '2026-12-30' : '2026-12-28' }],
        targetCareer: { games: extraGame ? 292 : 291, ppg: 15.6, rpg: 4.3, apg: 2.0, pts75: 20.4, rts: 4.1, per: 16.2, ws48: 0.135, ws: 26.2, peakAge: 25, debut: 2022, finale: 2027 },
        comps: [{
          pid: 78214, player: 'Jim Spanarkel', debut: 1980, finale: 1984, similarity: 82.7,
          shared: 'scoring', different: 'creation', sharedTop: ['scoring', 'efficiency', 'rating'], differentTop: ['creation', 'peak_age'],
          dims: { scoring: 0.1, efficiency: 0.2, creation: 1.1 },
          career: { games: 363, ppg: 12.3, rpg: 3.1, apg: 2.4, pts75: 19.8, rts: 3.5, per: 16.0, ws48: 0.128, ws: 22.1, teams: ['PHI', 'DAL'], position: 'SG', allStars: 0, mvps: 0, isHof: false },
          h2h: null,
        }],
        teammates: [{ pid: 1629627, name: 'Zion Williamson', games: 160, first_yr: 2022, last_yr: 2026, playoff_games: 0, teammate_ppg: 24.5 }],
        opponents: [{ pid: 1628983, name: 'Shai Gilgeous-Alexander', games: 14, wins: 5, playoff_games: 4, player_ppg: 17.2, opp_ppg: 30.1 }],
      };
    }
  });
  t.after(() => {
    setWarehouseRunner(null);
    setProfileLlmRunner(null);
    db.deleteSavedPlayerProfile(`person:${pid}`);
    db.deleteSnapshot('news', '2026-12-29');
    db.deleteSnapshot('news', '2026-12-30');
  });

  // 1. Initial build: streams plain-English progress, chains Jev stages, isolates voice_history timeout, saves to SQLite
  const progressEvents = [];
  const first = await terminalProfile(pid, {
    allowExternal: false,
    includeBref: false,
    jevAsk: mockJev,
    onProgress: ev => progressEvents.push(ev),
  });
  assert.ok(progressEvents.length >= 4);
  assert.equal(progressEvents.at(-1).pct, 100);
  assert.match(progressEvents.at(-1).detail,/1 section needs a retry/);
  assert.ok(progressEvents.some(event=>event.detail?.includes('5 of 5 processed') && event.detail.includes('4 ready')));
  assert.ok(!progressEvents.some(event=>event.preview?.ref));
  assert.equal(first.terminal.sectionsStatus.impact_craft.status, 'ok');
  assert.equal(first.terminal.sectionsStatus.persona.status, 'ok');
  assert.equal(first.terminal.sectionsStatus.voice_history.status, 'timeout');
  assert.equal(first.terminal.sectionsStatus.narrative_comentions.status, 'ok');
  assert.equal(first.terminal.sectionsStatus.peers_enrichment.status, 'ok');
  assert.ok(first.terminal.pipeline.jevCalls >= 4, 'multiple chained Jev calls ran');
  assert.ok(first.terminal.pipeline.rejectedSlots >= 1, 'Stage 6 quarantined a contradicted slot');
  assert.equal(first.terminal.ref.facts['Public posture · Guarded ↔ Theatrical'].score, 30, 'Jev Stage 4 calibrated score (3.2 -> +30)');
  assert.match(first.terminal.comentionStories['Brooklyn Nets'].story, /Brooklyn/);
  assert.match(first.terminal.peerStories['Jim Spanarkel'].inCommon, /efficiently/);
  assert.ok(db.getSavedPlayerProfile(pid), 'persisted to SQLite player_profiles');

  // 2. Single-section retry populates ONLY voice_history and persists cleanly
  llmCalls.length = 0;
  const retried = await retryProfileSection({ personId: pid, section: 'voice_history' }, { allowExternal: false, jevAsk: mockJev });
  assert.equal(retried.ok, true);
  assert.deepEqual(llmCalls, ['voice_history']);
  assert.equal(retried.profile.terminal.sectionsStatus.voice_history.status, 'ok');
  for (const slot of Object.values(sections).flat()) {
    assert.ok(retried.profile.terminal.ref.facts[slot]?.text, `slot ${slot} is populated`);
    assert.doesNotMatch(retried.profile.terminal.ref.facts[slot].text, /source needed/i);
  }

  // 3. Reopening without refresh loads instantly from SQLite with zero LLM calls
  llmCalls.length = 0;
  const cached = await terminalProfile(pid, { allowExternal: false, includeBref: false, jevAsk: mockJev });
  assert.equal(cached.terminal.persistence.fromCache, true);
  assert.equal(llmCalls.length, 0);

  // 4. Incremental refresh with NO changes short-circuits cleanly
  llmCalls.length = 0;
  const unchanged = await terminalProfile(pid, { refresh: true, allowExternal: false, includeBref: false, jevAsk: mockJev });
  assert.equal(unchanged.terminal.updateSummary.upToDate, true);
  assert.equal(llmCalls.length, 0);

  // 5. Incremental refresh when a NEW news story arrives updates narrative_comentions ONLY (keeps persona/peers intact)
  db.setSnapshot('news', '2026-12-30', {
    items: [
      { published: '2026-12-30', title: 'Trey Murphy III shines against New York Knicks in shootout', summary: 'Murphy hit six threes.', source: 'ESPN', url: 'https://example.org/tm-3' },
    ],
  });
  llmCalls.length = 0;
  const afterNews = await terminalProfile(pid, { refresh: true, allowExternal: false, includeBref: false, jevAsk: mockJev });
  assert.equal(afterNews.terminal.updateSummary.mode, 'incremental');
  assert.equal(afterNews.terminal.updateSummary.newArticles, 1);
  assert.deepEqual(afterNews.terminal.updateSummary.sectionsUpdated, ['narrative_comentions']);
  assert.deepEqual(llmCalls, ['narrative_comentions']);

  // 6. Incremental refresh when a NEW game is played updates stats-dependent sections only
  extraGame = true;
  llmCalls.length = 0;
  const afterGame = await terminalProfile(pid, { refresh: true, allowExternal: false, includeBref: false, jevAsk: mockJev });
  assert.equal(afterGame.terminal.updateSummary.statsChanged, true);
  assert.equal(afterGame.terminal.updateSummary.newGames, 1);
  assert.ok(afterGame.terminal.updateSummary.sectionsUpdated.includes('impact_craft'));
  assert.ok(afterGame.terminal.updateSummary.sectionsUpdated.includes('peers_enrichment'));
  assert.ok(!afterGame.terminal.updateSummary.sectionsUpdated.includes('persona'));

  // 7. Saved profile flows directly into profileToEvidenceRecords & summarizeProfile for Ideas/Posts
  const evRecords = profileToEvidenceRecords(afterGame);
  assert.ok(evRecords.some(r => r.kind === 'Saved Dossier'));
  assert.ok(evRecords.some(r => r.kind === 'Co-mention Story' && r.speculative));
  const summary = summarizeProfile(afterGame);
  assert.ok(summary.savedDossier?.tagline);
});

test('concurrent section retries merge atomically and preserved facts are never overwritten against shifted manifests', async t => {
  const pid = 1630531;
  const playerName = 'Concurrent Test Player';
  const preservedText = 'Original preserved signature move from prior build.';
  const preservedUrl = 'https://example.org/original-source';

  db.savePlayerProfile({
    profileKey: `person:${pid}`,
    personId: pid,
    playerName,
    state: 'ACTIVE',
    schemaVersion: 2,
    statsFingerprint: 'fp-a',
    newsFingerprint: 'fp-b',
    sectionsStatus: {
      impact_craft: { status: 'ok' },
      persona: { status: 'timeout', error: 'Timed out' },
      voice_history: { status: 'timeout', error: 'Timed out' },
      narrative_comentions: { status: 'ok' },
      peers_enrichment: { status: 'ok' },
    },
    profile: {
      found: true,
      name: playerName,
      personId: pid,
      bio: { name: playerName, brefUrl: 'https://www.basketball-reference.com/players/t/testpl01.html', accolades: [] },
      career: { Regular: { games: 100, ppg: 14.0, rpg: 4.0, apg: 2.0 } },
      regularHighs: [],
      playoffHighs: [],
      teams: [],
      honors: [],
      news: { local: [], web: [] },
      history: { milestones: [] },
      trends: { videos: [], searches: [], social: [] },
      league: { injuries: [], moves: [], recentGames: [] },
      sourcesConsulted: [],
      terminal: {
        stats: { lines: [], records: { Regular: { highs: {}, thresholds: [0, 0, 0], games: 0 }, Playoffs: { highs: {}, thresholds: [0, 0, 0], games: 0 } }, series: [], votes: [], honors: [], comps: [] },
        start: 2024, end: 2027, today: '2026-12-30', state: 'ACTIVE',
        ref: {
          facts: {
            'Signature move': {
              text: preservedText,
              detail: 'Original detail',
              title: 'Original Source',
              url: preservedUrl,
              date: '2025',
              category: 'Press & oral history',
              sourceId: 'S1',
              autoPopulated: true,
              jevCheck: { verdict: 'supports', supports: 0.95, contradicts: 0 },
            },
          },
        },
        discovery: [], status: [], mentions: [], census: {}, warehouse: true,
        comentionStories: {}, clusterStories: {}, peerStories: {},
        sectionsStatus: {
          impact_craft: { status: 'ok' },
          persona: { status: 'timeout', error: 'Timed out' },
          voice_history: { status: 'timeout', error: 'Timed out' },
          narrative_comentions: { status: 'ok' },
          peers_enrichment: { status: 'ok' },
        },
      },
    },
  });

  // Mock Jev flags EVERYTHING as contradicts to prove preserved facts are NOT re-verified/clobbered
  const adversarialJev = async (_state, qs) => {
    const answers = {};
    for (const [k, q] of Object.entries(qs)) {
      if (q.type === 'noul') answers[k] = { type: 'noul', noul: 0.8 };
      else if (q.type === 'score') answers[k] = { type: 'score', score: 2, confidence: 0.8 };
      else if (q.type === 'choice') {
        const opts = Object.keys(q.criteria);
        const pick = opts.includes('supports') ? 'supports' : opts[0];
        answers[k] = { type: 'choice', choice: pick, probabilities: Object.fromEntries(opts.map(o => [o, o === pick ? 0.9 : 0.1 / Math.max(1, opts.length - 1)])), confidence: 0.9 };
      }
    }
    return { answers, cost: 0, tokens: 50, model: 'jev-1.16', revision: 'typesafe/jev-1.16-20261216' };
  };

  setProfileLlmRunner(async req => {
    // Stagger completion times so the slower retry finishes second against the saved record
    await new Promise(r => setTimeout(r, req.tag === 'persona' ? 40 : 10));
    if (req.tag === 'persona') {
      return {
        model: PROFILE_LLM_MODEL, cost: 0, tokens: { prompt: 50, completion: 50, reasoning: 10 },
        data: { slots: Object.fromEntries([...sections.Tension, ...sections.Behavior, ...sections.Rituals, ...sections.Friction, ...sections['Beyond basketball']].map(s => [s, { text: `Retried persona ${s}`, detail: 'OK', sourceId: 'S1' }])) },
      };
    }
    if (req.tag === 'voice_history') {
      return {
        model: PROFILE_LLM_MODEL, cost: 0, tokens: { prompt: 50, completion: 50, reasoning: 10 },
        data: { slots: Object.fromEntries([...sections.Voice, ...sections['In their words'], ...sections.Witnesses, ...sections['Myth audit']].map(s => [s, s.startsWith('Claim') ? { text: `Retried ${s}`, verdict: 'VERIFIED', evidence: 'Ledger', sourceId: 'S1' } : { text: `Retried voice ${s}`, detail: 'OK', verbatim: false, sourceId: 'S1' }])) },
      };
    }
    throw new Error('Unexpected tag ' + req.tag);
  });

  t.after(() => {
    setProfileLlmRunner(null);
    db.deleteSavedPlayerProfile(`person:${pid}`);
  });

  const [r1, r2] = await Promise.all([
    retryProfileSection({ personId: pid, section: 'persona' }, { allowExternal: false, jevAsk: adversarialJev }),
    retryProfileSection({ personId: pid, section: 'voice_history' }, { allowExternal: false, jevAsk: adversarialJev }),
  ]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);

  const finalSaved = db.getSavedPlayerProfile(pid);
  assert.equal(finalSaved.sectionsStatus.persona.status, 'ok');
  assert.equal(finalSaved.sectionsStatus.voice_history.status, 'ok');
  assert.equal(finalSaved.profile.terminal.ref.facts['Public contrast'].text, 'Retried persona Public contrast');
  assert.equal(finalSaved.profile.terminal.ref.facts['Delivery'].text, 'Retried voice Delivery');
  assert.equal(finalSaved.profile.terminal.ref.facts['Signature move'].text, preservedText);
  assert.equal(finalSaved.profile.terminal.ref.facts['Signature move'].url, preservedUrl);
});

test('Refine, retry, update and full rebuild keep the cumulative source split in SQLite', async t => {
  const pid = 980099;
  const name = 'Test Wing';
  const day = '2023-12-01';
  let partial = false;
  setWarehouseRunner(async action => {
    if (action === 'status') return { available: true };
    if (action === 'player_dossier') return { found: true, player: { name, personId: pid, fromYear: 2001 } };
    if (action === 'player_ledger') return {
      stints: partial ? [{ ...stint, g: 1 }] : [stint, { ...stint, yr: 2002 }],
      comps: partial ? [] : [{ pid: 77, player: 'Original Peer', similarity: 70 }],
    };
  });
  t.after(() => {
    setWarehouseRunner(null);
    setProfileLlmRunner(null);
    db.deleteSavedPlayerProfile('person:' + pid);
    db.deleteSnapshot('news', day);
  });
  const items = ['News', 'Teammate', 'Podcast'].map((section, i) => ({
    title: name + ' in ' + section, section, url: 'https://example.org/wing/' + i,
    published: day, summary: 'A detailed account of the season.',
  }));
  db.setSnapshot('news', day, { items });
  const offline = { allowExternal: false, includeBref: false };
  const first = await terminalProfile(pid, offline);
  assert.deepEqual(first.terminal.mentions.map(m => m.tier), ['T1', 'T2', 'T3']);
  const saved = db.getSavedPlayerProfile(pid);
  const original = saved.profile.terminal;
  // Legacy profiles recorded the speaker but left a news result in T1.
  original.mentions[1].tier = 'T1';
  original.mentions[1].jevScored = true;
  original.mentions[1].net = 37;
  original.peerStories['Original Peer'] = { inCommon: 'Detailed earlier comparison' };
  original.ref.facts.Tactics = { text: 'Earlier reading', url: 'https://example.org/old', title: 'Old source' };
  db.savePlayerProfile(saved);

  const legacy = await terminalProfile(pid, offline);
  assert.equal(legacy.terminal.mentions[1].tier, 'T2');
  assert.equal(legacy.terminal.mentions[1].net, 37);
  assert.equal(legacy.terminal.mentions.length, 3);

  // A rolling feed drops two pages and reprints the interview without metadata.
  db.setSnapshot('news', day, { items: [{ ...items[1], section: '', summary: '' }] });
  partial = true;
  const queries = [];
  const refine = results => terminalProfile(pid, {
    refineTone: true, allowExternal: true,
    reader: async () => { throw Error('provider down'); },
    searchWeb: async (q, opts) => { queries.push([q,opts.afterDate]); return { results }; },
  });
  const discussion = { title: name + ' fan debate', url: 'https://www.reddit.com/r/nba/comments/demo', date: day };
  const leads = Array.from({ length: 16 }, (_,i) => ({ title: name + ' feature ' + i, url: 'https://example.org/feature/' + i }));
  const [more, again] = await Promise.all([refine([discussion, ...leads]), refine([{ ...discussion, url: discussion.url + '/' }])]);
  assert.equal(queries.length, 8);
  assert.ok(queries.every(([,after]) => !after));
  assert.equal(more.terminal.updateSummary.newArticles, 1);
  assert.equal(again.terminal.updateSummary.newArticles, 0);
  assert.deepEqual(again.terminal.census, more.terminal.census);
  assert.deepEqual(again.terminal.ref.facts, original.ref.facts);
  assert.deepEqual(again.terminal.pendingNews, ['W4']);
  const failure = await terminalProfile(pid, { ...offline, refineTone: true, jevAsk: async () => ({ answers: {} }) });
  assert.equal(failure.terminal.updateSummary.searchUnavailable, true);
  assert.deepEqual(failure.terminal.mentions, again.terminal.mentions);
  assert.deepEqual(failure.terminal.pendingNews, ['W4']);
  const update = await terminalProfile(pid, { ...offline, refresh: true });
  assert.ok(update.terminal.updateSummary.sectionsUpdated.includes('narrative_comentions'));
  assert.equal(update.terminal.updateSummary.newGames, 0);
  assert.equal(update.terminal.stats.lines.length, 2);
  assert.equal(update.terminal.stats.lines[0].g, stint.g);
  assert.equal(update.terminal.stats.comps[0].player, 'Original Peer');
  assert.deepEqual(update.terminal.pendingNews, []);
  assert.ok((await terminalProfile(pid, { ...offline, refresh: true })).terminal.updateSummary.upToDate);

  setProfileLlmRunner(async () => ({ data: { slots: { Tactics: { text: 'New interpretation', sourceId: 'S1' } } } }));
  const retry = await retryProfileSection({ personId: pid, section: 'impact_craft' },
    { ...offline, jevAsk: async () => { throw Error('offline'); } });
  assert.equal(retry.profile.terminal.ref.facts.Tactics.text, 'New interpretation');
  setProfileLlmRunner(null);
  await terminalProfile(pid, { ...offline, rebuild: true });
  const reopened = await terminalProfile(pid, offline);
  const end = reopened.terminal;
  assert.equal(end.persistence.fromCache, true);
  assert.equal(end.persistence.lastNewsDate, day);
  assert.deepEqual(end.mentions.map(m => m.tier), ['T1', 'T2', 'T3', 'T4']);
  assert.equal(end.mentions[1].net, 37);
  assert.equal(end.mentions[1].summary, items[1].summary);
  assert.equal(end.mentions[1].jevScored, true);
  assert.equal(end.peerStories['Original Peer'].inCommon, 'Detailed earlier comparison');
  assert.equal(end.ref.facts.Tactics.text, 'New interpretation');
  assert.equal(end.earlier.find(f => f.label === 'Tactics').value.url, 'https://example.org/old');
  assert.deepEqual(end.census, again.terminal.census);
  assert.ok(leads.every(r => end.discovery.some(d => d.url === r.url)));
  assert.equal(reopened.news.local.length, 3);
});

for (const mode of ['refresh', 'rebuild']) {
  test(`${mode} clears a departed player's current roster and refreshes offline facts`, async t => {
    const personId = mode === 'refresh' ? 980100 : 980101;
    const name = 'Former Guard';
    let games = 10;
    setWarehouseRunner(async action => {
      if (action === 'status') return { available: true };
      if (action === 'player_dossier') return {
        found: true, player: { name, personId, fromYear: 2000, toYear: 2001 },
        career: { Regular: { games, ppg: 10, rpg: 2, apg: 4 } },
      };
      if (action === 'player_ledger') return { stints: [{ ...stint, g: games, pts: games * 10 }] };
    });
    t.after(() => {
      setWarehouseRunner(null);
      db.deleteSavedPlayerProfile('person:' + personId);
    });
    const load = (players, options) => terminalProfile(personId, {
      allowExternal: false, includeBref: false, corpora: { roster: { players } }, ...options,
    });
    const roster = [{ name, team: 'Atlanta Hawks', jersey: '9' }];
    const first = await load(roster);
    assert.equal(first.terminal.state, 'ACTIVE');
    assert.match(first.terminal.ref.facts.Habits.text, /10 regular-season games/);
    const saved = db.getSavedPlayerProfile(personId);
    const authored = { text: 'Scouted as a passer', url: 'https://example.org/scout', title: 'Scouting report' };
    saved.profile.terminal.ref.facts.Tactics = authored;
    db.savePlayerProfile(saved);
    const unavailable = await load(undefined, { [mode]: true });
    assert.equal(unavailable.bio.currentTeam, 'Atlanta Hawks');
    games = 11;
    const updated = await load(roster, { [mode]: true });
    assert.match(updated.terminal.ref.facts.Habits.text, /11 regular-season games/);
    assert.ok(updated.terminal.earlier.some(f => f.label === 'Habits' && f.value.text === first.terminal.ref.facts.Habits.text));
    await load([], { [mode]: true });
    const reopened = await terminalProfile(personId);
    assert.equal(reopened.league.roster, null);
    assert.deepEqual(reopened.league.rosterHistory, [first.league.roster]);
    assert.equal(reopened.bio.currentTeam, null);
    assert.equal(reopened.bio.currentJersey, null);
    assert.equal(reopened.terminal.state, 'RETIRED');
    assert.doesNotMatch(reopened.terminal.ref.facts.Ventures.text, /Atlanta Hawks/);
    assert.deepEqual(reopened.terminal.ref.facts.Tactics, authored);
  });
}

test('peer testimony requires attribution and preserves broadcast and discussion formats', async () => {
  const stories = [
    ['The coach and Pete Maravich in Atlanta'],
    ['Jazz teammates share memories of Pete Maravich'],
    ['Cedric Maxwell recalls playing against Pete Maravich'],
    ['Pete Maravich and Cedric Maxwell in Boston'],
    ['Cedric Maxwell on Pete Maravich', 'Podcast'],
    ['Fans debate Pete Maravich', 'Discussion'],
    ['LSU wins at the Pete Maravich Assembly Center'],
    ['Cedric Maxwell on Pete Maravich'],
  ];
  const items = stories.map(([title, section], i) => ({
    title: i === 4 ? 'Podcast with ' + title : title, section, published:'2020-01-02', url:'https://example.com/' + i,
  }));
  const { mentions } = await buildWire({ name:'Pete Maravich' }, ['Cedric Maxwell'], [{ items }], '2026-01-01', 1980, false);
  assert.deepEqual(mentions.map(m => m.tier), ['T1','T2','T2','T1','T3','T4','T2']);
  assert.equal(mentions.filter(m => m.voice === 'Peer').length, 3);
});
