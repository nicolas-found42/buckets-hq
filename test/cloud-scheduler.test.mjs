import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { ig, reset } from './helper.mjs';
import { storage } from './cloud-storage.mjs';
import { InstagramQueue } from '../cloud/scheduler.mjs';

const MIN = 60_000;
const HOUR = 60 * MIN;
const T = Date.parse('2026-12-31T18:00:00Z');
const ORIGIN = 'https://hosted-queue.test';
const HANDLE = 'test.page';
const BASE = process.env.IG_API_BASE;
const timezone = 'America/New_York';
const iso = ms => new Date(ms).toISOString();
const keyOf = (n, digits = 32) => n.toString(16).padStart(digits, '0');
const captions = () => ig.media.slice().reverse().map(m => m.caption);

test.beforeEach(async () => reset());

function fixture(t, settings = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: T - HOUR });
  const disk = storage(t);
  const env = { IG_TOKEN: 'IGtest', IG_HANDLE: HANDLE, IG_ACCOUNT_ID: 'me', IG_API_BASE: BASE, PUBLIC_ORIGIN: ORIGIN };
  const fresh = () => new InstagramQueue({ storage: disk }, env);
  let queue = fresh();
  let serial = 0;
  const request = (path, opts) => queue.fetch(new Request(ORIGIN + path, opts));
  const initial = { every: 2, paused: false, next: iso(T), ...settings };
  const control = async (action, input = {}, status = 200) => {
    const r = await request('/control', { method: 'POST', body: JSON.stringify({ action, handle: HANDLE, initial, ...input }) });
    const data = await r.json();
    assert.equal(r.status, status, JSON.stringify(data));
    return data;
  };
  const stage = async () => {
    const key = keyOf(++serial, 64);
    const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, serial, 0xff, 0xd9]);
    const sha = createHash('sha256').update(bytes).digest('hex').slice(0, 24);
    const r = await request('/media/' + key, {
      method: 'PUT',
      headers: { 'content-type': 'image/jpeg', 'x-hq-sha': sha, 'content-length': String(bytes.length) },
      body: bytes,
    });
    assert.equal(r.status, 200, await r.text());
    return { key, sha, video: false };
  };
  const make = async (name, fields = {}) => {
    const key = keyOf(++serial);
    return { key, job: {
      id: '2026-12-31_' + name, caption: 'Scheduled carousel ' + name,
      day: '2026-12-31', timezone, files: [await stage(), await stage()], ...fields,
    } };
  };
  const add = async (name, fields = {}, first = false) => {
    const data = await make(name, fields);
    await control('add', { ...data, first });
    return data;
  };
  const state = (...posts) => control('state', { keys: posts.map(p => p.key) });
  const runAt = async at => {
    t.mock.timers.setTime(at);
    await queue.alarm();
  };
  const reboot = () => { queue = fresh(); };
  return { disk, request, control, stage, make, add, state, runAt, reboot };
}

test('hosted queue honors order, idempotent requests and takeout before any publication', async t => {
  const hq = fixture(t);
  const first = await hq.add('first');
  const second = await hq.add('second', { progress: { carousel: 'untrusted' }, retry: T + HOUR });
  const priority = await hq.add('priority', {}, true);
  await hq.control('move', { key: first.key, to: 'down' });
  await hq.control('add', { ...first, first: true }); // replay of a successful add
  assert.deepEqual((await hq.state()).queue.order, [priority, second, first].map(x => x.job.id));

  await hq.control('remove', { key: priority.key });
  await hq.control('add', { ...priority, first: true }); // a lost response cannot revive a canceled post
  assert.equal((await hq.state(priority)).items.find(x => x.key === priority.key)?.state, 'removed');
  assert.equal(hq.disk.sql.exec('SELECT key FROM hq_staged_media WHERE key = ?', priority.job.files[0].key).toArray().length, 0);
  assert.equal(await hq.disk.getAlarm(), T);
  await hq.runAt(T - 1);
  assert.equal(ig.published.length, 0);
  await hq.runAt(T);
  assert.deepEqual(captions(), [second.job.caption]);
  assert.equal((await hq.state(second)).items.find(x => x.key === second.key)?.state, 'posted');
  await hq.runAt(T + 30 * MIN);
  assert.equal(ig.published.length, 1);
  await hq.runAt(T + 2 * HOUR);
  assert.deepEqual(captions(), [second.job.caption, first.job.caption]);
});

