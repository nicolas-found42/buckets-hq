import test from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { draft, store, ig, render, reset } from './helper.mjs';
import { storage } from './cloud-storage.mjs';
import { InstagramQueue } from '../cloud/scheduler.mjs';
const { planPost, syncHosted, changeQueue, hosting } = await import('../lib/hosted.mjs');
const { queue, editQueue, enqueue, leave } = await import('../lib/queue.mjs');
const { publishPost } = await import('../lib/publish.mjs');
const { tick } = await import('../lib/schedule.mjs');
const { local } = await import('../studio/when.mjs');
const { matchPosted } = await import('../lib/instagram.mjs');

const origin = 'http://127.0.0.1:18888', T = Date.parse('2026-12-31T18:00:00Z');
const args = p => ({ id: p.id, version: render.versionOf(p) });
async function picture() {
  const post = await draft();
  return store.editPost(post.id, async p => {
    for (const f of p.export.files) {
      const bytes = Buffer.from([0xff, 0xd8, 0xff, f.slide]);
      f.sha = render.shaOf(bytes);
      await writeFile(join(store.postDir(p.id), 'export', f.file), bytes);
    }
  });
}

test.beforeEach(async t => {
  await reset();
  await editQueue(q => Object.assign(q, { hosted: false, every: 2, next: new Date(T).toISOString(), paused: false, order: [] }));
  Object.assign(process.env, { QUEUE_URL: origin, QUEUE_KEY: 'test-key' });
  t.mock.timers.enable({ apis: ['Date'], now: T - 3600000 });
});

function setup(t, intercept) {
  const disk = storage(t), env = { IG_API_BASE: process.env.IG_API_BASE, IG_ACCOUNT_ID: 'me', IG_HANDLE: 'test.page', IG_TOKEN: 'IGtest', PUBLIC_ORIGIN: origin };
  const worker = new InstagramQueue({ storage: disk }, env), original = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    if (new URL(url).origin !== origin) return original(url, opts);
    const req = new Request(url, opts);
    assert.equal(req.headers.get('authorization'), 'Bearer test-key');
    const run = () => worker.fetch(req);
    return intercept ? intercept(req, run) : run();
  });
  return worker;
}

test('hosted approval survives HQ closing, blocks local changes and only publishes once', async t => {
  const worker = setup(t), x = await picture();
  await assert.rejects(planPost({ id: x.id, version: 'stale' }), /current draft/);
  const planned = await planPost(args(x));
  assert.equal(planned.hosted.state, 'waiting');
  assert.deepEqual((await queue()).order, [x.id]);
  assert.equal(ig.sent.length, 0);
  await assert.rejects(store.updatePost(x.id, { caption: 'different' }), /hosted/);
  await assert.rejects(publishPost(x.id), /hosted/);
  await assert.rejects(render.renderPost(x.id), /hosted/);
  await assert.rejects(leave(x.id), /hosted/);
  t.mock.timers.setTime(T);
  await tick();
  assert.equal(ig.published.length, 0);
  await worker.alarm();
  assert.equal(ig.published.length, 1);
  assert.equal((await store.readPost(x.id)).status, 'queued');
  await tick();
  await syncHosted();
  const posted = await store.readPost(x.id);
  assert.equal(posted.status, 'posted');
  assert.equal(posted.mediaId, ig.media[0].id);
  assert.equal(posted.hosted, undefined);
  assert.equal(ig.published.length, 1);
});

test('reorder, pause, pace, removal and independent calendar times reach the same host', async t => {
  const worker = setup(t), [a, b, c] = [await picture(), await picture(), await picture()];
  await planPost(args(a));
  await planPost({ ...args(b), first: true });
  assert.deepEqual((await queue()).order, [b.id, a.id]);
  await changeQueue('move', { id: b.id, key: (await store.readPost(b.id)).hosted.key, to: 'down' });
  assert.deepEqual((await queue()).order, [a.id, b.id]);
  await changeQueue('pause', { paused: true });
  await changeQueue('pace', { every: 3, next: T + 3600000 });
  assert.equal(worker.read().queue.every, 3);
  await changeQueue('remove', { id: b.id, key: (await store.readPost(b.id)).hosted?.key });
  assert.equal((await store.readPost(b.id)).status, 'draft');
  assert.equal(worker.read().jobs.length, 1);
  await planPost({ ...args(c), ...local(T, 'America/New_York') }, true);
  t.mock.timers.setTime(T);
  await tick();
  assert.equal(ig.published.length, 0);
  await worker.alarm();
  await syncHosted();
  assert.equal((await store.readPost(c.id)).foundBy, 'schedule');
  assert.equal((await store.readPost(a.id)).status, 'queued');
  await changeQueue('remove', { id: a.id, key: (await store.readPost(a.id)).hosted?.key });
  assert.equal(ig.published.length, 1);
});

