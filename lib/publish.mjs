// Publishes one exported post to Instagram. Only the dashboard calls this: when the owner presses Publish now, or at the time the owner approved.
// Instagram only takes pictures from a public address, so they go to our Cloudflare Worker (cloud/worker.mjs) first. It deletes them within an hour. Videos are sent directly.
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { requireLocal, postDir, readPost, editPost, listPosts, unapprove, config } from './store.mjs';
import { captionText, versionOf, shaOf } from './render.mjs';
import { altOf } from './alt.mjs';
import { checkPost } from './check.mjs';
import { listAssets } from './assets.mjs';
import { call, session, V, markPosted, detect, setting, listMedia, matchPosted } from './instagram.mjs';
const sleep = ms => new Promise(r => setTimeout(r, ms));
const stop = (code, msg) => Object.assign(new Error(msg), { code });

/** Puts these pictures at random public addresses. close() takes them down again. */
export async function share(pictures) {
  const { slidesUrl } = await config(), key = await setting('SLIDES_KEY'); if (!slidesUrl || !key) throw new Error('The place for sending slides isn\'t set up. See "Sending slides" in README.md.');
  const urls = pictures.map(() => `${slidesUrl}/s/${randomBytes(24).toString('hex')}.jpg`), headers = { authorization: `Bearer ${key}` };
  const close = () => Promise.allSettled(urls.map(u => fetch(u, { method: 'DELETE', headers, signal: AbortSignal.timeout(15000) })));
  try {
    await Promise.all(pictures.map(async (body, i) => {
      for (let n = 1; ; n++) {
        const r = await fetch(urls[i], { method: 'PUT', headers, body, signal: AbortSignal.timeout(30000) }).catch(() => null);
        if (r?.ok) return; if (n === 3 || (r && r.status < 500 && r.status !== 429)) throw new Error(`The slides could not be uploaded (${r ? `Cloudflare answered ${r.status}` : 'no connection'}). Nothing was posted. Try again.`);
        await sleep(1500 * n);
      }
    }));
    return { urls, close };
  } catch (e) { await close(); throw e; }
}
// A new picture can take a moment to be visible everywhere, so ask again if Instagram can't download it yet. This posts nothing.
async function sendPicture(f, account, tok) {
  for (let n = 1; ; n++) {
    try { return (await call(`${V}/${account}/media`, { image_url: f.url, is_carousel_item: 'true', ...(f.alt && { alt_text: f.alt }) }, tok, 'POST')).id; }
    catch (e) { if (n === 6 || !(e.meta === 9004 || e.sub === 2207052)) throw e; await sleep(3000 * n); }
  }
}

