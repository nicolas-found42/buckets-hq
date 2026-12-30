// Pulls posts from the reference pages, newest first: every post, or the newest `limit` where pages.json sets one. Safe to stop and run again: it resumes.
// Reference only: nothing in research/meme-pages is ever used in our own posts.
import { appendFile, mkdir, readFile, statfs, writeFile, rename } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { p, readJson } from './store.mjs';
const ROOT = p('research', 'meme-pages'), API = 'https://api.firecrawl.dev/v2/scrape';
const PER_REQUEST = 20, PER_MINUTE = 9, MIN_FREE = 10e9, HOSTS = /(^|\.)(cdninstagram\.com|fbcdn\.net)$/;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const save = async (f, d) => { await writeFile(f + '.tmp', JSON.stringify(d, null, 1)); await rename(f + '.tmp', f); };
const free = async () => { const s = await statfs(ROOT); return s.bavail * s.bsize; };

function limiter(n) { let on = 0; const q = []; return async fn => { if (on >= n) await new Promise(r => q.push(r)); on++; try { return await fn(); } finally { on--; q.shift()?.(); } }; }
const net = limiter(24);

async function image(url) {
  if (!HOSTS.test(new URL(url).hostname)) throw new Error('unexpected image host');
  for (let t = 0; ; t++) try {
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  } catch (e) { if (t === 2) throw e; await sleep(800 * (t + 1)); }
}
const shrink = (buf, out) => new Promise((ok, no) => { const c = spawn('cwebp', ['-quiet', '-resize', '400', '0', '-q', '50', '-o', out, '--', '-'], { stdio: ['pipe', 'ignore', 'ignore'] }); c.on('error', no); c.stdin.on('error', () => {}); c.on('close', x => x ? no(new Error('cwebp failed')) : ok()); c.stdin.end(buf); });

const pics = x => (x.carousel_media?.length ? x.carousel_media : [x]).map(m => m.image_versions2?.candidates || []).filter(c => c.length);
const small = c => c.reduce((a, b) => Math.abs(b.width - 480) < Math.abs(a.width - 480) ? b : a).url, large = c => c.reduce((a, b) => b.width > a.width ? b : a).url;
export function toPost(x) {
  const hidden = x.like_and_view_counts_disabled || x.like_count === 3; // Instagram reports 3 when a page hides its likes
  return { code: x.code, url: `https://www.instagram.com/p/${x.code}/`, type: { 1: 'photo', 2: 'video', 8: 'carousel' }[x.media_type] || 'other', at: new Date(x.taken_at * 1000).toISOString(),
    caption: (typeof x.caption === 'string' ? x.caption : x.caption?.text) || '', likes: hidden ? null : x.like_count ?? null, comments: x.comment_count ?? null, plays: x.play_count ?? x.ig_play_count ?? null,
    slides: x.carousel_media_count || x.carousel_media?.length || 1, paid: !!x.is_paid_partnership };
}

