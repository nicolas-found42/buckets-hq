import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './helper.mjs';
import { pulse } from '../dashboard/player-pulse.js';
import { prepareStats, aggregate } from '../dashboard/player-stats.js';

const { buildWire, terminalProfile, classify, computeStatsFingerprint, computeNewsFingerprint } =
  await import('../lib/player-terminal.mjs');
const { retainStats } = await import('../lib/player-retention.mjs');
const { setWarehouseRunner } = await import('../lib/warehouse.mjs');

const today = '2026-12-15';
const name = 'Test Wing';
const story = (i, who = name, published = today) =>
  ({ title: who + ' report ' + i, url: 'https://example.org/' + i, published });
const rows = (n, f) => Array.from({length:n}, (_,i) => f(i));
async function sample(items, web = []) {
  return { ...await buildWire({ name, news: { web } }, ['Test Guard'], [{items}], today, 2026, true),
    start: 2020, end: 2026, today };
}

test('player searches expand the reading list without changing monitored share or attention', async () => {
  const feed = [
    ...rows(100, i => story(i, i ? 'Test Guard' : name)),
    story(100, name, '2026-11-12'), story(101, name, '2026-11-13'),
    story(102, 'Test Guard', '2026-10-11'),
  ];
  const base = pulse(await sample(feed), '30D');
  const more = pulse(await sample(feed, rows(99, i => story(200+i))), '30D');
  assert.equal(base.share, 1);
  assert.equal(more.n, 100);
  assert.equal(more.share, 1);
  assert.equal(more.attention, base.attention);
  assert.equal(more.z, base.z);
  assert.equal(more.monitored, 1);
  assert.equal(pulse(await sample([], [story(1)]), '30D').share, null);
});

test('confidence uses classified coverage and independent outlets, and excludes negated praise', async () => {
  const many = await sample(rows(100, i => story(i)));
  many.mentions[0].net = 100;
  const result = pulse(many, '30D');
  assert.equal(result.confidence, 'LOW');
  assert.equal(result.delta, null);
  assert.equal(classify('Test Wing is not the greatest').net, null);
  for (const m of many.mentions) m.net = 50;
  assert.equal(pulse(many, '30D').confidence, 'LOW');
  many.mentions.forEach((m,i) => { m.url = 'https://source'+i+'.example.org/story'; m.jevScored = true; });
  assert.equal(pulse(many, '30D').confidence, 'HIGH');
  assert.equal(pulse(many, 'Full lifecycle').delta, null);
});

test('cached profiles use the current New York date without rewriting saved research', async () => {
  const old = '2020-01-02';
  const t = await sample([story(1,name,old)]);
  db.savePlayerProfile({ profileKey:'person:91221', personId:91221, playerName:name, schemaVersion:2,
    profile:{name,found:true,terminal:{...t,today:old}} });
  const {terminal} = await terminalProfile(91221,{allowExternal:false});
  assert.equal(terminal.today, new Date().toLocaleDateString('en-CA', {timeZone:'America/New_York'}));
  assert.equal(pulse(terminal,'30D').n, 0);
  assert.equal(pulse(terminal,'Full lifecycle').n, 1);
  assert.equal(db.getSavedPlayerProfile(91221).profile.terminal.today, old);
});

const row = { scope:'Regular', yr:2026, tm:'AAA', g:10, mp:220, pts:140, ast:15 };
test('a complete correction lowers the record and threshold count while a shorter log does not', () => {
  const game = (date, pts) => ({...row, date, pts});
  const old = prepareStats({games:[game('2026-02-01',51), game('2026-02-02',48)]});
  const correction = retainStats(prepareStats({games:[game('2026-02-01',49), game('2026-02-02',48)]}), old);
  assert.equal(correction.records.Regular.highs.pts.pts, 49);
  assert.deepEqual(correction.records.Regular.thresholds,[2,2,0]);
  assert.equal(correction.lines[0].pts,97);
  const partial = retainStats(prepareStats({games:[game('2026-02-02',48)]}), correction);
  assert.equal(partial.records.Regular.highs.pts.pts,49);
  assert.deepEqual(partial.records.Regular.thresholds,[2,2,0]);
});

test('a complete multi-team page adds a new stint once and retires obsolete ranks', () => {
  const traded = { ...row, tm:'BBB', g:5, mp:110, pts:70 };
  const stints = [{...row, franchise:1,points_rank:1,pts_rank:1}];
  const result = prepareStats({stints},[traded,row]);
  assert.equal(aggregate(result.lines).g,15);
  assert.equal(aggregate(result.lines).pts,210);
  assert.equal(result.lines[0].franchise,1);
  assert.equal(result.lines[0].pts_rank,undefined);
  assert.equal(result.lines[0].points_rank,undefined);
  assert.equal(prepareStats({stints},[{...row,tm:'OLD'},traded]).lines.length,1);
  assert.equal(prepareStats({stints},[row,{...traded,mp:null}]).lines.length,1);
});

