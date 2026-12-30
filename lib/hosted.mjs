// This Mac is a client of the hosted queue. Never send locally as a fallback.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { config, editPost, listPosts, postDir, readPost, unapprove, withLock } from './store.mjs';
import { setting, markPosted } from './instagram.mjs';
import { queue, editQueue, enqueue, leave, pause, reorder, setPace } from './queue.mjs';
import { approve } from './schedule.mjs';
import { captionText, shaOf, versionOf } from './render.mjs';
import { checkPost } from './check.mjs';
import { listAssets } from './assets.mjs';
import { altOf } from './alt.mjs';
import { datedWords, nextDay } from '../studio/when.mjs';

const fail = (message, code = 409) => { throw Object.assign(new Error(message), { code }); };
const health = { checkedAt: null, error: null };
const legacy = posts => posts.some(p => !p.hosted && ['approved', 'queued'].includes(p.status));
const configured = async () => !!(await setting('QUEUE_URL') || await setting('QUEUE_KEY'));
const enabled = async (posts, q) => !!(q.hosted || posts.some(x => x.hosted) || await configured());
export async function hosting(posts, q) {
  return { ...health, enabled: await enabled(posts, q), legacy: legacy(posts) };
}

async function connection() {
  const url = URL.parse(await setting('QUEUE_URL')), key = await setting('QUEUE_KEY');
  const loopback = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!key || !url || url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
    !(url.protocol === 'https:' || loopback && url.protocol === 'http:') || process.env.IG_API_BASE && !loopback)
    fail('Check QUEUE_URL and QUEUE_KEY. Hosted posts stay on their existing schedule.', 503);
  return { origin: url.origin, key };
}
async function request(route, options, expected) {
  const { origin, key } = await connection();
  if (expected && origin !== expected) fail('Restore the hosted scheduler address used for this approval.');
  const response = await fetch(origin + route, {
    ...options, redirect: 'error', signal: AbortSignal.timeout(options.method === 'PUT' ? 120000 : 12000),
    headers: { ...options.headers, authorization: 'Bearer ' + key },
  }).catch(() => null);
  const result = await response?.json().catch(() => null);
  if (!response?.ok || !result) {
    health.error = response?.status === 401 ? 'Check the hosted queue access key.' :
      result?.error || 'The hosted scheduler did not answer. Changes are unconfirmed. Do not post again.';
    fail(health.error, response?.status >= 400 ? response.status : 503);
  }
  return result;
}

async function uploadFiles(post, origin) {
  const files = [];
  for (const file of post.export.files) {
    if (!/^\d+\.(jpg|mp4)$/.test(file.file)) fail('Export the slides again before approval.');
    const body = await readFile(path.join(postDir(post.id), 'export', file.file)).catch(() => null);
    if (!body || shaOf(body) !== file.sha) fail('The slides changed. Save and export, then approve again.');
    const key = randomBytes(32).toString('hex'), video = file.file.endsWith('.mp4');
    await request('/media/' + key, { method: 'PUT', body, headers: {
      'content-type': video ? 'video/mp4' : 'image/jpeg', 'x-hq-sha': file.sha,
    } }, origin);
    files.push({ key, video, sha: file.sha, alt: altOf(post.slides[file.slide]) });
  }
  return files;
}

async function reconcile(post, item) {
  if (item.id !== post.id) fail('Hosted post IDs do not match. Check the queue.');
  if (item.state === 'posted') {
    if (!item.media?.id && !item.media?.permalink) fail('No Instagram confirmation yet.');
    return markPosted(post.id, item.media, { by: post.publishAt ? 'schedule' : 'queue', hostedKey: item.key });
  }
  if (post.hosted.state === item.state && (post.lastError || null) === (item.error || null)) return;
  await editPost(post.id, p => {
    if (p.hosted?.key !== item.key) return false;
    if (['removed', 'failed'].includes(item.state)) {
      delete p.hosted;
      unapprove(p);
      if (item.state === 'failed') p.missed = { at: new Date().toISOString(), why: item.error };
    } else {
      if (!['waiting', 'sending', 'checking'].includes(item.state)) fail('Unknown hosted post status.');
      p.hosted.state = item.state;
      if (item.error) p.lastError = item.error; else delete p.lastError;
    }
  });
}

// Check the live schedule even if a restored post file predates its hosted marker.
export async function assertLocalSend(id) {
  const q = await queue();
  if (!q.hosted && !await configured()) return;
  const { handle } = await config();
  const result = await request('/control', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'state', handle }) }, q.origin);
  if (result.handle !== handle || !Array.isArray(result.items) || result.items.some(item => item.id === id))
    fail('Check the hosted copy before publishing this post. Nothing was sent.');
}

