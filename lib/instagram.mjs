// Pulls post stats, account stats and comments from Instagram's official API into data/hq.sqlite.
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { postDir, editPost, p, writeAtomic, listPosts, config } from './store.mjs';
import { appendAnalyticsAccount, appendAnalyticsPost, appendAnalyticsReach, getCommentIds, getKv, insertComment, setKv } from './db.mjs';
import { local } from '../studio/when.mjs';
const ENV = p('.env');
// Apps made since October 30, 2026 use Unified login: a system user token (EAA…) on graph.facebook.com that can be set to never expire.
// Older apps have an Instagram token (IG…) on graph.instagram.com that lasts 60 days.
const isOld = tok => tok.startsWith('IG');
const base = tok => process.env.IG_API_BASE || (isOld(tok) ? 'https://graph.instagram.com' : 'https://graph.facebook.com');
export const V = 'v27.0';

export async function setting(name) {
  if (process.env[name]) return process.env[name];
  try { return (await readFile(ENV, 'utf8')).match(new RegExp(`^${name}=(.+)$`, 'm'))?.[1].trim() || null; } catch { return null; }
}
export const token = () => setting('IG_TOKEN');
export async function call(path, params, tok, method = 'GET') {
  const q = new URLSearchParams({ ...params, access_token: tok }), url = `${base(tok)}/${path}`;
  const r = await (method === 'GET' ? fetch(`${url}?${q}`, { signal: AbortSignal.timeout(20000) }) : fetch(url, { method, body: q, signal: AbortSignal.timeout(60000) }));
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw Object.assign(new Error(d.error?.error_user_msg || d.error?.message || `Instagram answered ${r.status}`), { meta: d.error?.code, sub: d.error?.error_subcode, http: r.status, transient: d.error?.is_transient });
  return d;
}
// A Unified login token belongs to a system user, so find the Instagram account it was given.
async function accountId(tok) {
  if (isOld(tok)) return 'me';
  const set = await setting('IG_ACCOUNT_ID');
  if (set) return set;
  const { data = [] } = await call(`${V}/me/assigned_instagram_accounts`, { fields: 'id,username' }, tok), { handle } = await config();
  const hit = data.find(a => a.username?.toLowerCase() === handle.toLowerCase());
  if (hit) return hit.id;
  throw new Error(data.length ? `This token is for @${data.map(a => a.username).join(', @')}, not @${handle}. Generate one for @${handle}.` : 'Meta lists no Instagram account for this token. Add a line IG_ACCOUNT_ID=<the account ID shown next to the account in the Meta app> to .env.');
}
const checked = new Set(); // accounts whose name was looked up since the app started
/** The token and account to use. Makes sure once that it really is our page, because a wrong ID in .env would post somewhere else. */
export async function session() {
  const tok = await token(); if (!tok) throw new Error('No Instagram token yet. Follow "Connect Instagram" in README.md.');
  const account = await accountId(tok), key = `${account} ${tok}`;
  if (!checked.has(key)) { const { handle } = await config(), { username } = await call(`${V}/${account}`, { fields: 'username' }, tok); if (username?.toLowerCase() !== handle.toLowerCase()) throw new Error(`This Instagram login is for @${username}, not @${handle}. Check IG_TOKEN and IG_ACCOUNT_ID in .env.`); checked.add(key); }
  return { tok, account };
}
const code = url => String(url || '').match(/\/(?:p|reel|tv)\/([\w-]+)/)?.[1];
const FEED = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions', 'follows', 'profile_visits'];
const CORE = FEED.slice(0, 7); // every kind of post has these
const REEL = ['views', 'reach', 'likes', 'comments', 'saved', 'shares', 'total_interactions', 'ig_reels_avg_watch_time', 'reels_skip_rate'];

const MEDIA = 'id,caption,media_type,media_product_type,permalink,timestamp,media_url,thumbnail_url,children{media_type,media_url,thumbnail_url}';
export async function listMedia(tok, id, max) {
  const media = []; let after;
  do {
    const d = await call(`${V}/${id}/media`, { fields: MEDIA, limit: String(Math.min(50, max)), ...(after && { after }) }, tok);
    media.push(...d.data); after = d.paging?.next && d.paging.cursors?.after;
  } while (after && media.length < max);
  return media;
}

