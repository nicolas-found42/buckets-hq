import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
import { db, draft, root, store } from './helper.mjs';

delete process.env.OPENROUTER_API_KEY;
const { gatherIdeaContext, gatherIdeaMedia } = await import('../lib/idea-evidence.mjs');
const { harvestCandidates } = await import('../lib/idea-engine.mjs');
const { propose } = await import('../lib/refine.mjs');
const { production } = await import('../lib/production.mjs');
const { scoreOwn } = await import('../lib/score.mjs');
const { QUESTIONS } = await import('../studio/rubric.mjs');

const published = new Date().toISOString(), date = published.slice(0, 10);
const top = {
  title: 'Lakers announce franchise milestone after winning finals', section: 'Official', topic: 'milestones',
  source: 'NBA Communications', published, url: 'https://www.nba.com/news/win', topicBy: 'jev',
  review: { lead: 1, fit: 1, score: 1, margin: 1, rumor: 0, direct: 1 },
};
const clip = { source: 'NBA', section: 'Video', title: 'Lakers finals parade', published, url: 'https://www.youtube.com/watch?v=abcdefghijk' };
const ap = { ...top, source: 'Host A', section: 'National', credit: 'Associated Press', url: 'https://example.org/story' };
const rumor = { ...top, speculative: true, source: 'Rumors', section: 'Local', url: 'https://example.org/rumor' };
const fillers = Array.from({ length: 30 }, (_, i) => ({
  title: 'Lakers recap ' + i, section: 'Local', topic: 'results', published, source: 'News', url: 'https://example.org/' + i,
}));

test('Discover preserves direct links, collapses syndicated reports and ignores stale and speculative corroboration', async () => {
  const old = { ...top, title: 'Knicks set franchise record', url: 'https://example.org/old', published: new Date(Date.now() - 3 * 864e5).toISOString() };
  db.setSnapshot('news', date, { date, items: [...fillers, ap, { ...ap, source: 'Host B', url: ap.url + '-2' },
    { ...ap, source: 'Mirror', credit: '' }, rumor, old, top, clip] });
  const { candidates } = await harvestCandidates({ dayIso: date, focus: 'live', useBref: false });
  const news = candidates.filter(c => c.sourceKind === 'news_cluster');
  assert.equal(news.length, 1);
  assert.equal(news[0].topLead, true);
  assert.deepEqual(news[0].sources.map(x => x.url), [top.url, ap.url]);
  assert.match(news[0].summary, /2 outlets/);
});

test('the writer shares snapshot reads, retains the saved link and intent and finds unranked clips', async t => {
  db.setSnapshot('news', date, { date, items: [...fillers, top, clip] });
  const title = 'Lakers ' + top.url + '?utm_source=feed';
  const ctx = await gatherIdeaContext(title);
  assert.equal(ctx.evidence[0].url, top.url);
  const { tools } = await production({ idea: { title, series: 'The 411', need: 'update', problem: 'private' } });
  const prepare = DatabaseSync.prototype.prepare;
  let reads = 0;
  t.mock.method(DatabaseSync.prototype, 'prepare', function (sql) {
    if (/FROM daily_snapshots .*ORDER BY date DESC/.test(sql)) reads++;
    return prepare.call(this, sql);
  });
  const [a, b] = await Promise.all([tools.research_brief.run(), tools.research_brief.run()]);
  assert.deepEqual(a, b);
  assert.equal(reads, 4);
  const brief = JSON.parse(a[0].text);
  assert.deepEqual(brief.intent, { series: 'The 411', need: 'update' });
  assert.equal(brief.media.youtubeClips[0].url, clip.url);
  assert.equal(brief.media.youtubeClips[0].views, null);
  assert.equal(brief.leads[0].url, top.url);
  assert.ok(brief.signals.some(x => x.kind === 'YouTube'));
  assert.ok(!brief.leads.some(x => x.kind === 'YouTube'));
  assert.equal(brief.ranked, false);
});