test('corrections matter even when games, points, URL and publication date stay fixed', () => {
  const fingerprint = obj => computeStatsFingerprint({lines:[row], ...obj}).fingerprint;
  assert.notEqual(fingerprint({}), fingerprint({lines:[{...row,ast:17}]}));
  assert.notEqual(fingerprint({votes:[{share:.1}]}), fingerprint({votes:[{share:.12}]}));
  assert.equal(fingerprint({through:'Monday'}),fingerprint({through:'Tuesday'}));
  const news = summary => computeNewsFingerprint([{ date:today, url:story(1).url, summary }]).fingerprint;
  assert.notEqual(news('Original'),news('Correction'));
});

test('corrected reporting at an existing URL refreshes the story once, retaining the prior text', async t => {
  const pid = 91222;
  let ast = 12;
  setWarehouseRunner(async action => {
    if (action === 'status') return {available:true};
    if (action === 'player_dossier') return {found:true,player:{name,personId:pid,fromYear:2025}};
    if (action === 'player_ledger') return {stints:[{...row,ast}]};
  });
  t.after(() => setWarehouseRunner(null));
  const options = {allowExternal:false, includeBref:false,refresh:true};
  const report = (title, summary) => db.setSnapshot('news', today, { items: [{...story(333), title:name+' '+title, summary}] });
  report('wins', 'A brilliant finish in overtime.');
  const before = (await terminalProfile(pid,options)).terminal;
  report('loses', 'Correction.');
  const update = (await terminalProfile(pid,options)).terminal;
  assert.equal(update.updateSummary.newArticles,0);
  assert.equal(update.updateSummary.revisedArticles,1);
  assert.equal(update.mentions[0].summary,'Correction.');
  assert.ok(update.mentions[0].net < 0);
  assert.equal(update.mentions[0].id,before.mentions[0].id);
  assert.equal(update.mentions[0].revisions[0].summary,'A brilliant finish in overtime.');
  assert.ok(update.updateSummary.sectionsUpdated.includes('narrative_comentions'));
  assert.ok((await terminalProfile(pid,options)).terminal.updateSummary.upToDate);
  ast++;
  const fixed = (await terminalProfile(pid,options)).terminal;
  assert.ok(fixed.updateSummary.statsChanged);
  assert.equal(fixed.updateSummary.newGames,0);
  assert.ok(fixed.updateSummary.sectionsUpdated.includes('voice_history'));
  assert.ok((await terminalProfile(pid,options)).terminal.updateSummary.upToDate);
});

test('a revised article invalidates its approval even if the new check rejects it', async t => {
  const { setProfileLlmRunner } = await import('../lib/profile-llm.mjs');
  setProfileLlmRunner(async () => ({data:{slots:{}}}));
  t.after(() => setProfileLlmRunner(null));
  const pid = 91223, article = story(42);
  setWarehouseRunner(async action => {
    if (action === 'status') return {available:true};
    if (action === 'player_dossier') return {found:true,player:{name,personId:pid,fromYear:2025}};
    if (action === 'player_ledger') return {stints:[row]};
  });
  t.after(() => setWarehouseRunner(null));
  const options = {allowExternal:false,includeBref:false,refresh:true};
  db.setSnapshot('news', today,{items:[{...article,summary:'A win.'}]});
  await terminalProfile(pid,options);
  const old = db.getSavedPlayerProfile(pid);
  old.profile.terminal.ref.facts.Tactics = {
    text:'A win.', autoPopulated:true, url:article.url,
    jevCheck:{verdict:'supports',url:article.url,excerpt:'A win.',statement:'A win.',verbatim:false},
  };
  db.savePlayerProfile(old);
  db.setSnapshot('news',today,{items:[{...article,summary:'Loss.'}]});
  const changed = await terminalProfile(pid,{...options,jevAsk:async (state,qs) => {
    if (!state.checks) throw Error('unavailable');
    return {answers:Object.fromEntries(Object.entries(qs).map(([key,q])=>[key,q.type==='noul'
      ? {type:'noul',noul:0}
      : {type:'choice',choice:'contradicts',confidence:1,probabilities:{supports:0,contradicts:1,partial:0,unsupported:0}}]))};
  }});
  const current = changed.terminal.ref.facts.Tactics;
  assert.equal(current.jevCheck?.verdict,'contradicts');
  assert.equal(current.jevCheck.excerpt,'Loss.');
  assert.ok(changed.terminal.earlier.some(r=>r.label==='Tactics' && r.value.jevCheck?.verdict==='supports'));
});

