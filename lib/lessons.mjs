// What the scored reference posts teach us. Reads scores and likes, writes research/meme-pages/lessons.json for the dashboard and the daily run.
import { p, readJson, writeJson } from './store.mjs';
import { pagePosts, median } from './pagestats.mjs';
import { engagement, buildLibrary, libraryFile } from './engagement.mjs';
import { scoresOf } from './score.mjs';
import { CRITERIA, met, grade } from '../studio/rubric.mjs';
export async function lessons() {
  const { pages } = await readJson(p('research', 'meme-pages', 'pages.json')), kinds = new Map((await readJson(p('research', 'meme-pages', 'rubric.json'))).pages.map(x => [x.handle, x.kind]));
  const all = [], perPage = [];
  for (const { handle } of pages) {
    const details = new Map(), s = await scoresOf(handle, details), posts = (await pagePosts(handle)).filter(x => s.has(x.code)); if (!posts.length) continue;
    const rows = posts.map(x => ({ handle, kind: kinds.get(handle), code: x.code, type: x.type, slides: x.slides, times: x.times, at: x.at.slice(0, 10), ...details.get(x.code), likes: x.likes, caption: x.caption || '', pic: x.pics?.[0], p: s.get(x.code), ...grade(s.get(x.code)) }));
    // Compare a post only with posts of the same type on the same page, so page size and video habits don't colour the answer.
    for (const t of ['photo', 'carousel', 'video']) { const g = rows.filter(r => r.type === t && r.times > 0); if (g.length < 20) continue; const m = median(g.map(r => Math.log(r.times))); for (const r of g) r.rel = Math.log(r.times) - m; }
    all.push(...rows); perPage.push({ handle, kind: kinds.get(handle), posts: rows.length, met: median(rows.map(r => r.met)), top: rows.filter(r => r.grade === 'top').length, good: rows.filter(r => r.grade !== 'no').length });
  }
  const mean = a => a.reduce((s, x) => s + x, 0) / a.length, sd = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };
  const lift = rows => CRITERIA.map(c => { const y = [], n = []; for (const r of rows) if (r.rel != null) (met(c, r.p[c.id]) ? y : n).push(r.rel); if (y.length < 40 || n.length < 40) return { id: c.id, n: y.length }; const d = mean(y) - mean(n), se = Math.sqrt(sd(y) ** 2 / y.length + sd(n) ** 2 / n.length); return { id: c.id, n: y.length, share: +(y.length / (y.length + n.length)).toFixed(2), lift: +Math.exp(d).toFixed(2), z: +(d / se).toFixed(1) }; });
  const model = engagement(all), library = buildLibrary(all, model.rubric);
  const slim = ({ p: _, rel: __, visual, sample, ...r }) => ({ ...r, caption: r.caption.slice(0, 160) });
  const out = { engagement: model, librarySize: library.length, visualPosts: all.filter(x => x.visual).length, at: new Date().toISOString(), posts: all.length, pages: perPage.sort((a, b) => b.met - a.met), top: all.filter(r => r.grade === 'top').length, good: all.filter(r => r.grade === 'good').length,
    shares: Object.fromEntries(CRITERIA.map(c => [c.id, +(all.filter(r => met(c, r.p[c.id])).length / all.length).toFixed(3)])),
    lift: { everything: lift(all), carousels: lift(all.filter(r => r.type === 'carousel')), culture: lift(all.filter(r => r.kind === 'culture' && r.type === 'carousel')) },
    byScore: [[0, 39], [40, 49], [50, 59], [60, 69], [70, 100]].map(([a, b]) => { const g = all.filter(r => r.met >= a && r.met <= b), x = g.filter(r => r.rel != null).map(r => r.rel); return { from: a, to: b, posts: g.length, times: x.length ? +Math.exp(mean(x)).toFixed(2) : null }; }),
    best: all.filter(r => r.grade !== 'no').sort((a, b) => (b.grade === 'top') - (a.grade === 'top') || b.met - a.met).slice(0, 400).map(slim) };
  await writeJson(libraryFile, library);
  await writeJson(p('research', 'meme-pages', 'lessons.json'), out); return out;
}