test('changing hosted pace takes effect, and pausing leaves a post with its own time due', async t => {
  const hq = fixture(t);
  const queued = await hq.add('queued');
  const own = await hq.add('own', { at: T });
  await hq.control('pause', { paused: true });
  await hq.control('pace', { every: 1, next: iso(T + HOUR) });
  await hq.runAt(T);
  assert.deepEqual(captions(), [own.job.caption]);
  assert.equal((await hq.state()).queue.paused, true);
  await hq.control('pause', { paused: false });
  const after = await hq.state();
  assert.equal(after.queue.every, 1);
  assert.equal(Date.parse(after.queue.next), T + HOUR);
  await hq.runAt(T + HOUR - 1);
  assert.equal(ig.published.length, 1);
  await hq.runAt(T + HOUR);
  assert.deepEqual(captions(), [own.job.caption, queued.job.caption]);
});

test('an individually timed post at a queue turn goes first and keeps a 20-minute gap', async t => {
  const hq = fixture(t);
  const queued = await hq.add('queued');
  const own = await hq.add('own', { at: T });
  const near = await hq.make('too-close', { at: T + MIN });
  await hq.control('add', near, 409);
  await hq.runAt(T);
  assert.deepEqual(captions(), [own.job.caption]);
  await hq.runAt(T + MIN);
  await hq.runAt(T + 20 * MIN - 1);
  assert.deepEqual(captions(), [own.job.caption]);
  await hq.runAt(T + 20 * MIN);
  assert.deepEqual(captions(), [own.job.caption, queued.job.caption]);
});

test('a missed turn advances to the next turn and a post more than three hours late fails', async t => {
  const hq = fixture(t);
  const queued = await hq.add('waiting');
  const late = await hq.add('late', { at: T - 45 * MIN });
  await hq.runAt(T + 3 * HOUR);
  const failed = (await hq.state(late)).items.find(x => x.key === late.key);
  assert.equal(failed?.state, 'failed');
  assert.match(failed?.error, /missed this time/i);
  await hq.runAt(T + 3 * HOUR + 100);
  assert.equal(ig.published.length, 0);
  assert.equal(Date.parse((await hq.state()).queue.next), T + 4 * HOUR);
  await hq.runAt(T + 4 * HOUR);
  assert.deepEqual(captions(), [queued.job.caption]);
});

test('a slide with relative dates goes back for review when the local day changes', async t => {
  const hq = fixture(t);
  const stale = await hq.add('tonight', { id: '2026-12-30_tonight', day: '2026-12-30', relative: true });
  const ready = await hq.add('ready');
  await hq.runAt(T);
  const failed = (await hq.state(stale)).items.find(x => x.key === stale.key);
  assert.equal(failed?.state, 'failed');
  assert.match(failed?.error, /time-sensitive/i);
  assert.equal(ig.sent.length, 0);
  await hq.runAt(T + 100);
  assert.deepEqual(captions(), [ready.job.caption]);
});

test('preparation failure retries after five minutes without a second turn', async t => {
  const hq = fixture(t);
  const a = await hq.add('transient');
  ig.username = 'unexpected.account';
  await hq.runAt(T);
  assert.equal(ig.published.length, 0);
  assert.match((await hq.state(a)).items[0].error, /different Instagram account/);
  await hq.runAt(T + MIN); // orphan-upload cleanup must not retry early
  assert.equal(await hq.disk.getAlarm(), T + 5 * MIN);
  ig.username = HANDLE;
  await hq.runAt(T + 5 * MIN - 1);
  assert.equal(ig.published.length, 0);
  await hq.runAt(T + 5 * MIN);
  assert.deepEqual(captions(), [a.job.caption]);
  assert.equal(Date.parse((await hq.state()).queue.next), T + 2 * HOUR);
});

