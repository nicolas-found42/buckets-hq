import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './helper.mjs';
import { feeds, teams, parseRss, storyUrl } from '../lib/feeds.mjs';
import { countMentions, uniqueCoverage, googleSearches, readership, discussion, attention, videoFilter } from '../lib/signals.mjs';
const { ingestNews, buildTrends, ruleTopic } = await import('../lib/ingest.mjs');

test('every team has three publications and a channel with distinct names and URLs', () => {
  assert.equal(new Set(teams.map(t => t[0])).size, 30);
  for (const [team] of teams) {
    const local = feeds.filter(f => f.team === team);
    assert.equal(local.filter(f => f.section === 'Local').length, 3, team);
    assert.equal(local.filter(f => f.section === 'Video').length, 1, team);
  }
  assert.equal(new Set(feeds.map(f => f.source)).size, feeds.length);
  assert.equal(new Set(feeds.map(f => f.url)).size, feeds.length);
});

test('RSS and Atom preserve the article link, publishing date and view count without markup', () => {
  const xml = `<entry><title type="html"><![CDATA[Lakers &amp; <b>Nets</b>]]></title>
    <link rel="self" href="https://example.org/xml"/><link href='https://example.org/watch?v=3&amp;utm_source=y' rel="alternate"/>
    <published>2026-12-21</published><updated>2026-12-22</updated><media:description>One &lt;p&gt;two&lt;/p&gt;</media:description>
    <media:statistics views="450"/></entry><entry><title>Bad</title><link href="javascript:bad()"/></entry>`;
  assert.deepEqual(parseRss(xml, 'NBA'), [{ source: 'NBA', title: 'Lakers & Nets', summary: 'One two', url: 'https://example.org/watch?v=3',
    published: '2026-12-21T00:00:00.000Z', tags: [], views: 450 }]);
  assert.equal(parseRss('<item><title>A &#9999999;</title><link>https://example.org/s></link><dc:date>2026-12-20</dc:date></item>', 'A')[0].url, 'https://example.org/s');
  assert.notEqual(storyUrl('https://a.test/watch?v=1'), storyUrl('https://a.test/watch?v=2'));
});

test('an unrelated podcast interview stays out of the video rankings even if the host is a player', () => {
  const keep = videoFilter(['Jalen Brunson']);
  const video = { section: 'Video', source: 'Roommates Show', title: 'A movie interview', summary: 'Hosted by Jalen Brunson' };
  assert.ok(!keep(video));
  assert.ok(keep({ ...video, team: 'Washington Wizards', title: 'Watch that pass' }));
  assert.ok(keep({ ...video, title: 'Jalen Brunson answers a fan' }));
  assert.ok(keep({ ...video, title: 'Knicks at home' }));
  assert.ok(keep({ ...video, source: 'NBA' }));
});

test('copies and tracking links count once, with accents and repeated names normalized', () => {
  const item = { source: 'A', title: 'Luka Doncic and the Lakers play against the Heat', summary: 'Luka Dončić. Lakers.', url: 'https://a.test/news' };
  const rows = uniqueCoverage([item, { ...item, title: 'Update', url: item.url + '?utm_medium=x' },
    { ...item, source: 'B', title: item.title.toUpperCase(), url: 'https://b.test/x' }, { title: 'summer heat', source: 'A', url: 'https://a.test/new' }]);
  assert.equal(rows.length, 2);
  assert.deepEqual(countMentions(rows, ['Luka Dončić']).map(i => [i.name, i.stories]), [['Luka Dončić', 1], ['Lakers', 1], ['Heat', 1]]);
});

test('Google markets keep traffic separate, reject ambiguous terms and retain the real query', () => {
  const xml = '<item><title>heat</title></item><item><title>luka doncic</title><ht:approx_traffic>500+</ht:approx_traffic><ht:news_item_url>https://a.test/story</ht:news_item_url></item>';
  assert.deepEqual(googleSearches(xml, 'PH', ['Luka Dončić']), [{ market: 'PH', term: 'luka doncic', traffic: '500+', about: '', url: 'https://a.test/story' }]);
  assert.throws(() => googleSearches('<html/>', 'US', []));
});

test('social samples count authors once per entity without saving account IDs or post text', () => {
  const now = Date.now(), post = { account: { id: 'private' }, language: 'en', content: '<p>Lakers private</p>', created_at: new Date(now).toISOString() };
  const sample = discussion('Mastodon', [post, post, { ...post, account: { id: 'x', bot: true } }, { ...post, sensitive: true }, { ...post, created_at: '2000-01-01' }], [], now);
  assert.deepEqual(sample, { site: 'Mastodon', accounts: 1, names: [{ name: 'Lakers', accounts: 1 }] });
});

const days = Array.from({ length: 8 }, (_, i) => ({ timestamp: '2025010' + (i + 1) + '00', views: i === 7 ? 150 : 100 }));
test('Wikipedia uses the preceding seven days and reuses the daily snapshot during outages', async t => {
  assert.equal(readership('Utah Jazz', days).change, 50);
  assert.throws(() => readership('Utah Jazz', days.slice(1)));
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('wikimedia.org')) { calls++; return Response.json({ items: days }); }
    return new Response('blocked', { status: 403 });
  });
  const first = await attention([], null), second = await attention([], first);
  assert.equal(calls, 30);
  assert.equal(second.wikipedia.length, 30);
  assert.equal(second.markets.length, 0);
  assert.ok(second.errors.includes('Bluesky'));
});

