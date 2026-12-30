// Only the worker writes the snapshot. Viewers can come and go independently.
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { p, readJson, writeJson, appendJsonl, withLock } from './store.mjs';
import { scoresOf, scoreFile } from './score.mjs';
import { pagePosts } from './pagestats.mjs';
import { judgeReference, previews } from './reference.mjs';
import { CRITERIA, met, PASS } from '../studio/rubric.mjs';

const dir = file => p('research', 'meme-pages', file);
export const progress = dir('grading.json'), pause = dir('grading.pause');
export const formats = ['carousel', 'photo', 'video'];
export function alive(state) {
  if (!state?.pid) return false;
  try { process.kill(state.pid, 0); return true; } catch { return false; }
}

async function pending(only, max, state, carousels, sample) {
  let sampled = 0;
  const jobs = [], { pages } = await readJson(dir('pages.json'));
  for (const { handle } of pages) {
    if (only && !only.includes(handle)) continue;
    const details = sample ? new Map() : undefined;
    const posts = await pagePosts(handle), have = await scoresOf(handle, details);
    for (const post of posts) {
      if (post.handle !== handle) throw Error('Invalid reference post');
      if (!formats.includes(post.type) || ((carousels || sample) && post.type !== 'carousel')) continue;
      if (details?.get(post.code)?.sample) sampled++;
      if (have.has(post.code)) state.before++;
      else jobs.push(post);
    }
  }
  jobs.sort((a, b) => formats.indexOf(a.type) - formats.indexOf(b.type) || b.at.localeCompare(a.at));
  state.archive = state.before + jobs.length;
  if (!sample) return jobs.slice(0, max);
  max = Math.max(0, max - sampled);
  if (!max) return [];
  // Interleave pages and shuffle within each page reproducibly to cover different dates.
  const queues = Object.values(Object.groupBy(jobs, x => x.handle));
  const keys = new Map(jobs.map(x => [x.code, createHash('sha256').update(x.code).digest('hex')]));
  const key = x => keys.get(x.code);
  for (const q of queues) q.sort((a, b) => key(a).localeCompare(key(b)));
  const selected = [];
  for (let i = 0; selected.length < Math.min(max, jobs.length); i++) {
    for (const q of queues) if (q[i] && selected.length < max) selected.push(q[i]);
  }
  return selected;
}

// Coalesce only identical evidence within this run. A shared Instagram ID alone isn't enough.
function groupJobs(posts) {
  const seen = new Set(), shared = new Set(), grouped = new Map();
  for (const x of posts) {
    if (seen.has(x.code)) shared.add(x.code);
    seen.add(x.code);
  }
  for (const post of posts) {
    let key = post.code;
    if (shared.has(key)) {
      const files = previews(post);
      key += JSON.stringify([post.caption, post.type, post.slides,
        files.map(f => createHash('sha256').update(readFileSync(f)).digest('hex'))]);
    }
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(post);
  }
  return [...grouped.values()];
}

function reason(error) {
  if (/Jev 40[123]:|API_KEY/.test(error.message)) return 'Check OpenRouter access or available credits.';
  if (/Jev 429:/.test(error.message)) return 'OpenRouter reached its limit. Try again later.';
  if (/ENOSPC|EACCES|EROFS/.test(error.message)) return 'Check free space and permission to save grades.';
  return '';
}

export async function finishCarousels(options = {}) {
  const { engagement } = await readJson(dir('lessons.json'), {});
  if (!engagement?.validation?.improved) return { scored: 0, stopped: 'No confirmed improvement on held-out posts.', validation: engagement?.validation };
  return scorePages({ ...options, carousels: true });
}

