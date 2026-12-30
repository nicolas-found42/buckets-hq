import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { storage } from './cloud-storage.mjs';
import { attach, clean, release, serve, upload } from '../cloud/media.mjs';

const jpeg = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 1, 0xff, 0xd9]);
const photoType = 'image/jpeg';
const videoType = 'video/mp4';
const host = 'https://test.invalid/media/';
const keyOf = n => n.toString(16).padStart(64, '0');
const shaOf = body => createHash('sha256').update(body).digest('hex').slice(0, 24);
const put = (key, body, type, sha = shaOf(body), length = String(body.length)) => new Request(host + key, {
  method: 'PUT',
  headers: { 'content-type': type, 'x-hq-sha': sha, 'content-length': length },
  body,
});
const get = (key, range, method = 'GET') => new Request(host + key, { headers: range ? { range } : {}, method });
const file = (key, body, video = false) => ({ key, sha: shaOf(body), video });

test('only a matching, attached export is available and a lost upload response is safe to retry', async t => {
  const s = storage(t);
  const k = keyOf(1);
  const data = file(k, jpeg);
  await upload(s, put(k, jpeg, photoType), k);
  assert.equal(serve(s, get(k), k).status, 404);
  await upload(s, put(k, jpeg, photoType), k);
  const changed = jpeg.with(4, 1);
  await assert.rejects(upload(s, put(k, changed, photoType), k), { code: 409 });

  assert.throws(() => attach(s, [data, { ...data, key: keyOf(2) }]), { code: 409 });
  assert.throws(() => attach(s, [data, data]), { code: 409 });
  assert.throws(() => attach(s, [{ ...data, video: true }]), { code: 409 });
  s.transactionSync(() => attach(s, [data]));
  assert.throws(() => attach(s, [data]), { code: 409 });
  const r = serve(s, get(k), k);
  assert.equal(r.status, 200);
  assert.equal(r.headers.get('content-type'), photoType);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), jpeg);

  s.transactionSync(() => release(s, [data]));
  assert.equal(serve(s, get(k), k).status, 404);
  assert.deepEqual(s.sql.exec('SELECT bytes FROM hq_staged_media_chunks').toArray(), []);
});

test('serves GET, HEAD and byte ranges across chunks of attached MP4 files', async t => {
  const s = storage(t);
  const k = keyOf(2);
  const boundary = 1024 * 1024;
  const clip = new Uint8Array(boundary + 10).map((_, i) => i % 251);
  clip.set(new TextEncoder().encode('ftypmp42'), 4);
  await upload(s, put(k, clip, videoType), k);
  attach(s, [file(k, clip, true)]);

  const first = boundary - 5;
  const last = boundary + 5;
  const r = serve(s, get(k, `bytes=${first}-${last}`), k);
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-type'), videoType);
  assert.equal(r.headers.get('content-length'), '11');
  assert.equal(r.headers.get('content-range'), `bytes ${first}-${last}/${clip.length}`);
  assert.deepEqual(new Uint8Array(await r.arrayBuffer()), clip.slice(first, last + 1));
  assert.deepEqual(
    new Uint8Array(await serve(s, get(k, 'bytes=-5'), k).arrayBuffer()),
    clip.slice(-5),
  );
  assert.deepEqual(
    new Uint8Array(await serve(s, get(k, `bytes=${boundary}-`), k).arrayBuffer()),
    clip.slice(boundary),
  );
  const missing = serve(s, get(k, 'bytes=2000000-'), k);
  assert.equal(missing.status, 416);
  assert.equal(missing.headers.get('content-range'), `bytes */${clip.length}`);
  const head = serve(s, get(k, undefined, 'HEAD'), k);
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), String(clip.length));
  assert.equal(head.body, null);
});

test('rejects malformed uploads before they can be attached', async t => {
  const s = storage(t);
  const k = keyOf(3);
  await assert.rejects(upload(s, put(k, jpeg, photoType), 'invalid'), { code: 400 });
  await assert.rejects(upload(s, put(k, jpeg, 'image/png'), k), { code: 415 });
  await assert.rejects(upload(s, put(k, jpeg, videoType), k), { code: 415 });
  await assert.rejects(upload(s, put(k, jpeg, photoType, 'a'.repeat(24)), k), { code: 409 });
  await assert.rejects(upload(s, put(k, jpeg, photoType, shaOf(jpeg), '8000001'), k), { code: 413 });
  assert.throws(() => attach(s, [file(k, jpeg)]), { code: 409 });
});

test('cleans only old unassigned uploads, including their bytes', async t => {
  const s = storage(t);
  const old = keyOf(4);
  const attached = keyOf(5);
  const fresh = keyOf(6);
  for (const k of [old, attached, fresh]) await upload(s, put(k, jpeg, photoType), k);
  attach(s, [file(attached, jpeg)]);
  const now = Date.now();
  s.sql.exec('UPDATE hq_staged_media SET created = ? WHERE key IN (?, ?)', now - 3_600_000, old, attached);
  s.transactionSync(() => clean(s, now));
  assert.equal(s.sql.exec('SELECT * FROM hq_staged_media_chunks WHERE key = ?', old).toArray().length, 0);
  assert.throws(() => attach(s, [file(old, jpeg)]), { code: 409 });
  assert.deepEqual(new Uint8Array(await serve(s, get(attached), attached).arrayBuffer()), jpeg);
  attach(s, [file(fresh, jpeg)]);
  assert.deepEqual(new Uint8Array(await serve(s, get(fresh), fresh).arrayBuffer()), jpeg);
});
