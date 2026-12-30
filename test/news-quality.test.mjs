import assert from 'node:assert/strict';
import test from 'node:test';
import { db } from './helper.mjs';
import { readBody, parseRss } from '../lib/feeds.mjs';
import { newsLeads } from '../dashboard/leads.js';
import { readership, discussion } from '../lib/signals.mjs';
const { ingestNews } = await import('../lib/ingest.mjs');
delete process.env.OPENROUTER_API_KEY;

test('expiry during an outage drops eight-day-old links and keeps recent articles', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response('', { status: 503 }));
  const items = [8, 2].map(age => ({ title: 'Lakers news', source: 'A', url: 'https://test.example/' + age,
    published: new Date(Date.now() - age * 864e5).toISOString() }));
  db.setSnapshot('news', '2026-12-10', { items });
  assert.deepEqual((await ingestNews('2026-12-10')).items, [items[1]]);
});

test('relative and alternate article links resolve safely, recovering dates and content', () => {
  const xml = '<entry><link href="javascript:bad"/><link rel="alternate" href="../a?utm_source=t"/>' +
    '<title>Heat</title><published>bad</published><updated>2026-10-12</updated><content>Recap</content></entry>' +
    '<item><title>No article</title><link>javascript:bad</link></item><item><title>Game</title><link>/b</link></item>';
  const items = parseRss(xml, 'A', 'https://example.org/rss/news');
  assert.deepEqual(items.map(i => i.url), ['https://example.org/a', 'https://example.org/b']);
  assert.equal(items[0].summary, 'Recap');
  assert.equal(items[0].published, '2026-10-12T00:00:00.000Z');
});

test('stream byte limit and malformed ESPN siblings do not cost valid articles', async t => {
  await assert.rejects(readBody(new Response('🏀'), 3), /too large/);
  assert.equal(await readBody(new Response('🏀'), 4), '🏀');
  const good = { headline: 'Heat win', links: { web: { href: 'https://example.org/story' } }, published: new Date().toISOString() };
  t.mock.method(globalThis, 'fetch', async url => url.includes('site.api.espn.com') ?
    Response.json({ articles: [null, { ...good, headline: {} }, good] }) : new Response('missing', { status: 404 }));
  assert.deepEqual((await ingestNews('2026-12-11')).items.map(i => i.title), ['Heat win']);
});

test('Wikipedia rejects missing and duplicate calendar dates', () => {
  for (const end of [7, 9]) assert.throws(() => readership('Lakers',
    [1, 2, 3, 4, 5, 6, 7, end].map(n => ({ timestamp: '2025010' + n + '00', views: n }))), /nonconsecutive/);
});

test('invalid Bluesky and Mastodon posts leave valid authors in the sample', () => {
  const now = Date.now(), iso = new Date(now).toISOString();
  const rows = [null, {}, { author: { did: 'a' }, record: { text: 'Lakers win', createdAt: iso } }];
  assert.equal(discussion('Bluesky', { posts: rows }, [], now).names[0].accounts, 1);
  const m = { account: { id: 'b' }, language: 'en', content: 'Heat win', created_at: iso };
  assert.equal(discussion('Mastodon', [null, {}, m], [], now).accounts, 1);
});

test('strict leads require fresh concrete news and exclude rumors, low scores and duplicates', () => {
  const now = Date.now(), review = { direct: 0.95, lead: 0.94, score: 0.93, margin: 0.8, fit: 0.95, rumor: 0.02 };
  const good = { title: 'Heat sign a guard', topic: 'trades', published: new Date(now).toISOString(), topicBy: 'jev', review };
  const rejects = [{ topicBy: 'rule' }, { topic: 'fantasy' }, { topic: 'previews' }, { speculative: true },
    { published: new Date(now - 86400001).toISOString() }, { published: new Date(now + 1).toISOString() },
    ...[{ direct: 0.79 }, { lead: 0.89 }, { fit: 0.89 }, { score: 0.84 }, { margin: 0.69 }, { rumor: 0.21 }].map(x => ({ review: { ...review, ...x } }))];
  assert.deepEqual(newsLeads([...rejects.map((x, i) => ({ ...good, title: 'Item ' + i, ...x })), good,
    { ...good, title: 'HEAT SIGN A GUARD!' }], now), [good]);
});