test('an overlapping alarm cannot claim the same turn while a post is preparing', async t => {
  const hq = fixture(t);
  const a = await hq.add('in-flight');
  const realFetch = globalThis.fetch;
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  let preparing = false;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (!preparing && options?.body?.get?.('image_url')) {
      preparing = true;
      started.resolve();
      await release.promise;
    }
    return realFetch(url, options);
  });

  const pending = hq.runAt(T);
  try {
    await Promise.race([started.promise, pending.then(() => assert.fail('The hosted job did not reach preparation.'))]);
    await hq.runAt(T + 1000);
    assert.equal((await hq.state(a)).items[0].state, 'sending');
    await hq.control('remove', { key: a.key }, 409);
    await hq.control('pause', { paused: true }, 409);
    assert.equal(ig.published.length, 0);
  } finally {
    release.resolve();
    await pending;
  }
  assert.deepEqual(captions(), [a.job.caption]);
});

test('a dropped Instagram response followed by reboot cannot publish the post twice', async t => {
  const hq = fixture(t);
  const a = await hq.add('unknown-result');
  ig.onPublish = go => { go(); return 'drop'; };
  await hq.runAt(T);
  assert.equal(ig.published.length, 1);
  assert.equal((await hq.state(a)).items.find(x => x.key === a.key)?.state, 'checking');
  assert.equal(await hq.disk.getAlarm(), T + MIN);
  hq.reboot();
  await hq.runAt(T + MIN);
  assert.match((await hq.state(a)).items.find(x => x.key === a.key)?.error, /confirmed publication/);
  await hq.control('remove', { key: a.key }, 409);
  await hq.control('add', a);
  await hq.runAt(T + HOUR);
  assert.equal(ig.published.length, 1);
  await hq.control('seen', { key: a.key, media: ig.media[0] });
  assert.equal((await hq.state(a)).items.find(x => x.key === a.key)?.state, 'posted');
});

test('only dispatch can serve attached media, and an alarm clears abandoned uploads', async t => {
  const hq = fixture(t);
  const abandoned = await hq.stage();
  const a = await hq.add('private-files');
  const path = '/media/' + a.job.files[0].key;
  assert.equal((await hq.request(path)).status, 404);
  assert.equal((await hq.request('/media/' + abandoned.key)).status, 404);
  const realFetch = globalThis.fetch;
  let reads = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    const slide = options?.body?.get?.('image_url');
    if (slide) {
      const r = await hq.request(new URL(slide).pathname);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('cache-control'), 'no-store');
      assert.equal((await r.arrayBuffer()).byteLength, 7);
      reads++;
    }
    return realFetch(url, options);
  });
  await hq.runAt(T);
  assert.equal(reads, 2);
  assert.deepEqual(captions(), [a.job.caption]);
  assert.equal((await hq.request(path)).status, 404);
  assert.equal(hq.disk.sql.exec('SELECT key FROM hq_staged_media').toArray().length, 1);
  await hq.runAt(T + MIN);
  assert.equal(hq.disk.sql.exec('SELECT key FROM hq_staged_media').toArray().length, 0);
  assert.equal(await hq.disk.getAlarm(), null);
});

test('only missing pending adds can be retired without a known job', async t => {
  const hq = fixture(t);
  const a = await hq.make('missing');
  await hq.control('remove', { key: a.key }, 409);
  await hq.control('add', a);
  await hq.control('recover', { key: a.key, id: a.job.id });
  assert.deepEqual((await hq.state()).queue.order, [a.job.id]);
});
