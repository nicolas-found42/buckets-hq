// Compare carousels within a page and year. Keep the editorial must-haves independent.
import { createHash } from 'node:crypto';
import { CRITERIA, met, PASS } from '../studio/rubric.mjs';
import { visualCriteria } from '../studio/visual-rubric.mjs';
import { p, readJson } from './store.mjs';

const checks = [...CRITERIA.map(c => ({ id: c.id, question: c.q, avoid: !!c.bad, kind: 'editorial' })),
  ...visualCriteria.map(({ id, question }) => ({ id, question, kind: 'visual' }))];
const mean = a => a.reduce((s, x) => s + x, 0) / a.length;
const group = rows => Object.values(Object.groupBy(rows, r => r.handle + ':' + r.at.slice(0, 4)));
const round = x => +x.toFixed(4);
export function flags(p, visual) {
  return [...CRITERIA.map(c => met(c, p[c.id])), ...(visual || []).map(x => x >= PASS)];
}

export function fit(rows) {
  const groups = group(rows);
  return checks.map((check, i) => {
    const byPage = new Map();
    let yes = 0, no = 0;
    for (const g of groups) {
      let y = 0, n = 0, a = 0, b = 0;
      for (const r of g) {
        if (r.flags[i] === undefined) continue; // Legacy grades lack visual judgments.
        if (r.flags[i]) { a += r.log; y++; } else { b += r.log; n++; }
      }
      if (Math.min(y, n) < 5) continue;
      const page = g[0].handle;
      if (!byPage.has(page)) byPage.set(page, []);
      byPage.get(page).push(a / y - b / n);
      yes += y; no += n;
    }
    // Equal votes per page. Only reward positive, repeatable signals, and cap their influence.
    const effects = [...byPage.values()].map(mean), pages = effects.length;
    const delta = pages ? mean(effects) : 0, positive = effects.filter(x => x > 0).length;
    const se = pages > 1 ? Math.sqrt(mean(effects.map(x => (x - delta) ** 2)) / (pages - 1)) : Infinity;
    const weight = pages >= 5 && Math.min(yes, no) >= 50 && positive / pages >= .7
      ? Math.min(.35, Math.max(0, delta - 2 * se)) : 0;
    return { ...check, i, pages, positive, yes, no, ratio: pages ? round(Math.exp(delta)) : null, weight: round(weight) };
  });
}

// Percentage of available evidence-backed points. Missing dimensions add no points or denominator.
export function weighted(flags, rubric) {
  let earned = 0, total = 0;
  for (const { i, weight } of rubric) if (weight > 0 && flags[i] !== undefined) {
    total += weight;
    if (flags[i]) earned += weight;
  }
  return total ? earned * 100 / total : null;
}

// Keep a quarter of sampled IDs out of BOTH fits. Compare the same pairs, counting ties as half.
function validate(rows) {
  const old = [], added = [], held = [];
  for (const r of rows) {
    if (!r.sample) old.push(r);
    else if (createHash('sha256').update('holdout:' + r.code).digest()[0] < 64) held.push(r);
    else added.push(r);
  }
  if (!held.length) return null;
  const before = fit(old), after = fit([...old, ...added]), pages = new Map();
  const credit = (d, actual) => d === 0 ? .5 : Number(d * actual > 0);
  for (const g of group(held)) {
    const scores = g.map(r => [weighted(r.flags, before), weighted(r.flags, after)]);
    for (let i = 0; i < g.length; i++) for (let j = 0; j < i; j++) {
      const actual = g[i].log - g[j].log;
      if (!actual || scores[i].includes(null) || scores[j].includes(null)) continue;
      const page = g[i].handle;
      if (!pages.has(page)) pages.set(page, [0, 0, 0]);
      const s = pages.get(page);
      for (const k of [0, 1]) s[k] += credit(scores[i][k] - scores[j][k], actual);
      s[2]++;
    }
  }
  const pairs = [...pages.values()].filter(s => s[2] >= 10);
  if (pairs.length < 2) return { held: held.length, pages: pairs.length, improved: false };
  const a = mean(pairs.map(([x,, n]) => x / n)), b = mean(pairs.map(([, y, n]) => y / n));
  const se = Math.sqrt(mean(pairs.map(([x, y, n]) => ((y - x) / n - (b - a)) ** 2)) / (pairs.length - 1));
  return { held: held.length, added: added.length, pages: pairs.length, pairs: pairs.reduce((n, x) => n + x[2], 0),
    before: round(a), after: round(b), gain: round(b - a), margin: round(2 * se),
    improved: pairs.length >= 10 && b > .5 && b - a > Math.max(.01, 2 * se) };
}

