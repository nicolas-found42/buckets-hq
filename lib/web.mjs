// Run public indexes alongside configured services. A provider outage is isolated.
import { discussionSearch, newsSearch, podcastSearch } from './public-search.mjs';
// Allowed Basketball-Reference URLs are served via our polite, cache-first scraper (disallowed paths are refused without provider fallback).
import { isBrefUrl, readBrefPage } from './bref.mjs';
import { setTimeout as wait } from 'node:timers/promises';
const key = name => { const k = process.env[name]; if (!k) throw new Error(`${name} is not set in this shell`); return k; };
const host = u => { try { return new URL(u).hostname.replace(/^(www|m)\./, ''); } catch { return ''; } };
/** The same page often comes back with and without "www" or a slash at the end. */
export const samePage = u => { try { const x = new URL(u); return x.hostname.replace(/^(www|m)\./, '') + x.pathname.replace(/\/+$/, '') + x.search; } catch { return u; } };

async function call(url, { headers = {}, body, timeout = 25000, tries = 3, signal } = {}) {
  for (let i = 1; ; i++) {
    signal?.throwIfAborted();
    const deadline = AbortSignal.timeout(timeout);
    const r = await fetch(url, { method: body ? 'POST' : 'GET', headers: { ...headers, ...(body && { 'content-type': 'application/json' }) }, body: body && JSON.stringify(body), signal: signal ? AbortSignal.any([signal, deadline]) : deadline }).catch(e => { throw new Error(e.name === 'TimeoutError' ? 'too slow' : 'no answer'); });
    if (r.ok) return r.json();
    if (r.status === 402) throw new Error('out of credits');
    if (r.status !== 429 || i >= tries) throw new Error(r.status === 429 ? 'busy' : `error ${r.status}`);
    await wait(1000 * Math.min(8, +r.headers.get('retry-after') || 4), undefined, { signal });
  }
}
const keenable = async (path, body, o) => call(`https://api.keenable.ai/v1/${path}`, { headers: { 'x-api-key': key('KEENABLE_API_KEY') }, body, ...o });
const tinyfish = async (body, o) => call('https://api.fetch.tinyfish.ai', { headers: { 'x-api-key': key('TINYFISH_API_KEY') }, body, ...o });
const firecrawl = async (path, body, o) => call(`https://api.firecrawl.dev/v2/${path}`, { headers: { authorization: `Bearer ${key('FIRECRAWL_API_KEY')}` }, body, ...o });

/** Asks several services at once. Throws only when every one of them failed. */
async function together(jobs) {
  const failed = [], lists = await Promise.all(Object.entries(jobs).map(async ([name, f]) => { try { return await f(); } catch (e) { failed.push(`${name} (${e.message})`); return null; } }));
  if (lists.every(x => x === null)) throw new Error(failed.join(', '));
  return { lists: lists.map(x => x || []), failed };
}

