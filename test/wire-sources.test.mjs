import test from 'node:test';
import assert from 'node:assert/strict';
import { db, root, store } from './helper.mjs';
import { feeds, parseRss } from '../lib/feeds.mjs';
import { uploads } from '../lib/video-feed.mjs';
import { directFeeds, officialNews, socialNews } from '../lib/wire-sources.mjs';
import { creditFor } from '../lib/attribution.mjs';
import { newsLeads } from '../dashboard/leads.js';

const { clusterNewsItems } = await import('../lib/idea-scoring.mjs');
const { ingestNews, buildTrends } = await import('../lib/ingest.mjs');
const { transcript } = await import('../lib/transcripts.mjs');
assert.equal(store.ROOT, root);

delete process.env.OPENROUTER_API_KEY;
delete process.env.X_BEARER_TOKEN;
delete process.env.REDDIT_BEARER_TOKEN;
const video = feeds.find(f => f.source === 'NBA');
const channel = new URL(video.url).searchParams.get('channel_id');
const videoUrl = 'https://www.youtube.com/watch?v=ABCDEFG1234';
const published = new Date(Date.now() - 7200000).toISOString();
const page = data => '<script id="__NEXT_DATA__" type="application/json">' + JSON.stringify({ props: { pageProps: data } }) + '</script>';
function channelPage(age = '1 hour ago') {
  const meta = { title: { content: 'Lakers at Heat' }, metadata: { contentMetadataViewModel: {
    metadataRows: [{ metadataParts: [{ accessibilityLabel: '1.8 thousand views' }, { accessibilityLabel: age }] }],
  } } };
  const contents = [{ richItemRenderer: { content: { lockupViewModel: { contentId: 'ABCDEFG1234', metadata: { lockupMetadataViewModel: meta } } } } }];
  const tabs = [{ tabRenderer: { selected: true, title: 'Videos', content: { richGridRenderer: { contents } } } }];
  return 'var ytInitialData = ' + JSON.stringify({ metadata: { channelMetadataRenderer: { externalId: channel } },
    contents: { twoColumnBrowseResultsRenderer: { tabs } } }) + ';</script>';
}

test('a channel outage recovers uploads without changing known dates, then survives a second failure across midnight', async t => {
  let fail = false;
  t.mock.method(globalThis, 'fetch', async url => !fail && url.includes('/channel/' + channel) ?
    new Response(channelPage()) : new Response('', { status: 503 }));
  const date = '2026-12-20';
  db.setSnapshot('news', date, { items: [{ title: 'Lakers at Heat', url: videoUrl, published, section: 'Video', source: 'NBA', summary: 'Recap' }] });
  const first = await ingestNews(date);
  assert.equal(first.feeds.find(f => f.source === 'NBA').fallback, 'channel page');
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].published, published);
  assert.equal(first.items[0].summary, 'Recap');
  assert.equal(first.items[0].views, 1800);
  assert.equal(first.items[0].approximate, true);
  assert.deepEqual(uploads(channelPage(), 'wrong'), []);
  assert.deepEqual(uploads(channelPage('Upcoming'), channel), []);
  assert.deepEqual(uploads(channelPage('7 days ago'), channel), []);
  fail = true;
  const next = await ingestNews('2026-12-21');
  assert.equal(next.items[0].url, videoUrl);
  assert.ok(next.errors.some(e => e.includes('NBA: HTTP 503')));
});

test('official pages ingest team archives, nested team posts, league discipline and only the latest PDF', () => {
  const official = directFeeds().filter(f => f.section === 'Official');
  assert.equal(new Set(official.filter(f => f.team).map(f => f.url)).size, 30);
  const item = { type: 'article', title: 'Team statement', status: 'publish', date: published, permalink: 'https://www.nba.com/suns/news/update' };
  for (const data of [{ archive: { items: [item] } }, { pageObject: { contentExpanded: [{ content: [{ posts: [item, item] }] }] } }]) {
    assert.deepEqual(officialNews(page(data), official[2]).map(i => i.url), [item.permalink]);
  }
  const fine = { ...item, type: 'post', title: 'Head coach fined', permalink: 'https://www.nba.com/news/fine' };
  const press = { components: [{ value: { collectionContent: [fine, { ...item, status: 'draft' }] } }] };
  assert.deepEqual(officialNews(page({ page: press }), official[0]).map(i => i.title), ['Head coach fined']);
  const pdf = 'https://ak-static.cms.nba.com/referee/injury/Injury-Report_2026-12-23_10_00PM.pdf';
  const injuryReports = { date: 'December 23', lastUpdated: published, reports: [{ url: 'old' }, { url: pdf, label: '10 pm' }] };
  assert.deepEqual(officialNews(page({ injuryReports }), official[1]).map(i => i.url), [pdf]);
});

