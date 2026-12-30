import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { inspect, prepare, publish, verifyConnection } from '../cloud/graph.mjs';

const caption = 'An approved caption.\n\n#buckets';
const urls = ['https://slides.invalid/03.jpg', 'https://slides.invalid/02.mp4', 'https://slides.invalid/01.jpg'];
const carousel = { caption, files: [{ video: false, alt: 'Cover image' }, { video: true, alt: 'Ignored' }, { video: false }] };
const TOKEN = 'IG-fake-token';

async function instagram(t, options = {}) {
  const calls = [];
  let containers = 0;
  const polls = new Map();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    let body = '';
    for await (const chunk of req) body += chunk;
    const { method } = req;
    const fields = new URLSearchParams(method === 'POST' ? body : url.search);
    const path = url.pathname;
    calls.push({ method, path, fields: Object.fromEntries(fields), authorization: req.headers.authorization });
    const reply = (data, status = 200) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (path === '/v27.0/me/content_publishing_limit') return reply({ data: [{ quota_usage: 1 }] });
    if (path === '/v27.0/me') return reply({ username: options.username ?? 'test.page' });
    if (path === '/v27.0/me/media' && method === 'GET') return reply({ data: options.feed ?? [] });
    if (path === '/v27.0/me/media' && method === 'POST') {
      if (options.uploadError) return reply({ error: { code: 190, message: TOKEN } }, 400);
      return reply({ id: 'c' + ++containers });
    }
    if (path === '/v27.0/me/media_publish' && method === 'POST') {
      if (options.publishResponse === 'dropped') return req.socket.destroy();
      if (options.publishResponse === 'missing') return reply({});
      return reply({ id: 'published_carousel' });
    }
    if (path === '/v27.0/published_carousel') return options.detailsError ? reply({}, 500) :
      reply({ permalink: 'https://www.instagram.com/p/example/', timestamp: '2026-12-31T12:00:00Z' });
    if (/^\/v27\.0\/c\d+$/.test(path)) {
      const count = (polls.get(path) ?? 0) + 1;
      polls.set(path, count);
      const pending = options.videoPolls && Number(path.split('/c').at(-1)) <= options.videoPolls && count === 1;
      return reply({ status_code: options.status ?? (pending ? 'IN_PROGRESS' : 'FINISHED') });
    }
    return reply({}, 404);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const env = { IG_TOKEN: TOKEN, IG_HANDLE: 'test.page', IG_API_BASE: 'http://127.0.0.1:' + server.address().port };
  return { calls, env };
}

test('prepares ordered image and video slides and publishes only when asked', async t => {
  const { calls, env } = await instagram(t);
  const id = await prepare(env, carousel, urls);
  assert.equal(id, 'c4');
  assert.deepEqual(calls.filter(call => call.method === 'POST').map(call => call.fields), [
    { image_url: urls[0], alt_text: 'Cover image', is_carousel_item: 'true' },
    { media_type: 'VIDEO', video_url: urls[1], is_carousel_item: 'true' },
    { image_url: urls[2], is_carousel_item: 'true' },
    { media_type: 'CAROUSEL', children: 'c1,c2,c3', caption },
  ]);
  assert.deepEqual(calls.filter(call => /\/c\d+$/.test(call.path)).map(call => call.path), ['/v27.0/c2', '/v27.0/c4']);
  assert.deepEqual(await publish(env, id), {
    id: 'published_carousel',
    permalink: 'https://www.instagram.com/p/example/',
    timestamp: '2026-12-31T12:00:00.000Z',
  });
  assert.deepEqual(calls.filter(call => call.path.endsWith('/media_publish')).map(call => call.fields), [{ creation_id: id }]);
  assert.ok(calls.every(call => call.authorization === 'Bearer ' + TOKEN && !('access_token' in call.fields)));
});

test('prepares a single image or reel as one container without carousel children', async t => {
  const { calls, env } = await instagram(t);
  const image = await prepare(env, { caption, files: [{ video: false, alt: 'One image' }] }, ['https://slides.invalid/only.jpg']);
  assert.equal(image, 'c1');
  assert.deepEqual(calls.filter(call => call.method === 'POST').map(call => call.fields), [
    { image_url: 'https://slides.invalid/only.jpg', alt_text: 'One image', caption },
  ]);
  const reel = await prepare(env, { caption, files: [{ video: true }] }, ['https://slides.invalid/only.mp4']);
  assert.equal(reel, 'c2');
  assert.deepEqual(calls.filter(call => call.method === 'POST').at(-1).fields, {
    media_type: 'REELS', video_url: 'https://slides.invalid/only.mp4', caption,
  });
});

