import assert from 'node:assert/strict';
import test from 'node:test';
import './helper.mjs';
const { search } = await import('../lib/web.mjs');
const { researchSources } = await import('../lib/idea-sources.mjs');

for (const name of ['KEENABLE', 'TINYFISH', 'FIRECRAWL']) delete process.env[name + '_API_KEY'];

const feed = items => new Response('<rss><channel>' + items.join('') + '</channel></rss>');
const item = (link, domain, date = '2026-12-22') => `<item>
  <title>Pete Maravich on the Jazz - ${domain}</title>
  <link>${link}</link><source url="https://${domain}">${domain}</source>
  <description>Teammates recall a record night in New Orleans</description><pubDate>${date}</pubDate>
</item>`;

test('public search honors dates, exclusions and publisher domains behind aggregator URLs', async t => {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push([url, init.headers]);
    if (url.includes('bing.com')) return feed([
      item('https://www.bing.com/news/apiclick.aspx?url=https%3A%2F%2Fnba.com%2Fjazz', 'nba.com'),
      item('https://nba.com/old', 'nba.com', '2026-12-20'),
      item('https://nba.com/bad', 'nba.com', 'unknown'),
      item('https://www.bing.com/news/apiclick.aspx?url=javascript:alert(1)', 'nba.com'),
    ]);
    return feed([item('https://news.google.com/rss/articles/abc', 'team.nba.com'),
      item('https://news.google.com/rss/articles/def', 'spam.nba.com'),
      item('https://news.google.com/rss/articles/ghi', 'notnba.com')]);
  });
  const { results, failed } = await search('Pete Maravich', {
    site: 'nba.com', afterDate: '2026-12-20', excludeDomains: ['spam.nba.com'], objective: 'private objective',
  });
  assert.deepEqual(failed, []);
  assert.deepEqual(results.map(r => r.url), ['https://nba.com/jazz','https://news.google.com/rss/articles/abc']);
  assert.equal(results[1].source, 'team.nba.com');
  assert.equal(results[1].title, 'Pete Maravich on the Jazz');
  assert.equal(requests.length, 2);
  assert.doesNotMatch(JSON.stringify(requests), /private|x-api-key|authorization/i);
});

test('unavailable news provider leaves discussion and episode metadata usable without keys', async t => {
  t.mock.method(globalThis, 'fetch', async url => {
    const { hostname, searchParams } = new URL(url);
    if (hostname === 'itunes.apple.com') {
      assert.equal(searchParams.get('term'), 'Pete Maravich');
      return Response.json({ results: [{ trackName:'Jazz memories', trackViewUrl:'https://podcasts.apple.com/show?i=123',
        description: '<b>Pete Maravich</b> and his teammates', releaseDate:'2020-05-01T00:00:00Z' }] });
    }
    if (hostname === 'news.google.com') return feed([item('https://news.google.com/rss/articles/abc', 'reddit.com')]);
    return new Response('', { status:503 });
  });
  const { results, failed } = await search('"Pete Maravich" podcast');
  assert.deepEqual(failed, ['Bing News (HTTP 503)']);
  assert.deepEqual(results.map(r => r.section), ['Discussion','Podcast']);
  assert.equal(results[1].text, 'Pete Maravich and his teammates');
});

test('idea research can screen independent reporting without paid search credentials', async t => {
  t.mock.method(globalThis, 'fetch', async url => url.includes('bing.com')
    ? feed(['nba.com','press.org'].map(host => item('https://' + host + '/story', host))) : feed([]));
  const evidence = await researchSources('Jazz scoring record', ['Pete Maravich'], [], {
    allowExternal:true, now:Date.parse('2026-12-24'), jevAsk:async (_, questions) => ({
      answers:Object.fromEntries(Object.keys(questions).map(k => [k, { type:'noul', noul:.98 }])),
    }),
  });
  assert.deepEqual(evidence.publishers.sort(), ['nba.com', 'press.org']);
});

test('discussion search matches a quoted subject and keeps public comments out of factual evidence', async t => {
  const { buildSourceManifest } = await import('../lib/player-jev-pipeline.mjs');
  t.mock.method(globalThis, 'fetch', async url => {
    if (!url.startsWith('https://hn.algolia.com/')) return feed([]);
    const hit = { objectID:'123', created_at:'2026-04-18', comment_text:'Watching <i>Stephen Curry</i> tonight' };
    return Response.json({ hits:[hit, { ...hit, objectID:'456', comment_text:'Stephen likes curry' },
      { ...hit, objectID:'777', created_at:'2020-05-11' }] });
  });
  const { results } = await search('"Stephen Curry" fan discussion', { afterDate:'2026-03-04' });
  assert.deepEqual(results.map(r => r.url), ['https://news.ycombinator.com/item?id=123']);
  assert.equal(results[0].section, 'Discussion');
  const manifest = buildSourceManifest({ name:'Stephen Curry' }, null, results, [], results);
  assert.ok(!manifest.some(s => s.url === results[0].url));
});

test('episode results retain identifiers when a configured service also found the page', async t => {
  process.env.KEENABLE_API_KEY = 'test';
  t.after(() => { delete process.env.KEENABLE_API_KEY; });
  const episode = { trackName:'Jazz', trackViewUrl:'https://podcasts.apple.com/show?i=44',
    episodeGuid:'show-44', feedUrl:'https://rss.buzzsprout.com/123.rss', description:'Interview with John Stockton.' };
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('itunes.apple.com')) { calls++; return Response.json({ results:[episode] }); }
    if (url.includes('api.keenable.ai')) return Response.json({ results:[{ url:episode.trackViewUrl, title:'Jazz' }] });
    return feed([]);
  });
  const query = '"John Stockton" podcast';
  const { results } = await search(query);
  assert.equal(results.length, 1);
  assert.deepEqual(results[0].by, ['Keenable', 'Apple Podcasts']);
  assert.equal(results[0].episodeGuid, episode.episodeGuid);
  assert.equal(results[0].feedUrl, episode.feedUrl);
  assert.deepEqual((await search(query, { excludeDomains:['podcasts.apple.com'] })).results[0].by, ['Keenable']);
  assert.equal(calls, 1);
});

test('a single configured reader can open transcripts and honors cancelled work', async t => {
  const { read } = await import('../lib/web.mjs');
  process.env.FIRECRAWL_API_KEY = 'test';
  t.after(() => { delete process.env.FIRECRAWL_API_KEY; });
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return Response.json({ data:{ markdown:'Episode Transcript' } });
  });
  const page = 'https://example.org/podcast';
  assert.equal((await read(page)).by, 'Firecrawl');
  await assert.rejects(read(page, { signal:AbortSignal.abort() }));
  assert.deepEqual(requests, ['https://api.firecrawl.dev/v2/scrape']);
});