test('reporters use stable identity, omit reposts and stay out of editorial recommendations', () => {
  const feed = directFeeds().find(f => f.did);
  const post = { uri: 'at://' + feed.did + '/app.bsky.feed.post/abc', author: { did: feed.did }, record: { text: 'Lakers win', createdAt: published } };
  const result = socialNews(JSON.stringify({ feed: [{ post }, { post, reason: {} }, { post: { ...post, author: { did: 'wrong' } } }] }), feed);
  assert.equal(result.length, 1);
  assert.equal(result[0].byline, feed.reporter);
  const row = { ...result[0], section: 'Reporters', topicBy: 'jev', topic: 'results',
    review: { lead: 1, score: 1, fit: 1, margin: 1, direct: 1, rumor: 0 } };
  assert.deepEqual(newsLeads([row]), []);
  assert.deepEqual(clusterNewsItems([row]), []);
});

test('X and Reddit requests isolate credentials and discussion never adds written coverage', async t => {
  assert.ok(!directFeeds().some(f => f.url.startsWith('https://api.x.com')));
  assert.ok(!directFeeds().some(f => f.url.includes('reddit.com')));
  const url = 'https://www.reddit.com/r/nba/comments/abc/story/';
  process.env.X_BEARER_TOKEN = 'test-x';
  process.env.REDDIT_BEARER_TOKEN = 'test-reddit';
  t.after(() => { delete process.env.X_BEARER_TOKEN; delete process.env.REDDIT_BEARER_TOKEN; });
  const auth = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (opts.headers.authorization) auth.push([new URL(url).host, opts.headers.authorization, opts.redirect]);
    if (url.includes('api.x.com/')) return Response.json({ data: [{ id: '123', text: 'Knicks sign guard', author_id: '456', created_at: published }],
      includes: { users: [{ id: '456', username: 'TheSteinLine' }] } });
    if (url.includes('oauth.reddit.com/')) return Response.json({ data: { children: [{ data: { title: 'Knicks question',
      permalink: '/r/nba/comments/abc/story/', created_utc: Date.parse(published) / 1000, author: 'private', selftext: 'private' } }] } });
    return new Response('', { status: 404 });
  });
  const date = '2026-12-12', news = await ingestNews(date);
  assert.deepEqual(auth.sort(), [['api.x.com', 'Bearer test-x', 'error'], ['oauth.reddit.com', 'Bearer test-reddit', 'error']]);
  assert.deepEqual(news.items.map(i => i.url).sort(), [url, 'https://x.com/TheSteinLine/status/123']);
  assert.doesNotMatch(JSON.stringify(news), /private|test-reddit|test-x/);
  db.setKv('league_rosters', { at: new Date().toISOString(), players: [] });
  assert.equal((await buildTrends(date)).stories, 0);
});

test('explicit reporting credits prevent syndicated coverage from inflating Discover', () => {
  const title = 'Boston Celtics trade veteran guard for draft picks';
  const [row] = parseRss('<item><title>' + title + '</title><link>https://example.org/a</link><dc:creator>Staff</dc:creator><source>AP</source></item>', 'Host A');
  assert.equal(row.byline, 'Staff');
  const items = [row, { source: 'Host B', title, summary: 'According to the Associated Press' }]
    .map(i => ({ ...i, published, credit: creditFor(i) }));
  assert.deepEqual(clusterNewsItems(items)[0].sources, ['Associated Press']);
  assert.equal(creditFor({ title: 'Shams Charania attends game' }), undefined);
  assert.equal(creditFor({ title: 'Lakers sign guard, per ESPN’s Shams Charania' }), 'Shams Charania');
});

test('transcripts use supported tracks on the saved wire, strip formatting and preserve time', async t => {
  const url = 'https://show.example/one';
  const [pod] = parseRss('<item><title>Podcast</title><link>' + url + '</link><podcast:transcript type="text/vtt" language="en" url="https://api.omny.fm/orgs/one/transcript"/></item>', 'Host');
  const items = [{ ...pod, section: 'Podcasts' }, { url: videoUrl, section: 'Video' }, { url: 'bad', section: 'Podcasts', track: 'https://localhost/file' }];
  db.setSnapshot('news', '2026-12-24', { items });
  const calls = t.mock.method(globalThis, 'fetch', async () => new Response('WEBVTT\n\n01:03.000 --> 01:07.000\n<b>Boston</b> wins'));
  assert.deepEqual((await transcript(url)).lines, [{ seconds: 63, text: 'Boston wins' }]);
  await assert.rejects(transcript(videoUrl, async () => ''), /No readable/);
  assert.equal((await transcript(videoUrl, async () => '1\n01:00:04,050 --> 01:00:06,100\nKnicks')).lines[0].seconds, 3604);
  await assert.rejects(transcript('bad'), /supported/);
  await assert.rejects(transcript('https://not-on-wire.example'), /supported/);
  assert.equal((await transcript(videoUrl, async () => { throw Error('rate limited'); })).lines[0].seconds, 3604);
  await transcript(url);
  assert.equal(calls.mock.callCount(), 1);
});

