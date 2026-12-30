import test from 'node:test';
import assert from 'node:assert/strict';
import { draft, exportOf, ig, render, reset, store } from './helper.mjs';
const { approve, tick, LATE } = await import('../lib/schedule.mjs'), { moment, local, suggest, slots, datedWords } = await import('../studio/when.mjs'), { readPost, updatePost, editPost } = store;
const TZ = 'America/New_York', HOUR = 36e5, at = h => local(Date.now() + h * HOUR, TZ), ok = async (x, h) => approve({ id: x.id, version: render.versionOf(x), ...at(h) }), due = async id => Date.parse((await readPost(id)).publishAt), send = undefined;
test.beforeEach(reset);

test('goes out at its time, once, and never before', async () => {
  const x = await draft(); await ok(x, 2); const t = await due(x.id);
  await tick(send, t - 1000); assert.equal(ig.published.length, 0);
  assert.deepEqual((await tick(send, t + 1000)).sent, [x.id]); await tick(send, t + 31000); assert.equal(ig.published.length, 1);
  const done = await readPost(x.id); assert.equal(done.status, 'posted'); assert.equal(done.foundBy, 'schedule'); assert.equal(done.publishAt, undefined);
});
test('any change after approval takes it off the schedule', async () => {
  for (const change of [id => updatePost(id, { caption: 'New' }), id => exportOf(id).then(() => editPost(id, p => { p.slides[0].headline = 'x'; })), id => updatePost(id, { status: 'skipped' })]) {
    const x = await draft(); await ok(x, 2); const t = await due(x.id); await change(x.id); await tick(send, t + 1000); assert.notEqual((await readPost(x.id)).status, 'approved');
  }
  // Even when the file is edited by hand, without going through the dashboard.
  const x = await draft(); await ok(x, 2); const t = await due(x.id); await editPost(x.id, p => { p.caption = 'By hand'; }); await tick(send, t + 1000); assert.match((await readPost(x.id)).missed.why, /changed after you approved/);
  assert.equal(ig.published.length, 0);
});
test('a post missed by hours comes back as a draft with the reason, a slightly late one still goes', async () => {
  const x = await draft(); await ok(x, 2); await tick(send, await due(x.id) + LATE + 1000); const back = await readPost(x.id); assert.equal(back.status, 'draft'); assert.match(back.missed.why, /wasn't running/); assert.equal(ig.published.length, 0);
  const y = await draft(); await ok(y, 2); await tick(send, await due(y.id) + HOUR); assert.equal((await readPost(y.id)).status, 'posted');
});
test('three failures give up, and two posts that are due together are spread out', async () => {
  const x = await draft(); await ok(x, 2); const t = await due(x.id), fails = () => Promise.reject(new Error('no connection')); let calls = 0; const count = () => { calls++; return fails(); };
  for (const m of [0, 1, 6, 12, 18]) await tick(count, t + m * 6e4 + 1); assert.equal(calls, 3); assert.match((await readPost(x.id)).missed.why, /no connection/);
  const [a, b] = [await draft(), await draft()]; await ok(a, 1); await ok(b, 2); await tick(send, await due(b.id) + 1); assert.equal(ig.published.length, 1);
  const woke = await due(b.id) + 1; await editPost(a.id, p => { p.postedAt = new Date(woke).toISOString(); }); await tick(send, woke + 19 * 6e4); assert.equal(ig.published.length, 1); await tick(send, woke + 21 * 6e4); assert.equal(ig.published.length, 2);
});
test('approving needs the same version, a time ahead and a free slot', async () => {
  const x = await draft(), y = await draft(); await assert.rejects(approve({ id: x.id, version: 'old', ...at(2) }), /changed since/); await assert.rejects(ok(x, -1), /has passed/);
  await ok(x, 5); await assert.rejects(ok(y, 5), /within 20 minutes/); await editPost(y.id, p => { p.caption = ''; }); await assert.rejects(ok(await readPost(y.id), 9), /Caption is empty/);
});
test('clock changes, free slots and words that go out of date', () => {
  assert.equal(new Date(moment('2026-12-22', '19:00', TZ)).toISOString(), '2026-12-23T00:00:00.000Z'); assert.equal(new Date(moment('2027-03-14', '11:30', TZ)).toISOString(), '2027-03-14T15:30:00.000Z'); assert.equal(new Date(moment('2026-11-01', '11:30', TZ)).toISOString(), '2026-11-01T16:30:00.000Z');
  const config = { timezone: TZ, postTimes: ['11:30', '15:30'] }, now = moment('2026-12-22', '12:00', TZ), taken = { id: 'a', status: 'approved', publishAt: new Date(moment('2026-12-22', '15:30', TZ)).toISOString() };
  assert.deepEqual(suggest({ id: 'b', date: '2026-12-22', time: '11:30' }, [taken], config, now), { date: '2026-12-23', time: '11:30' }); assert.equal(slots([taken], config, now, 1)[0].post, taken);
  const x = { id: '2026-12-22_x', caption: 'He plays tomorrow night.', slides: [{ type: 'news', body: 'Last night in Philly', wanted: 'tonight' }] };
  assert.deepEqual(datedWords(x, '2026-12-22'), []); assert.deepEqual(datedWords(x, '2026-12-23').map(h => h.word), ['last night', 'tomorrow night']);
});
