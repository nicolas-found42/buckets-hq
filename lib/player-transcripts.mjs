// Turn episode metadata into player-specific evidence. Full transcripts stay
// transient. The archive keeps a timestamp, excerpt and link to the recording.
import { categories } from '../dashboard/player-slots.js';
import { clean, episodeTrack, pool, readBody, storyUrl } from './feeds.mjs';
import { buildPlayerMatcher } from './player-profile.mjs';
import { episodeTranscript, suppliedCues } from './transcripts.mjs';
import { read, readBatch, samePage } from './web.mjs';

function youtubeUrl(url) {
  const u = new URL(url);
  const id = u.hostname === 'youtu.be' ? u.pathname.slice(1)
    : /^(?:(?:www|m|music)\.)?youtube\.com$/.test(u.hostname)
      && (u.pathname === '/watch' ? u.searchParams.get('v') : u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})\/?$/)?.[1]);
  return /^[\w-]{11}$/.test(id || '') ? 'https://www.youtube.com/watch?v=' + id : '';
}

// All URL forms of one recording represent a single tone sample. Keep the
// original links in the archive, including independently citable timestamps.
export function recordingKey(url) {
  return samePage(youtubeUrl(url) || url);
}

// Only publisher RSS endpoints whose captions the reader supports. Never
// follow arbitrary feed, enclosure, redirect or audio URLs from search hits.
function publisherFeed(raw) {
  const url = storyUrl(raw);
  if (!url) return '';
  const u = new URL(url);
  const path = u.pathname.replace(/^\/[\da-f]+\//, '/');
  if (u.origin === 'https://rss.pdrl.fm' && path.startsWith('/www.omnycontent.com/'))
    return publisherFeed('https:/' + path);
  return /^https:\/\/(?:www\.omnycontent\.com\/d\/playlist\/(?:[\da-f-]+\/){3}podcast\.rss|www\.spreaker\.com\/show\/\d+\/episodes\/feed|rss\.buzzsprout\.com\/\d+\.rss|feeds\.redcircle\.com\/[\da-f-]+)$/i.test(url) ? url : '';
}

async function fetchFeed(url, signal) {
  const res = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(6500)]) });
  if (!res.ok) throw Error('Podcast feed unavailable');
  return readBody(res, 8 * 1024 * 1024, false, { allowPartial: true });
}

function feedTracks(xml) {
  const tracks = new Map();
  for (const [item] of xml.matchAll(/<item\b[^>]*>[\s\S]*?<\/item>/gi)) {
    const guid = clean(item.match(/<guid\b[^>]*>([\s\S]*?)<\/guid>/i)?.[1]);
    const track = episodeTrack(item);
    if (guid && track) tracks.set(guid, track);
  }
  return tracks;
}

