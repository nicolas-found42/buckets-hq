// Snapshots in, "what should we make more of" out. A number Instagram didn't give stays missing. It is never counted as zero.
const DAY = 864e5, FIELDS = ['views', 'reach', 'likes', 'comments', 'saves', 'shares', 'follows', 'profileVisits', 'avgWatchMs', 'skipRate'];
export const ENOUGH = 5; // posts at the same age before two formats can be compared
const has = v => v !== undefined && v !== null && v !== '' && Number.isFinite(+v), code = url => String(url || '').match(/\/(?:p|reel|tv)\/([\w-]+)/)?.[1];
const merge = rows => rows.reduce((m, r) => ({ ...m, ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined && v !== null && v !== '')) }), {});
const sum = a => a.length ? a.reduce((n, v) => n + +v, 0) : null, mean = a => a.length ? sum(a) / a.length : null;
/** Likes, comments, saves and shares together. Missing when any of them is. */
export const actions = r => ['likes', 'comments', 'saves', 'shares'].every(k => has(r[k])) ? +r.likes + +r.comments + +r.saves + +r.shares : null;
/** All rows of one post in a list, oldest first. A row can know the post by our ID, Instagram's ID or the link. */
export function byPost(rows, posts) {
  const known = new Map(posts.flatMap(x => [[x.mediaId, x.id], [code(x.permalink), x.id]]).filter(([k]) => k)), m = new Map();
  for (const r of rows) { const k = r.postId || known.get(r.mediaId) || known.get(code(r.permalink)) || r.mediaId || r.permalink; if (!k) continue; m.has(k) ? m.get(k).push(r) : m.set(k, [r]); }
  for (const list of m.values()) list.sort((a, b) => a.at.localeCompare(b.at)); return m;
}
// Per 1,000 people reached, from the posts where Instagram gave both numbers.
const perK = (g, k) => { const both = g.filter(x => has(x[k]) && +x.reach > 0); return both.length ? sum(both.map(x => x[k])) / sum(both.map(x => x.reach)) * 1000 : null; };
export function summarise(rows, posts, now = Date.now()) {
  const known = new Map(posts.map(x => [x.id, x]));
  const all = [...byPost(rows, posts)].map(([id, list]) => {
    const post = known.get(id), r = merge(list), up = Date.parse(r.publishedAt || post?.postedAt || ''), age = Number.isNaN(up) ? null : (now - up) / DAY;
    const week = Number.isNaN(up) ? [] : list.filter(x => { const d = (Date.parse(x.at) - up) / DAY; return d >= 7 && d < 9; }); // the first look after seven full days
    const total = actions(r); return { ...r, postId: post ? id : r.postId || null, title: post?.title || r.title || r.permalink, pillar: post?.pillar || 'other', format: post?.format || 'Not made here', date: post?.date || (r.publishedAt || r.at).slice(0, 10), age, rate: +r.reach > 0 && total != null ? total / r.reach : null, week: week[0] ? merge([week[0]]) : null };
  });
  const groups = new Map(); for (const r of all) groups.set(r.format, [...(groups.get(r.format) || []), r]);
  const formats = [...groups].map(([format, g]) => {
    const w = g.map(x => x.week).filter(Boolean), views = w.filter(x => has(x.views)).map(x => +x.views), full = w.filter(x => +x.reach > 0 && actions(x) != null);
    return { format, posts: g.length, measured: w.length, enough: views.length >= ENOUGH, avgViews: views.length ? Math.round(mean(views)) : null, sendsPerK: perK(w, 'shares'), savesPerK: perK(w, 'saves'), followsPerK: perK(w, 'follows'), rate: full.length ? sum(full.map(actions)) / sum(full.map(x => x.reach)) : null };
  }).sort((a, b) => b.enough - a.enough || (a.enough ? b.avgViews - a.avgViews : b.measured - a.measured || a.format.localeCompare(b.format)));
  const segments = [];
  for (const field of ['genre','mechanism','look']) {
    const buckets = new Map();
    for (const r of all) {
      const post = known.get(r.postId);
      const label = field === 'look' ? post?.look : post?.production?.commission?.[field];
      if (!label || !r.week) continue;
      if (!buckets.has(label)) buckets.set(label,[]);
      buckets.get(label).push(r.week);
    }
    for (const [label,group] of buckets) {
      const metrics = Object.fromEntries(['shares','saves','comments','follows'].map(k => [k,
        group.filter(r => has(r[k]) && +r.reach > 0).length >= ENOUGH ? perK(group,k) : null]));
      segments.push({field,label,n:group.length,metrics});
    }
  }
  return { segments, posts: all.sort((a, b) => b.date.localeCompare(a.date)), formats, enough: ENOUGH, totals: { posts: all.length, ...Object.fromEntries(FIELDS.slice(0, 8).map(k => [k, sum(all.filter(x => has(x[k])).map(x => x[k]))])) } };
}

// Only comparable in-house formats can inform editorial choices. Keep account and post identifiers local.
export function formatGuidance(rows, posts) {
  return summarise(rows, posts).formats
    .filter(f => f.enough && f.format !== 'Not made here')
    .slice(0, 5);
}