test('a pre-debut search does not change full lifecycle share and old mixed counts are never used', async () => {
  const items = [story(1), story(2,'Test Guard','2018-01-01')];
  const base = await sample(items);
  const expanded = await sample(items,[story(3,name,'2017-12-01')]);
  assert.equal(pulse(expanded,'Full lifecycle').share, pulse(base,'Full lifecycle').share);
  delete expanded.monitoredCounts;
  assert.equal(pulse(expanded,'30D').share, null);
});

test('a corrected high that falls out of the official leaderboard moves to history', async () => {
  const { retainProfile } = await import('../lib/player-retention.mjs');
  const profile = (date,pts) => ({ bio:{}, league:{}, career:{Regular:{games:50}},
    regularHighs:[{date,pts,team:'AAA',opponent:'BBB'}] });
  const next = profile('2026-01-02',50);
  retainProfile(next, profile('2026-01-01',51));
  assert.equal(next.regularHighs[0].pts,50);
  assert.equal(next.highHistory[0].pts,51);
});

test('a shorter search correction replaces cached wording but missing text keeps it', async () => {
  const { expandSourcesForProfile } = await import('../lib/player-sources.mjs');
  const profile = {name:'Example Player',personId:91224,bio:{}};
  const query = text => expandSourcesForProfile(profile, {refresh:true,allowExternal:true,
    searchWeb:async () => ({results:[{...story(234,profile.name),date:today,text}]})});
  await query('The first version says the team won.');
  const revised = await query('Correction: loss.');
  assert.equal(revised.results[0].snippet,'Correction: loss.');
  assert.equal((await query('')).results[0].snippet,'Correction: loss.');
});

test('a different partial log with the same number of games cannot lower a saved record', () => {
  const log = (date,pts) => prepareStats({games:[{...row,date,pts}]});
  const partial = retainStats(log('2026-02-03',12),log('2026-02-01',51));
  assert.equal(partial.records.Regular.highs.pts.pts,51);
  assert.deepEqual(partial.records.Regular.thresholds,[1,1,1]);
});

test('a gap in one box score column preserves only that high across repeated refreshes', () => {
  for (const scope of ['Regular','Playoffs']) {
    for (const key of ['trb','ast','fg','ft','mp']) {
      const log = value => prepareStats({games:[
        {...row, scope, date:'2026-01-01', pts:value === 20 ? 51 : 49, [key]:value},
        {...row, scope, date:'2026-01-02', pts:42, [key]:5},
      ]});
      let saved = log(20);
      for (let i=0; i<2; i++) {
        saved = retainStats(log(null), JSON.parse(JSON.stringify(saved)));
        const record = saved.records[scope];
        assert.equal(record.highs[key][key],20,scope+' '+key);
        assert.equal(record.highs[key].date,'2026-01-01');
        assert.equal(record.highs.pts.pts,49);
        assert.deepEqual(record.thresholds,[2,2,0]);
      }
      assert.equal(retainStats(log(0),saved).records[scope].highs[key][key],5);
    }
  }
});

test('a new game cannot mask a lost scoring date or prevent a new verifiable high', () => {
  const log = (first, extra = []) => prepareStats({games:[
    {...row,date:'2026-01-01',pts:first,trb:first === null ? null : 20},
    {...row,date:'2026-01-02',pts:40,trb:5},
    ...extra,
  ]});
  const extra = [{...row,date:'2026-01-03',pts:10,trb:22}];
  let saved = log(51);
  for (let i=0; i<2; i++) {
    saved = retainStats(log(null,extra),saved);
    assert.equal(saved.records.Regular.highs.pts.pts,51);
    assert.deepEqual(saved.records.Regular.thresholds,[2,2,1]);
    assert.equal(saved.records.Regular.highs.trb.trb,22);
  }
  const repaired = retainStats(log(49,extra),saved);
  assert.equal(repaired.records.Regular.highs.pts.pts,49);
  assert.deepEqual(repaired.records.Regular.thresholds,[2,2,0]);
});

test('historic gaps allow corrections to known games and legacy records survive partial refreshes', () => {
  const log = trb => prepareStats({games:[
    {...row,date:'2026-01-01',trb:null},
    {...row,date:'2026-01-02',trb},
    {...row,date:'2026-01-03',trb:5},
  ]});
  assert.equal(retainStats(log(15),log(20)).records.Regular.highs.trb.trb,15);
  const legacy = log(20);
  const {games,highs,thresholds} = legacy.records.Regular;
  legacy.records.Regular = {games,highs,thresholds};
  assert.equal(retainStats(log(null),legacy).records.Regular.highs.trb.trb,20);
  const differentDates = prepareStats({games:[1,3,4].map(n => ({...row,date:'2026-01-0'+n,trb:5}))});
  assert.equal(retainStats(differentDates,legacy).records.Regular.highs.trb.trb,20);
});
