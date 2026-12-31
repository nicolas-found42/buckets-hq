// The public transcript action is wire-only. Profile research shares the
// bounded reader and provider cooldown without exposing a URL-fetch endpoint.
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { getLatestSnapshot, getKv, setKv } from './db.mjs';
import { clean, readBody } from './feeds.mjs';
import { ytdlp } from './clips.mjs';

const maxBytes = 2 * 1024 * 1024;
const tracks = /^https:\/\/(?:api\.omny\.fm\/orgs\/|transcription\.spreaker\.com\/starship\/|s3\.us-east-2\.amazonaws\.com\/pod-public-transcripts\/|www\.buzzsprout\.com\/\d+\/\d+\/transcript\.(?:srt|vtt)$)/;
export function cues(text) {
  const rows = [];
  for (const block of text.replace(/\r/g, '').split(/\n\s*\n/)) {
    const time = block.match(/^(?:(\d{1,2}):)?([0-5]\d):([0-5]\d)[.,]\d{3}\s+-->[^\n]*\n([\s\S]+)/m);
    if (!time) continue;
    const seconds = Number(time[1] || 0) * 3600 + Number(time[2]) * 60 + Number(time[3]);
    const words = clean(time[4]).slice(0, 500).toWellFormed();
    if (!words || words === rows.at(-1)?.text) continue;
    // A WebVTT voice tag identifies the speaker only within that turn.
    const voices = [...time[4].matchAll(/<v(?:\.[^\s>]+)?\s+([^>]+)>/gi)];
    const speaker = voices.length===1 && time[4].trimStart().startsWith(voices[0][0]) && !/<\/v>\s*\S/i.test(time[4])
      ? clean(voices[0][1]) : '';
    rows.push({ seconds, text: words, ...(speaker && {speaker}) });
    if (rows.length === 10000) break;
  }
  return rows;
}

// A provider throttle applies across videos and CLI/dashboard processes. Never save captions.
const retryKey = 'youtube_captions_resume_at';
async function loadCaptions(url, loadVideo) {
  const retry = getKv(retryKey, 0);
  if (retry > Date.now()) throw paused(retry);
  try { return await loadVideo(url); }
  catch (error) {
    if (error.code !== 429) throw error;
    const until = Date.now() + 15 * 60000;
    setKv(retryKey, until);
    throw paused(until);
  }
}
function paused(until) {
  const minutes = Math.ceil((until - Date.now()) / 60000);
  return Object.assign(Error('YouTube is limiting captions. HQ will wait ' + minutes + ' min before another request.'), { code: 429 });
}

async function youtube(url, timeout = 30000) {
  const dir = await mkdtemp(path.join(tmpdir(), 'hq-captions-'));
  try {
    await ytdlp(['--skip-download', '--no-playlist', '--write-subs', '--write-auto-subs', '--sub-langs', 'en',
      '--sub-format', 'vtt', '--retries', '0', '--output', path.join(dir, 'captions.%(ext)s'), '--', url], timeout);
    const file = (await readdir(dir)).find(name => name.endsWith('.vtt'));
    if (!file || (await stat(path.join(dir, file))).size > maxBytes) return '';
    return await readFile(path.join(dir, file), 'utf8');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// The transcript panel puts timestamps either above or beside the passage.
export function suppliedCues(text) {
  const timed = cues(text);
  if (timed.length) return timed;
  const lines = [];
  let seconds, words = [];
  const flush = () => {
    const value = clean(words.join(' ')).slice(0, 500).toWellFormed();
    if (value && seconds != null) lines.push({ seconds, text: value });
    words = [];
  };
  for (const row of text.split(/\r?\n/)) {
    const at = row.trim().match(/^\[?(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)\]?(?:\s+(.*))?$/);
    if (!at) { if (seconds != null) words.push(row); continue; }
    flush();
    if (lines.length === 10000) return lines;
    seconds = Number(at[1] || 0) * 3600 + Number(at[2]) * 60 + Number(at[3]);
    if (at[4]) words.push(at[4]);
  }
  flush();
  return lines;
}

// Coalesce repeat requests and limit caption downloads. Never cache failures or persist the text.
const recent = new Map();
const pending = new Map();
export async function transcript(url, loadVideo = youtube, supplied) {
  const item = getLatestSnapshot('news', {})?.items?.find(i => i.url === url);
  if (!item) throw Error('Choose a supported item from the latest News wire.');
  if (supplied !== undefined) {
    if (!['Video', 'Podcasts'].includes(item.section) || typeof supplied !== 'string' || Buffer.byteLength(supplied) > 1024 * 1024)
      throw Object.assign(Error('Choose a wire video or podcast and a transcript up to 1 MiB.'), { code: 400 });
    const lines = suppliedCues(supplied);
    if (!lines.length) throw Object.assign(Error('Include timestamps such as 1:23, or choose a WebVTT or SRT file.'), { code: 400 });
    return { title: item.title, source: item.source, url, video: item.section === 'Video', lines, supplied: true };
  }
  return episodeTranscript(item, loadVideo);
}

export async function episodeTranscript(item, loadVideo, signal) {
  const url = item.section === 'Video' ? item.url : item.url + '\n' + item.track;
  const cached = recent.get(url);
  if (cached?.expires > Date.now()) return cached.result;
  if (pending.has(url)) return pending.get(url);
  if (pending.size >= 2) throw Error('Two transcripts are loading. Try again when one finishes.');
  const work = readTranscript(item, loadVideo || (url => youtube(url, 7500)), signal);
  pending.set(url, work);
  try {
    const result = await work;
    if (recent.size >= 5) recent.delete(recent.keys().next().value);
    recent.set(url, { result, expires: Date.now() + 30 * 60000 });
    return result;
  } finally { pending.delete(url); }
}

async function readTranscript(item, loadVideo, signal) {
  const { url } = item;
  let text;
  if (item.section === 'Video' && /^https:\/\/www\.youtube\.com\/(?:watch\?v=|shorts\/)[\w-]{11}$/.test(url)) {
    text = await loadCaptions(url, loadVideo);
  } else if (item.section === 'Podcasts' && tracks.test(item.track)) {
    const timeout = AbortSignal.timeout(10000);
    const r = await fetch(item.track, { redirect: 'error', signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    if (!r.ok) throw Error('Transcript provider returned HTTP ' + r.status);
    text = await readBody(r, maxBytes);
  } else throw Error('Choose a YouTube video or an episode with a supported transcript from the latest News wire.');
  const lines = cues(text);
  if (!lines.length) throw Error('No readable English captions available for this item.');
  return { title: item.title, source: item.source, url, video: item.section === 'Video', lines };
}
