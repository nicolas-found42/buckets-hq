// Clip search on ESPN and YouTube, and saving one part of a clip into footage/clips.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { p, slugify } from './store.mjs';
import { listAssets, describeAsset } from './assets.mjs';
import { keywords, matches } from './photos.mjs';

const run = promisify(execFile), UA = { 'user-agent': 'Mozilla/5.0 (compatible; clip-search/1.0)' }, MAX = 60; // Instagram's limit for one video in a carousel
// Opening the dashboard by double-click gives it a shorter list of places to look for programs.
const YTDLP = [path.join(homedir(), '.local/bin/yt-dlp'), '/opt/homebrew/bin/yt-dlp', '/usr/local/bin/yt-dlp'].find(existsSync) || 'yt-dlp';
export const ytdlp = async (args, timeout) => {
  try { return (await run(YTDLP, ['--ignore-config', '--no-update', '--no-warnings', ...args], { timeout, maxBuffer: 3e7 })).stdout; }
  catch (e) {
    if (e.code === 'ENOENT') throw new Error('yt-dlp is not installed. In Terminal, run: brew install yt-dlp');
    if (e.killed) throw new Error('YouTube took too long. Try again.');
    const why = /ERROR: (?:\[[^\]]+\] )?(?:[\w-]{11}: )?(.*)/.exec(e.stderr || '')?.[1] || '';
    if (/HTTP Error 429|429 Too Many Requests/i.test(e.stderr || '')) throw Object.assign(new Error('YouTube is rate limiting requests. Try again later.'), { code: 429 });
    if (/not a bot/i.test(why)) throw new Error('YouTube is turning this computer away for a while. Wait a few minutes, then try again.');
    throw new Error(/private|unavailable|removed|age|sign in|members/i.test(why) ? `YouTube says: ${why.slice(0, 140)}` : 'YouTube refused. If this keeps happening, update yt-dlp in Terminal with: yt-dlp -U');
  }
};
const getJson = async url => { const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(12000) }); if (!r.ok) throw new Error('no answer'); return r.json(); };

async function espnPage(q) {
  const d = await getJson(`https://site.web.api.espn.com/apis/search/v2?${new URLSearchParams({ region: 'us', lang: 'en', query: q, limit: '40', page: '1', type: 'clips' })}`);
  return (d.results || []).filter(r => r.type === 'clips').flatMap(r => r.contents || []).filter(c => /^\d+$/.test(c.id)).map(c => ({
    id: `espn:${c.id}`, from: 'ESPN', name: c.displayName || '', about: c.subtitle || '', by: 'ESPN', seconds: Math.round((c.duration || 0) / 1000), date: (c.date || '').slice(0, 10), views: null, page: `https://www.espn.com/video/clip/_/id/${c.id}`, thumb: c.image?.default || '' }));
}
// ESPN needs every word to match, so also ask with the player's name alone.
async function fromEspn(q, k) {
  const short = k.main.slice(0, 2).join(' '), lists = await Promise.all([espnPage(q), short === k.all.join(' ') ? [] : espnPage(short)]);
  return [...new Map(lists.flat().map(x => [x.id, x])).values()];
}
const youtube = short => async q => {
  const what = short ? ['--playlist-end', '20', '--', `https://www.youtube.com/results?${new URLSearchParams({ search_query: q, sp: 'EgIQCQ==' })}`] : ['--', `ytsearch30:${q}`]; // "sp" asks for Shorts only
  return (JSON.parse(await ytdlp(['--flat-playlist', '-J', ...what], 25000)).entries || [])
    .filter(e => /^[\w-]{11}$/.test(e?.id || '') && !/is_live|is_upcoming/.test(e.live_status || '')).map(e => ({
      id: `yt:${e.id}`, from: short ? 'Shorts' : 'YouTube', name: e.title || '', about: '', by: e.channel || e.uploader || 'YouTube', seconds: Math.round(e.duration || 0), date: '', views: e.view_count ?? null, page: short ? `https://www.youtube.com/shorts/${e.id}` : `https://www.youtube.com/watch?v=${e.id}`, thumb: `https://i.ytimg.com/vi/${e.id}/hqdefault.jpg` }));
};
const SOURCES = { ESPN: fromEspn, YouTube: youtube(false), Shorts: youtube(true) };
const OFFICIAL = /^(ESPN|NBA|NBA TV|NBA on (TNT|ESPN|NBC|Prime)|SportsCenter|House of Highlights|Bleacher Report)$/i;

