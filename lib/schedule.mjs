// Sends approved posts at their time, and the next post in the queue at each turn. Instagram's API can't schedule, so this only works while the dashboard is running and the Mac is awake.
import { spawn } from 'node:child_process';
import { listPosts, readPost, editPost, unapprove, config } from './store.mjs';
import { checkPost } from './check.mjs';
import { listAssets } from './assets.mjs';
import { versionOf } from './render.mjs';
import { publishPost, progress, settle } from './publish.mjs';
import { nextUp, queue } from './queue.mjs';
import { GAP, moment, local, clash, datedWords, inLine } from '../studio/when.mjs';
const fail = (code, msg) => Object.assign(new Error(msg), { code });
export const LATE = 3 * 36e5; // later than this and the owner decides again
const RETRY = 5 * 6e4, TRIES = 3;

/** The owner approves one exact version for one moment. */
export async function approve({ id, version, date, time }, hosted) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !/^\d{2}:\d{2}$/.test(time || '')) throw fail(400, 'Pick a day and a time.');
  const { timezone } = await config(), at = moment(date, time, timezone);
  if (Number.isNaN(at)) throw fail(400, 'Pick a day and a time.');
  if (at < Date.now() - 6e4) throw fail(400, 'That time has passed. Pick a later one, or press Publish now.');
  if (at > Date.now() + 90 * 864e5) throw fail(400, 'Pick a day in the next three months.');
  const [posts, assets] = [await listPosts(), await listAssets()], other = clash(posts, at, id);
  if (other) throw fail(409, `"${other.title}" goes out within 20 minutes of that. Pick another time.`);
  return editPost(id, post => {
    if (progress()?.id === id) throw fail(409, 'This post is being sent right now.');
    if (post.status === 'posted') throw fail(409, 'This post is already on Instagram.');
    if (post.attempt) throw fail(409, 'The last try may have gone through. Wait until the dashboard knows.');
    if (version !== versionOf(post)) throw fail(409, 'This post has changed since you looked at it. It isn\'t scheduled. Look at it again.');
    const { problems } = checkPost(post, assets); if (problems.length) throw fail(409, problems.join(' '));
    if (hosted && post.status !== 'draft') throw fail(409, 'Only a draft can be sent to the hosted scheduler.');
    unapprove(post); delete post.missed;
    if (hosted) post.hosted = { ...hosted, state: 'pending' };
    Object.assign(post, { status: 'approved', date, time, publishAt: new Date(at).toISOString(), approved: { at: new Date().toISOString(), version } });
  });
}
const back = (id, why) => editPost(id, post => { if (!['approved', 'queued'].includes(post.status)) return false; post.missed = { at: post.publishAt || new Date().toISOString(), why }; unapprove(post); });
const clockOf = (at, tz) => new Date(at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });

