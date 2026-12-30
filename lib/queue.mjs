// The queue: the next post in line goes out every few hours. The order, the pace and the pause live in data/hq.sqlite (kv_store.queue). Whether a post is in the queue is in the post itself.
import { listPosts, editPost, unapprove, config } from './store.mjs';
import { getKv, updateKv } from './db.mjs';
import { checkPost } from './check.mjs';
import { listAssets } from './assets.mjs';
import { versionOf } from './render.mjs';
import { progress } from './publish.mjs';
import { inLine, local, nextTurn } from '../studio/when.mjs';
const fail = (code, msg) => Object.assign(new Error(msg), { code });
const START = { paused: true, every: 2, next: null, order: [] };
export const queue = async () => ({ ...START, ...getKv('queue', {}) });
export const editQueue = async fn => updateKv('queue', () => ({ ...START }), q => {
  const merged = { ...START, ...q };
  const res = fn(merged);
  return res === false ? false : merged;
});

/** Puts one exact version of a post in line, at the end or in front. */
export async function enqueue({ id, version, first }, hosted) {
  const assets = await listAssets(), { timezone } = await config(), q = await queue(), others = (await listPosts()).filter(x => x.id !== id);
  // The day it should go out. A post that says "tonight" is held back if it slips past that day.
  const ahead = first ? 0 : inLine(others, q).length, at = q.paused || !q.next ? Date.now() : nextTurn(q) + ahead * q.every * 36e5;
  const post = await editPost(id, x => {
    if (progress()?.id === id) throw fail(409, 'This post is being sent right now.');
    if (x.status === 'posted') throw fail(409, 'This post is already on Instagram.');
    if (x.attempt) throw fail(409, 'The last try may have gone through. Wait until the dashboard knows.');
    if (version !== versionOf(x)) throw fail(409, 'This post has changed since you looked at it. It isn\'t in the queue. Look at it again.');
    const { problems } = checkPost(x, assets); if (problems.length) throw fail(409, problems.join(' '));
    if (hosted && x.status !== 'draft') throw fail(409, 'Only a draft can be sent to the hosted scheduler.');
    unapprove(x); delete x.missed;
    if (hosted) x.hosted = { ...hosted, state: 'pending' };
    Object.assign(x, { status: 'queued', approved: { at: new Date().toISOString(), version, day: local(at, timezone).date } });
  });
  if (!hosted) await editQueue(q => { q.order = first ? [id, ...q.order.filter(x => x !== id)] : [...q.order.filter(x => x !== id), id]; });
  return post;
}
/** Moves a post one place up or down, or to the front. */
export async function reorder({ id, to }) {
  const posts = await listPosts();
  return editQueue(q => {
    const line = inLine(posts, q).map(x => x.id), at = line.indexOf(id); if (at < 0) throw fail(409, 'That post is no longer in the queue.');
    line.splice(at, 1); line.splice(to === 'first' ? 0 : Math.max(0, at + (to === 'up' ? -1 : 1)), 0, id); q.order = line;
  });
}
export const leave = id => editPost(id, x => { if (x.status !== 'queued') throw fail(409, 'That post is no longer in the queue.'); if (progress()?.id === id) throw fail(409, 'This post is being sent right now.'); unapprove(x); });
/** Pausing keeps the order. Turns that pass while it is paused are gone, so nothing piles up. The first start is on the next full hour. */
export const pause = (on, now = Date.now()) => editQueue(q => { q.paused = !!on; if (!on) q.next = new Date(q.next ? nextTurn(q, now) : Math.ceil((now + 6e4) / 36e5) * 36e5).toISOString(); });
/** How often, and when the next one goes. */
export const setPace = ({ every, next }, now = Date.now()) => editQueue(q => {
  if (![1, 2, 3, 4, 6, 8, 12, 24].includes(+every)) throw fail(400, 'Pick how many hours between posts.');
  if (Number.isNaN(next)) throw fail(400, 'Pick a time.'); if (next < now) throw fail(400, 'That time has passed. Pick a later one.');
  Object.assign(q, { every: +every, next: new Date(next).toISOString() });
});
/** This turn is over: on to the next one. */
export const nextUp = now => editQueue(q => { q.next = new Date(nextTurn(q, now)).toISOString(); });