const finders = {
  Keenable: async (q, site, n, opts = {}) => ((await keenable('search', {
    query: q,
    max_results: n,
    ...(site && { site }),
    ...(opts.mode && { mode: opts.mode }),
    ...(opts.objective && { objective: String(opts.objective).slice(0, 990) }),
    ...(opts.snippetMaxLength && { snippet_max_length: Math.max(180, Math.min(10000, Number(opts.snippetMaxLength))) }),
    ...(opts.afterDate && { published_after: opts.afterDate }),
    ...(opts.excludeDomains?.length && { exclude_domains: opts.excludeDomains }),
  }, {signal:opts.signal})).results || []).map(r => ({ url: r.url, title: r.title || '', text: r.snippet || '', date: (r.published_at || '').slice(0, 10) })),
  TinyFish: async (q, site, _n, opts = {}) => ((await call(`https://api.search.tinyfish.ai?${new URLSearchParams({
    query: q,
    include_thumbnail: 'true',
    ...(site && { include_domains: site }),
    ...(opts.purpose && { purpose: String(opts.purpose).slice(0, 1800) }),
    ...(opts.domainType && { domain_type: opts.domainType }),
    ...(opts.afterDate && { after_date: opts.afterDate }),
    ...(opts.excludeDomains?.length && { exclude_domains: opts.excludeDomains.join(',') }),
  })}`, { headers: { 'x-api-key': key('TINYFISH_API_KEY') }, signal:opts.signal, timeout: 15000 })).results || []).map(r => ({ url: r.url, title: r.title || '', text: r.snippet || '', date: (r.date || '').slice(0, 10), thumb: r.thumbnail_url })),
  Firecrawl: async (q, site, n, opts = {}) => ((await firecrawl('search', { query: site ? `${q} site:${site}` : q, limit: Math.min(n, 10), sources: ['web'] }, {signal:opts.signal})).data?.web || []).map(r => ({ url: r.url, title: r.title || '', text: r.description || '', date: '' })),
};
/** Pages about something, best first. Pages that more than one service found come out on top. */
export async function search(q, { site, limit = 20, publicQuery, objective, purpose, domainType, afterDate, excludeDomains, snippetMaxLength, mode, signal } = {}) {
  const opts = { publicQuery, objective, purpose: purpose || objective, domainType, afterDate, excludeDomains, snippetMaxLength, mode, signal };
  const providers = {};
  for (const [name, find] of Object.entries(finders)) {
    if (process.env[name.toUpperCase() + '_API_KEY']) providers[name] = find;
  }
  for (const name of ['Bing News', 'Google News']) providers[name] = newsSearch.bind(null, name);
  if (!site && !/\bsite:/i.test(q) && /\bpodcasts?\b/i.test(q) && !excludeDomains?.includes('apple.com')) {
    providers['Apple Podcasts'] = () => podcastSearch(q, limit, opts);
  }
  const subject = q.match(/"([^"]{3,90})"/)?.[1];
  if (subject && !site && !/\bsite:/i.test(q) && /\bdiscussions?\b/i.test(q)) {
    providers['Hacker News'] = () => discussionSearch(subject, limit, opts);
  }
  const { lists, failed } = await together(Object.fromEntries(Object.entries(providers).map(([name, find]) =>
    [name, async () => (await find(q, site, limit, opts)).map(x => ({ ...x, by: name }))])));
  const pages = new Map();
  for (const list of lists) list.forEach((x, i) => {
    if (!/^https?:/.test(x.url || '')) return;
    const k = samePage(x.url), had = pages.get(k), points = 1 / (10 + i);
    if (!had) pages.set(k, { ...x, by: [x.by], points });
    else {
      if (!had.by.includes(x.by)) { had.points += points; had.by.push(x.by); }
      if (x.text.length > had.text.length) had.text = x.text;
      had.date ||= x.date;
      had.thumb ||= x.thumb;
      had.section ||= x.section;
      had.source ||= x.source;
      if (x.episodeGuid && x.feedUrl && !had.episodeGuid) {
        had.episodeGuid = x.episodeGuid;
        had.feedUrl = x.feedUrl;
      }
    }
  });
  return { results: [...pages.values()].sort((a, b) => b.points - a.points).slice(0, limit).map(({ points, ...x }) => x), failed };
}
/** Pages on one site: { url, title }. Firecrawl's image search finds photo pages better than its page search. */
export async function pagesOn(site, q, limit = 30) {
  const { lists, failed } = await together({
    Keenable: async () => (await finders.Keenable(q, site, limit)).map(x => ({ url: x.url, title: `${x.title} ${x.text.slice(0, 200)}` })), TinyFish: () => finders.TinyFish(q, site), Firecrawl: async () => (await firecrawlImages(`${q} site:${site}`, limit)).map(x => ({ url: x.url, title: x.title || '' })),
  });
  return { pages: [...new Map(lists.flat().filter(x => x.url).map(x => [samePage(x.url), { url: x.url, title: x.title }])).values()], failed };
}

