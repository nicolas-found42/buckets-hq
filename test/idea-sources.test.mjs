import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { root } from './helper.mjs';
const { researchSources, savedPublishers, storySources, publisher, statisticalPage, discoveredNews } = await import('../lib/idea-sources.mjs');
const { shortlist } = await import('../lib/refine.mjs');
const now = Date.parse('2026-12-24T12:00:00Z');
const tmac = 'Tracy McGrady', pete = 'Pete Maravich';
const story = (host, title, date, path = 'story') => ({ url: 'https://' + host + '/' + path, title, date, text: 'NBA career scoring night' });
const jevAsk = async (state, qs) => ({
  model: 'jev-1.16', cost: .01,
  answers: Object.fromEntries(Object.keys(qs).map((key, i) => [key, { type: 'noul',
    noul: key.startsWith('news') ? .97 : state.records[i].title?.includes('Football') ? .2 : .96 - i * .01 }])),
});

test('each stale subject gets a fresh search. Jev screens publishers before persistent reuse', async () => {
  const calls = [];
  const webSearch = async (q, opts) => {
    calls.push([q, opts.site]);
    return { results: [
      story('archive.org', pete + ' remembered by teammates', '1977-02-25'),
      story('www.archive.org', pete + ' remembered by teammates', '1977-02-25', 'story?utm_source=ref'),
      story('nba.com', tmac + ' reflects on his toughest defender', '2026-12-23'),
      story('old.com', pete + ' biography'),
      story('other.net', 'Football'),
      story('example.org', 'NBA betting'),
      story('www.basketball-reference.com', 'Box score'), story('youtu.be', 'Highlights'),
      story('127.0.0.1', 'Local'), story('reddit.com', 'Thread'),
    ] };
  };
  const topic = 'T-Mac vs Pistol Pete';
  const saved = await researchSources(topic, [tmac, pete], [], { now, webSearch, jevAsk });
  assert.equal(calls.length, 5);
  for (const name of [tmac, pete]) assert.ok(calls.some(([q]) => q.includes(name) && q.includes('after:2026-12-17')));
  assert.deepEqual(saved.stale, [tmac, pete]);
  assert.deepEqual(savedPublishers().map(s => s.site).sort(), ['archive.org','nba.com','old.com']);
  assert.deepEqual(discoveredNews(now).map(x => x.source), ['nba.com']);
  const replay = await researchSources(topic, [pete, tmac], [], { now, webSearch, jevAsk });
  assert.equal(replay.cached, true);
  assert.equal(replay.cost, 0);
  assert.equal(calls.length, 5);
  await researchSources(topic, [pete, tmac], [], { now: now + 7 * 3600000, webSearch, jevAsk });
  assert.ok(calls.slice(5).some(([, site]) => saved.publishers.includes(site)));
  assert.equal(calls.slice(5).filter(([q]) => q.includes('after:')).length, 1);
  const count = execFileSync(process.execPath, ['--input-type=module', '-e',
    "import {savedPublishers} from './lib/idea-sources.mjs'; console.log(savedPublishers().length)"],
    { env: { ...process.env, HQ_ROOT: root }, encoding: 'utf8' });
  assert.equal(Number(count), 3);
});

test('thin searches target other sites and unavailable Jev cannot promote a source', async () => {
  const sites = [];
  const res = await researchSources('Retired scorers', [], [], { now,
    webSearch: async (_, { site }) => {
      if (!site) throw Error('unavailable');
      sites.push(site);
      return { results: [story(site, 'A new profile', '2026-12-23','new')] };
    },
    jevAsk: async () => { throw Error('no budget'); },
  });
  assert.equal(new Set(sites).size, 2);
  assert.ok(sites.includes('nba.com'));
  assert.ok(res.failed.includes('Jev'));
  assert.equal(res.records.length, 0);
  assert.ok(!savedPublishers().some(s => s.articles.some(a => a.url.endsWith('/new'))));
});

test('two outside domains survive the shortlist even with one kind and repeated subdomains', async () => {
  const rows = ['www.one.com', 'm.one.com', 'news.one.com', 'two.co.uk'].map(site =>
    ({ kind: 'Web', context: true, url: 'https://' + site + '/story', text: 'Scoring duel' }));
  const selected = await shortlist({ title: 'Scoring duel' }, rows, jevAsk);
  assert.deepEqual(storySources(selected).map(publisher), ['one.com', 'two.co.uk']);
  assert.equal(publisher({ ...rows[0], kind: 'NBA Warehouse' }), '');
  assert.equal(publisher({ ...rows[0], speculative: true }), '');
});

test('the news wire includes dated reporting once and never promotes a recently indexed stats page', async t => {
  const { ingestNews } = await import('../lib/ingest.mjs');
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  const results = [
    story('stats.org', 'Oscar Robertson player reference', '2026-12-24'),
    story('press.org', 'Oscar Robertson interview', '2026-12-23'),
  ];
  const result = await researchSources('Oscar Robertson record', ['Oscar Robertson'], [], {
    now, webSearch: async () => ({ results }), jevAsk: async (state, qs) => {
      const response = await jevAsk(state, qs);
      response.answers.news0.noul = .01;
      return response;
    },
  });
  assert.equal(result.fresh, 1);
  const wire = await ingestNews('2026-12-24');
  assert.equal(wire.items.filter(i => i.url === results[1].url).length, 1);
  assert.ok(!wire.items.some(i => i.url === results[0].url));
});

