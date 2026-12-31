// Tracks in-flight long-running server work so the Mac app, shutdown path,
// and keep-awake assertions never interrupt idea generation, research, or refinement.
let count = 0;
let ideaGen = null;
let alchemistMine = null;
const listeners = new Set();

function notify() {
  for (const fn of listeners) {
    try { fn(count); } catch { /* ignore listener errors */ }
  }
}

export const activeWorkCount = () => count;
export function onActivityChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function trackWork(_kind, fn) {
  count++;
  if (count === 1) notify();
  try {
    return await fn();
  } finally {
    count = Math.max(0, count - 1);
    if (count === 0) notify();
  }
}

export function ideaGenerationStatus() {
  return ideaGen
    ? { generating: true, focus: ideaGen.focus, day: ideaGen.day }
    : { generating: false, focus: '', day: '' };
}

export function runIdeaGeneration({ day = '', focus = 'all' } = {}, fn) {
  if (ideaGen && ideaGen.day === day && ideaGen.focus === focus) return ideaGen.promise;
  const run = { day, focus, startedAt: Date.now(), promise: null };
  run.promise = trackWork('ideas/generate', fn).finally(() => {
    if (ideaGen === run) ideaGen = null;
  });
  ideaGen = run;
  return run.promise;
}

export function alchemistMineStatus() {
  return { mining: Boolean(alchemistMine) };
}

export function runAlchemistMine(fn) {
  const run = { startedAt: Date.now(), promise: null };
  run.promise = trackWork('vault/mine', fn).finally(() => {
    if (alchemistMine === run) alchemistMine = null;
  });
  alchemistMine = run;
  return run.promise;
}