test('a pull saves good feeds, tolerates errors, reuses Jev choices and falls back on a rate limit', async t => {
  const key = process.env.OPENROUTER_API_KEY;
  t.after(() => { if (key) process.env.OPENROUTER_API_KEY = key; else delete process.env.OPENROUTER_API_KEY; });
  process.env.OPENROUTER_API_KEY = 'test-only';
  const date = '2026-12-22', published = new Date(Date.now() - 10000).toISOString();
  let calls = 0, conditional = false;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.includes('openrouter.ai')) {
      calls++;
      if (calls > 1) return Response.json({ error: 'private' }, { status: 429 });
      const { state, questions } = JSON.parse(init.body);
      assert.equal(Object.keys(questions).length, 192);
      assert.equal(questions.topic0.instructions.headline, 'Lakers shakeup 0');
      assert.ok(!JSON.stringify(state).includes('Lakers'));
      const answers = Object.fromEntries(Object.entries(questions).map(([key, q]) => {
        if (q.type === 'noul') return [key, { type: 'noul', noul: 0.95 }];
        const probabilities = Object.fromEntries(Object.keys(q.criteria).map(k => [k, 0]));
        return [key, { type: 'choice', choice: 'trades', probabilities: { ...probabilities, trades: 0.95, business: 0.05 } }];
      }));
      answers.fit1.noul = 0.1;
      Object.assign(answers.topic2.probabilities, { trades: 0.66, business: 0.34 });
      answers.rumor3.noul = 0.2;
      return Response.json({ model: 'typesafe/jev-1.16', answers });
    }
    if (url.includes('hoopsrumors')) {
      if (init.headers['If-None-Match'] === 'v1') { conditional = true; return new Response(null, { status: 304 }); }
      return new Response(Array.from({ length: 30 }, (_, i) => `<item><title>Lakers shakeup ${i}</title><link>https://test.example/${i}</link><pubDate>${published}</pubDate></item>`).join(''), { headers: { ETag: 'v1' } });
    }
    if (url === feeds.find(f => f.source === 'Roommates Show').url) {
      return new Response(`<entry><title>A movie interview</title><link href="https://test.example/movie"/><published>${published}</published></entry>`);
    }
    if (url.includes('clutchpoints')) return new Response('<item><title>NFL</title><link>https://example.com/nfl</link><pubDate>' + published + '</pubDate></item>');
    return new Response('<html/>');
  });
  const older = Array.from({ length: 19 }, (_, i) => ({ title: 'Celtics note ' + i, source: 'A', topic: 'other', topicBy: 'rule',
    url: 'https://test.example/earlier/' + i, published: new Date(Date.now() - 60000).toISOString() }));
  db.setSnapshot('news', date, { items: older });
  const first = await ingestNews(date);
  assert.equal(first.items.length, 49);
  assert.equal(first.feeds.find(f => f.source === 'Roommates Show').count, 0);
  assert.equal(first.items[0].topicBy, 'jev');
  assert.equal(first.items[1].topicBy, 'rule');
  assert.ok(first.errors.length);
  assert.equal(first.items[0].speculative, true);
  assert.equal(first.items[1].speculative, false);
  assert.equal(first.items[2].topicBy, 'rule');
  assert.equal(first.items[3].speculative, false);
  assert.equal(first.jev.checked, 48);
  assert.equal(first.jev.pending, 1);
  const next = await ingestNews(date);
  assert.ok(conditional);
  assert.deepEqual(next.items, first.items);
  assert.equal(next.jev.status, 'unavailable');
  assert.equal(calls, 3);
  assert.ok(!JSON.stringify(next).includes('private'));
  delete process.env.OPENROUTER_API_KEY;
  assert.equal((await ingestNews(date)).jev.status, 'off');
  assert.equal(calls, 3);
  db.setKv('league_rosters', { at: new Date().toISOString(), players: [] });
  db.setSnapshot('news', '2026-12-21', { items: [first.items[0],
    { ...first.items[0], title: 'Celtics win', url: 'https://test.example/old' },
    { ...first.items[0], url: 'https://test.example/stale', published: '2000-01-01' }] });
  const trends = await buildTrends(date);
  assert.equal(trends.stories, 50);
  assert.equal(trends.topics.find(x => x.name === 'Lakers').stories, 30);
});

