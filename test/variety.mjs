// Measures how varied a run of posts looks. Used by the tests and by anyone retuning the picker.
import { apart, isDark, LOOK_NAMES, SAME } from '../studio/looks.mjs';

/** How varied a run of posts looks. `vendi` counts the looks a reader would notice, with different looks 20% alike. */
export function feedVariety(posts) {
  const run = posts.filter(p => p.look), n = run.length, counts = Object.values(run.reduce((m, p) => ({ ...m, [p.look]: (m[p.look] || 0) + 1 }), {})), total = xs => xs.reduce((a, b) => a + b, 0);
  if (!n) return { posts: 0, looks: 0, entropy: 0, vendi: 0, most: 0, darkRuns: 0, colourRuns: 0 };
  // K = .2 + .8 on matching looks. Posts that share a look share a row, so a matrix over the looks has the same eigenvalues.
  const K = counts.map((a, i) => counts.map((b, j) => Math.sqrt(a * b) / n * (i === j ? 1 : .2))), eig = eigenvalues(K);
  return { posts: n, looks: counts.length, entropy: -total(counts.map(c => c / n * Math.log(c / n))) / Math.log(LOOK_NAMES.length), vendi: Math.exp(-total(eig.filter(v => v > 1e-9).map(v => v * Math.log(v)))), most: Math.max(...counts),
    darkRuns: run.filter((p, i) => i && isDark(p.look, p.ink) && isDark(run[i - 1].look, run[i - 1].ink)).length, colourRuns: run.filter((p, i) => i && apart(p, run[i - 1]) < SAME).length };
}
// Jacobi rotations. Fine for a matrix of a dozen or so looks.
function eigenvalues(m) {
  const a = m.map(r => [...r]), n = a.length;
  for (let sweep = 0; sweep < 30; sweep++) for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
    if (Math.abs(a[p][q]) < 1e-12) continue;
    const t = .5 * Math.atan2(2 * a[p][q], a[q][q] - a[p][p]), c = Math.cos(t), s = Math.sin(t);
    for (let k = 0; k < n; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
    for (let k = 0; k < n; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
  }
  return a.map((r, i) => r[i]);
}