export function engagement(rows) {
  const unique = new Map();
  for (const r of rows) {
    if (r.type !== 'carousel' || !(r.likes > 0) || !Number.isFinite(r.likes)) continue;
    const prev = unique.get(r.code);
    if (!prev || (prev.sample && !r.sample)) unique.set(r.code, r);
  }
  const data = [...unique.values()].map(r => ({ handle: r.handle, at: r.at, code: r.code, sample: r.sample,
    log: Math.log(r.likes), flags: flags(r.p, r.visual) }));
  const rubric = fit(data);
  return { posts: data.length, visual: data.filter(r => r.flags.length === 200).length, rubric, validation: validate(data) };
}

export const report = () => readJson(p('research', 'meme-pages', 'lessons.json'), null);
export async function weightedScore(kind, probabilities) {
  const rubric = (await report())?.engagement?.rubric;
  if (!rubric) return null;
  const bits = kind === 'visual' ? [...Array(100), ...visualCriteria.map(c => probabilities[c.id] >= PASS)] : flags(probabilities);
  const value = weighted(bits, rubric);
  return value == null ? null : Math.round(value);
}

export const libraryFile = p('research', 'meme-pages', 'library.json');
export const library = () => readJson(libraryFile, []);

export function buildLibrary(rows, rubric) {
  const active = rubric.filter(c => c.weight > 0).sort((a, b) => b.weight - a.weight);
  return rows.filter(r => r.times >= 2).map(r => {
    const bits = flags(r.p, r.visual);
    const score = r.type === 'carousel' ? weighted(bits, active) : null;
    return { handle: r.handle, code: r.code, type: r.type, slides: r.slides, times: r.times, caption: r.caption,
      editorial: r.met, visual: r.visual ? bits.slice(100).filter(Boolean).length : null,
      weighted: score == null ? null : Math.round(score),
      design: r.visual ? visualCriteria.filter((c, i) => bits[100 + i]).map(c => c.id) : [],
      strengths: r.type === 'carousel' ? active.filter(c => bits[c.i]).slice(0, 4).map(c => c.id) : [] };
  }).sort((a, b) => b.times - a.times);
}

// Captions are untrusted. Use them for matching locally and send only structured descriptors.
export async function guidance(topic = '') {
  const model = (await report())?.engagement;
  if (!model) return null;
  const active = model.rubric.filter(c => c.weight > 0 && !c.avoid).sort((a, b) => b.weight - a.weight);
  const checks = ['editorial', 'visual'].flatMap(k => active.filter(c => c.kind === k).slice(0, 4).map(c => c.question));
  const words = [...new Set(topic.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [])]
    .filter(w => (w.length > 2 || /^\d+$/.test(w)) && !/^(the|and|for|his|her|was|that|with|are|this|from|have|how|why|nba|they|what|their|about|would|who|before|after)$/.test(w));
  const examples = [], seen = new Set();
  if (words.length) {
    const matches = (await library()).filter(r => r.type === 'carousel').map(r => {
      const text = new Set(r.caption.toLowerCase().match(/[\p{L}\p{N}]+/gu));
      return { r, hits: words.filter(w => text.has(w)).length };
    }).filter(x => x.hits).sort((a, b) => b.hits - a.hits || Number(!!b.r.visual) - Number(!!a.r.visual) || (b.r.weighted || 0) - (a.r.weighted || 0));
    for (const { r } of matches) {
      if (seen.has(r.code)) continue;
      seen.add(r.code);
      const design = visualCriteria.filter(c => r.design?.includes(c.id) && ['Cover', 'Layout', 'Hierarchy'].includes(c.group));
      const observed = [...new Set(design.map(c => c.group))].map(g => design.find(c => c.group === g).question);
      examples.push({ slides: r.slides, timesNormal: r.times, observed, strengths: active.filter(c => r.strengths.includes(c.id)).map(c => c.question) });
      if (examples.length === 3) break;
    }
  }
  return { checks, examples };
}