test('quiet sources expose their last dated link, malformed feeds and throttles stay failures', async t => {
  const stale = new Date(Date.now() - 8 * 86400000).toISOString();
  let attempts = 0;
  t.mock.method(globalThis, 'fetch', async url => {
    if (url.includes('pelicandebrief.com')) return new Response('<item><title>Last article</title><link>https://pelicandebrief.com/last</link><pubDate>' + stale + '</pubDate></item>');
    if (url === video.url) return new Response('', { status: 503 });
    if (url.includes('/channel/' + channel)) return new Response(++attempts === 1 ? '<html/>' : channelPage('7d ago'));
    if (url.includes('/channel/')) throw Error('unexpected retry');
    if (url.includes('videos.xml')) return new Response('', { status: 429 });
    return new Response('<html/>');
  });
  const wire = await ingestNews('2026-12-26');
  const info = name => wire.feeds.find(f => f.source === name);
  assert.equal(info('Pelican Debrief').quiet.published, stale);
  assert.equal(info('NBA').quiet.url, videoUrl);
  assert.equal(info('NBA').error, undefined);
  assert.equal(attempts, 2);
  assert.equal(info('Sacramento Kings').error, 'HTTP 429');
  assert.match(info('CelticsBlog').error, /no readable/);
  assert.equal(wire.items.length, 0);
});

test('public citations, local game threads and manually added links stay separate from direct reporting', async t => {
  const { addSocialLink } = await import('../lib/ingest.mjs');
  const post = 'https://x.com/TheSteinLine/status/123';
  const item = (title, slug, body) => '<item><title>' + title + '</title><link>https://www.celticsblog.com/' + slug +
    '</link><pubDate>' + published + '</pubDate><description><![CDATA[' + body + ']]></description></item>';
  const feed = item('Boston news', 'report', '<a href="https://twitter.com/thesteinline/status/123?s=12">Report</a> ' +
    post + ' https://x.com/other/status/456 https://www.reddit.com/r/nba/comments/abc/story/') +
    item('Lakers at Celtics Game Thread', 'game', '');
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    return url.includes('celticsblog.com') ? new Response(feed) : new Response('', { status: 404 });
  });
  const first = await ingestNews('2026-12-28');
  assert.equal(first.items.filter(i => i.url === post).length, 1);
  assert.equal(first.items.find(i => i.url === post).via, 'CelticsBlog');
  assert.equal(first.items.find(i => i.url === post).linked, 'https://www.celticsblog.com/report');
  assert.equal(first.items.filter(i => i.section === 'Discussion').length, 2);
  assert.equal(first.jev.pending, 1);
  assert.equal(requests.some(u => /reddit\.com|api\.x\.com/.test(u)), false);
  assert.equal(addSocialLink(post, 'Duplicate').duplicate, true);
  for (const url of ['https://x.com/other/status/1', 'https://reddit.com/r/other/comments/a', 'https://x.com@other.test/TheSteinLine/status/1'])
    assert.throws(() => addSocialLink(url, 'No'), /tracked reporter/);
  const manual = 'https://www.reddit.com/r/nba/comments/xyz/subject/?utm_source=ignore';
  const refresh = ingestNews('2026-12-28');
  assert.equal(addSocialLink(manual, 'Owner note').section, 'Discussion');
  assert.ok((await refresh).items.some(i => i.manual));
  const after = await ingestNews('2026-12-29');
  assert.equal(after.items.find(i => i.manual).url, 'https://www.reddit.com/r/nba/comments/xyz/');
  assert.deepEqual(newsLeads(after.items), []);
});

test('caption throttles pause other videos, imported text still works and no full text persists', async () => {
  const url = videoUrl.replace('ABCDE', 'bcdef');
  const other = url.replace('bcdef', 'ghijk');
  db.setSnapshot('news', '2026-12-30', { items: [url, other].map(url => ({ url, section: 'Video' })) });
  let attempts = 0;
  const blocked = async () => { attempts++; throw Object.assign(Error('Limited'), { code: 429 }); };
  await assert.rejects(transcript(url, blocked), /15 min/);
  await assert.rejects(transcript(other, blocked), /limiting captions/);
  assert.equal(attempts, 1);
  const pasted = await transcript(url, blocked, '0:43\nBoston wins\n[1:02:03] NBA recap');
  assert.deepEqual(pasted.lines, [{ seconds: 43, text: 'Boston wins' }, { seconds: 3723, text: 'NBA recap' }]);
  assert.equal((await transcript(url, blocked, 'WEBVTT\n\n00:00:12.000 --> 00:00:14.000\nShot')).lines[0].seconds, 12);
  await assert.rejects(transcript(other, blocked, 'Missing timing'), /timestamps/);
  await assert.rejects(transcript(url, blocked, 'x'.repeat(1024 * 1024 + 1)), /1 MiB/);
  await assert.rejects(transcript('unlisted', blocked, '0:00 text'), /supported/);
  assert.ok(!JSON.stringify(db.getLatestSnapshot('news')).includes('Boston wins'));
  db.setKv('youtube_captions_resume_at', Date.now() - 1);
  const recovered = await transcript(url, async () => '1\n00:00:08,000 --> 00:00:09,000\nRecovered');
  assert.equal(recovered.lines[0].text, 'Recovered');
});