export async function pullPages({ only, maxCredits = 12000, maxCalls = Infinity, log = console.log } = {}) {
  const key = process.env.FIRECRAWL_API_KEY; if (!key) throw new Error('FIRECRAWL_API_KEY is not set in this shell.');
  const list = (await readJson(p('research', 'meme-pages', 'pages.json'))).pages.filter(x => !only || only.includes(x.handle));
  let credits = 0, stopped = '', lowDisk = false, nextSlot = 0; const waiting = [], began = Date.now(); let flying = 0;

  async function send(batch) {
    flying++;
    try {
      const r = await fetch(API, { method: 'POST', signal: AbortSignal.timeout(180000), headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'x-request-id': crypto.randomUUID() },
        body: JSON.stringify({ alexandria: batch.map(b => ({ provider: 'scrapecreators', capability: 'instagram/user-posts', options: { handle: b.handle, ...(b.cursor && { next_max_id: b.cursor }) } })) }) });
      if (r.status === 429) { nextSlot = Date.now() + 1000 * (+r.headers.get('retry-after') || 30) + 500; waiting.unshift(...batch); return; }
      const j = await r.json(); if (!r.ok || !j.data?.alexandria) throw new Error(j.error || `HTTP ${r.status}`);
      credits += j.data.creditsCost || 0;
      batch.forEach((b, i) => { const a = j.data.alexandria[i]; a?.data?.items ? b.ok(a.data) : b.no(new Error(JSON.stringify(a?.error || 'no posts returned').slice(0, 200))); });
    } catch (e) { batch.forEach(b => b.no(e)); } finally { flying--; }
  }
  let running = true;
  const pump = (async () => { while (running) {
    if (waiting.length && Date.now() >= nextSlot && flying < 3) {
      if (credits >= maxCredits) { stopped = `credit cap of ${maxCredits} reached`; waiting.splice(0).forEach(b => b.no(new Error('stop'))); }
      else { nextSlot = Date.now() + 60000 / PER_MINUTE; waiting.sort((a, b) => b.left - a.left); send(waiting.splice(0, PER_REQUEST)); }
    }
    await sleep(100);
  } })();
  const ask = (handle, cursor, left) => new Promise((ok, no) => waiting.push({ handle, cursor, left, ok, no }));

  async function page({ handle, expected = 3000, limit = Infinity }) {
    if (!/^[\w.]{1,30}$/.test(handle)) throw new Error(`bad handle ${handle}`);
    const dir = p('research', 'meme-pages', handle), stateFile = p('research', 'meme-pages', handle, 'state.json'), postsFile = p('research', 'meme-pages', handle, 'posts.jsonl');
    await mkdir(p('research', 'meme-pages', handle, 'pics'), { recursive: true }); await mkdir(p('research', 'meme-pages', handle, 'best'), { recursive: true });
    const s = await readJson(stateFile, null) || { handle, cursor: null, done: false, posts: 0, picsMissing: 0, top: [], calls: 0 };
    const seen = new Set((await readFile(postsFile, 'utf8').catch(() => '')).split('\n').filter(Boolean).map(l => JSON.parse(l).code));
    let chain = Promise.resolve(), cursor = s.cursor, more = !s.done, fails = 0, calls = 0;
    while (more && !stopped && calls < maxCalls) {
      let d; try { d = await ask(handle, cursor, expected - seen.size); fails = 0; } catch (e) { if (stopped) break; if (++fails === 4) { s.problem = e.message; log(`${handle}: paused after 4 failed tries (${e.message})`); break; } await sleep(4000 * fails); continue; }
      calls++;
      const fresh = d.items.filter(x => /^[\w-]+$/.test(x.code || '') && !seen.has(x.code)); fresh.forEach(x => seen.add(x.code));
      more = !!(d.more_available && d.next_max_id && d.next_max_id !== cursor); const older = more; if (seen.size >= limit) more = false; if (more) cursor = d.next_max_id;
      const at = cursor, end = !more, followers = d.user?.follower_count, bio = d.user?.biography, name = d.user?.full_name;
      const before = chain;
      let missing = 0; const job = Promise.all(fresh.map(x => net(async () => { const post = toPost(x), all = pics(x); post.pics = [];
        if (!lowDisk) for (const [i, c] of all.entries()) { const f = `pics/${x.code}${i ? `-${i + 1}` : ''}.webp`; try { await shrink(await image(small(c)), p('research', 'meme-pages', handle, f)); post.pics.push(f); } catch { missing++; } }
        return { post, urls: pics(x).map(large) }; })));
      chain = (async () => { await before; const rows = await job;
        if (rows.length) await appendFile(postsFile, rows.map(r => JSON.stringify(r.post)).join('\n') + '\n');
        s.top.push(...rows.map(r => ({ code: r.post.code, likes: r.post.likes || 0, comments: r.post.comments || 0, urls: r.urls })));
        const pick = (k, n) => [...s.top].sort((a, b) => b[k] - a[k]).slice(0, n); s.top = [...new Set([...pick('likes', 20), ...pick('comments', 10)])];
        Object.assign(s, { cursor: at, done: end, newestOnly: end && older, posts: seen.size, calls: s.calls + 1, updated: new Date().toISOString(), picsMissing: s.picsMissing + missing }, followers && { followers }, bio && { bio }, name && { name }); delete s.problem;
        await save(stateFile, s); })();
      if (calls % 5 === 0) await chain; // never run far ahead of the downloads
    }
    await chain;
    if (s.done && !s.bestSaved) { // full-size slides of the best posts
      let n = 0; await Promise.all(s.top.flatMap(t => t.urls.map((u, i) => net(async () => { if (lowDisk) return; try { await writeFile(p('research', 'meme-pages', handle, 'best', `${t.code}-${String(i + 1).padStart(2, '0')}.jpg`), await image(u)); n++; } catch { /* link expired */ } }))));
      s.bestSaved = n; s.top = s.top.map(({ urls, ...t }) => t);
    }
    await save(stateFile, s); if (s.done) log(`${handle}: finished, ${s.posts} posts, ${s.bestSaved || 0} full-size pictures`);
    return s;
  }
  const watch = setInterval(async () => { if (!lowDisk && await free() < MIN_FREE) { lowDisk = true; log('Less than 10 GB of disk left: saving details only, no more pictures.'); } }, 5000);
  const beat = setInterval(() => log(`${Math.round((Date.now() - began) / 60000)} min, ${credits} credits, ${waiting.length} waiting`), 300000);
  const done = await Promise.all(list.map(x => page(x).catch(e => { log(`${x.handle}: ${e.message}`); return { handle: x.handle, error: e.message }; })));
  running = false; clearInterval(watch); clearInterval(beat); await pump;
  await appendFile(p('research', 'meme-pages', 'runs.jsonl'), JSON.stringify({ at: new Date().toISOString(), minutes: +((Date.now() - began) / 60000).toFixed(1), credits, stopped, lowDisk }) + '\n');
  return { credits, stopped, lowDisk, pages: done.map(s => ({ handle: s.handle, posts: s.posts, done: s.done, picsMissing: s.picsMissing, best: s.bestSaved, problem: s.problem || s.error })) };
}