async function control(action, payload = {}) {
  const posts = await listPosts(), q = await queue(), { handle } = await config();
  const hosted = posts.filter(x => x.hosted), keys = hosted.map(p => p.hosted.key);
  const { origin } = await connection();
  if ((q.origin && q.origin !== origin) || hosted.some(p => p.hosted.origin !== origin))
    fail('Restore the hosted scheduler address used for this approval.');
  const last = Math.max(0, ...posts.filter(p => ['queue', 'schedule'].includes(p.foundBy)).map(p => Date.parse(p.postedAt) || 0));
  const res = await request('/control', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action, handle, keys, initial: { every: q.every, paused: q.paused, next: q.next, last }, ...payload }) }, origin);
  if (res.handle !== handle || !Array.isArray(res.items)) fail('Unexpected response from the hosted scheduler.', 502);
  if (res.queue && !legacy(posts)) {
    const { paused, every, next, order } = res.queue;
    if (typeof paused !== 'boolean' || !Array.isArray(order) || !Number.isFinite(every)) fail('Invalid hosted schedule.', 502);
    if (!q.hosted || q.paused !== paused || q.every !== every || q.next !== next || JSON.stringify(q.order) !== JSON.stringify(order))
      await editQueue(saved => { Object.assign(saved, { hosted: true, origin, paused, every, next, order }); });
  }
  for (const p of hosted) {
    let item = res.items.find(x => x.key === p.hosted.key);
    // Check and fence a *missing* pending add in one remote transaction. An
    // accepted job that arrived between the two reads must remain scheduled.
    if (!item && p.hosted.state === 'pending' && action === 'state') {
      const recovery = await request('/control', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'recover', handle, key: p.hosted.key, id: p.id, keys: [p.hosted.key] }) }, origin);
      item = recovery.items?.find(x => x.key === p.hosted.key);
    }
    if (!item) fail('A hosted approval is missing. Check the scheduler before making changes.');
    await reconcile(p, item);
  }
  health.checkedAt = new Date().toISOString();
  health.error = res.items.some(x => !keys.includes(x.key)) ? 'The hosted queue has posts missing from this Mac. Check the project folder.' : null;
  return res;
}

const serialized = fn => withLock('hosted-queue', fn);
export async function syncHosted() {
  const q = await queue(), posts = await listPosts();
  if (!await enabled(posts, q)) return;
  try { await serialized(() => control('state')); }
  catch (e) { health.error = e.message; }
}

export async function planPost(input, own) {
  const posts = await listPosts(), q = await queue(), plan = own ? approve : enqueue;
  if (!await enabled(posts, q)) return plan(input);
  if (legacy(posts)) fail('Finish or remove the existing local schedule before using hosted posting.');
  const { timezone, metaAppLive } = await config();
  if (!metaAppLive) fail('The Meta app must be Live before scheduling hosted posts.');
  const x = await readPost(input.id);
  if (x.status !== 'draft' || x.attempt || x.hosted || input.version !== versionOf(x)) fail('Reopen the current draft before approving it.');
  const { problems } = checkPost(x, await listAssets());
  if (problems.length) fail(problems.join(' '));
  // Upload outside the post lock. The normal approval path rechecks the exact
  // version under lock before writing the pending marker and committing remotely.
  const { origin } = await connection();
  if (q.origin && q.origin !== origin) fail('Check the configured scheduler address before approving.');
  const files = await uploadFiles(x, origin);
  return serialized(async () => {
    const key = randomBytes(16).toString('hex');
    const post = await plan(input, { key, origin });
    const wrote = post.id.slice(0, 10);
    const job = { id: post.id, caption: captionText(post), files, timezone,
      day: own ? post.date : post.approved.day, at: own ? Date.parse(post.publishAt) : null,
      relative: !!datedWords(post, nextDay(wrote)).length, weekday: !!datedWords(post, nextDay(wrote, 5)).length };
    try {
      await control('add', { job, key, first: input.first === true });
    } catch (e) {
      // Leave the durable pending marker in place on an unknown outcome.
      // A subsequent state read will either confirm it or fence off a late add.
      health.error = e.message;
      throw e;
    }
    return readPost(post.id);
  });
}

export async function changeQueue(action, input) {
  if (action === 'pause' && typeof input.paused !== 'boolean') fail('Choose whether to pause.', 400);
  return serialized(async () => {
    const posts = await listPosts(), q = await queue(), x = posts.find(p => p.id === input.id);
    if (!await enabled(posts, q) || legacy(posts) && !q.hosted && !posts.some(p => p.hosted)) {
      if (action === 'move') return reorder(input);
      if (action === 'remove') return leave(input.id);
      if (action === 'pace') return setPace(input);
      return pause(input.paused === true);
    }
    if (action === 'pace') {
      if (!Number.isFinite(input.next)) fail('Pick a time.', 400);
      await control('pace', { every: +input.every, next: new Date(input.next).toISOString() });
    } else if (action === 'pause') await control('pause', { paused: input.paused === true });
    else {
      if (!x?.hosted) fail('This post is no longer in the hosted queue.');
      if (x.hosted.key !== input.key) fail('This approval changed. Refresh the queue first.');
      await control(action, { key: x.hosted.key, to: input.to });
      if (action === 'remove') {
        const p = await readPost(input.id);
        if (p.status !== 'draft') fail('The post could not be taken out. Refresh to check Instagram.');
        return p;
      }
    }
    return queue();
  });
}

// Instagram sync or the owner's manual link can settle a lost publish reply.
// Carry the matched approval through the lock so a replacement stays untouched.
export const observed = (id, key, media) => serialized(async () => {
  const p = await readPost(id);
  if (!key || p.hosted?.key !== key) fail('The hosted approval changed. Refresh first.');
  if (!media.id && p.hosted.state !== 'checking') fail('Only confirm a post that is being checked.');
  await control('seen', { key, media });
  return readPost(id);
});
