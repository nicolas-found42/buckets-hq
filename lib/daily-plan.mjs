import { dailySlotFor } from './idea-scoring.mjs';
import { readiness } from './readiness.mjs';

export function dailyPlan(mix, posts, date, assets = []) {
  const slots = new Map();
  for (const [name, count] of Object.entries(mix)) {
    const key = name.trim().toLowerCase().replace(/[ -]+/g, '_');
    const row = slots.get(key) || { key, target: 0, drafted: 0, ready: 0 };
    row.target += Number(count);
    slots.set(key, row);
  }
  const assignments = new Map();
  for (const post of posts) {
    if (post.date !== date || post.status === 'skipped' || post.shelf) continue;
    const id = post.idea || post.originalIdea?.source || post.regeneratedFrom || post.id;
    const ready = post.status !== 'draft' || readiness(post, assets).ready;
    if (!assignments.has(id) || ready && !assignments.get(id).ready)
      assignments.set(id, { ready, key: dailySlotFor(post.format, post.pillar) });
  }
  for (const {key, ready} of assignments.values()) {
    const slot = slots.get(key);
    if (slot) { slot.drafted++; if (ready) slot.ready++; }
  }
  const coverage = [...slots.values()].map(s => ({ ...s, missing: Math.max(0, s.target - s.drafted) }));
  return { coverage, short: coverage.reduce((sum, s) => sum + s.missing, 0), assignments: assignments.size };
}