export async function scorePages({ only, carousels = false, sample = false, atOnce = 4, max = Infinity, log = console.log, judge = judgeReference } = {}) {
  if (sample && max === Infinity) throw Error('Set --max for a carousel sample.');
  if (max !== Infinity && (!Number.isSafeInteger(max) || max < 0)) throw Error('Choose a whole number of posts.');
  if (!Number.isSafeInteger(atOnce) || atOnce < 1) throw Error('Choose at least one worker.');
  const start = Date.now(), active = new Map();
  const state = { pid: process.pid, start, limited: carousels || sample || !!only || max !== Infinity, step: 'Counting saved posts', before: 0, done: 0, failed: 0,
    missing: 0, partial: 0, reused: 0, pictures: 0, tokens: 0, cost: 0, recent: [], phases: [] };
  let pausedAt = 0, idle = 0;
  const save = () => {
    const now = Date.now();
    const paused = state.pid && !active.size && existsSync(pause);
    if (paused && !pausedAt) pausedAt = now;
    if (!paused && pausedAt) { idle += now - pausedAt; pausedAt = 0; }
    return writeJson(progress, { ...state, updated: now, elapsed: (pausedAt || now) - start - idle, active: [...active.values()] });
  };
  await withLock('start-reference-grading', async () => {
    if (alive(await readJson(progress, null))) throw Error('Grading is already running. Open the viewer to follow it.');
    await save();
  });

  let writing, consecutive = 0, nextUpdate = 0;
  // Jev already retries short waits. If it is still busy, let every worker cool down.
  async function check(post, files) {
    for (let attempt = 0; ; attempt++) {
      try { return await judge(post, files); }
      catch (e) {
        if (!/Jev 429:/.test(e.message) || attempt >= 2 || state.stop) throw e;
        state.retryAt = Date.now() + 15 * 60000;
        while (!state.stop && (Date.now() < state.retryAt || existsSync(pause))) await wait(500);
        if (state.stop) throw e;
        delete state.retryAt;
      }
    }
  }
  const stop = () => { state.stop = 'Stopped safely. Saved grades will be skipped next time.'; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  const timer = setInterval(() => {
    if (!writing) writing = save().catch(() => { state.stop = 'Could not save progress. Check the disk.'; }).finally(() => { writing = null; });
  }, 1000);

  async function runPhase(phase, jobs) {
    let index = 0;
    const worker = async () => {
      while (index < jobs.length && !state.stop) {
        if (state.retryAt) { await wait(500); continue; }
        if (existsSync(pause)) { state.paused = true; await wait(350); continue; }
        state.paused = false;
        const copies = jobs[index++], post = copies[0];
        const item = { handle: post.handle, code: post.code, date: post.at.slice(0, 10), type: post.type, started: Date.now() };
        active.set(post, item);
        let saved = 0;
        try {
          const files = previews(post);
          item.pictures = files.length;
          if (!files.length) {
            state.missing += copies.length;
            item.note = 'No preview saved';
            continue;
          }
          const result = await check(post, files);
          if (sample) result.sample = true;
          consecutive = 0;
          state.tokens += result.tokens;
          state.cost += result.cost;
          item.editorial = CRITERIA.filter((c, i) => met(c, result.v[i] / 100)).length;
          item.visual = result.visual.filter(n => n >= PASS).length;
          for (const x of copies) {
            await appendJsonl(scoreFile(x.handle), result);
            saved++;
            state.done++;
            phase.done++;
            state.pictures += files.length;
            if (files.length < x.slides) state.partial++;
            if (x !== post) state.reused++;
          }
        } catch (error) {
          item.note = reason(error) || 'Could not grade this post';
          state.failed += copies.length - saved;
          if (reason(error) || ++consecutive >= 5) state.stop ||= reason(error) || 'Several posts failed. Check the connection and try again.';
        } finally {
          active.delete(post);
          if (item.note || item.pictures < post.slides) {
            for (const x of copies.slice(item.note ? saved : 0)) {
              await appendJsonl(dir('grading-issues.jsonl'), { at: Date.now(), handle: x.handle, code: x.code,
                note: item.note || 'Only some slides saved' }).catch(() => { state.stop = 'Cannot save the list of problems. Check free space.'; });
            }
          }
          state.recent.unshift(item);
          state.recent.length = Math.min(state.recent.length, 10);
          if (Date.now() >= nextUpdate) {
            log(state.done + ' of ' + state.total + ' saved. ' + state.step);
            nextUpdate = Date.now() + 60000;
          }
        }
      }
    };
    await Promise.all(Array.from({ length: atOnce }, worker));
  }

  try {
    const posts = await pending(only, max, state, carousels, sample);
    state.total = posts.length;
    state.phases = formats.map(type => ({ type, total: posts.filter(x => x.type === type).length, done: 0 }));
    log(state.total + ' posts to grade. Carousels come first.');
    for (const phase of state.phases) {
      if (!phase.total || state.stop) continue;
      state.step = { carousel: 'Reading carousels', photo: 'Checking single pictures', video: 'Checking video covers' }[phase.type];
      state.phase = phase.type;
      await runPhase(phase, groupJobs(posts.filter(x => x.type === phase.type)));
      if (phase.done) {
        state.step = 'Updating the dashboard with saved grades';
        await (await import('./lessons.mjs')).lessons();
      }
    }
    state.step = state.stop || (state.total === state.done ? 'Finished' : 'Finished with posts left to check');
    log(state.step);
    return { scored: state.done, failed: state.failed, missing: state.missing, stopped: state.stop, seconds: Math.round((Date.now() - start) / 1000) };
  } catch (error) {
    state.step = state.stop = 'Stopped. Check the archive and free space.';
    throw error;
  } finally {
    clearInterval(timer);
    await writing;
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    delete state.retryAt;
    state.pid = null;
    state.paused = false;
    await save();
  }
}
