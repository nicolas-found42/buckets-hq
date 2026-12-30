import test from 'node:test';
import assert from 'node:assert/strict';
import { draft, exportOf, ig, render, reset, store } from './helper.mjs';
const { approve, tick } = await import('../lib/schedule.mjs'), { editQueue, enqueue, leave, pause, queue, reorder } = await import('../lib/queue.mjs'), { upcoming, moment, local } = await import('../studio/when.mjs'), { parseMonth } = await import('../lib/history.mjs'), { editPost, listPosts, readPost, updatePost } = store;
const HOUR = 36e5, MIN = 6e4, send = undefined, T = Math.ceil(Date.now() / HOUR) * HOUR + HOUR, add = async (x, o) => enqueue({ id: x.id, version: render.versionOf(x), ...o }), state = async x => (await readPost(x.id)).status, line = async () => upcoming(await listPosts(), await queue(), T - 1).map(x => x.post.id);
test.beforeEach(async () => { await reset(); for (const x of await listPosts()) if (x.postedAt) await editPost(x.id, p => { delete p.postedAt; delete p.foundBy; }); await editQueue(q => { Object.assign(q, { paused: false, every: 2, next: new Date(T).toISOString(), order: [] }); }); });
// Instagram's clock is the real one, so say when a post went up in the test's time.
const went = (x, at) => editPost(x.id, p => { p.postedAt = new Date(at).toISOString(); });

test('one post each turn, in order, never early and never twice', async () => {
  const [a, b, c] = [await draft(), await draft(), await draft()]; await add(a); await add(b); await add(c, { first: true });
  assert.deepEqual(await line(), [c.id, a.id, b.id]); await tick(send, T - 1000); assert.equal(ig.published.length, 0);
  assert.deepEqual((await tick(send, T + 1000)).sent, [c.id]); await went(c, T + 1000); await tick(send, T + 31000); await tick(send, T + HOUR); assert.equal(ig.published.length, 1);
  assert.equal((await readPost(c.id)).foundBy, 'queue'); assert.equal((await queue()).next, new Date(T + 2 * HOUR).toISOString());
  assert.deepEqual((await tick(send, T + 2 * HOUR + 1000)).sent, [a.id]);
});
test('stopping right after sending does not use the next post for the same turn', async () => {
  const [a, b] = [await draft(), await draft()]; await add(a); await add(b); await tick(send, T + 1000); await went(a, T + 1000);
  await editQueue(q => { q.next = new Date(T).toISOString(); }); await tick(send, T + 25 * MIN); assert.equal(await state(b), 'queued'); assert.equal(ig.published.length, 1);
});
test('paused: nothing goes, the order stays, and missed turns do not pile up', async () => {
  const [a, b] = [await draft(), await draft()]; await add(a); await add(b); await pause(true); await tick(send, T + 1000); assert.equal(ig.published.length, 0);
  await pause(false, T + 7 * HOUR); assert.equal((await queue()).next, new Date(T + 8 * HOUR).toISOString()); await tick(send, T + 7 * HOUR + 1000); assert.equal(ig.published.length, 0);
  assert.deepEqual((await tick(send, T + 8 * HOUR + 1000)).sent, [a.id]); assert.equal(await state(b), 'queued');
});
test('after a long sleep only the next turn is used', async () => {
  const a = await draft(); await add(a); await tick(send, T + 5 * HOUR + 50 * MIN); assert.equal(ig.published.length, 0); await tick(send, T + 6 * HOUR + 1000); assert.equal(await state(a), 'posted');
});
test('an edited post comes out and the next one takes its turn', async () => {
  const [a, b, c] = [await draft(), await draft(), await draft()]; for (const x of [a, b, c]) await add(x);
  await updatePost(a.id, { caption: 'Other words here now' }); assert.equal(await state(a), 'draft'); await editPost(b.id, p => { p.caption = 'By hand'; }); // the file itself
  assert.deepEqual((await tick(send, T + 1000)).sent, [c.id]); assert.match((await readPost(b.id)).missed.why, /changed after/);
});
test('publishing by hand leaves the queue alone', async () => {
  const [a, b] = [await draft(), await draft()]; await add(a); const { publishPost } = await import('../lib/publish.mjs'); await publishPost(b.id); await went(b, T - MIN);
  assert.deepEqual((await tick(send, T + 1000)).sent, [a.id]);
});
test('no internet keeps posts in line; an unclear answer uses the turn', async () => {
  const [a, b] = [await draft(), await draft()]; await add(a); await add(b); let n = 0; const down = () => { n++; return Promise.reject(new Error('no connection')); };
  for (const m of [0, 6, 12, 18]) await tick(down, T + m * MIN + 1000); assert.equal(n, 3); assert.equal(await state(a), 'queued'); assert.equal((await queue()).next, new Date(T + 2 * HOUR).toISOString());
  ig.onPublish = () => ({ code: 500, body: { error: { message: 'later', code: 2 } } }); await tick(send, T + 2 * HOUR + 1000); assert.ok((await readPost(a.id)).attempt); ig.onPublish = null;
  await tick(send, T + 2 * HOUR + 40 * 1000); assert.equal(ig.published.length, 1); assert.equal(await state(b), 'queued');
});
test('a post with its own time keeps it and the queue waits its distance', async () => {
  const [a, b] = [await draft(), await draft()], at = local(T - 10 * MIN, 'America/New_York'); await approve({ id: a.id, version: render.versionOf(a), ...at }); await add(b);
  assert.deepEqual((await tick(send, T - 10 * MIN + 1000)).sent, [a.id]); await went(a, T - 10 * MIN); await tick(send, T + 1000); assert.equal(await state(b), 'queued'); await tick(send, T + 11 * MIN); assert.equal(await state(b), 'posted');
});
test('moving, leaving, refusing, and the first start', async () => {
  const [a, b] = [await draft(), await draft()]; await add(a); await add(b); await reorder({ id: b.id, to: 'up' }); assert.deepEqual(await line(), [b.id, a.id]); await leave(b.id); assert.equal(await state(b), 'draft'); await assert.rejects(reorder({ id: b.id, to: 'up' }), /no longer/);
  await assert.rejects(enqueue({ id: b.id, version: 'old' }), /changed since/); await editPost(b.id, p => { p.caption = ''; }); await assert.rejects(add(await readPost(b.id)), /Caption is empty/);
  await editQueue(q => { q.next = null; }); await pause(false, T + 10 * MIN); assert.equal((await queue()).next, new Date(T + HOUR).toISOString()); // the first start is on the hour
});
test('reads a month of history', () => {
  const html = '<p>Key dates</p><p><strong>Dec. 22, 1956\n</strong></p><p>Bill Russell made his debut &#8212; a win over St. Louis.</p><p><span>Dec. 23, 1978</span></p><p>First part of the story.</p><p>Second part.</p><p><strong>More</strong></p><p>Something else entirely.</p>';
  assert.deepEqual(parseMonth(html, 12), [{ day: '12-22', year: 1956, text: 'Bill Russell made his debut — a win over St. Louis.' }, { day: '12-23', year: 1978, text: 'First part of the story. Second part.' }]);
});