test('a lost or expired cache forces an unconditional pull and malformed rows do not poison trends', async t => {
  const { buildTrends } = await import('../lib/ingest.mjs');
  const source = 'Hoops Rumors', date = '2026-02-15', published = new Date(Date.now() - 1000).toISOString();
  const old = { source, title: 'Old story', url: 'https://old.example/', published: new Date(Date.now() - 8 * 864e5).toISOString() };
  db.setSnapshot('news', date, { items: [old], feeds: [null, { source, count: 1, etag: 'expired' }] });
  db.setSnapshot('news', '2026-02-14', { items: [null, { ...old, title: {}, published }] });
  let conditional;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!url.includes('hoopsrumors')) return new Response('', { status: 503 });
    conditional = !!init.headers['If-None-Match'];
    if (conditional) return new Response(null, { status: 304 });
    return new Response('<item><title>New story</title><link>/new</link><pubDate>' + published + '</pubDate></item>');
  });
  const news = await ingestNews(date);
  assert.equal(conditional, false);
  assert.deepEqual(news.items.map(i => i.title), ['New story']);
  assert.equal((await buildTrends(date)).stories, 1);
});

test('scoped Atom links, opaque GUIDs and valid RSS permalinks stay distinct', () => {
  const rows = parseRss('<feed xml:base="/league/"><entry xml:base="teams/"><title>Game</title>' +
    '<link xml:base="nba/" href="lakers"/></entry></feed>', 'NBA', 'https://example.org/feed');
  assert.equal(rows[0].url, 'https://example.org/league/teams/nba/lakers');
  const rss = '<item><title>Bad</title><guid isPermaLink="false">https://example.org/id</guid></item>' +
    '<item><title>Good</title><guid>https://example.org/game</guid></item>';
  assert.deepEqual(parseRss(rss, 'NBA').map(i => i.url), ['https://example.org/game']);
});

test('long archives close after 100 podcast items even when the closing tag spans chunks', async () => {
  const head = '<item></item>'.repeat(99) + '<item></it';
  let cancelled = false;
  const stream = new ReadableStream({
    start(c) { for (const part of [head, 'em>', 'x'.repeat(2000)]) c.enqueue(new TextEncoder().encode(part)); },
    cancel() { cancelled = true; },
  });
  assert.equal(await readBody(new Response(stream), 1500, true), head + 'em>');
  assert.equal(cancelled, true);
});

test('inconsistent Jev distributions leave the batch intact for retry', async t => {
  const { sortHeadlines } = await import('../lib/topics.mjs');
  process.env.OPENROUTER_API_KEY = 'test-only';
  t.after(() => { delete process.env.OPENROUTER_API_KEY; });
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { questions } = JSON.parse(init.body);
    const answers = Object.fromEntries(Object.entries(questions).map(([id, q]) => {
      if (q.type === 'noul') return [id, { type: 'noul', noul: id.startsWith('rumor') ? 0 : 1 }];
      const probabilities = Object.fromEntries(Object.keys(q.criteria).map(key =>
        [key, key === 'business' ? 1 : id === 'topic0' ? 0 : 0.2]));
      return [id, { type: 'choice', choice: 'business', probabilities }];
    }));
    return Response.json({ model: 'typesafe/jev-1.16', answers });
  });
  const batch = [{ title: 'League signs a TV deal' }, { title: 'New rights announced' }];
  const result = await sortHeadlines(batch);
  assert.equal(result.status, 'unavailable');
  assert.equal(result.pending, 2);
  assert.ok(batch.every(row => !row.review));
});

test('validate article membership before using a feed validator, even with an equal count', async t => {
  const source = 'Hoops Rumors', date = '2025-04-12', published = new Date().toISOString();
  const retained = { source, title: 'Archive', url: 'https://example.org/old', published };
  const feeds = [{ source, count: 1, etag: 'same', urls: ['https://example.org/new'] }];
  db.setSnapshot('news', date, { items: [retained], feeds });
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (!url.includes('hoopsrumors')) return new Response('', { status: 503 });
    if (init.headers['If-None-Match']) return new Response(null, { status: 304 });
    return new Response('<item><title>Restored</title><link>https://example.org/new</link><pubDate>' + published + '</pubDate></item>');
  });
  assert.equal((await ingestNews(date)).items.length, 2);
});

