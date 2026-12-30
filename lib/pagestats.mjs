// Reads the saved posts from the reference pages: what each page posts, and which posts beat that page's own normal.
import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { library } from './engagement.mjs';
import { p, readJson } from './store.mjs';
const DIR = (...s) => p('research', 'meme-pages', ...s), cache = new Map();
export const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export async function pagePosts(handle) {
  if (!/^[\w.]{1,30}$/.test(handle)) throw new Error('Bad handle');
  const f = DIR(handle, 'posts.jsonl'); if (!existsSync(f)) return [];
  const { size } = await stat(f), hit = cache.get(handle); if (hit?.size === size) return hit.posts;
  const posts = []; for (const l of (await readFile(f, 'utf8')).split('\n')) if (l) try { posts.push({ handle, ...JSON.parse(l) }); } catch { /* a line still being written */ }
  // "Times normal": likes against the page's median that year, or comments when the page hides likes.
  const norm = (k, min) => { const y = new Map(); for (const x of posts) if (x[k] != null) { const a = y.get(x.at.slice(0, 4)) || []; a.push(x[k]); y.set(x.at.slice(0, 4), a); } return new Map([...y].filter(([, a]) => a.length >= min).map(([k2, a]) => [k2, median(a)])); };
  const L = norm('likes', 8), C = norm('comments', 8);
  for (const x of posts) { const y = x.at.slice(0, 4), byLikes = x.likes != null && L.get(y), base = byLikes || C.get(y), v = byLikes ? x.likes : x.comments; x.times = base >= 5 && v != null ? +(v / base).toFixed(2) : null; }
  posts.sort((a, b) => b.at.localeCompare(a.at)); cache.set(handle, { size, posts }); return posts;
}
export async function pageList() {
  const { pages, rubric, cultureRule, secondRound } = await readJson(DIR('rubric.json'), { pages: [], rubric: {} }), have = existsSync(DIR()) ? await readdir(DIR()) : [];
  const out = await Promise.all(pages.map(async r => {
    if (!r.picked || !have.includes(r.handle)) return { ...r, posts: 0 };
    const posts = await pagePosts(r.handle), s = await readJson(DIR(r.handle, 'state.json'), {}), recent = posts.slice(0, 200), mix = { photo: 0, carousel: 0, video: 0 };
    for (const x of recent) mix[x.type] = (mix[x.type] || 0) + 1;
    return { ...r, followers: s.followers || r.followers, name: s.name, bio: s.bio, posts: posts.length, done: !!s.done, oldest: posts.at(-1)?.at, newest: posts[0]?.at, likes: median(recent.filter(x => x.likes != null).map(x => x.likes)), hidden: recent.filter(x => x.likes == null).length / (recent.length || 1), mix };
  }));
  const L = await readJson(DIR('lessons.json'), null), typical = new Map((L?.pages || []).map(x => [x.handle, x.met])); for (const x of out) x.met = typical.get(x.handle);
  return { rubric, pages: out, rules: { culture: cultureRule, second: secondRound }, lessons: L && { at: L.at, posts: L.posts, visualPosts: L.visualPosts, librarySize: L.librarySize, engagement: L.engagement, top: L.top, good: L.good, carousels: L.lift.carousels.filter(x => x.lift), best: L.best.slice(0, 40) } };
}
export async function findPosts({ handle, kind, type, q, collection, sort = 'times', year, offset = 0 }) {
  const { pages } = await pageList(), hs = handle ? [handle] : pages.filter(x => x.picked && (!kind || x.kind === kind)).map(x => x.handle), words = String(q || '').toLowerCase().split(/\s+/).filter(Boolean);
  let all = (await Promise.all(hs.map(pagePosts))).flat().filter(x => (!type || x.type === type) && (!year || x.at.startsWith(year)) && words.every(w => x.caption.toLowerCase().includes(w)));
  if (collection === 'standouts') {
    const index = new Map((await library()).map(r => [r.handle + '/' + r.code, r]));
    all = all.flatMap(x => {
      const grade = index.get(x.handle + '/' + x.code);
      return grade ? [{ ...x, grade }] : [];
    });
  }
  const key = { times: x => x.times ?? -1, likes: x => x.likes ?? -1, comments: x => x.comments ?? -1, new: x => x.at }[sort] || (x => x.at);
  all.sort((a, b) => { const x = key(a), y = key(b); return x < y ? 1 : x > y ? -1 : 0; });
  return { total: all.length, posts: all.slice(+offset || 0, (+offset || 0) + 60) };
}