test('lost add reply is reconciled and a lost cancellation never enables local send', async t => {
  let lose = 'add';
  const worker = setup(t, async (req, run) => {
    const drop = req.method === 'POST' && (await req.clone().json()).action === lose;
    const r = await run();
    if (drop) throw new Error('lost reply');
    return r;
  });
  const x = await picture();
  await assert.rejects(planPost(args(x)), /unconfirmed/);
  assert.equal((await store.readPost(x.id)).hosted.state, 'pending');
  await syncHosted();
  assert.equal((await store.readPost(x.id)).hosted.state, 'waiting');
  lose = 'remove';
  await assert.rejects(changeQueue('remove', { id: x.id, key: (await store.readPost(x.id)).hosted?.key }), /unconfirmed/);
  await assert.rejects(publishPost(x.id), /hosted/);
  await syncHosted();
  assert.equal((await store.readPost(x.id)).status, 'draft');
  t.mock.timers.setTime(T);
  await worker.alarm();
  assert.equal(ig.published.length, 0);
});

test('a missing add is fenced before a pending post returns to drafts', async t => {
  let delayed;
  setup(t, async (req, run) => {
    if (req.method === 'POST' && (await req.clone().json()).action === 'add') { delayed = run; throw new Error('network'); }
    return run();
  });
  const x = await picture();
  await assert.rejects(planPost(args(x)), /unconfirmed/);
  await syncHosted();
  assert.equal((await store.readPost(x.id)).status, 'draft');
  assert.deepEqual((await (await delayed()).json()).items.map(x => x.state), ['failed']);
});

test('manual Instagram post cancels a waiting copy and its hosted alarm', async t => {
  const worker = setup(t), x = await picture();
  await planPost(args(x));
  await matchPosted([{ id: 'manual', caption: x.caption, timestamp: new Date().toISOString() }]);
  assert.equal((await store.readPost(x.id)).mediaId, 'manual');
  assert.equal(worker.read().jobs.length, 0);
  t.mock.timers.setTime(T);
  await worker.alarm();
  assert.equal(ig.published.length, 0);
});

test('existing local approvals are left alone, and corrupted exports never arm hosted jobs', async t => {
  const worker = setup(t), x = await picture(), y = await picture();
  await enqueue(args(x));
  assert.equal((await hosting(await store.listPosts(), await queue())).legacy, true);
  await assert.rejects(planPost(args(y)), /local schedule/);
  await syncHosted();
  assert.equal(worker.read().queue, null);
  assert.equal((await store.readPost(x.id)).status, 'queued');
  await changeQueue('remove', { id: x.id, key: (await store.readPost(x.id)).hosted?.key });
  await writeFile(join(store.postDir(y.id), 'export', '02.jpg'), 'broken');
  await assert.rejects(planPost(args(y)), /slides changed/);
  assert.equal((await store.readPost(y.id)).status, 'draft');
  assert.equal(worker.read().jobs.length, 0);
});

test('an older local copy cannot publish a post still owned by the scheduler', async t => {
  setup(t);
  const x = await picture(), hosted = await planPost(args(x));
  await store.writePost(x); // simulate restoring a pre-approval backup
  await assert.rejects(publishPost(x.id), /hosted copy/);
  assert.equal(ig.published.length, 0);
  await store.writePost(hosted);
  await changeQueue('remove', { id: x.id, key: hosted.hosted.key });
});

test('changed host, stale cancellation and fuzzy matches never release an approval', async t => {
  const worker = setup(t), x = await picture(), planned = await planPost(args(x));
  const { key } = planned.hosted;
  await assert.rejects(changeQueue('pause', {}), /whether to pause/);
  process.env.QUEUE_URL = 'http://127.0.0.1:18889';
  await assert.rejects(changeQueue('remove', { id: x.id, key }), /scheduler address/);
  process.env.QUEUE_URL = origin;
  await changeQueue('remove', { id: x.id, key });
  const next = await planPost(args(x));
  const { observed } = await import('../lib/hosted.mjs');
  await assert.rejects(observed(x.id, key, { id: 'old' }), /approval changed/);
  await assert.rejects(changeQueue('remove', { id: x.id, key }), /approval changed/);
  await matchPosted([{ id: 'other', caption: x.caption + ' similar', timestamp: new Date().toISOString() }]);
  assert.equal(worker.read().jobs[0].key, next.hosted.key);
  await changeQueue('remove', { id: x.id, key: next.hosted.key });
});