test('second pass groups only matching events, respects filters and retries an incomplete response', async t => {
  const { reviewLeads } = await import('../lib/topics.mjs');
  process.env.OPENROUTER_API_KEY = 'test-only';
  t.after(() => { delete process.env.OPENROUTER_API_KEY; });
  const now = Date.now();
  const items = ['Bucks fire general manager', 'Bucks hire general manager', 'Bucks fire their general manager'].map((title, i) =>
    ({ title, published: new Date(now - i * 1000).toISOString(), topicBy: 'jev', topic: 'staff',
      review: { lead: 1, score: 1, margin: 1, fit: 1, rumor: 0 } }));
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (_, init) => {
    const { questions } = JSON.parse(init.body);
    const answers = Object.fromEntries(Object.keys(questions).map(k => [k, { type: 'noul', noul: k === 'same1' ? 0.02 : 0.98 }]));
    if (!calls++) delete answers.direct2;
    return Response.json({ model: 'typesafe/jev-1.16', answers });
  });
  assert.equal((await reviewLeads(items, now)).pending, 3);
  assert.deepEqual(newsLeads(items, now), []);
  assert.equal((await reviewLeads(items, now)).checked, 3);
  assert.deepEqual(newsLeads(items, now), items.slice(0, 2));
  assert.deepEqual(newsLeads(items.slice(2), now), items.slice(2));
  const sibling = { ...items[0], title: 'General manager dismissed by Bucks' };
  assert.deepEqual(newsLeads([items[0], sibling], now), [items[0]]);
  assert.equal((await reviewLeads(items, now)).checked, 0);
  assert.equal(calls, 2);
});

test('search terms survive irrelevant and promotional links, with a valid alternative preferred', async () => {
  const { googleSearches } = await import('../lib/signals.mjs');
  const story = (title, id) => '<ht:news_item><ht:news_item_title>' + title + '</ht:news_item_title>' +
    '<ht:news_item_url>https://example.org/' + id + '</ht:news_item_url></ht:news_item>';
  const extract = body => googleSearches('<item><title>Lakers vs Warriors</title>' + body + '</item>', 'US', []);
  const bad = story('Lakers odds, promo code', 'promo') + story('Alabama defeats Iowa', 'college') +
    story('Back Lakers guard over 2.5 threes', 'line');
  assert.equal(extract(bad)[0].url, '');
  assert.equal(extract(bad + story('Lakers score in overtime', 'game'))[0].url, 'https://example.org/game');
});

test('a low-directness intermediary joins reports without becoming the lead', () => {
  const now = Date.now(), base = { direct: 0.95, lead: 1, score: 1, fit: 1, margin: 1, rumor: 0 };
  const story = (title, patch) => ({ title, topic: 'staff', topicBy: 'jev', published: new Date(now).toISOString(), review: { ...base, ...patch } });
  const latest = story('Bucks fire GM', { sameAs: 'bucks part ways' });
  const column = story('Bucks part ways', { sameAs: 'bucks dismiss gm', direct: 0.4 });
  const first = story('Bucks dismiss GM');
  assert.deepEqual(newsLeads([latest, column, first], now), [latest]);
  assert.deepEqual(newsLeads([column, first], now), [first]);
});

test('relative RSS permalink paths can resolve without turning opaque IDs into URLs', () => {
  const xml = ['../game', '/story/1', 'abc123'].map(id => '<item><title>Report</title><guid>' + id + '</guid></item>').join('');
  assert.deepEqual(parseRss(xml, 'A', 'https://example.org/feed/latest').map(i => i.url),
    ['https://example.org/game', 'https://example.org/story/1']);
});

test('an NBA connection alone cannot justify a link for a named player', async () => {
  const { googleSearches } = await import('../lib/signals.mjs');
  const query = title => googleSearches('<item><title>luka doncic</title><ht:news_item_title>' + title +
    '</ht:news_item_title><ht:news_item_url>https://example.org/story</ht:news_item_url></item>', 'PH', ['Luka Dončić', 'Jared McCain']);
  assert.equal(query('Jared McCain scores 25')[0].url, '');
  assert.equal(query('NBA matchups today')[0].about, '');
  assert.equal(query('Luka Dončić scores 39')[0].url, 'https://example.org/story');
});