// Best match first. Then short clips and the channels that own the footage, because they have the cleanest picture.
export function rankClips(list, k) {
  const seen = new Set(), n = {};
  return list.map(x => {
    const has = matches(`${x.name} ${x.about}`), i = n[x.from] = (n[x.from] ?? -1) + 1, part = a => a.filter(has).length / a.length;
    return { x, main: part(k.main), score: part(k.main) * 3 + part(k.all) * 2 + Math.max(0, 1 - i / 25) + (x.seconds && x.seconds <= 60 ? .7 : x.seconds <= 240 ? .3 : x.seconds > 900 ? -1 : 0) + (OFFICIAL.test(x.by) ? .6 : 0) };
  }).filter(r => r.main > 0).sort((a, b) => b.score - a.score).map(r => r.x).filter(x => !seen.has(x.id) && seen.add(x.id));
}
/** The clip a pasted link points to, or null when the text has no YouTube or ESPN link in it. */
export function linkedClip(text) {
  for (const raw of String(text || '').match(/(?:https?:\/\/)?(?:[\w-]+\.)*(?:youtube(?:-nocookie)?\.com|youtu\.be|espn\.com)\/[^\s"'<>()]+/gi) || []) {
    let u; try { u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`); } catch { continue; }
    if (/(^|\.)espn\.com$/i.test(u.hostname)) { const n = /\/id\/(\d{1,12})(?:\/|$)/.exec(u.pathname)?.[1] || u.searchParams.get('id'); if (/^\d{1,12}$/.test(n || '') && /video|watch/i.test(u.pathname)) return `espn:${n}`; continue; }
    const v = /(^|\.)youtu\.be$/i.test(u.hostname) ? u.pathname.slice(1, 12) : u.searchParams.get('v') || /^\/(?:shorts|embed|live|v)\/([\w-]{11})/.exec(u.pathname)?.[1]; if (/^[\w-]{11}$/.test(v || '')) return `yt:${v}`;
  }
  return null;
}
async function lookUp(id) {
  const { site, key } = parse(id);
  if (site === 'espn') { const c = await espnClip(key); return { id, from: 'ESPN', name: c.title || 'ESPN clip', about: '', by: 'ESPN', seconds: Math.round(c.seconds || 0), date: '', views: null, page: `https://www.espn.com/video/clip/_/id/${key}`, thumb: c.thumb || '' }; }
  // YouTube sometimes turns yt-dlp away. Its public card still has the name, which is enough to watch the video and pick a part.
  const page = `https://www.youtube.com/watch?v=${key}`, card = () => getJson(`https://www.youtube.com/oembed?${new URLSearchParams({ url: page, format: 'json' })}`).then(c => ({ title: c.title, channel: c.author_name }));
  const d = await ytdlp(['--no-playlist', '--skip-download', '--print', '%(.{title,channel,uploader,duration,view_count,upload_date})j', '--', page], 30000).then(JSON.parse).catch(e => card().catch(() => { throw e; }));
  return { id, from: 'YouTube', name: d.title || 'YouTube video', about: '', by: d.channel || d.uploader || 'YouTube', seconds: Math.round(d.duration || 0), date: String(d.upload_date || '').replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3'), views: d.view_count ?? null, page, thumb: `https://i.ytimg.com/vi/${key}/hqdefault.jpg` };
}
export async function searchClips(q) {
  const link = linkedClip(q); if (link) return { results: [await lookUp(link)], failed: [], linked: true };
  if (/^\s*https?:\/\//i.test(q)) throw new Error('Only YouTube and ESPN video links work here. For anything else, save the file and press Add files.');
  const k = keywords(q), failed = []; if (!k.all.length) throw new Error('Type a name or a few words.');
  const lists = await Promise.all(Object.entries(SOURCES).map(async ([name, f]) => { try { return await f(q, k); } catch (e) { failed.push(/yt-dlp/.test(e.message) ? `${name} (${e.message})` : name); return []; } }));
  return { results: rankClips(lists.flat(), k), failed };
}

const parse = id => { const m = /^(espn):(\d{1,12})$|^(yt):([\w-]{11})$/.exec(id || ''); if (!m) throw new Error('Unknown clip. Search again.'); return { site: m[1] || m[3], key: m[2] || m[4] }; };
const espnHost = u => { try { const x = new URL(u); return x.protocol === 'https:' && /(^|\.)(akamaized\.net|dssott\.com|espncdn\.com|espn\.com)$/.test(x.hostname) ? x.href : null; } catch { return null; } };
// A stream comes in several sizes. Take the biggest picture, then the highest bitrate.
async function biggest(list) {
  const r = await fetch(list, { headers: UA, signal: AbortSignal.timeout(12000) }).catch(() => null); if (!r?.ok) return null;
  const all = [...(await r.text()).matchAll(/^#EXT-X-STREAM-INF:(.*)\r?\n(?!#)(\S+)/gm)].map(([, info, u]) => ({ h: +(/RESOLUTION=\d+x(\d+)/.exec(info)?.[1] || 0), b: +(/(?:^|[:,])BANDWIDTH=(\d+)/.exec(info)?.[1] || 0), url: espnHost(new URL(u, list)) })).filter(x => x.url);
  return all.sort((a, b) => b.h - a.h || b.b - a.b)[0]?.url || null;
}
async function espnClip(key) {
  const v = (await getJson(`https://api-app.espn.com/v1/video/clips/${key}`).catch(() => { throw new Error('ESPN didn\'t answer. Try again.'); })).videos?.[0], s = v?.links?.source;
  if (!v) throw new Error('ESPN no longer has that clip.');
  return { title: v.headline, seconds: v.duration, thumb: v.thumbnail || v.posterImages?.default?.href, play: espnHost(s?.href), stream: espnHost(s?.HLS?.HD?.href) || espnHost(s?.HLS?.href) }; // the plain file is small, the stream goes up to 720p
}
/** The address of a small file the dashboard can play. YouTube plays in its own player. */
export async function clipPreview(id) { const { site, key } = parse(id); if (site !== 'espn') return {}; const { play } = await espnClip(key); if (!play) throw new Error('ESPN doesn\'t let this clip play here. Open it on ESPN.'); return { play }; }

export async function saveClip({ id, start = 0, end }) {
  const { site, key } = parse(id); start = Math.max(0, +start || 0); end = +end;
  if (!(end > start)) throw new Error('The end has to be after the start.');
  if (end - start > MAX) throw new Error(`Keep it to ${MAX} seconds. That's Instagram's limit for a video in a carousel.`);
  const tmp = p('footage', `.saving-${process.pid}-${Date.now()}`), out = path.join(tmp, 'clip.mp4'); await mkdir(tmp, { recursive: true });
  try {
    let title, credit, page;
    if (site === 'espn') {
      const c = await espnClip(key), best = c.stream && await biggest(c.stream) || c.play; if (!best) throw new Error('ESPN doesn\'t offer this clip as a file.');
      if (c.seconds && start >= c.seconds) throw new Error('The start is past the end of the clip.');
      await run('ffmpeg', ['-y', '-v', 'error', '-protocol_whitelist', 'https,tls,tcp,crypto', '-ss', String(start), '-t', String(end - start), '-i', best, '-c:v', 'libx264', '-preset', 'fast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', out], { timeout: 180000, maxBuffer: 1e7 }).catch(() => { throw new Error('ESPN\'s video could not be saved. Try another clip.'); });
      title = c.title; credit = 'ESPN'; page = `https://www.espn.com/video/clip/_/id/${key}`;
    } else {
      page = `https://www.youtube.com/watch?v=${key}`;
      const info = JSON.parse(await ytdlp(['--no-playlist', '-S', 'res:1080,vcodec:h264,acodec:aac', '--download-sections', `*${start}-${end}`, '--force-keyframes-at-cuts', '--merge-output-format', 'mp4', '--remux-video', 'mp4', '--no-simulate', '--print', '%(.{title,channel,duration})j', '-o', path.join(tmp, 'clip.%(ext)s'), '--', page], 240000));
      title = info.title; credit = `${info.channel || 'YouTube'} on YouTube`;
    }
    if (!existsSync(out)) throw new Error('Nothing was saved. Check that the start is before the end of the video.');
    const base = `footage/clips/${site}-${slugify(title).slice(0, 60) || key}`; let file = `${base}.mp4`; for (let i = 2; existsSync(p(file)); i++) file = `${base}-${i}.mp4`;
    await rename(out, p(file)); await listAssets();
    return describeAsset(file, { title, rights: 'unlicensed', credit, source: page });
  } finally { await rm(tmp, { recursive: true, force: true }); }
}