/** The text of one page. Allowed Basketball-Reference URLs use our polite cache-first parser; other URLs ask Keenable/TinyFish/Firecrawl. */
export async function read(url, { signal, refresh = false } = {}) {
  if (!/^https?:\/\//.test(url)) throw new Error('That is not a full link.');
  if (isBrefUrl(url)) return readBrefPage(url, { refresh });
  const got = await Promise.all([
    keenable('fetch', { urls: [url], content: { max_chars: 60000 } }, { timeout: 30000, signal }).then(d => { const r = d.results?.[0]; return r?.content && { by: 'Keenable', title: r.title, date: r.published_at, text: r.content }; }).catch(() => null),
    tinyfish({ urls: [url], per_url_timeout_ms: 20000 }, { timeout: 30000, signal }).then(d => { const r = d.results?.[0]; return r?.text && { by: 'TinyFish', title: r.title, date: r.published_date, text: r.text }; }).catch(() => null),
  ]);
  let best = got.filter(Boolean).sort((a, b) => b.text.length - a.text.length)[0];
  if (!best || best.text.length < 400) { const d = await firecrawl('scrape', { url, formats: ['markdown'], onlyMainContent: true }, { timeout: 60000, signal }).catch(() => null), text = d?.data?.metadata?.statusCode >= 400 ? '' : d?.data?.markdown; if (text && text.length > (best?.text.length || 0)) best = { by: 'Firecrawl', title: d.data.metadata?.title, date: '', text }; }
  if (!best) throw new Error('None of the three services could open that page. Use another source.');
  return { url, ...best, date: String(best.date || '').slice(0, 10) };
}

/** Batch-fetches up to 10 pages in parallel via Keenable + TinyFish batch fetch endpoints. */
export async function readBatch(urls = [], { purpose = '', maxChars = 12000, signal } = {}) {
  const valid = [...new Set(urls.filter(u => /^https?:\/\//.test(u || '') && !isBrefUrl(u)))].slice(0, 10);
  if (!valid.length) return [];
  const [keenRes, tfRes] = await Promise.all([
    keenable('fetch', { urls: valid, content: { max_chars: maxChars } }, { timeout: 22000, signal }).catch(() => null),
    tinyfish({
      urls: valid,
      format: 'markdown',
      per_url_timeout_ms: 14000,
      ...(purpose && { purpose: String(purpose).slice(0, 1800) }),
    }, { timeout: 22000, signal }).catch(() => null),
  ]);
  const byKey = new Map();
  const consider = (url, entry) => {
    if (!url || !entry?.text || entry.text.length < 180) return;
    const k = samePage(url);
    const prev = byKey.get(k);
    if (!prev || entry.text.length > prev.text.length) byKey.set(k, { url, ...entry });
  };
  for (const r of keenRes?.results || []) {
    if (r?.content && !r.error) consider(r.url, { by: 'Keenable', title: r.title || '', date: String(r.published_at || '').slice(0, 10), text: r.content });
  }
  for (const r of tfRes?.results || []) {
    if (r?.text && !r.error) consider(r.url, { by: 'TinyFish', title: r.title || '', date: String(r.published_date || '').slice(0, 10), text: r.text });
  }
  return [...byKey.values()];
}

const firecrawlImages = async (query, limit) => (await firecrawl('search', { query, limit, sources: ['images'] })).data?.images || [];
/** Pictures: { title, image, width, height, page }. Firecrawl has an image search. The other two find pages, then the pictures on them. */
export async function images(q, { limit = 60, skip = () => false } = {}) {
  const { lists, failed } = await together({
    Firecrawl: async () => (await firecrawlImages(q, limit)).map(x => ({ title: x.title, image: x.imageUrl, width: x.imageWidth, height: x.imageHeight, page: x.url })),
    Keenable: async () => {
      const urls = (await finders.Keenable(`${q} photo`, null, 30)).map(x => x.url).filter(u => !skip(host(u))).slice(0, 15); if (!urls.length) return [];
      return ((await keenable('fetch', { urls, content: { images: 25, max_chars: 200 } }, { timeout: 20000 })).results || []).flatMap(r => (r.images || []).filter(i => i.alt?.trim()).map(i => ({ title: i.alt, image: i.url, page: r.url })));
    },
    TinyFish: async () => {
      const found = (await finders.TinyFish(`${q} photo`)).filter(x => !skip(host(x.url))), urls = found.filter(x => !x.thumb).map(x => x.url).slice(0, 8);
      const main = urls.length ? (await tinyfish({ urls, page_metadata: true, per_url_timeout_ms: 8000 }, { timeout: 12000 }).catch(() => ({}))).results || [] : [];
      return [...found.filter(x => x.thumb).map(x => ({ title: x.title, image: x.thumb, page: x.url })), ...main.map(r => { const og = r.page_metadata?.og || {}; return { title: og.title || r.title, image: [og.image].flat()[0], page: r.url }; })];
    },
  });
  return { results: lists.flat().filter(x => /^https:/.test(x.image || '')), failed };
}