test('topic sorting rejects unexpected models or malformed results and preserves earlier assignments', async t => {
  const { sortHeadlines, reuseTopic } = await import('../lib/topics.mjs');
  const key = process.env.OPENROUTER_API_KEY;
  t.after(() => { if (key) process.env.OPENROUTER_API_KEY = key; else delete process.env.OPENROUTER_API_KEY; });
  process.env.OPENROUTER_API_KEY = 'test-only';
  const item = { title: 'Lakers news', summary: 'First edition', topicBy: 'rule', topic: 'other' };
  const assigned = { ...item, topic: 'trades', topicBy: 'jev' };
  const next = { ...item };
  reuseTopic(next, assigned);
  assert.deepEqual(next, assigned);
  const revised = { ...item, summary: 'Corrected' };
  reuseTopic(revised, { ...assigned, review: { version: 1 } });
  assert.equal(revised.topicBy, 'rule');
  let model = 'typesafe/jev-1.16-unexpected';
  t.mock.method(globalThis, 'fetch', async () => Response.json({ model, answers: { topic0: {}, fit0: {}, rumor0: {} } }));
  assert.equal((await sortHeadlines([item])).status, 'unavailable');
  model = 'typesafe/jev-1.16';
  assert.equal((await sortHeadlines([item])).status, 'unavailable');
  assert.equal(item.review, undefined);
  assert.equal(item.topicBy, 'rule');
});

test('a cached feed upgrades old automatic labels, keeps explicit labels and excludes off-topic tags', async t => {
  const key = process.env.OPENROUTER_API_KEY;
  t.after(() => { if (key) process.env.OPENROUTER_API_KEY = key; });
  delete process.env.OPENROUTER_API_KEY;
  const date = '2026-12-24', published = new Date().toISOString();
  const auto = { source: 'A', title: 'NBA mock draft', published, url: 'https://test.example/auto',
    topic: 'trades', topicBy: 'jev', speculative: true, review: { version: 1 } };
  const explicit = { ...auto, url: 'https://test.example/explicit', review: undefined, speculative: undefined };
  db.setSnapshot('news', date, { items: [auto, explicit] });
  t.mock.method(globalThis, 'fetch', async url => {
    const story = (path, title) => `<item><title>${title}</title><link>https://test.example/${path}</link><pubDate>${published}</pubDate></item>`;
    if (url.includes('nypost.com')) return new Response(story('real-estate/tower', 'Home') + story('sports/nets', 'Nets recap'));
    if (url.includes('ballislife.com')) return new Response(story('camp', 'High school event') + story('nba', 'NBA news'));
    return new Response('', { status: 503 });
  });
  const { items } = await ingestNews(date);
  assert.equal(items.length, 4);
  const reclassified = items.find(i => i.url === auto.url);
  assert.equal(reclassified.topic, 'draft');
  assert.equal(reclassified.speculative, undefined);
  assert.equal(items.find(i => i.url === explicit.url).topic, 'trades');
  assert.equal(ruleTopic({ title: 'Fantasy basketball mock draft' }), 'fantasy');
  assert.ok(items.every(i => !/tower|camp/.test(i.url)));
});

test('large Jev pulls bound concurrency, preserve complete batches and retry only unfinished rows', async t => {
  const { sortHeadlines } = await import('../lib/topics.mjs');
  const key = process.env.OPENROUTER_API_KEY;
  t.after(() => { if (key) process.env.OPENROUTER_API_KEY = key; else delete process.env.OPENROUTER_API_KEY; });
  process.env.OPENROUTER_API_KEY = 'test-only';
  const items = Array.from({ length: 241 }, (_, i) => ({ title: String(i).padEnd(399, 'x') + '🏀', summary: 'x'.repeat(179) + '🏀' }));
  let calls = 0, active = 0, peak = 0;
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { questions } = JSON.parse(init.body);
    const call = ++calls;
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setImmediate(resolve));
    active--;
    if (call === 1) return new Response('{}', { status: 429 });
    const answers = {};
    for (const [id, q] of Object.entries(questions)) {
      assert.ok(q.instructions.headline.isWellFormed() && q.instructions.excerpt.isWellFormed());
      if (q.type === 'noul') answers[id] = { type: 'noul', noul: 1 };
      else {
        const probabilities = Object.fromEntries(Object.keys(q.criteria).map(k => [k, Number(k === 'draft')]));
        answers[id] = { type: 'choice', choice: 'draft', probabilities };
      }
    }
    return Response.json({ model: 'typesafe/jev-1.16', answers });
  });
  const first = await sortHeadlines(items);
  assert.equal(first.status, 'unavailable');
  assert.equal(calls, 3);
  assert.equal(peak, 3);
  assert.equal(first.checked, 96);
  assert.equal(first.pending, 145);
  assert.equal((await sortHeadlines(items)).checked, 145);
  assert.ok(items.every(i => i.topic === 'draft' && !i.speculative));
  assert.equal((await sortHeadlines(items)).status, 'current');
  assert.equal(calls, 7);
});

test('different On SI team pages count as one outlet for a trend', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  const date = '2026-12-26';
  const items = ['Boston Celtics on SI', 'Miami Heat on SI', 'CelticsBlog'].map((source, i) => ({
    source, url: 'https://example.org/' + i, title: 'Celtics story ' + i, published: new Date().toISOString(),
  }));
  db.setSnapshot('news', date, { items });
  const { stories, outlets, topics } = await buildTrends(date);
  assert.equal(stories, 3);
  assert.equal(outlets, 2);
  assert.deepEqual(topics.find(t => t.name === 'Celtics').sources, ['On SI', 'CelticsBlog']);
});
