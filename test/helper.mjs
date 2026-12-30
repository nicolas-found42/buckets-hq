// A throwaway HQ in a temp folder and a pretend Instagram. No test touches the real posts, keys or network.
import { createServer } from 'node:http';
import { copyFileSync, mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
export const root = mkdtempSync(path.join(tmpdir(), 'hq-test-'));
process.on('exit', () => rmSync(root, { recursive: true, force: true }));
for (const d of ['posts', 'ideas', 'photos', 'footage/clips', 'data']) mkdirSync(path.join(root, d), { recursive: true });

/** What the pretend Instagram has and how it should behave. `onPublish` decides how media_publish answers. */
export const ig = { media: [], published: [], sent: [], uploads: 0, username: 'test.page', containers: {}, onPublish: null, onUpload: null, n: 0 };
const post = (id, container) => { const m = { id: `m${++ig.n}`, caption: ig.containers[id].caption, media_type: 'CAROUSEL_ALBUM', permalink: `https://www.instagram.com/p/code${ig.n}/`, timestamp: new Date().toISOString() }; ig.containers[id].status = 'PUBLISHED'; ig.media.unshift(m); return m; };
const server = createServer(async (req, res) => {
  let body = ''; for await (const c of req) body += c.toString('latin1');
  const url = new URL(req.url, 'http://x'), at = url.pathname.replace('/v27.0', ''), q = new URLSearchParams(req.method === 'POST' ? body : url.search), json = (d, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
  if (at.startsWith('/s/')) { if (req.method === 'PUT') { ig.uploads++; await ig.onUpload?.(); } return json({}); }
  if (at === '/me/media' && req.method === 'GET') return json({ data: ig.media });
  if (at === '/me/media') { const id = `c${++ig.n}`; ig.containers[id] = { status: 'FINISHED', caption: q.get('caption'), alt: q.get('alt_text'), children: q.get('children') }; ig.sent.push(ig.containers[id]); return json({ id }); }
  if (at === '/me/media_publish') { const id = q.get('creation_id'); ig.published.push(id); const go = () => post(id), r = ig.onPublish?.(go); if (r) return r === 'drop' ? req.socket.destroy() : json(r.body, r.code); return json({ id: go().id }); }
  if (at === '/me') return json({ username: ig.username, followers_count: 1, follows_count: 1, media_count: ig.media.length });
  if (at.endsWith('/insights') || at.endsWith('/comments')) return json({ data: [] });
  const c = ig.containers[at.slice(1)]; if (c) return json({ status_code: c.status });
  const m = ig.media.find(x => x.id === at.slice(1)); return m ? json(m) : json({ error: { message: 'gone', code: 100 } }, 400);
});
await new Promise(ok => server.listen(0, '127.0.0.1', ok)); server.unref();
const base = `http://127.0.0.1:${server.address().port}`;
Object.assign(process.env, { HQ_ROOT: root, IG_API_BASE: base, IG_TOKEN: 'IGtest', SLIDES_KEY: 'test' }); delete process.env.IG_ACCOUNT_ID;
delete process.env.QUEUE_URL; delete process.env.QUEUE_KEY;
writeFileSync(path.join(root, 'config.json'), JSON.stringify({ handle: 'test.page', timezone: 'America/New_York', metaAppLive: true, slidesUrl: base, dailyMix: { meme: 1, news: 1 }, postTimes: ['11:30', '15:30', '19:00', '21:00'] }));

export const store = await import('../lib/store.mjs'), db = await import('../lib/db.mjs'), render = await import('../lib/render.mjs');
if (store.ROOT !== root) throw Error('Import test/helper.mjs before loading modules that access HQ data.');
let count = 0;
/** A finished draft with two pictures, as if it had been exported. */
export async function draft(patch = {}, day = '2026-12-22') {
  copyFileSync(new URL('../brand/textures/paper.png', import.meta.url), path.join(root, 'photos/fixture.png'));
  const n = ++count, made = await store.createPost(day, `post ${n}`, () => ({ date: day, time: '11:30', pillar: 'meme', format: 'Wrong Number', title: `Post ${n}`, caption: `Caption number ${n} about ${['rims', 'nets', 'socks', 'whistles', 'mops', 'banners', 'buzzers', 'towels', 'tunnels', 'jerseys', 'shoes', 'clocks', 'horns', 'benches'][n % 14]} ${'abcdefghijklmnopqrstuvwxyz'[n % 26].repeat(5)}`, hashtags: [], sources: [], status: 'draft', createdAt: '2026-12-01T00:00:00.000Z', slides: [{ type: 'posterCover', headline: `Cover ${n}`, photo: 'photos/fixture.png' }, { type: 'outro', headline: 'The end' }], ...patch }));
  return exportOf(made.id);
}
export const exportOf = id => store.editPost(id, p => {
  const dir = path.join(store.postDir(id), 'export'); mkdirSync(dir, { recursive: true });
  const files = p.slides.map((s, i) => { const file = `0${i + 1}.jpg`, body = `picture ${i} ${JSON.stringify(s)}`; writeFileSync(path.join(dir, file), body); return { slide: i, file, sha: render.shaOf(body) }; });
  p.export = { at: new Date().toISOString(), of: render.sourceOf(p), files, warnings: [] };
});
export const reset = async () => { Object.assign(ig, { media: [], published: [], sent: [], uploads: 0, username: 'test.page', containers: {}, onPublish: null, onUpload: null }); for (const x of await store.listPosts()) if (x.status !== 'skipped') await store.editPost(x.id, p => { store.unapprove(p); delete p.attempt; p.status = 'skipped'; }); };