let turn = null; // one look at a time
/** Settles unclear attempts, then sends what is due. `send` is how a post goes out. */
export const tick = (send = (id, o) => publishPost(id, o), now = Date.now()) => turn ||= look(send, now).finally(() => { turn = null; });
async function look(send, now) {
  if (progress()) return { waiting: true };
  const settled = await settle({ now }).catch(() => []), { timezone } = await config(), posts = await listPosts(), done = { settled, sent: [], back: [] };
  const due = posts.filter(x => x.status === 'approved' && !x.hosted && !x.attempt && Date.parse(x.publishAt) <= now).sort((a, b) => a.publishAt.localeCompare(b.publishAt));
  for (const x of due) {
    const planned = Date.parse(x.publishAt), dated = datedWords(x, local(now, timezone).date), changed = x.date !== local(now, timezone).date && dated.length;
    const why = x.approved?.version !== versionOf(x) ? 'It changed after you approved it.' : x.tries >= TRIES ? `Three tries failed.${x.lastError ? ` The last one said: ${x.lastError}` : ''}` : now - planned > LATE ? `It was due at ${clockOf(planned, timezone)}, but the HQ wasn't running.` : changed ? `It was due at ${clockOf(planned, timezone)} the day before, and it says "${dated[0].word}".` : '';
    if (why) { await back(x.id, why); done.back.push(x.id); }
  }
  // After the Mac wakes up, several can be due at once. Spread them out. Posts sent by hand don't count.
  const last = Math.max(0, ...posts.filter(x => ['schedule', 'queue'].includes(x.foundBy) && x.postedAt).map(x => Date.parse(x.postedAt))), wait = now - last < GAP;
  const ready = due.find(x => !done.back.includes(x.id) && !(Date.parse(x.retryAt) > now)); if (ready) return wait ? done : out(ready, 'schedule', send, now, done);
  return turnOf(posts, wait, send, now, timezone, done);
}
/** The queue's turn. Posts with their own time go first. */
async function turnOf(posts, wait, send, now, timezone, done) {
  const q = await queue(), at = Date.parse(q.next); if (q.hosted || posts.some(x => x.hosted) || q.paused || !(at <= now)) return done;
  // This turn was already used, also when the app stopped right after sending. Or it is long past, because the Mac was asleep.
  const used = posts.some(x => x.foundBy === 'queue' && Date.parse(x.postedAt) >= at || x.attempt?.by === 'queue' && Date.parse(x.attempt.at) >= at);
  if (used || now - at > Math.min(36e5, q.every * 18e5)) { await nextUp(now); return done; }
  if (wait) return done;
  for (const x of inLine(posts, q)) {
    if (x.attempt) continue; // Instagram hasn't said yet whether it went up
    if (Date.parse(x.retryAt) > now) return done;
    const today = local(now, timezone).date, dated = x.approved?.day !== today ? datedWords(x, today) : [];
    const why = x.approved?.version !== versionOf(x) ? 'It changed after you put it in the queue.' : dated.length ? `Its turn came on another day than planned, and it says "${dated[0].word}".` : '';
    if (why) { await back(x.id, why); done.back.push(x.id); continue; }
    if ((await queue()).paused) return done; // paused a moment ago
    const before = done.sent.length; await out(x, 'queue', send, now, done); const after = await readPost(x.id);
    if (done.sent.length > before || after.attempt || done.over) { await nextUp(now); return done; }
    if (after.status === 'queued') return done; // it tries again in a few minutes
  }
  await nextUp(now); return done; // nothing in line that can go
}
async function out(ready, by, send, now, done) {
  const { id } = ready, { version } = ready.approved;
  await editPost(id, post => { if (post.hosted || post.status !== ready.status || post.approved?.at !== ready.approved.at) throw fail(409, 'Approval changed.'); post.tries = (post.tries || 0) + 1; post.retryAt = new Date(now + RETRY).toISOString(); });
  try { await send(id, { version, by }); done.sent.push(id); }
  catch (e) {
    if (e.message === 'fetch failed') e.message = 'There was no internet connection.';
    if (e.code === 423) { await editPost(id, p => { p.tries--; delete p.retryAt; }); return done; } // you pressed Publish on another post at that moment
    const post = await readPost(id); if (post.attempt || !['approved', 'queued'].includes(post.status)) return done; // unclear, or no longer ours to send
    if (by === 'queue' && e.code !== 409 && post.tries >= TRIES && (post.missedTurns || 0) < 2) { // probably no internet. It stays in line and this turn ends.
      await editPost(id, p => { p.lastError = e.message; p.missedTurns = (p.missedTurns || 0) + 1; p.tries = 0; delete p.retryAt; }); done.over = true; return done;
    }
    if (e.code === 409) await back(id, e.message); else if (post.tries >= TRIES) await back(id, `Three tries failed. The last one said: ${e.message}`); else await editPost(id, p => { p.lastError = e.message; });
    if (e.code === 409 || post.tries >= TRIES) done.back.push(id);
  }
  return done;
}

// Keeps a plugged-in Mac from falling asleep while something is waiting to go out. Closing the lid still puts it to sleep.
let awake = null;
export function keepAwake(on) {
  if (process.platform !== 'darwin' || on === !!awake) return;
  if (!on) { awake.kill(); awake = null; return; }
  const c = awake = spawn('caffeinate', ['-s', '-w', String(process.pid)], { stdio: 'ignore' }); c.on('error', () => { }); c.on('exit', () => { if (awake === c) awake = null; });
}
