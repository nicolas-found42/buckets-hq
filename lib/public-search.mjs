// Public indexes supply discovery leads. Never follow a result here or send
// provider credentials, research objectives or draft context to these hosts.
import { clean, parseRss, readBody, storyUrl } from './feeds.mjs';

const pending = new Map();
async function get(url) {
  if (pending.has(url)) return pending.get(url);
  const task = fetch(url, {
    headers: { 'User-Agent': 'BucketsHQ/1.0 (https://github.com/nicolas-found42/buckets-hq)' },
    signal: AbortSignal.timeout(5500),
  }).then(res => {
    if (!res.ok) throw Error('HTTP ' + res.status);
    return readBody(res, 2 * 1024 * 1024);
  });
  pending.set(url, task);
  try { return await task; } finally { pending.delete(url); }
}

const host = url => new URL(url).hostname.replace(/^www\./, '');
const matches = (domain, site) => domain === site || domain.endsWith('.' + site);

export async function newsSearch(provider, q, site, limit, opts, reader = get) {
  const google = provider === 'Google News';
  const query = opts.publicQuery || q;
  const domain = (site || query.match(/(?:^|\s)site:([\w.-]+)/i)?.[1] || '').toLowerCase().replace(/^www\./, '');
  const since = opts.afterDate || query.match(/(?:^|\s)after:(\d{4}-\d\d-\d\d)/)?.[1];
  const terms = [query, site && 'site:' + site, opts.afterDate && 'after:' + opts.afterDate].filter(Boolean).join(' ');
  const url = google
    ? 'https://news.google.com/rss/search?' + new URLSearchParams({ q: terms, hl: 'en-US', gl: 'US', ceid: 'US:en' })
    : 'https://www.bing.com/news/search?' + new URLSearchParams({ q: terms, format: 'rss' });
  const xml = await reader(url, false);
  if (!/<rss\b/i.test(xml)) throw Error('invalid feed');
  const results = [];
  for (const row of parseRss(xml, provider, url)) {
    const link = new URL(row.url);
    const direct = !google && matches(link.hostname, 'bing.com') && link.pathname === '/news/apiclick.aspx'
      ? storyUrl(link.searchParams.get('url')) : row.url;
    if (!direct) continue;
    // Google's RSS link is opaque. The <source url> identifies the publisher,
    // but is not a permalink and must never replace the article link.
    const origin = host(google && row.publisherUrl || direct);
    if ((domain && !matches(origin, domain)) || opts.excludeDomains?.some(d => matches(origin, d))) continue;
    const date = row.published?.slice(0, 10) || '';
    if (since && date <= since) continue;
    const suffix = ' - ' + row.syndicated;
    const title = row.syndicated && row.title.endsWith(suffix) ? row.title.slice(0, -suffix.length) : row.title;
    const summary = clean(row.summary);
    const text = summary === title || summary === title + ' ' + row.syndicated ? '' : summary;
    const section = matches(origin, 'reddit.com') ? 'Discussion'
      : matches(origin, 'youtube.com') || matches(origin, 'youtu.be') ? 'Video' : '';
    results.push({ url: direct, title, text, date, source: row.syndicated || origin, section });
    if (results.length >= limit) break;
  }
  return results;
}

// Apple asks callers to cache searches. A profile can request the same
// episode list both during discovery and during a subsequent tone pass.
const recentEpisodes = new Map();
async function appleResults(url) {
  const hit = recentEpisodes.get(url);
  if (hit?.expires > Date.now()) return hit.data;
  const data = JSON.parse(await get(url));
  if (!Array.isArray(data.results)) throw Error('Invalid episode response');
  if (recentEpisodes.size >= 24) recentEpisodes.delete(recentEpisodes.keys().next().value);
  recentEpisodes.set(url, { data, expires: Date.now() + 5 * 60000 });
  return data;
}

export async function podcastSearch(query, limit, opts, reader = appleResults) {
  const since = opts.afterDate || query.match(/(?:^|\s)after:(\d{4}-\d\d-\d\d)/)?.[1];
  const term = query.match(/"([^"]+)"/)?.[1] || query.replace(/\bpodcasts?\b/gi, '').trim();
  if (!term) return [];
  const url = 'https://itunes.apple.com/search?' + new URLSearchParams({ media: 'podcast', entity: 'podcastEpisode', limit: 20, term });
  const data = await reader(url);
  return data.results.map(r => ({
    title: r.trackName || '', text: clean(r.description || r.shortDescription).slice(0, 6000),
    ...(r.episodeGuid && r.feedUrl && { episodeGuid: r.episodeGuid, feedUrl: storyUrl(r.feedUrl) }),
    url: storyUrl(r.trackViewUrl), date: (r.releaseDate || '').slice(0, 10),
    section: 'Podcast', source: r.collectionName || 'Apple Podcasts',
  })).filter(r => r.url && r.title && (!since || r.date > since) &&
    !opts.excludeDomains?.some(domain => matches(host(r.url), domain))).slice(0, limit);
}

// Quoted subjects only. A broad discussion query on this index can otherwise
// match the two halves of a name in completely unrelated conversations.
export async function discussionSearch(subject, limit, opts) {
  if (opts.excludeDomains?.some(domain => matches('news.ycombinator.com', domain))) return [];
  const params = new URLSearchParams({
    query: '"' + subject + '"', tags: 'comment', hitsPerPage: 30,
    attributesToRetrieve: 'objectID,created_at,comment_text', attributesToHighlight: '',
  });
  if (opts.afterDate) params.set('numericFilters', 'created_at_i>=' + (Date.parse(opts.afterDate) / 1000 + 86400));
  const data = JSON.parse(await get('https://hn.algolia.com/api/v1/search?' + params));
  const results = [];
  for (const hit of data.hits) {
    const body = clean(hit.comment_text);
    const start = body.toLowerCase().indexOf(subject.toLowerCase());
    const date = hit.created_at?.slice(0, 10);
    if (start < 0 || !/^\d+$/.test(hit.objectID) || !date || (opts.afterDate && date <= opts.afterDate)) continue;
    const text = body.slice(Math.max(0, start - 90), start + 230).toWellFormed();
    results.push({
      date, title: text.slice(0, 140).toWellFormed(), text, source: 'Hacker News',
      section: 'Discussion', url: 'https://news.ycombinator.com/item?id=' + hit.objectID,
    });
    if (results.length === limit) break;
  }
  return results;
}
