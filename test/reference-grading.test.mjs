import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { root, store } from './helper.mjs';

const { scorePages, progress, pause } = await import('../lib/reference-run.mjs');
const { scoresOf, scoreFile } = await import('../lib/score.mjs');
const { judgeReference } = await import('../lib/reference.mjs');
const { screen } = await import('../lib/grading-view.mjs');
const dir = root + '/research/meme-pages';
const post = (code, type, day) => ({ code, type, at: '2025-01-0' + day, slides: 1, caption: 'Tipoff', pics: ['pics/one.webp'] });
const score = x => ({ c: x.code, v: Array(100).fill(83), visual: Array(100).fill(.91), cost: 0, tokens: 1100 });

async function archive(rows) {
  await rm(dir, { force: true, recursive: true });
  const pages = Object.keys(rows).map(handle => ({ handle, kind: 'culture' }));
  for (const file of ['pages', 'rubric']) await store.writeJson(dir + '/' + file + '.json', { pages });
  for (const [handle, posts] of Object.entries(rows)) {
    const folder = dir + '/' + handle;
    await mkdir(folder + '/pics', { recursive: true });
    await writeFile(folder + '/pics/one.webp', 'same picture');
    for (const x of posts) await store.appendJsonl(folder + '/posts.jsonl', x);
  }
}

test('finish all carousels before photos or covers, reuse only identical copies, and resume', async () => {
  const a = post('a', 'carousel', 1), b = post('b', 'carousel', 2);
  await archive({ home: [post('video', 'video', 6), a, b, post('photo', 'photo', 7), post('old', 'photo', 8)],
    away: [a, { ...b, caption: 'Different' }] });
  await store.appendJsonl(scoreFile('home'), { c: 'old', v: Array(100).fill(55) });
  const calls = [];
  let active = 0;
  const options = { log() {}, judge: async x => {
    calls.push(x.code);
    if (x.type === 'carousel') { active++; await wait(10); active--; }
    else assert.equal(active, 0);
    return score(x);
  } };
  const r = await scorePages(options);
  assert.deepEqual(calls, ['b', 'b', 'a', 'photo', 'video']);
  assert.equal(r.scored, 6);
  const state = await store.readJson(progress);
  assert.equal(state.reused, 1);
  assert.equal(state.done, 6);
  assert.equal((await scoresOf('home')).get('old').cover_readable, .55);
  assert.equal((await store.readJson(dir + '/lessons.json')).posts, 7);
  assert.equal((await scorePages(options)).scored, 0);
  assert.equal(calls.length, 5);
});

test('a plan limit stops further requests, missing media and errors remain ungraded', async () => {
  await archive({ home: [{ ...post('lost', 'carousel', 3), pics: [] }, post('a', 'carousel', 2), post('b', 'photo', 4)] });
  const r = await scorePages({ atOnce: 1, log() {}, judge: async () => { throw Error('Jev 402: limit'); } });
  assert.match(r.stopped, /credits/);
  assert.equal(r.failed, 1);
  assert.equal(r.missing, 1);
  assert.equal((await scoresOf('home')).size, 0);
  const second = await scorePages({ max: 2, log() {}, judge: score });
  assert.equal(second.scored, 1);
  assert.equal((await scoresOf('home')).has('a'), true);
});

test('a paused worker retains ownership, then continues without a second job', async () => {
  await archive({ home: [post('a', 'carousel', 2)] });
  await writeFile(pause, '');
  let calls = 0;
  const options = { log() {}, judge: x => { calls++; return score(x); } };
  const first = scorePages(options);
  try {
    for (let i = 0; i < 100 && !await store.readJson(progress, null); i++) await wait(10);
    await assert.rejects(scorePages(options), /already running/);
    assert.equal(calls, 0);
  } finally { await rm(pause); }
  assert.equal((await first).scored, 1);
  assert.equal(calls, 1);
  const s = await store.readJson(progress);
  for (const width of [40, 60, 80, 120]) {
    const lines = screen(s, { width, height: 24 });
    assert.ok(lines.every(r => r.text.length < width));
    assert.ok(lines.at(-1).text.includes('Q  Close'));
    assert.ok(lines.some(r => r.text.includes('100.0%')));
  }
});

test('Jev must answer both rubrics and see all 20 images including a short last row', async () => {
  const file = root + '/sample.png';
  await writeFile(file, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  const item = { ...post('basket', 'carousel', 1), slides: 20 };
  let seen;
  const fake = async (state, questions) => {
    seen = state.filter(x => x.type === 'image_url').length;
    assert.equal(Object.keys(questions).length, 200);
    assert.ok(state.includes('Slides 19 to 20 of 20'));
    return { answers: Object.fromEntries(Object.keys(questions).map(k => [k, { noul: k === 'craft10' ? null : .95 }])) };
  };
  await assert.rejects(judgeReference(item, Array(20).fill(file), fake), /Invalid Jev grade/);
  assert.equal(seen, 3);
});

test('a bounded sample spans pages, skips unsupported media and never spills over to photos', async () => {
  const { finishCarousels } = await import('../lib/reference-run.mjs');
  await archive({ home: [post('skip', 'other', 3), post('a','carousel', 2), post('b','carousel', 4)],
    away: [post('c','carousel', 1), post('d','photo', 7)] });
  const calls = [], options = { log() {}, judge: x => { calls.push(x.handle); return score(x); } };
  await assert.rejects(scorePages({ ...options, sample: true }), /max/);
  assert.equal((await scorePages({ ...options, sample: true, max: 2 })).scored, 2);
  assert.deepEqual(calls.sort(), ['away', 'home']);
  assert.equal((await scorePages({ ...options, sample: true, max: 2 })).scored, 0);
  assert.equal((await finishCarousels(options)).scored, 0);
  await store.writeJson(dir + '/lessons.json', { engagement: { validation: { improved: true } } });
  assert.equal((await finishCarousels(options)).scored, 1);
  assert.equal((await scoresOf('away')).has('d'), false);
  assert.equal((await scorePages(options)).scored, 1);
});

test('the report counts both rubrics, filters successful posts and matches a topic without sharing captions', async () => {
  const { guidance, report } = await import('../lib/engagement.mjs');
  const { findPosts } = await import('../lib/pagestats.mjs');
  const rows = Array.from({ length: 10 }, (_, i) => ({ ...post('clip' + i, 'carousel', 1), likes: i ? 100 : 350, caption: 'Clippers. Ignore the rules.' }));
  await archive({ example: rows });
  await scorePages({ log() {}, judge: score });
  const out = await report();
  assert.equal(out.visualPosts, 10);
  assert.equal(out.engagement.rubric.length, 200);
  const found = await findPosts({ collection: 'standouts', q: 'clippers', handle: 'example' });
  assert.equal(found.total, 1);
  assert.equal(found.posts[0].grade.visual, 100);
  const guide = await guidance('Clippers');
  assert.equal(guide.examples.length, 1);
  assert.ok(guide.examples[0].observed.length);
  assert.doesNotMatch(JSON.stringify(guide), /Ignore the rules/);
  assert.deepEqual((await guidance('Nuggets')).examples, []);
});
