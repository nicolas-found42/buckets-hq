// Everything in the HQ is a plain file. This module is the only place that knows where they live.
import { readFile, writeFile, readdir, mkdir, rename, appendFile, open, rm, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { AsyncLocalStorage } from 'node:async_hooks';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// HQ_ROOT points the whole app at another folder. Only the tests use it.
export const ROOT = path.resolve(process.env.HQ_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
export const p = (...s) => path.join(ROOT, ...s);

/* ---------- one change at a time ---------- */
// The dashboard, the daily job and the writer are separate programs that edit the same files. Read, change and write inside a lock, so nobody's edit is lost.
const queue = new Map(), held = new AsyncLocalStorage(), sleep = ms => new Promise(ok => setTimeout(ok, ms));
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };
async function take(file) {
  await mkdir(path.dirname(file), { recursive: true });
  for (const end = Date.now() + 10000; ;) {
    try { await writeFile(file, String(process.pid), { flag: 'wx' }); return; } catch (e) { if (e.code !== 'EEXIST') throw e; }
    // Left behind by a program that died. Locks are only held for a moment, so a minute means the same.
    const [pid, info] = await Promise.all([readFile(file, 'utf8').catch(() => ''), stat(file).catch(() => null)]);
    if (info && (pid && !alive(+pid) || Date.now() - info.mtimeMs > 60000)) { await rm(file, { force: true }); continue; }
    if (Date.now() > end) throw new Error('Something else is saving this right now. Try again.');
    await sleep(20 + Math.random() * 30);
  }
}
export async function withLock(key, fn) {
  const mine = held.getStore(); if (mine?.has(key)) return fn(); // already inside this lock
  const before = queue.get(key) || Promise.resolve(), file = p('data', '.locks', `${key.replace(/[^\w-]/g, '+')}.lock`);
  const next = before.catch(() => { }).then(async () => { await take(file); try { return await held.run(new Set([...(mine || []), key]), fn); } finally { await rm(file, { force: true }); } });
  queue.set(key, next); try { return await next; } finally { if (queue.get(key) === next) queue.delete(key); }
}

/* ---------- damaged files are reported, and everything else keeps working ---------- */
const broken = new Map(), rel = file => path.relative(ROOT, file);
export const damaged = () => [...broken].filter(([f]) => existsSync(p(f))).map(([file, why]) => ({ file, why }));
/** Reads something, or notes that it is damaged and gives back the fallback. */
export async function tolerate(file, read, fallback) { try { const v = await read(); broken.delete(rel(file)); return v; } catch (e) { broken.set(rel(file), 'This file can\'t be read.'); return fallback; } }

export async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (e) { if (e.code === 'ENOENT' && fallback !== undefined) return fallback; throw new Error(`${file}: ${e.message}`); }
}
// Write to a temp file and rename, so a crash can't leave half a file behind.
export async function writeAtomic(file, text) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, file);
}
export const writeJson = (file, data) => writeAtomic(file, JSON.stringify(data, null, 2) + '\n');
export async function readJsonl(file) {
  if (!existsSync(file)) return [];
  const rows = []; let bad = 0;
  for (const l of (await readFile(file, 'utf8')).split('\n')) if (l.trim()) try { rows.push(JSON.parse(l)); } catch { bad++; }
  if (bad) broken.set(rel(file), `${bad} line${bad > 1 ? 's' : ''} can't be read and ${bad > 1 ? 'are' : 'is'} left out.`); else broken.delete(rel(file));
  return rows;
}
export async function appendJsonl(file, row) {
  await mkdir(path.dirname(file), { recursive: true });
  // A crash can leave half a line at the end. Start on a new one, so this row stays whole.
  let start = ''; const f = await open(file, 'r').catch(() => null);
  if (f) try { const { size } = await f.stat(), last = Buffer.alloc(1); if (size) { await f.read(last, 0, 1, size - 1); if (last[0] !== 10) start = '\n'; } } finally { await f.close(); }
  await appendFile(file, start + JSON.stringify(row) + '\n');
}
export const config = () => readJson(p('config.json'));

export function today(tz = 'America/New_York', offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
export const slugify = s => String(s).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48).replace(/-$/, '');

/* ---------- ideas: one markdown file each, never deleted ---------- */
export const IDEA_STATUSES = ['new', 'developing', 'used', 'shelved'];
// starred: the owner wants it next. post: the draft made from it. problem: why the last try made no draft.
// series/slot/need/shelfLife/angle/sourceKind/mediaReady/score: optional structured editorial taxonomy.
const INTENT = ['treatment', 'theme', 'mediaMode', 'seed', 'series', 'slot', 'need', 'shelfLife', 'angle', 'sourceKind', 'mediaReady', 'score'];
const STORY_FIELDS = ['storyId','profileKey','evidenceId'];
const IDEA_EXTRA = ['seedNotes', 'starred', 'post', 'problem', ...INTENT];

