// Public uploads tab, used only when the channel Atom feed fails. Parse data, never execute page scripts.
import { setTimeout as wait } from 'node:timers/promises';
import { clean, readBody } from './feeds.mjs';

const units = { second: 1000, minute: 60000, hour: 3600000, day: 86400000, week: 604800000, month: 2592000000, year: 31536000000 };
function channelEntries(html, channel, now) {
  const json = html.match(/var ytInitialData\s*=\s*([\s\S]*?);\s*<\/script>/)?.[1];
  if (!json) return [];
  const data = JSON.parse(json);
  if (data.metadata?.channelMetadataRenderer?.externalId !== channel) return [];
  const tab = data.contents?.twoColumnBrowseResultsRenderer?.tabs?.find(t => t.tabRenderer?.selected)?.tabRenderer;
  if (tab?.title !== 'Videos') return [];
  const grid = tab.content?.richGridRenderer?.contents || [];
  return grid.flatMap(item => {
    const content = item?.richItemRenderer?.content;
    const video = content?.lockupViewModel, legacy = content?.videoRenderer;
    const meta = video?.metadata?.lockupMetadataViewModel;
    const id = video?.contentId ?? legacy?.videoId;
    const title = meta?.title?.content ?? legacy?.title?.runs?.map(r => r.text).join('');
    if (!/^[\w-]{11}$/.test(id || '') || typeof title !== 'string' || !title.trim()) return [];
    const parts = meta?.metadata?.contentMetadataViewModel?.metadataRows?.flatMap(r => r.metadataParts || []) || [];
    const labels = [legacy?.publishedTimeText?.simpleText, legacy?.viewCountText?.simpleText,
      ...parts.flatMap(p => [p.accessibilityLabel, p.text?.content])].filter(Boolean).join(' ');
    const age = labels.match(/\b(\d+)\s*(second|minute|hour|day|week|month|year|sec|min|hr|mo|s|m|h|d|w|y)s? ago\b/i);
    if (!age) return [];
    const unit = age[2].toLowerCase();
    const scaleMs = units[unit] || units[({ s: 'second', sec: 'second', m: 'minute', min: 'minute', h: 'hour',
      hr: 'hour', d: 'day', w: 'week', mo: 'month', y: 'year' })[unit]];
    const elapsed = Number(age[1]) * scaleMs;
    if (!Number.isFinite(elapsed) || elapsed > 30 * units.year) return [];
    const published = new Date(now - elapsed).toISOString();
    const count = labels.match(/([\d,.]+)\s*(thousand|million|billion|[kmb])?\s+views?\b/i);
    const scale = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 };
    const views = count && Math.round(Number(count[1].replaceAll(',', '')) * (scale[count[2]?.toLowerCase()] || 1));
    return [{ title: clean(title).slice(0, 400).toWellFormed(), published, approximate: true, summary: '',
      url: 'https://www.youtube.com/watch?v=' + id, ...(Number.isSafeInteger(views) && { views }) }];
  });
}

export function uploads(html, channel, now = Date.now()) {
  return channelEntries(html, channel, now).filter(i => Date.parse(i.published) > now - units.week);
}

export async function channelVideos(feed, deadline, now = Date.now()) {
  const channel = new URL(feed.url).searchParams.get('channel_id');
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(6000)]);
  // Some successful responses omit the grid. Retry that case once inside the original budget.
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await fetch('https://www.youtube.com/channel/' + channel + '/videos?hl=en', {
      signal, headers: { 'user-agent': 'Mozilla/5.0 (compatible; feed-reader)', 'accept-language': 'en-US' },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Error('HTTP ' + response.status);
    }
    const rows = channelEntries(await readBody(response), channel, now);
    if (rows.length) return rows;
    if (!attempt) await wait(350, undefined, { signal });
  }
  throw Error('no dated videos on channel page');
}