test('refuses a mismatched account or duplicate caption before creating any containers', async t => {
  const wrongAccount = await instagram(t, { username: 'another.page' });
  await assert.rejects(prepare(wrongAccount.env, carousel, urls), /different Instagram account/);
  assert.deepEqual(wrongAccount.calls.map(call => call.path), ['/v27.0/me']);

  const recent = await instagram(t, { feed: [{ caption: 'An approved caption. #buckets' }] });
  await assert.rejects(prepare(recent.env, carousel, urls), /already has this caption/);
  assert.equal(recent.calls.filter(call => call.method === 'POST').length, 0);
});

test('refuses an untrusted test origin and malformed slide URL', async t => {
  const { calls, env } = await instagram(t);
  await assert.rejects(prepare({ ...env, IG_API_BASE: 'https://example.invalid' }, carousel, urls), /loopback origin/);
  await assert.rejects(prepare(env, carousel, ['file:///bad.jpg', ...urls.slice(1)]), /valid URL/);
  assert.equal(calls.length, 0);
});

test('rejects failed child containers and omits sensitive Meta error text', async t => {
  const failed = await instagram(t, { status: 'ERROR' });
  await assert.rejects(prepare(failed.env, carousel, urls), /could not use a carousel container/);
  assert.ok(!failed.calls.some(call => call.fields.media_type === 'CAROUSEL'));

  const refused = await instagram(t, { uploadError: true });
  await assert.rejects(prepare(refused.env, carousel, urls), { message: 'Instagram returned HTTP 400 (code 190).' });
});

test('handles missing and dropped publish responses without resending', async t => {
  for (const publishResponse of ['dropped', 'missing']) {
    const { calls, env } = await instagram(t, { publishResponse, status: 'PUBLISHED' });
    await assert.rejects(publish(env, 'c4'), /could not reach Instagram|did not confirm an ID/);
    assert.equal(await inspect(env, 'c4'), 'PUBLISHED');
    assert.equal(calls.filter(call => call.path.endsWith('/media_publish')).length, 1);
  }
});

test('keeps a confirmed ID when Instagram cannot return optional details', async t => {
  const { env } = await instagram(t, { detailsError: true });
  assert.deepEqual(await publish(env, 'c4'), { id: 'published_carousel' });
});

test('a twenty-slide carousel and publish fit the Free plan subrequest limit', async t => {
  const { calls, env } = await instagram(t);
  const files = Array.from({ length: 20 }, () => ({ video: true }));
  const id = await prepare(env, { caption, files }, files.map((_, i) => 'https://example.invalid/' + i + '.mp4'));
  assert.equal(id, 'c21');
  assert.equal((await publish(env, id)).id, 'published_carousel');
  assert.ok(calls.length <= 50, calls.length + ' subrequests');
});

test('resumes a twenty-video carousel on the next alarm without recreating its children', async t => {
  const { calls, env } = await instagram(t, { videoPolls: 20 });
  const files = Array.from({ length: 20 }, () => ({ video: true }));
  const mediaUrls = files.map((_, i) => 'https://example.invalid/' + i + '.mp4');
  const childIds = files.map((_, i) => 'c' + (i + 1));
  let checkpoint;
  await assert.rejects(prepare(env, { caption, files }, mediaUrls), error => {
    checkpoint = error.progress;
    assert.deepEqual(checkpoint, { childIds });
    return true;
  });
  assert.equal(calls.splice(0).length, 42);
  const id = await prepare(env, { caption, files, progress: checkpoint }, mediaUrls);
  assert.equal(id, 'c21');
  assert.deepEqual(calls.filter(call => call.method === 'POST').map(call => call.fields), [
    { media_type: 'CAROUSEL', children: childIds.join(','), caption },
  ]);
  assert.equal((await publish(env, id)).id, 'published_carousel');
  assert.ok(calls.length <= 50, calls.length + ' subrequests after resuming');
});

test('a saved parent carousel skips child processing and all writes', async t => {
  const { calls, env } = await instagram(t);
  const progress = { childIds: ['c1', 'c2', 'c3'], carousel: 'c4' };
  assert.equal(await prepare(env, { ...carousel, progress }, urls), 'c4');
  assert.deepEqual(calls.map(call => [call.method, call.path]), [
    ['GET', '/v27.0/me'],
    ['GET', '/v27.0/me/media'],
    ['GET', '/v27.0/c4'],
  ]);
});

test('hosted connection check only reads the profile and publishing limit', async t => {
  const { calls, env } = await instagram(t);
  await verifyConnection(env);
  assert.deepEqual(calls.map(c => [c.method, c.path]), [['GET', '/v27.0/me'], ['GET', '/v27.0/me/content_publishing_limit']]);
});