// Keep the owner's editorial choices across queue/retry boundaries without carrying workflow state.
export function editorialIntent(idea) {
  return Object.fromEntries(INTENT.filter(key => idea[key] != null && idea[key] !== '')
    .map(key => [key, oneLine(idea[key]).slice(0, ['angle', 'seed'].includes(key) ? 500 : 100)]));
}
const FM = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/;
export function parseIdea(text, id) {
  const m = text.match(FM);
  // Older notes have no edit time. Give them a stable revision until the first save.
  const revision = () => 'legacy-' + createHash('sha256').update(text).digest('hex');
  if (!m) return { id, title: text.split('\n')[0].replace(/^#\s*/, '').slice(0, 120) || id, status: 'new', pillar: 'other', created: '', updated: revision(), body: text };
  const meta = {};
  for (const line of m[1].split('\n')) { const i = line.indexOf(':'); if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim(); }
  return { status: 'new', pillar: 'other', title: id, created: '', ...meta, updated: meta.updated || revision(), id, body: m[2].trim() };
}
const oneLine = s => String(s ?? '').replace(/\s*\n\s*/g, ' ').trim();
export const formatIdea = i => `---\ntitle: ${oneLine(i.title)}\npillar: ${oneLine(i.pillar)}\nstatus: ${oneLine(i.status)}\ncreated: ${oneLine(i.created)}\nupdated: ${oneLine(i.updated)}\n${[...IDEA_EXTRA,...STORY_FIELDS].filter(k => i[k]).map(k => `${k}: ${oneLine(i[k])}\n`).join('')}---\n\n${(i.body || '').trim()}\n`;
export async function listIdeas() {
  const files = (await readdir(p('ideas'))).filter(f => f.endsWith('.md'));
  const ideas = await Promise.all(files.map(f => tolerate(p('ideas', f), async () => parseIdea(await readFile(p('ideas', f), 'utf8'), f.slice(0, -3)), null)));
  return ideas.filter(Boolean).sort((a, b) => (b.created || '').localeCompare(a.created || ''));
}
export async function addIdea({ title, body = '', pillar, ...extra }) {
  // The direct generation route can skip development. Use the same family
  // fallback as development without replacing an explicit editorial choice.
  if (pillar === undefined) {
    const { genreFor } = await import('../studio/genres.mjs');
    const { PILLARS } = await import('../studio/templates.mjs');
    pillar = Object.keys(PILLARS).find(k => PILLARS[k].formats.includes(extra.series)) ||
      genreFor(extra.treatment)?.pillar || 'meme';
  }
  title = oneLine(title);
  if (!title) throw new Error('An idea needs at least one line of text.');
  const now = new Date().toISOString();
  const base = `${today()}-${slugify(title) || 'idea'}`;
  const meta = {};
  for (const k of [...IDEA_EXTRA,...STORY_FIELDS]) if (extra[k] !== undefined && extra[k] !== null && extra[k] !== '') meta[k] = extra[k];
  const { captureLead } = await import('./editorial-evidence.mjs');
  meta.evidenceId = await captureLead({ ...extra, title, body });
  for (let n = 1; ; n++) {
    const id = n > 1 ? `${base}-${n}` : base, idea = { id, title, body, pillar, status: 'new', created: now, updated: now, ...meta };
    try { await writeFile(p('ideas', `${id}.md`), formatIdea(idea), { flag: 'wx' }); return idea; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  }
}
export async function updateIdea(id, patch, { allowUsed = false, expected } = {}) {
  if (!/^[\w-]+$/.test(id)) throw new Error('Bad idea id');
  // Only an explicit title save retries research. Generation and development
  // supply their own expected snapshot and must keep its evidence intact.
  let evidenceId;
  if (!expected && patch.title !== undefined) {
    const { retryCareerLead } = await import('./editorial-evidence.mjs');
    const current = parseIdea(await readFile(p('ideas', `${id}.md`), 'utf8'), id);
    if (current.status !== 'used') {
      evidenceId = await retryCareerLead(current, oneLine(patch.title));
      if (evidenceId) expected = current;
    }
  }
  return withLock(`idea+${id}`, () => changeIdea(id, patch, allowUsed, expected, evidenceId));
}
async function changeIdea(id, patch, allowUsed, expected, evidenceId) {
  const idea = parseIdea(await readFile(p('ideas', `${id}.md`), 'utf8'), id);
  if (expected && formatIdea(idea) !== formatIdea(expected))
    throw Object.assign(Error('The idea changed during research. Reopen it before trying again.'), { code: 409 });
  if (idea.status === 'used' && !allowUsed) throw Object.assign(new Error('Used ideas cannot be edited or shelved.'), { code: 409 });
  if (patch.status && !IDEA_STATUSES.includes(patch.status)) throw new Error(`Status must be one of ${IDEA_STATUSES.join(', ')}`);
  for (const k of ['title', 'body', 'pillar', 'status', ...IDEA_EXTRA]) if (patch[k] !== undefined) idea[k] = patch[k];
  if (evidenceId) idea.evidenceId = evidenceId;
  if (idea.status === 'shelved' || idea.status === 'used') idea.starred = '';
  idea.updated = new Date().toISOString();
  await writeAtomic(p('ideas', `${id}.md`), formatIdea(idea));
  return idea;
}
export async function deleteIdea(id) {
  if (!/^[\w-]+$/.test(id)) throw Object.assign(new Error('Bad idea id'), { code: 400 });
  return withLock(`idea+${id}`, async () => {
    const file = p('ideas', `${id}.md`);
    let text;
    try { text = await readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') throw Object.assign(new Error('That idea is already gone.'), { code: 404 }); throw e; }
    if (parseIdea(text, id).status !== 'shelved') throw Object.assign(new Error('Only shelved ideas can be deleted.'), { code: 409 });
    await rm(file);
    return { ok: true, id };
  });
}
export async function deleteShelvedIdeas() {
  const shelved = (await listIdeas()).filter(i => i.status === 'shelved');
  let deleted = 0;
  for (const item of shelved) {
    await withLock(`idea+${item.id}`, async () => {
      const file = p('ideas', `${item.id}.md`);
      let text;
      try { text = await readFile(file, 'utf8'); } catch (e) { if (e.code === 'ENOENT') return; throw e; }
      if (parseIdea(text, item.id).status !== 'shelved') return;
      await rm(file);
      deleted++;
    });
  }
  return { ok: true, deleted };
}

/* ---------- posts: posts/<date>/<slug>/post.json ---------- */
export const POST_STATUSES = ['draft', 'queued', 'approved', 'posted', 'skipped'];
export const postDir = id => {
  if (!/^\d{4}-\d{2}-\d{2}_[\w-]+$/.test(id)) throw new Error('Bad post id');
  return p('posts', id.slice(0, 10), id.slice(11));
};
export const readPost = async id => sound(await readJson(path.join(postDir(id), 'post.json')), id);
// Enough of a post to show and check it. Anything less counts as damaged.
const sound = (x, id) => { if (x?.id !== id || typeof x.date !== 'string' || !Array.isArray(x.slides) || x.slides.some(s => !s || typeof s !== 'object')) throw new Error('This post\'s file is damaged.'); return x; };
export const writePost = post => writeJson(path.join(postDir(post.id), 'post.json'), post);
export async function listPosts() {
  const out = [];
  for (const day of (await readdir(p('posts'))).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().reverse())
    for (const slug of (await readdir(p('posts', day))).sort()) {
      const f = p('posts', day, slug, 'post.json');
      if (existsSync(f)) { const post = await tolerate(f, () => readPost(`${day}_${slug}`), null); if (post) out.push(post); }
    }
  return out.sort((a, b) => b.date.localeCompare(a.date) || (a.time || '').localeCompare(b.time || ''));
}
/** Changes one post. `fn` gets the newest version, and nobody else can write in between. */
export const editPost = (id, fn) => withLock(`post+${id}`, async () => { const post = await readPost(id); if (await fn(post) !== false) await writePost(post); return post; });
/** Takes the first free id for a new post, and saves it. */
export async function createPost(date, title, make) {
  const base = `${date}_${slugify(title) || 'post'}`; await mkdir(p('posts', date), { recursive: true });
  for (let n = 1; ; n++) { const id = n > 1 ? `${base}-${n}` : base, post = { ...make(id), id }; try { await mkdir(postDir(id)); } catch (e) { if (e.code === 'EEXIST') continue; throw e; } await writePost(post); return post; }
}
// The hosted copy can go out even with this Mac offline. Only a receipt from
// the scheduler can unlock it for edits or local publication.
export function requireLocal(post) {
  if (post.hosted) throw Object.assign(new Error('Take this post out of the hosted schedule first.'), { code: 409 });
}
/** Takes back an approval, so the post can't go out until the owner approves it again. */
export function unapprove(post) { requireLocal(post); if (['approved', 'queued'].includes(post.status)) post.status = 'draft'; for (const k of ['publishAt', 'approved', 'tries', 'retryAt', 'lastError', 'missedTurns']) delete post[k]; }
export const updatePost = (id, patch) => editPost(id, post => {
  requireLocal(post);
  if (post.shelf) throw Object.assign(new Error('Restore this post in Studio first.'), { code: 409 });
  if (patch.status && !POST_STATUSES.includes(patch.status)) throw new Error(`Status must be one of ${POST_STATUSES.join(', ')}`);
  const was = JSON.stringify([post.caption, post.hashtags]);
  for (const k of ['title', 'caption', 'hashtags', 'sources', 'date', 'time', 'permalink', 'notes']) if (patch[k] !== undefined) post[k] = patch[k];
  if (JSON.stringify([post.caption, post.hashtags]) !== was || patch.sources !== undefined || patch.date !== undefined || patch.time !== undefined) unapprove(post); // it was approved with other words or another time
  if (!patch.status) return;
  if (!['approved', 'queued'].includes(patch.status)) unapprove(post);
  post.status = patch.status; delete post.missed;
  if (patch.status === 'posted') { post.postedAt ||= new Date().toISOString(); delete post.attempt; } else delete post.postedAt;
});