/* ---------- noticing what has been posted ---------- */
export const markPosted = (id, m, { by, hostedKey } = {}) => editPost(id, async post => {
  if (post.hosted?.key !== hostedKey) return false;
  delete post.hosted;
  if (post.shelf && !post.attempt) return false;
  by = post.attempt?.by || by; for (const k of ['attempt', 'publishAt', 'approved', 'tries', 'retryAt', 'lastError', 'missedTurns', 'missed']) delete post[k];
  Object.assign(post, local(Date.parse(m.timestamp || '') || Date.now(), (await config()).timezone)); // it belongs to the day it went up
  Object.assign(post, { status: 'posted', postedAt: new Date(m.timestamp || Date.now()).toISOString(), mediaId: m.id, foundBy: by, ...(m.permalink && { permalink: m.permalink }) });
});
const words = s => new Set(String(s || '').toLowerCase().replace(/#[\p{L}\p{N}_]+/gu, '').match(/[\p{L}\p{N}]+/gu) || []);
const alike = (a, b) => { const x = words(a), y = words(b); if (x.size < 3 || y.size < 3) return 0; let n = 0; for (const w of x) if (y.has(w)) n++; return 2 * n / (x.size + y.size); };
// A picture shrunk to 16 by 16 grey dots. Instagram recompresses covers, but the dots stay close.
const dots = input => new Promise(ok => { const c = spawn('ffmpeg', ['-v', 'error', '-i', Buffer.isBuffer(input) ? 'pipe:0' : input, '-frames:v', '1', '-vf', 'scale=16:16:flags=area,format=gray', '-f', 'rawvideo', 'pipe:1']), out = []; c.stdout.on('data', d => out.push(d)); c.on('error', () => ok(null)); c.on('close', () => { const b = Buffer.concat(out); ok(b.length === 256 ? b : null); }); c.stdin.on('error', () => { }); c.stdin.end(Buffer.isBuffer(input) ? input : undefined); });
const apart = (a, b) => a.reduce((n, v, i) => n + Math.abs(v - b[i]), 0) / a.length;
const best = (list, enough, gap) => { list.sort((a, b) => b.score - a.score); const [a, b] = list; return a && a.score >= enough && (!b || a.score - b.score >= gap) ? a.x : null; };
/** Matches new Instagram posts to our drafts by caption, then by cover. When two drafts fit equally well it leaves both alone. */
export async function matchPosted(media) {
  const posts = await listPosts(), known = new Set(posts.flatMap(x => [x.mediaId, code(x.permalink)]).filter(Boolean)), found = [];
  // A post can be known by its ID while its link never arrived. Fill that in.
  for (const x of posts.filter(x => x.mediaId && !x.permalink)) { const m = media.find(m => m.id === x.mediaId); if (m?.permalink) await editPost(x.id, post => { post.permalink = m.permalink; }); }
  const open = posts.filter(x => !x.shelf && !x.permalink && !x.mediaId && x.export?.files?.length);
  for (const m of media.filter(m => !known.has(m.id) && !known.has(code(m.permalink)))) {
    const could = open.filter(x => !found.some(f => f.id === x.id) && Date.parse(x.createdAt || 0) <= Date.parse(m.timestamp)); let hit = null, by = 'caption';
    for (const pool of [could.filter(x => x.status !== 'skipped'), could.filter(x => x.status === 'skipped')]) if (!hit) hit = best(pool.map(x => ({ x, score: alike(m.caption, x.caption) })), .75, .15);
    if (!hit && could.length) {
      const first = m.children?.data?.[0] || m, src = first.media_type === 'VIDEO' ? first.thumbnail_url : first.media_url, pic = src && await fetch(src, { signal: AbortSignal.timeout(20000) }).then(async r => r.ok ? Buffer.from(await r.arrayBuffer()) : null).catch(() => null), a = pic && await dots(pic); by = 'cover';
      if (a) { const all = []; for (const x of could) { const f = x.export.files[0], file = path.join(postDir(x.id), 'export', f.poster || f.file), b = existsSync(file) && await dots(file); if (b) all.push({ x, score: -apart(a, b) }); } hit = best(all.filter(q => q.x.status !== 'skipped'), -5, 3) || best(all, -5, 3); }
    }
    if (hit) {
      if (hit.hosted) {
        const { observed } = await import('./hosted.mjs');
        const { captionText } = await import('./render.mjs');
        const normalized = text => String(text || '').normalize('NFC').trim().replace(/\s+/gu, ' ');
        if (normalized(m.caption) !== normalized(captionText(hit)) ||
            Date.parse(m.timestamp) < Date.parse(hit.approved.at) - 1000) continue;
        await observed(hit.id, hit.hosted.key, { id: m.id, permalink: m.permalink, timestamp: m.timestamp });
      } else await markPosted(hit.id, m, { by });
      found.push({ id: hit.id, title: hit.title, permalink: m.permalink, by });
    }
  }
  return found;
}
/** Quick look at the newest posts. No stats. */
export async function detect() { const { tok, account } = await session(); return matchPosted(await listMedia(tok, account, 25)); }

const reelWords = media => media.some(m => m.media_product_type === 'REELS') ? 'follows, profile visits or watch time' : 'follows and profile visits';
/** How many people reached in the last seven days follow the page, and how many don't. Instagram only gives this for the whole account. Asked once a day. */
async function reachSplit(tok, id, at, state, posts) {
  if (!posts || Date.now() - Date.parse(state.reachAt || 0) < 20 * 36e5) return;
  const until = Math.floor(Date.now() / 1000), since = until - 7 * 86400;
  const d = await call(`${V}/${id}/insights`, { metric: 'reach', period: 'day', metric_type: 'total_value', breakdown: 'follow_type', since: String(since), until: String(until) }, tok);
  const total = d.data?.[0]?.total_value, parts = Object.fromEntries((total?.breakdowns?.[0]?.results || []).map(r => [r.dimension_values?.[0], r.value]));
  state.reachAt = at; if (total?.value === undefined) return;
  appendAnalyticsReach({ at, days: 7, reach: total.value, followers: parts.FOLLOWER, others: parts.NON_FOLLOWER });
}

export async function sync() {
  let tok = await token();
  if (!tok) throw new Error('No Instagram token yet. Follow "Connect Instagram" in README.md.');
  const at = new Date().toISOString(), warnings = [], state = getKv('analytics_sync', {});
  // Old-style tokens last 60 days. Renew weekly so it never lapses.
  if (isOld(tok) && !process.env.IG_TOKEN && Date.now() - Date.parse(state.renewedAt || 0) > 7 * 864e5) try {
    const r = await call('refresh_access_token', { grant_type: 'ig_refresh_token' }, tok);
    tok = r.access_token; state.renewedAt = at;
    await writeAtomic(ENV, (await readFile(ENV, 'utf8')).replace(/^IG_TOKEN=.*$/m, () => `IG_TOKEN=${tok}`));
  } catch (e) { warnings.push(`Token not renewed: ${e.message}`); }
  const { account: id } = await session();
  const me = await call(`${V}/${id}`, { fields: 'username,followers_count,follows_count,media_count' }, tok);
  appendAnalyticsAccount({ at, source: 'instagram', followers: me.followers_count, following: me.follows_count, posts: me.media_count });
  const media = await listMedia(tok, id, 200), found = await matchPosted(media);
  const mine = new Map((await listPosts()).flatMap(x => [[x.mediaId, x.id], [code(x.permalink), x.id]]).filter(([k]) => k)); let partial = 0;
  const seen = getCommentIds();
  for (const m of media) {
    const reel = m.media_product_type === 'REELS', row = { at, source: 'instagram', mediaId: m.id, postId: mine.get(m.id) || mine.get(code(m.permalink)) || null, permalink: m.permalink, title: (m.caption || '').split('\n')[0].slice(0, 90), kind: reel ? 'reel' : m.media_type.toLowerCase(), publishedAt: m.timestamp };
    try {
      // One metric a post doesn't support fails the whole request, so fall back to the common ones.
      const stats = list => call(`${V}/${m.id}/insights`, { metric: list.join(',') }, tok);
      const d = await stats(reel ? REEL : FEED).catch(async e => { const d = await stats(CORE); partial++; return d; });
      const v = Object.fromEntries(d.data.map(x => [x.name, x.values?.[0]?.value ?? x.total_value?.value]));
      Object.assign(row, { views: v.views, reach: v.reach, likes: v.likes, comments: v.comments, saves: v.saved, shares: v.shares, follows: v.follows, profileVisits: v.profile_visits, avgWatchMs: v.ig_reels_avg_watch_time, skipRate: v.reels_skip_rate });
      appendAnalyticsPost(row);
    } catch (e) { warnings.push(`Stats for ${m.permalink}: ${e.message}`); }
    try {
      for (const c of (await call(`${V}/${m.id}/comments`, { fields: 'id,text,username,timestamp,like_count', limit: '50' }, tok)).data || []) if (!seen.has(c.id)) { seen.add(c.id); insertComment({ ...c, postId: row.postId, permalink: m.permalink }); }
    } catch (e) { if (!warnings.some(w => w.startsWith('Comments'))) warnings.push(`Comments not available: ${e.message}`); }
  }
  if (partial) warnings.push(`Instagram left out ${reelWords(media)} for ${partial} post${partial > 1 ? 's' : ''}.`);
  await reachSplit(tok, id, at, state, media.length).catch(e => warnings.push(`Reach by followers not available: ${e.message}`));
  setKv('analytics_sync', { ...state, lastSync: at, username: me.username, warnings });
  return { username: me.username, followers: me.followers_count, posts: media.length, found, warnings };
}