// iHeart and Castro expose timed text below the episode description. Never
// accept a search snippet, show notes or an isolated chapter as a transcript.
function pageCues(text) {
  const heading = text.match(/^\s*#*\s*(?:episode |full )?transcript(?: show)?\s*$/im);
  if (!heading) return [];
  const body = text.slice(heading.index + heading[0].length, heading.index + 160000)
    .split(/^#{1,3}\s+/m)[0].replace(/^\s*Speaker \d+\s*\(([\d:]+)\):/gim, '[$1] ');
  const lines = suppliedCues(body);
  return lines.length >= 3 ? lines : [];
}

function namedTurn(line) {
  const name=line.speaker || line.text.match(/^([^:\n]{3,55}):\s+/)?.[1];
  return name && /^(?:\p{Lu}[\p{L}.'’\-]* ){1,4}\p{Lu}[\p{L}.'’\-]*$/u.test(name) &&
    !/^(speaker|unknown|unidentified|interviewer|narrator|host)\b/i.test(name) ? name : undefined;
}

function passage(lines, match) {
  // A name can cross two consecutive caption cues.
  for (const [i, line] of lines.entries()) {
    const next = lines[i + 1], speaker = namedTurn(line);
    if (!match(line.text)) {
      if (!next || namedTurn(next)!==speaker || next.seconds - line.seconds > 8 || match(next.text) || !match(line.text + ' ' + next.text)) continue;
    }
    const context = speaker ? [line, ...(next && namedTurn(next)===speaker && next.seconds-line.seconds<=8 ? [next] : [])] : lines.slice(Math.max(0, i - 1), i + 6).filter(cue => Math.abs(cue.seconds - line.seconds) <= 30);
    const before = context[0] === line ? '' : context.shift().text.slice(-70) + ' ';
    const words = before + context.map(cue => cue.text).join(' ');
    // Providers sometimes group 30 seconds into a cue. Center the mention
    // within the first 200 characters passed to the tone classifier.
    for (let start = 0; start < words.length; start += 100) {
      if (match(words.slice(start, start + 200))) {
        return { speaker, seconds: line.seconds, excerpt: words.slice(start, start + 700).toWellFormed() };
      }
    }
  }
}

export async function playerTranscripts(profile, items, {
  allowExternal, pageReader, loadVideo, readFeed = fetchFeed, readPages = readBatch, timeoutMs = 15000,
} = {}) {
  if (!allowExternal) return [];
  const match = buildPlayerMatcher(profile.name, profile.bref?.bio?.nicknames);
  const seen = new Set(items.map(x => storyUrl(x.transcriptOf)).filter(Boolean).map(recordingKey));
  const videos = [], tracks = [], pages = [];
  for (const item of items) {
    const link = storyUrl(item.url);
    if (!link || item.transcriptOf || item.section === 'Discussion' ||
      /(^|\.)(reddit\.com|redd\.it|twitter\.com|x\.com|instagram\.com|facebook\.com|tiktok\.com|threads\.net|bsky\.app)$/i.test(new URL(link).hostname)) continue;
    const video = youtubeUrl(link);
    const url = video || link;
    if (seen.has(samePage(url)) || !match([item.title, item.episodeDescription, item.summary, item.snippet, item.text].join(' '))) continue;
    const feed = item.episodeGuid && publisherFeed(item.feedUrl);
    if (video) videos.push({ ...item, originalUrl: link, url, section: 'Video' });
    else if (item.track || feed) tracks.push({ ...item, url, feed, section: 'Podcasts' });
    else if (/\/(?:podcasts?|episode|transcripts?)\/|\b(?:podcast|transcript)\b/i.test(url + ' ' + item.title + ' ' + item.section)
      && !/^(?:podcasts\.apple\.com|news\.google\.com)$/.test(new URL(url).hostname)) pages.push({ ...item, url });
    else continue;
    seen.add(samePage(url));
  }

  const out = new Map();
  const controller = new AbortController();
  const { signal } = controller;
  function record(item, lines, url, via) {
    if (signal.aborted || out.has(item.url)) return;
    const hit = passage(lines, match);
    if (!hit) return;
    const { speaker, seconds, excerpt } = hit;
    const stamp = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    out.set(item.url, {
      title: 'Transcript · ' + stamp + ' · ' + item.title, category: categories[2],
      url: item.originalUrl ? item.url + '&t=' + seconds + 's' : url,
      via, seconds, ...(speaker && {speaker}),
      transcriptOf: item.originalUrl || item.url, source: item.source, date: (item.published || item.date || '').slice(0, 10),
      passage: excerpt, snippet: excerpt.slice(0, 420),
    });
  }

  const feeds = new Map();
  async function download(item) {
    try {
      if (signal.aborted || out.has(item.url)) return;
      if (!item.track && item.feed) {
        if (!feeds.has(item.feed)) feeds.set(item.feed, readFeed(item.feed, signal).then(feedTracks));
        item.track = (await feeds.get(item.feed)).get(item.episodeGuid);
        if (!item.track || signal.aborted) return;
      }
      const result = await episodeTranscript(item, loadVideo, signal);
      record(item, result.lines, item.track, result.video ? 'YouTube captions' : 'Publisher RSS');
    } catch { /* Missing tracks and provider throttles leave the lead intact. */ }
  }
  async function webEpisodes() {
    const candidates = [...videos.slice(0, 2), ...pages.slice(0, 5)];
    if (!candidates.length || pageReader === null) return;
    const batch = pageReader ? [] : await readPages(candidates.map(x => x.url), {
      signal, maxChars: 120000, purpose: 'Read the complete timestamped episode transcript, preserving time codes and speaker turns.',
    }).catch(() => []);
    await pool(candidates, 2, async item => {
      try {
        if (signal.aborted || out.has(item.url)) return;
        const page = batch.find(p => samePage(p.url) === samePage(item.url))
          || await (pageReader || read)(item.url, { signal });
        record(item, pageCues(page.text), item.url, page.by);
      } catch { /* An unreadable episode is still a discovery lead. */ }
    });
  }
  // Keep one caption slot per medium. Earlier successes are skipped on update.
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    await Promise.race([
      new Promise(resolve => signal.addEventListener('abort', resolve, { once: true })),
      Promise.all([pool(videos.slice(0, 2), 1, download),
        pool(tracks.sort((a, b) => Number(!!b.track) - Number(!!a.track)).slice(0, 6), 1, download), webEpisodes()]),
    ]);
  } finally { clearTimeout(timer); }
  return [...out.values()];
}
