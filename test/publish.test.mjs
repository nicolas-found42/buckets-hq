import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { draft, exportOf, ig, render, reset, store } from './helper.mjs';
const { publishPost, settle, didNotPost } = await import('../lib/publish.mjs'), { checkPost } = await import('../lib/check.mjs'), { readPost, editPost, updatePost, postDir } = store;
const go = (x, o) => publishPost(x.id, { version: render.versionOf(x), ...o }), serverError = { code: 500, body: { error: { message: 'try later', code: 2, is_transient: true } } };
test.beforeEach(reset);

test('sends the version that was looked at, once, with every word of the slide described', async () => {
  const x = await draft({ slides: [{ type: 'stat', number: '29', label: 'assists' }, { type: 'photo', photo: 'photos/fixture.png', headline: 'Done' }] }), done = await go(x);
  assert.equal(done.status, 'posted'); assert.equal(done.permalink, ig.media[0].permalink); assert.equal(done.attempt, undefined); assert.equal(ig.published.length, 1);
  assert.deepEqual(ig.sent.filter(c => c.alt).map(c => c.alt).sort(), ['29 assists.', 'Done.']);
  await assert.rejects(go(done), /already on Instagram/); assert.equal(ig.published.length, 1);
});
test('a single-slide post publishes as its own container instead of a carousel', async () => {
  const x = await draft({ slides: [{ type: 'cover', headline: 'One slide is enough', photo: 'photos/fixture.png' }] });
  assert.equal(x.export.files.length, 1);
  const done = await go(x);
  assert.equal(done.status, 'posted');
  assert.equal(ig.published.length, 1);
  assert.equal(ig.sent.length, 1);
  assert.ok(!ig.sent[0].children);
  assert.equal(ig.uploads, 1);
  await assert.rejects(go(done), /already on Instagram/);
});
test('refuses anything other than what was looked at', async () => {
  const x = await draft(); await updatePost(x.id, { caption: 'Changed in another window' }); await assert.rejects(go(x), /changed since you looked/);
  const y = await draft(); await editPost(y.id, p => { p.slides[0].headline = 'New words, old picture'; }); const now = await readPost(y.id); assert.match(checkPost(now).problems.join(), /don't show the latest slides/); await assert.rejects(go(now), /latest slides/);
  const z = await draft(); writeFileSync(path.join(postDir(z.id), 'export', '01.jpg'), 'some other picture'); await assert.rejects(go(z), /don't match/);
  assert.equal(ig.published.length, 0); assert.equal(ig.uploads, 0);
});
test('skipping, editing or exporting during the upload stops it', async () => {
  for (const change of [x => updatePost(x.id, { status: 'skipped' }), x => updatePost(x.id, { caption: 'Other words' }), x => exportOf(x.id)]) {
    const x = await draft(); let once = true; ig.onUpload = async () => { if (once) { once = false; await new Promise(ok => setTimeout(ok, 5)); await change(x); } };
    await assert.rejects(go(x), /Nothing was posted/); assert.equal((await readPost(x.id)).attempt, undefined);
  }
  assert.equal(ig.published.length, 0);
});
test('an unclear answer is never sent twice, and is found when it did go up', async () => {
  for (const answer of [serverError, 'drop']) {
    const x = await draft(), before = ig.published.length; ig.onPublish = post => { post(); return answer; };
    await assert.rejects(go(x), /may have gone through/); await updatePost(x.id, { caption: (await readPost(x.id)).caption }); await assert.rejects(go(await readPost(x.id)), /may have gone through/);
    await assert.rejects(didNotPost(x.id), /did go out/);
    assert.deepEqual(await settle(), [{ id: x.id, posted: true }]); assert.equal((await readPost(x.id)).status, 'posted'); assert.equal(ig.published.length, before + 1);
  }
});
test('an unclear answer that did not go up opens again after ten minutes, not before', async () => {
  const x = await draft(); ig.onPublish = () => serverError; await assert.rejects(go(x));
  assert.deepEqual(await settle({ now: Date.now() + 5 * 6e4 }), []); assert.ok((await readPost(x.id)).attempt);
  assert.deepEqual(await settle({ now: Date.now() + 11 * 6e4 }), [{ id: x.id, posted: false }]); ig.onPublish = null; assert.equal((await go(await readPost(x.id))).status, 'posted');
});
test('a clear no can be tried again right away', async () => {
  const x = await draft(); ig.onPublish = () => ({ code: 400, body: { error: { message: 'Too many posts today', code: 9 } } }); await assert.rejects(go(x), /Too many posts/); assert.equal((await readPost(x.id)).attempt, undefined);
});
test('refuses a login for another account', async () => {
  process.env.IG_TOKEN = 'IGother'; ig.username = 'someone.else'; const x = await draft(); await assert.rejects(go(x), /@someone\.else, not @test\.page/); process.env.IG_TOKEN = 'IGtest'; assert.equal(ig.uploads, 0);
});

test('drafts with only text and an unfilled clip cannot be sent', async () => {
  const post = await draft({ slides: [{ type: 'lcdCover', headline: 'Text' }, { type: 'clip', wanted: 'Replay' }, { type: 'outro', headline: 'End' }] });
  assert.match(checkPost(post).problems.join(), /Add a photo or attach a clip/);
  await assert.rejects(go(post), /Add a photo or attach a clip/);
  assert.equal(ig.sent.length, 0);
  assert.equal(ig.uploads, 0);
});