async function ready(id, tok, what) { // wait until Instagram has processed a piece
  for (const end = Date.now() + 5 * 6e4; ;) {
    const s = await call(`${V}/${id}`, { fields: 'status_code,status' }, tok);
    if (s.status_code === 'FINISHED' || s.status_code === 'PUBLISHED') return s.status_code;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram could not use ${what}: ${s.status || s.status_code}`);
    if (Date.now() > end) throw new Error(`Instagram is still working on ${what} after five minutes. Nothing was posted. Try again later.`);
    await sleep(2000);
  }
}
async function sendVideo(buf, account, tok, { carousel = true } = {}) {
  const { id, uri } = await call(`${V}/${account}/media`, carousel
    ? { media_type: 'VIDEO', is_carousel_item: 'true', upload_type: 'resumable' }
    : { media_type: 'REELS', upload_type: 'resumable' }, tok, 'POST');
  if (!process.env.IG_API_BASE && new URL(uri).hostname !== 'rupload.facebook.com') throw new Error('Instagram gave an unexpected upload address.');
  const r = await fetch(uri, { method: 'POST', headers: { Authorization: `OAuth ${tok}`, offset: '0', file_size: String(buf.length) }, body: buf, signal: AbortSignal.timeout(3e5) });
  const d = await r.json().catch(() => ({})); if (!r.ok || d.success === false) throw new Error(`The clip did not upload: ${d.debug_info?.message || d.error?.message || r.status}`);
  return id;
}
// Instagram said no, in so many words. Anything else (a timeout, a server error) leaves open whether it went through.
const refused = e => e.meta !== undefined && e.http >= 400 && e.http < 500 && ![1, 2].includes(e.meta) && !e.transient;

let running = null; // one publish at a time, so a double press can't post twice
export const progress = () => running;
/** Sends one post. `version` is the exact version the owner looked at; if the post is different now, nothing goes out. prepareOnly builds everything on Instagram's side and stops before posting. */
export async function publishPost(id, { version, by = 'dashboard', prepareOnly = false, share: open = share } = {}) {
  if (running) throw stop(423, 'A post is already being published.');
  running = { id, step: 'Checking the post' };
  let link; const say = step => { running.step = step; };
  try {
    const post = await readPost(id), { metaAppLive } = await config(), look = p => JSON.stringify([versionOf(p), p.status]);
    requireLocal(post);
    const same = p => {
      requireLocal(p); // it may have changed since the start
      if (p.status === 'posted') throw stop(409, 'This post went up on Instagram in the meantime, so it wasn\'t posted again.');
      if (p.status === 'skipped' && post.status !== 'skipped') throw stop(409, 'You skipped this post while it was being sent. Nothing was posted.');
      if (look(p) !== look(post)) throw stop(409, 'The post was changed while it was being sent. Nothing was posted. Look at it again, then publish.');
    };
    if (post.status === 'posted') throw stop(409, 'This post is already on Instagram.');
    if (post.status === 'skipped') throw stop(409, 'This post is skipped. Bring it back as a draft first.');
    if (version && version !== versionOf(post)) throw stop(409, 'This post has changed since you looked at it. Nothing was posted. Look at it again, then publish.');
    if (!prepareOnly && !metaAppLive) throw stop(409, 'The Meta app isn\'t switched to Live yet, so only you would see the post. See "Connect Instagram" in README.md.');
    if (post.attempt) throw stop(409, 'The last try may have gone through. The dashboard is checking with Instagram. This can take ten minutes.');
    const { problems } = checkPost(post, await listAssets()); if (problems.length) throw stop(409, problems.join(' '));
    // Read every file now and send exactly these bytes, so nothing that happens to the folder afterwards can change what goes out.
    const files = await Promise.all((post.export?.files || []).map(async f => {
      const body = await readFile(path.join(postDir(id), 'export', f.file)).catch(() => null); if (!body || shaOf(body) !== f.sha) throw stop(409, 'The picture files don\'t match this post. Press Save and export, then look at it again.');
      return { ...f, body, video: f.file.endsWith('.mp4'), alt: altOf(post.slides[f.slide]) };
    }));
    if (!files.length) throw stop(409, 'Export the slides first.');
    const { assertLocalSend } = await import('./hosted.mjs');
    await assertLocalSend(id);
    const { tok, account } = await session(), pics = files.filter(f => !f.video), ids = new Map();
    await detect().catch(() => { }); same(await readPost(id)); // it may have been posted by hand already
    let container;
    if (files.length === 1) {
      // A one-slide post (an image or a reel) publishes as its own container, not a carousel.
      const f = files[0];
      say('Uploading the slide');
      if (f.video) {
        container = await sendVideo(f.body, account, tok, { carousel: false });
        await ready(container, tok, 'the reel');
      } else {
        link = await open([f.body]);
        container = (await call(`${V}/${account}/media`, { image_url: link.urls[0], caption: captionText(post), ...(f.alt && { alt_text: f.alt }) }, tok, 'POST')).id;
        await ready(container, tok, 'the image');
        await link.close(); link = null;
      }
    } else {
      if (pics.length) { say('Uploading the slides'); link = await open(pics.map(f => f.body)); pics.forEach((f, i) => { f.url = link.urls[i]; }); }
      let n = 0; const todo = [...files];
      await Promise.all(Array.from({ length: 10 }, async () => { for (let f; (f = todo.shift());) {
        const c = f.video ? await sendVideo(f.body, account, tok) : await sendPicture(f, account, tok);
        await ready(c, tok, `slide ${f.slide + 1}`); ids.set(f, c); say(`Sent ${++n} of ${files.length} slides`);
      } }));
      await link?.close(); link = null;
      say('Putting the carousel together');
      container = (await call(`${V}/${account}/media`, { media_type: 'CAROUSEL', children: files.map(f => ids.get(f)).join(','), caption: captionText(post) }, tok, 'POST')).id;
      await ready(container, tok, 'the carousel');
    }
    const carousel = container;
    if (prepareOnly) return { prepared: carousel, slides: files.length };
    // Write the attempt down before sending it. If the app dies in the next seconds, it knows to ask Instagram instead of sending again.
    await editPost(id, p => { same(p); p.attempt = { at: new Date().toISOString(), container: carousel, by }; });
    say('Posting'); let media;
    try { media = (await call(`${V}/${account}/media_publish`, { creation_id: carousel }, tok, 'POST')).id; }
    catch (e) {
      if (refused(e) && (await containerStatus(carousel, tok)) !== 'PUBLISHED') { await editPost(id, p => { delete p.attempt; }); throw e; }
      throw stop(502, 'Instagram didn\'t confirm the post, so it may have gone through. The dashboard keeps checking and won\'t send it again until it knows.');
    }
    const m = await call(`${V}/${media}`, { fields: 'id,permalink,timestamp' }, tok).catch(() => ({ id: media }));
    return await markPosted(id, m, { by });
  } finally { await link?.close(); running = null; }
}
const containerStatus = (id, tok) => call(`${V}/${id}`, { fields: 'status_code' }, tok).then(d => d.status_code, e => e.http === 400 && e.meta === 100 ? 'GONE' : null);

const SURE = 10 * 6e4; // after this long, a carousel that Instagram still calls unpublished really didn't go out
/** Finds out what happened to attempts without a clear answer: posted, or not. Returns what it settled. */
export async function settle({ now = Date.now() } = {}) {
  const open = (await listPosts()).filter(x => x.attempt && x.id !== running?.id); if (!open.length) return [];
  const { tok, account } = await session(), out = [], media = await listMedia(tok, account, 25); await matchPosted(media);
  for (const { id, attempt } of open) {
    if ((await readPost(id)).status === 'posted') { out.push({ id, posted: true }); continue; }
    const s = await containerStatus(attempt.container, tok), old = now - Date.parse(attempt.at) > SURE;
    if (s === 'PUBLISHED') { await editPost(id, p => { if (p.attempt?.container !== attempt.container) return false; p.attempt.live = true; }); continue; } // it's up; the link shows up in Instagram's list soon
    if (s === 'ERROR' || s === 'EXPIRED' || s === 'FINISHED' && old) { await editPost(id, p => { if (p.attempt?.container !== attempt.container) return false; delete p.attempt; }); out.push({ id, posted: false }); }
  }
  return out;
}
/** The owner says it isn't on Instagram. Believed, unless Instagram says it is. */
export async function didNotPost(id) {
  if (running?.id === id) throw stop(409, 'It is being sent right now. Wait until it is done.');
  const { attempt } = await readPost(id);
  if (attempt) { const { tok } = await session(), s = await containerStatus(attempt.container, tok); if (s === 'PUBLISHED') throw stop(409, 'Instagram says this post did go out. Look at the page again. If you deleted it, press Skip this post.'); if (s === null) throw stop(409, 'Instagram didn\'t answer. Try again in a minute.'); }
  return editPost(id, p => { delete p.attempt; unapprove(p); });
}
