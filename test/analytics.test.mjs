import test from 'node:test';
import assert from 'node:assert/strict';
import { formatGuidance, summarise } from '../lib/analytics.mjs';
const up = '2026-12-01T12:00:00.000Z', after = d => new Date(Date.parse(up) + d * 864e5).toISOString(), row = (mediaId, d, v) => ({ at: after(d), mediaId, publishedAt: up, ...v });
test('compares posts at seven days, joins by Instagram ID, and keeps missing numbers missing', () => {
  const posts = [{ id: 'a', mediaId: 'm1', format: 'X', title: 'A', date: '2026-12-01' }, { id: 'b', permalink: 'https://www.instagram.com/p/zz/', format: 'X', title: 'B', date: '2026-12-01' }];
  const rows = [row('m1', 1, { views: 10, reach: 10 }), row('m1', 7.2, { views: 100, reach: 50, shares: 5, likes: 1, comments: 0, saves: 1 }), row('m1', 20, { views: 900, reach: 700, shares: 7 }), { ...row('m2', 7.5, { reach: 50, likes: 3 }), permalink: 'https://www.instagram.com/p/zz/' }];
  const { formats: [x], posts: list, totals } = summarise(rows, posts, Date.parse(after(21)));
  assert.equal(list.length, 2); assert.ok(list.every(p => p.format === 'X')); assert.equal(x.measured, 2); assert.equal(x.avgViews, 100); assert.equal(x.sendsPerK, 100); assert.equal(x.enough, false); assert.equal(x.followsPerK, null);
  assert.equal(totals.views, 900); assert.equal(totals.follows, null); assert.equal(list.find(p => p.postId === 'b').rate, null);
});

test('editorial guidance requires five comparable in-house posts, omitting identifiers and unattributed formats', () => {
  const posts = Array.from({ length: 5 }, (_, i) => ({ id: 'private-' + i, mediaId: 'm' + i, format: 'The 411' }));
  const rows = posts.map(p => row(p.mediaId, 7, { views: 100 }));
  const unknown = posts.map(p => row('other-' + p.mediaId, 7, { views: 1000 }));
  assert.deepEqual(formatGuidance([...unknown, ...rows.slice(0, 4), row('m4', 1, { views: 500 })], posts), []);
  const formats = formatGuidance([...unknown, ...rows], posts);
  assert.deepEqual(formats.map(f => [f.format, f.avgViews]), [['The 411', 100]]);
  assert.doesNotMatch(JSON.stringify(formats), /private|mediaId/);
});