test('stale searches contact public indexes and all three configured services and retain independent evidence on partial failure', async t => {
  const keys = ['KEENABLE_API_KEY', 'TINYFISH_API_KEY', 'FIRECRAWL_API_KEY'];
  for (const key of keys) {
    const original = process.env[key];
    process.env[key] = 'test-only';
    t.after(() => { if (original) process.env[key] = original; else delete process.env[key]; });
  }
  const requests = new Map();
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const { hostname, searchParams } = new URL(url);
    const query = opts.body ? JSON.parse(opts.body).query : searchParams.get('query') || searchParams.get('q');
    if (query.includes('after:')) requests.set(hostname, query);
    if (hostname === 'www.bing.com' || hostname === 'news.google.com') return new Response('<rss><channel/></rss>');
    if (hostname === 'api.firecrawl.dev') return new Response('', { status: 503 });
    const site = hostname === 'api.keenable.ai' ? 'wire.org' : 'reporter.org';
    return Response.json({ results: [{ title: 'Jerry West in the Finals', snippet: 'Lakers history', url: 'https://' + site + '/article' }] });
  });
  const res = await researchSources('Jerry West in the Finals', ['Jerry West'], [], { now, allowExternal: true, jevAsk });
  assert.deepEqual([...requests.keys()].sort(), ['api.firecrawl.dev', 'api.keenable.ai', 'api.search.tinyfish.ai', 'news.google.com', 'www.bing.com']);
  assert.deepEqual(res.failed, ['Firecrawl']);
  assert.deepEqual(res.publishers.sort(), ['reporter.org','wire.org']);
});

test('NBA and FanSided statistics cannot substitute for two pieces of reporting in a draft', async () => {
  const { draftSourceUse, sourceGap } = await import('../lib/source-policy.mjs');
  const sources = [
    story('nba.com', 'Game log', '', 'stats/player/1'),
    story('fansided.com', 'The most points scored in a game'),
    story('basketball-reference.com', 'Box score', '', 'boxscores/1'),
    story('one.org', 'An interview with a teammate'),
    story('news.one.org', 'Practice memories'),
    story('two.org', 'The defense that changed the Finals'),
  ];
  assert.equal(statisticalPage('Top 60-point games of all time'), true);
  assert.equal(publisher(sources[0]), '');
  assert.deepEqual(storySources(sources.map(r => ({ ...r, context: true }))).map(publisher), ['one.org', 'two.org']);
  const open = async url => sources.find(s => s.url === url);
  const post = { slides: [{ text: 'Interview' }], caption: 'The defense', sources };
  const leads = [{ kind: 'NBA Warehouse', text: 'Game record' }];
  const review = overrides => draftSourceUse(post, leads, open, async (state, qs) => {
    assert.deepEqual(state.warehouse, ['Game record']);
    assert.equal(state.bref.length, 1);
    assert.deepEqual(state.articles.map(x => x.site), ['one.org', 'one.org', 'two.org']);
    return { answers: Object.fromEntries(Object.keys(qs).map(k =>
      [k, { type: 'noul', noul: overrides[k] ?? (k === 'numbers' ? .01 : .98) }])) };
  });
  assert.deepEqual(await review({}), { sites: ['one.org', 'two.org'], problems: [] });
  assert.deepEqual((await review({ story2: .1 })).problems, [sourceGap]);
  assert.deepEqual((await review({ distinct: .1 })).problems, [sourceGap]);
  assert.match((await review({ numbers: .97 })).problems[0], /NBA Warehouse/);
  assert.match((await draftSourceUse(post, leads, open, async () => ({}))).problems[0], /could not verify/);
});

test('draft rechecks use the current copy, reuse opened pages and hold a missing second detail', async () => {
  const { verify, reviewIssue } = await import('../lib/review.mjs');
  const post = { slides: [{ text: 'A memory' }], caption: 'A tactic',
    sources: [story('one.org', 'Interview'), story('two.org', 'Scouting report')],
    production: { statRecords: [{ kind: 'NBA Warehouse', text: 'Season record' }] } };
  let opened = 0;
  const open = async url => { opened++; return post.sources.find(r => r.url === url); };
  const run = async (state, qs) => ({ answers: Object.fromEntries(Object.keys(qs).map(key => [key,
    key.startsWith('kind') ? { type: 'choice', choice: 'fact', probabilities: { fact: .99 } } :
    key.startsWith('copy') ? { type: 'choice', choice: 'supported', probabilities: { supported: .99 } } :
      { type: 'noul', noul: key === 'numbers' || key === 'story1' && !state.copy.includes('tactic') ? .01 : .99 }])) });
  post.verification = await verify(post, run, open);
  assert.equal(reviewIssue(post), '');
  assert.equal(post.verification.items[0].evidence.find(r => r.url === post.sources[0].url).title, 'Interview');
  assert.equal(opened, 2);
  post.caption = 'A memory';
  post.verification = await verify(post, run, open);
  assert.match(reviewIssue(post), /two distinct/);
  assert.equal(opened, 4);
});