test('a linked clip beats three generic hits and repeated snapshots do not inflate media availability', async () => {
  const items = [...fillers.slice(0, 4).map(i => ({ ...i, section: 'Video' })), { ...clip, title: 'Parade' }];
  db.setSnapshot('news', date, { date, items });
  db.setSnapshot('trends', date, { date, videos: [clip] });
  const media = await gatherIdeaMedia('Lakers https://youtu.be/abcdefghijk?t=35');
  assert.equal(media.youtubeClips[0].url, clip.url);
  assert.equal(new Set(media.youtubeClips.map(v => v.url)).size, 3);
});

test('refinement separates attention from numbered evidence even when Jev is unavailable', async () => {
  db.setSnapshot('news', date, { date, items: [rumor, top, clip, { ...clip, section: 'Podcasts', url: 'https://example.org/show' }] });
  let seen;
  await propose({ title: 'Lakers parade' }, {
    jevAsk: async () => { throw Error('offline'); },
    write: async (_, records, writer, { signals }) => {
      seen = { records, signals };
      return { title: 'Lakers parade?', angle: 'Ask about the parade.', check: '', facts: [] };
    },
  });
  assert.deepEqual(seen.records.map(r => r.url), [top.url]);
  assert.deepEqual(seen.signals.map(x => x.kind).sort(), ['News', 'Podcasts', 'YouTube']);
});

test('Jev grading rejects malformed answers, stale exports and edits made during the request', async t => {
  const path = process.env.PATH;
  writeFileSync(root + '/magick', '#!/bin/sh\nprintf mock_sheet\n', { mode: 0o755 });
  process.env.PATH = root + ':' + path;
  process.env.OPENROUTER_API_KEY = 'test';
  t.after(() => { delete process.env.OPENROUTER_API_KEY; process.env.PATH = path; });
  const post = await draft();
  const answers = Object.fromEntries(Object.keys(QUESTIONS).map(k => [k, { type: 'noul', noul: .8 }]));
  let change = false;
  t.mock.method(globalThis, 'fetch', async () => {
    if (change) await store.editPost(post.id, p => { p.caption = 'New copy'; });
    return Response.json({ model: 'typesafe/jev-1.16', answers });
  });
  answers[Object.keys(answers).at(-1)].noul = 2;
  await assert.rejects(scoreOwn(post.id), /Invalid Jev noul/);
  answers[Object.keys(answers).at(-1)].noul = .8;
  change = true;
  await assert.rejects(scoreOwn(post.id), /changed during grading/);
  change = false;
  assert.equal((await store.readPost(post.id)).score, undefined);
  await scoreOwn(post.id);
  assert.equal((await store.readPost(post.id)).score.exportedAt, post.export.at);
  await store.editPost(post.id, p => { p.slides[0].headline = 'Changed cover'; });
  await assert.rejects(scoreOwn(post.id), /render the latest slides/);
});

test('simultaneous production calls pay for one shortlist and pass only eligible records to Jev', async t => {
  db.setSnapshot('news', date, { date, items: [top, rumor, clip] });
  process.env.OPENROUTER_API_KEY = 'test';
  t.after(() => { delete process.env.OPENROUTER_API_KEY; });
  const states = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const { state, questions } = JSON.parse(opts.body);
    states.push(state);
    const answers = Object.fromEntries(Object.keys(questions).map(k => [k, { type: 'noul', noul: .95 }]));
    return Response.json({ model: 'typesafe/jev-1.16', answers, usage: { cost: .01 } });
  });
  const { tools } = await production({ idea: { title: 'Lakers parade', series: 'The 411' } });
  const [reply] = await Promise.all([tools.research_brief.run(), tools.research_brief.run()]);
  assert.equal(JSON.parse(reply[0].text).ranked, true);
  assert.equal(states.length, 1);
  assert.deepEqual(states[0].records.map(x => x.kind), ['News']);
  assert.doesNotMatch(JSON.stringify(states[0]), /Rumors|YouTube/);
  await tools.directions.run({ options: ['Highlight', 'Analysis', 'Recap'] });
  assert.equal(states[1].idea.intent.series, 'The 411');
  assert.equal(states[1].media.externalLeads, 1);
  assert.equal(states[1].media.clearedClips, 0);
});
