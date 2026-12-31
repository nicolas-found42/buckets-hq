import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { draft, root } from './helper.mjs';
import { track } from '../lib/generation.mjs';
import { CRITERIA, QUESTIONS } from '../studio/rubric.mjs';

const { mediaReadinessFor } = await import('../lib/idea-scoring.mjs');
const { gradeExport } = await import('../lib/score.mjs');
const { signature, meter } = await import('../lib/review.mjs');

test('progress starts and finishes each specialized lookup without recording its private payload', async () => {
  const state = {};
  const run = track(change => Object.assign(state, change(state)), {});
  for (const tool of ['query_nba_stats', 'resolve_franchise', 'get_bref_page', 'future_lookup']) {
    const reply = await run(tool, { query: 'private query' }, async () => [{ text: 'private response' }]);
    assert.equal(reply[0].text, 'private response');
  }
  const events = state.detail.events;
  assert.deepEqual(events.map(x => x.label), ['Checking NBA Warehouse records', 'Checking team history',
    'Reading Basketball-Reference', 'Researching the post']);
  assert.ok(events.every(x => x.phase === 1 && x.end >= x.start));
  assert.doesNotMatch(JSON.stringify(state), /private/);
});

test('player clips require identity, favor the right game and preserve explicit selections', () => {
  const candidate = { players: ['Luka Doncic'], teams: ['Dallas Mavericks'], headline: 'Luka Dončić vs. Suns',
    rawFields: { date: '2022-05-15', opponent: 'Phoenix Suns' } };
  const youtubeVideos = [
    'Mavericks vs Suns May 15, 2022', 'Luka Doncic vs Suns May 10, 2022',
    'Luka Doncic vs Spurs', 'Luka Doncic interview', 'Luka Doncic practice', 'Luka Doncic highlights',
    'Luka Dončić’s Game 7 vs Suns 5/15/22', 'Luka Doncicson vs Suns',
  ].map((title, i) => ({ title, source: 'Dallas Mavericks', url: 'https://example.org/' + i, published: '2026-12-23' }));
  const assets = [
    { kind: 'video', file: 'footage/mavericks.mp4', title: 'Team warmup' },
    { kind: 'video', file: 'footage/luka-doncic.mp4', rights: 'licensed', title: 'Luka Doncic vs Suns 2022-05-15' },
    { kind: 'photo', file: 'photos/suns.jpg', title: 'Dallas', credit: 'Luka Doncic' },
  ];
  const result = mediaReadinessFor(candidate, { youtubeVideos, assets });
  assert.deepEqual(result.youtubeClips.map(x => x.url), [6, 3, 4].map(i => youtubeVideos[i].url));
  assert.deepEqual(result.localClips.map(x => x.file), [assets[1].file]);
  assert.equal(result.localPhotos.length, 0);
  const explicit = mediaReadinessFor({ ...candidate, videoUrl: youtubeVideos[0].url }, { youtubeVideos });
  assert.equal(explicit.youtubeClips[0].url, youtubeVideos[0].url);
  const mismatch = mediaReadinessFor({ players: ['Donovan Mitchell'], teams: ['Utah Jazz'], headline: 'Mitchell in 2020' },
    { youtubeVideos: [{ title: 'Jazz at Knicks 2026' }, { title: 'Donovan Mitchell leading the Cavaliers' }] });
  assert.equal(mismatch.level, 'needs_sourcing');
});

test('draft rubric consumes only current verdicts, gives actionable failures and shares the request budget', async t => {
  const path = process.env.PATH;
  writeFileSync(root + '/magick', '#!/bin/sh\nprintf sheet\n', { mode: 0o755 });
  process.env.PATH = root + ':' + path;
  t.after(() => { process.env.PATH = path; });
  const post = await draft();
  post.verification = { signature: signature(post), items: [
    { where: 'Slide 1', result: 'supported', claims: [{ text: 'Listed at 7-6', kind: 'measurement', result: 'supported', evidence: 'private raw source' }], evidence: [{ excerpt: 'private raw source' }] },
    { where: 'Caption', result: 'uncertain' },
  ] };
  const states = [];
  const request = async (state, questions) => {
    states.push(JSON.parse(state[0]));
    assert.equal(Object.keys(questions).length, 100);
    assert.notEqual(questions.trust_fake, QUESTIONS.trust_fake);
    assert.match(questions.trust_fake.instructions, /missing citation/);
    assert.match(questions.fit_body.instructions, /size mismatch/);
    assert.match(questions.idea_mismatch.instructions, /concrete promise/);
    assert.doesNotMatch(JSON.stringify(state), /private raw source/);
    return { answers: Object.fromEntries(CRITERIA.map(c => [c.id, { type: 'noul',
      noul: ['trust_fake', 'idea_mismatch'].includes(c.id) ? .98 : c.bad ? .01 : .99 }])) };
  };
  const { score, feedback } = await gradeExport(post, request);
  assert.equal(score.met, 98);
  assert.equal(score.grade, 'no');
  assert.match(feedback.join(' '), /cover promise/);
  assert.match(feedback.join(' '), /quote/);
  assert.equal(states[0].copy.slides[0].sourceCheck, 'supported');
  assert.equal(states[0].copy.captionCheck, 'uncertain');
  assert.deepEqual(states[0].copy.fragments, [{ where: 'Slide 1', text: 'Listed at 7-6', kind: 'measurement', result: 'supported' }]);
  post.caption = 'Different copy';
  await gradeExport(post, request);
  assert.equal(states[1].copy.slides[0].sourceCheck, 'unchecked');
  assert.deepEqual(states[1].copy.fragments, []);
  const budget = meter({ jevRequests: 0 });
  await assert.rejects(gradeExport(post, budget.run), /budget reached/);
  assert.equal(budget.usage.requests, 0);
});
