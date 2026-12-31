import { readBody, clean, pool, storyUrl, teams, parseRss } from './feeds.mjs';
import { ask, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q } from './jev-prompts.mjs';

const WIKI_LEGENDS = [
  'Michael Jordan', 'Kobe Bryant', "Shaquille O'Neal", 'Magic Johnson', 'Larry Bird',
  'Kareem Abdul-Jabbar', 'Wilt Chamberlain', 'Bill Russell', 'Tim Duncan', 'Hakeem Olajuwon',
  'Allen Iverson', 'Dirk Nowitzki', 'Dwyane Wade', 'Charles Barkley', 'Dennis Rodman',
  'Scottie Pippen', 'Karl Malone', 'John Stockton', 'Oscar Robertson', 'Jerry West',
  'Julius Erving', 'Pete Maravich', 'Tracy McGrady', 'Vince Carter', 'Yao Ming',
  'Carmelo Anthony', 'Blake Griffin', 'Derrick Rose', 'Rajon Rondo', 'Dwight Howard',
  'Manu Ginobili', 'Tony Parker', 'Pau Gasol', 'Ray Allen', 'Reggie Miller',
  'Patrick Ewing', 'Isiah Thomas', 'Dominique Wilkins', 'Steve Nash', 'Jason Kidd',
];

const nicknames = teams.map(([team]) => team.split(' ').at(-1));
const fold = s => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/[’]/g, "'");
const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = list => new RegExp('(?<![\\p{L}\\d])(?:' + list.map(escape).join('|') + ')(?![\\p{L}\\d])', 'giu');

// Player shows routinely post unrelated celebrity interviews. Descriptions often repeat the hosts' names.
export function videoFilter(players) {
  const basketball = words([...nicknames, ...players.filter(Boolean).map(fold), 'NBA', 'basketball', 'hoops', 'Sixers', 'Cavs', 'Wolves',
    'LeBron', 'Steph', 'Curry', 'Jokic', 'Durant', 'Giannis', 'Wemby', 'Luka', 'LaMelo', 'Jordan', 'Kobe', 'Iverson', 'Shaq', 'Draymond']);
  return item => item.section !== 'Video' || item.source === 'NBA' || !!item.team || item.title.includes('🏀') || fold(item.title).match(basketball);
}

// Preserve all original links in News wire. Count a repeated headline or tracking link just once in Trends.
export function uniqueCoverage(items) {
  const urls = new Set(), titles = new Set();
  return items.filter(i => {
    const url = storyUrl(i.url), title = fold(i.title).toLowerCase().replace(/[^\p{L}\d]+/gu, ' ').trim();
    if (urls.has(url) || (title.length >= 32 && titles.has(title))) return false;
    urls.add(url);
    titles.add(title);
    return true;
  });
}

export function countMentions(items, players) {
  const names = new Map([...players, ...nicknames].filter(Boolean).map(n => [fold(n).toLowerCase(), n]));
  const match = words([...names.keys()]), out = new Map();
  for (const it of items) {
    const text = fold(it.title + ' ' + (it.summary || ''));
    const found = new Set();
    for (const [hit] of text.matchAll(match)) {
      const name = names.get(hit.toLowerCase()), team = nicknames.includes(name);
      if (team && hit === hit.toLowerCase() && !it.social) continue;
      if (found.has(name)) continue;
      found.add(name);
      const e = out.get(name) || { name, kind: team ? 'team' : 'player', stories: 0, sources: new Set(), sample: it.title, url: it.url };
      e.stories++;
      e.sources.add(it.source);
      out.set(name, e);
    }
  }
  return [...out.values()].map(e => ({ ...e, sources: [...e.sources] }));
}

export const markets = ['US', 'CA', 'PH', 'AU', 'GB', 'IN', 'FR', 'DE', 'BR', 'JP',
  'MX', 'ES', 'IT', 'GR', 'RS', 'SI', 'LT', 'TR', 'KR', 'TW', 'SG', 'ID', 'NZ', 'AR', 'ZA', 'NG', 'PL', 'NL', 'SE', 'CO', 'BE', 'PT', 'IE', 'CL', 'AT', 'CH'];
export const coreMarkets = ['US', 'CA', 'PH', 'AU', 'GB'];
const PAGE_TTL_MS = 30 * 60 * 1000;
const PAGE_STALE_MS = 6 * 60 * 60 * 1000;
const MAX_SEARCHES = 80;
const AMBIGUOUS_TEAMS = ['Heat', 'Magic', 'Kings', 'Jazz', 'Thunder', 'Suns', 'Nets', 'Bulls', 'Rockets', 'Hawks', 'Warriors', 'Spurs'];
const gambling = /\b(?:betting|bets?|odds|props?|(?:over|under)[\s-]+\d+\.\d+|best picks|promo code|predictions?|bonus code|sportsbook|bet365|kalshi|polymarket|sportsgambler)\b/i;
const nonNba = /\b(?:tottenham|hotspur|premier league|epl|champions league|la liga|serie a|bundesliga|nhl|nfl|mlb|atp|wta|tennis|cricket|rugby|nrl|afl|ncaa|college football|f1|ufc)\b/i;

function nbaRoster(players) {
  const names = players.filter(Boolean).map(fold);
  const roster = words(['NBA', 'Cavs', 'Mavs', 'Sixers', ...names, ...teams.map(([name]) => name),
    ...nicknames.filter(t => !AMBIGUOUS_TEAMS.includes(t))]);
  return { names, roster };
}

export function googleSearches(xml, market, players) {
  const entries = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi);
  if (!entries) throw new Error('unreadable search feed');
  const { names, roster } = nbaRoster(players);
  const player = names.length && words(names);
  return entries.flatMap(x => {
    const term = clean(x.match(/<title>([\s\S]*?)<\/title>/)?.[1]);
    if (!term || gambling.test(term)) return [];
    const traffic = clean(x.match(/<ht:approx_traffic>([\s\S]*?)</)?.[1]);
    const stories = x.match(/<ht:news_item>[\s\S]*?<\/ht:news_item>/gi) || [x];
    const terms = fold(term).split(/[^\p{L}\d]+/u).filter(w => w.length >= 4);
    const named = player && fold(term).match(player);
    const mentions = named ? words(named) : terms.length && words(terms);
    for (const story of stories) {
      const about = clean(story.match(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/)?.[1]);
      const url = storyUrl(clean(story.match(/<ht:news_item_url>([\s\S]*?)<\/ht:news_item_url>/)?.[1]));
      if (!url || gambling.test(about + ' ' + url)) continue;
      if (!fold(term + ' ' + about).match(roster)) continue;
      if (about && mentions && !fold(about).match(mentions)) continue;
      if (about && !mentions && !fold(about).match(roster)) continue;
      return [{ market, term, traffic, about, url }];
    }
    return fold(term).match(roster) ? [{ market, term, traffic, about: '', url: '' }] : [];
  });
}

// Balanced-bracket extractor for the ds:0 JSON payload embedded in trends.google.com/trending.
// Immune to hash format changes, sideChannel contents, or brackets inside strings.
function extractTrendsData(html) {
  const src = String(html);
  const keyIdx = src.search(/AF_initDataCallback\(\s*\{\s*key:\s*['"]ds:0['"]/);
  if (keyIdx === -1) throw new Error('unreadable trends page');
  const dataPos = src.indexOf('data:', keyIdx);
  if (dataPos === -1) throw new Error('unreadable trends page');
  const start = src.indexOf('[', dataPos);
  if (start === -1) throw new Error('unreadable trends page');
  let depth = 0, inStr = false, esc = false, end = -1;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '[') depth++;
    else if (ch === ']' && --depth === 0) { end = i + 1; break; }
  }
  if (end === -1) throw new Error('unreadable trends page');
  let data;
  try { data = JSON.parse(src.slice(start, end)); } catch { throw new Error('unreadable trends page'); }
  if (!Array.isArray(data?.[1])) throw new Error('unreadable trends page');
  return data[1];
}

const formatTraffic = n => !Number.isFinite(n) || n <= 0 ? '' : n >= 1e6 ? `${Math.round(n / 1e6)}M+` : n >= 1e3 ? `${Math.round(n / 1e3)}K+` : `${n}+`;
const parseTraffic = s => {
  const m = String(s || '').trim().match(/^(\d+(?:\.\d+)?)\s*([KM])?\+?$/i);
  if (!m) return 0;
  return Number(m[1]) * (m[2]?.toUpperCase() === 'M' ? 1e6 : m[2]?.toUpperCase() === 'K' ? 1e3 : 1);
};
const trendsExploreUrl = (market, term) =>
  `https://trends.google.com/trends/explore?date=now%201-d&geo=${encodeURIComponent(market)}&q=${encodeURIComponent(term)}`;
const pageAbout = (active, rise) => [
  active ? 'Active' : '',
  Number.isFinite(rise) && rise >= 100 ? `+${Math.round(rise).toLocaleString('en-US')}%` : '',
].filter(Boolean).join(' · ');

// Google's /trending/rss feed only returns the 10 most recently started trends (a ~20 minute
// window in the US). The /trending?geo=XX page embeds the full 24-hour dataset in ds:0.
export function googleTrendingPage(html, market, players) {
  const entries = extractTrendsData(html);
  const { roster } = nbaRoster(players);
  const ambigRx = words(AMBIGUOUS_TEAMS);
  const seen = new Set();
  const out = [];
  for (const item of entries) {
    if (!Array.isArray(item)) continue;
    const term = clean(String(item[0] ?? ''));
    if (!term || gambling.test(term)) continue;
    const key = fold(term).toLowerCase();
    if (seen.has(key)) continue;
    const rel = Array.isArray(item[9])
      ? item[9].map(x => clean(String(x ?? ''))).filter(r => r && fold(r).toLowerCase() !== key && !gambling.test(r))
      : [];
    const relBlob = rel.join(' ');
    const foldedTerm = fold(term);
    let matched = false;
    if (foldedTerm.match(roster)) {
      matched = true;
    } else if (foldedTerm.match(ambigRx)) {
      matched = Boolean(fold(relBlob).match(roster)) && !nonNba.test(foldedTerm + ' ' + fold(relBlob));
    }
    if (!matched) continue;
    seen.add(key);
    out.push({
      market,
      term,
      traffic: formatTraffic(Number(item[6])),
      about: pageAbout(!item[4], Number(item[8])),
      url: trendsExploreUrl(market, term),
    });
  }
  return out;
}

async function rescueAmbiguous(candidates, { jevAsk } = {}) {
  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? ask : null);
  if (!fn || !candidates.length) return [];
  const batch = candidates.slice(0, 10);
  const q = {};
  batch.forEach((c, i) => { q[`nba_${i}`] = Q.isNbaContext(c.term, c.context || c.about || c.url || 'no snippet'); });
  try {
    const r = await fn({ domain: 'Disambiguate whether a Google Trends search refers to an NBA team.' }, q, { signal: AbortSignal.timeout(8000) });
    validateAnswers(q, r.answers);
    return batch.filter((_, i) => r.answers[`nba_${i}`].noul >= JEV_THRESHOLDS.nbaTeamSignal)
      .map(({ context, ...row }) => row);
  } catch {
    return [];
  }
}

/**
 * Recovers trending Google Searches matching the 12 ambiguous NBA team names (Heat, Magic, Jazz, Spurs, ...)
 * that deterministic regex drops, using a single batched Jev NBA-context noul check.
 */
export async function disambiguateTrends(xml, market, players, { jevAsk } = {}) {
  const base = googleSearches(xml, market, players);
  if (!jevAsk && !process.env.OPENROUTER_API_KEY) return base;
  const entries = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];
  const ambigRx = words(AMBIGUOUS_TEAMS);
  const seenTerms = new Set(base.map(x => fold(x.term).toLowerCase()));
  const candidates = [];
  for (const x of entries) {
    const term = clean(x.match(/<title>([\s\S]*?)<\/title>/)?.[1]);
    if (!term || gambling.test(term) || seenTerms.has(fold(term).toLowerCase())) continue;
    const traffic = clean(x.match(/<ht:approx_traffic>([\s\S]*?)</)?.[1]);
    const story = (x.match(/<ht:news_item>[\s\S]*?<\/ht:news_item>/gi) || [x])[0];
    const about = clean(story.match(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/)?.[1]);
    const url = storyUrl(clean(story.match(/<ht:news_item_url>([\s\S]*?)<\/ht:news_item_url>/)?.[1]));
    if (gambling.test(about + ' ' + url)) continue;
    if (!fold(term + ' ' + about).match(ambigRx)) continue;
    candidates.push({ market, term, traffic, about, url });
    if (candidates.length >= 10) break;
  }
  return [...base, ...await rescueAmbiguous(candidates, { jevAsk })];
}

export async function disambiguateTrendsPage(html, market, players, { jevAsk } = {}) {
  const base = googleTrendingPage(html, market, players);
  if (!jevAsk && !process.env.OPENROUTER_API_KEY) return base;
  const entries = extractTrendsData(html);
  const ambigRx = words(AMBIGUOUS_TEAMS);
  const seenTerms = new Set(base.map(x => fold(x.term).toLowerCase()));
  const candidates = [];
  for (const item of entries) {
    if (!Array.isArray(item)) continue;
    const term = clean(String(item[0] ?? ''));
    const key = fold(term).toLowerCase();
    if (!term || gambling.test(term) || seenTerms.has(key)) continue;
    const rel = Array.isArray(item[9]) ? item[9].map(x => clean(String(x ?? ''))).filter(Boolean) : [];
    const blob = fold(term + ' ' + rel.join(' '));
    if (!fold(term).match(ambigRx) || nonNba.test(blob)) continue;
    seenTerms.add(key);
    candidates.push({
      market,
      term,
      traffic: formatTraffic(Number(item[6])),
      about: pageAbout(!item[4], Number(item[8])),
      url: trendsExploreUrl(market, term),
      context: rel.slice(0, 6).join(', ') || term,
    });
    if (candidates.length >= 10) break;
  }
  return [...base, ...await rescueAmbiguous(candidates, { jevAsk })];
}

export function mergeGoogleSearches(rssRows, pageRows) {
  const byKey = new Map();
  const isExplore = url => /^https:\/\/trends\.google\.com\/trends\/explore\b/.test(url || '');
  const upsert = row => {
    if (!row?.term) return;
    const key = `${row.market || 'US'}:${fold(row.term).toLowerCase()}`;
    const prev = byKey.get(key);
    if (!prev) { byKey.set(key, { ...row }); return; }
    const bestTraffic = parseTraffic(row.traffic) > parseTraffic(prev.traffic) ? row.traffic : prev.traffic;
    const hasArticle = url => Boolean(url && !isExplore(url));
    const preferRowLink = hasArticle(row.url) && !hasArticle(prev.url);
    const url = preferRowLink ? row.url : (prev.url || row.url);
    const about = preferRowLink ? (row.about || prev.about) : (hasArticle(prev.url) ? (prev.about || row.about) : (row.about || prev.about));
    byKey.set(key, { ...prev, traffic: bestTraffic, about, url });
  };
  for (const r of rssRows || []) upsert(r);
  for (const p of pageRows || []) upsert(p);
  const marketRank = m => { const i = markets.indexOf(m); return i === -1 ? markets.length : i; };
  const isActive = r => /\bActive\b/.test(r.about || '');
  const sorted = [...byKey.values()].sort((a, b) =>
    parseTraffic(b.traffic) - parseTraffic(a.traffic) ||
    Number(isActive(b)) - Number(isActive(a)) ||
    marketRank(a.market) - marketRank(b.market) ||
    a.term.localeCompare(b.term));
  return sorted.slice(0, MAX_SEARCHES);
}

const day = (time, offset = 0) => new Date(time - offset * 864e5).toISOString().slice(0, 10).replaceAll('-', '');
export function readership(team, items) {
  const days = items.filter(i => Number.isSafeInteger(i?.views) && i.views >= 0 && typeof i.timestamp === 'string' && /^\d{10}$/.test(i.timestamp) && String(i.timestamp).slice(0, 8) < day(Date.now())).sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  const last = days.pop(), week = days.slice(-7);
  if (!last || week.length !== 7) throw new Error('missing daily totals');
  const lastDay = Date.parse(last.timestamp.slice(0, 8).replace(/(....)(..)(..)/, '$1-$2-$3'));
  if (!Number.isFinite(lastDay) || day(lastDay) !== last.timestamp.slice(0, 8) ||
      week.some((row, i) => row.timestamp.slice(0, 8) !== day(lastDay, 7 - i))) throw new Error('nonconsecutive daily totals');
  const average = week.reduce((sum, d) => sum + d.views, 0) / 7;
  return { team, date: last.timestamp.slice(0, 8).replace(/(....)(..)(..)/, '$1-$2-$3'), views: last.views,
    average: Math.round(average), change: average ? Math.round(100 * (last.views / average - 1)) : null,
    url: 'https://en.wikipedia.org/wiki/' + team.replaceAll(' ', '_') };
}

// Extract NBA players who spiked into English Wikipedia's daily Top 1,000 most-viewed pages.
export function wikiTopPlayers(data, players, dateStr = '') {
  const articles = data?.items?.[0]?.articles;
  if (!Array.isArray(articles) || !articles.length) return [];
  const known = new Set([...players.filter(Boolean), ...WIKI_LEGENDS]
    .map(n => fold(n).toLowerCase()));
  const out = [];
  const seen = new Set();
  for (const a of articles) {
    if (!a || typeof a.article !== 'string' || !Number.isFinite(a.views)) continue;
    const raw = a.article.replaceAll('_', ' ');
    if (raw.includes(':')) continue;
    const name = raw.replace(/\s*\((?:basketball|NBA player|basketball player)\)$/i, '').trim();
    const norm = fold(name).toLowerCase();
    if (!name || seen.has(norm)) continue;
    if (!known.has(norm) && !/\(basketball/i.test(raw)) continue;
    seen.add(norm);
    out.push({
      name,
      rank: Number.isFinite(a.rank) ? a.rank : null,
      views: Math.round(a.views),
      date: dateStr,
      url: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(a.article).replaceAll('%2F', '/'),
    });
    if (out.length >= 20) break;
  }
  return out;
}

// Parse Google News NBA 24-hour RSS into ranked entity mentions and clean story leads.
export function googleNewsTrends(xml, players) {
  const raw = parseRss(xml, 'Google News', 'https://news.google.com/');
  const stories = raw.filter(i => i.title && i.url && !gambling.test(i.title)).slice(0, 25).map(i => ({
    title: i.title.replace(/\s+-\s+[^-]+$/, '').trim() || i.title,
    source: i.syndicated || i.title.match(/\s+-\s+([^-]+)$/)?.[1]?.trim() || 'Google News',
    url: i.url,
    published: i.published,
  }));
  const topics = countMentions(stories.map(s => ({ title: s.title, summary: '', source: s.source, url: s.url })), players)
    .sort((a, b) => b.sources.length - a.sources.length || b.stories - a.stories)
    .slice(0, 12);
  return { topics, stories };
}

// Count each account once per name within the sample. No post text or account identifiers go to disk.
export function discussion(site, data, players, now) {
  let posts;
  if (site === 'Bluesky' || site === 'Bluesky top') {
    posts = (data.posts || []).filter(x => x?.author && x.record && !x.labels?.length && !x.author.labels?.length)
      .map(x => [x.author.did, x.record.text, x.record.createdAt]);
  } else if (site === 'Lemmy c/nba') {
    posts = (data.posts || []).filter(x => x?.post && x?.creator && !x.post.nsfw && !x.post.removed && !x.post.deleted && !x.creator.bot_account)
      .map(x => [String(x.creator.id), clean(x.post.name + ' ' + (x.post.body || '').slice(0, 200)), x.post.published]);
  } else {
    posts = data.filter(x => x?.account && typeof x.content === 'string' && !x.account.bot && !x.sensitive && !x.reblog && x.language === 'en')
      .map(x => [x.account.id, clean(x.content), x.created_at]);
  }
  const windowMs = site === 'Lemmy c/nba' ? 7 * 864e5 : 864e5;
  const rows = posts.filter(([id, text, at]) => typeof id === 'string' && id && typeof text === 'string' && text && Date.parse(at) >= now - windowMs && Date.parse(at) <= now)
    .map(([source, title]) => ({ source, title, social: true }));
  return { site, accounts: new Set(rows.map(x => x.source)).size,
    names: countMentions(rows, players).map(x => ({ name: x.name, accounts: x.sources.length }))
      .sort((a, b) => b.accounts - a.accounts).slice(0, 8) };
}

export async function attention(players, prev) {
  const now = Date.now(), deadline = AbortSignal.timeout(10000), errors = [];
  const headers = { 'user-agent': 'BucketsHQ/1.0 (https://github.com/nicolas-found42/buckets-hq)' };
  const get = async (url, xml = false, timeout = 4000) => {
    deadline.throwIfAborted();
    const r = await fetch(url, { signal: AbortSignal.any([deadline, AbortSignal.timeout(timeout)]), headers });
    if (!r.ok) {
      const err = new Error('HTTP ' + r.status);
      err.status = r.status;
      throw err;
    }
    if (/\/sorry\//i.test(r.url || '')) {
      const err = new Error('HTTP 429');
      err.status = 429;
      throw err;
    }
    const body = await readBody(r);
    return xml ? body : JSON.parse(body);
  };
  const googleRss = pool(markets, 6, async market => {
    try {
      const xml = await get('https://trends.google.com/trending/rss?geo=' + market, true);
      return market === 'US' || market === 'CA'
        ? await disambiguateTrends(xml, market, players)
        : googleSearches(xml, market, players);
    } catch { return null; }
  });
  const prevPageAge = prev?.pageFetchedAt ? now - Date.parse(prev.pageFetchedAt) : Infinity;
  const prevPageMarkets = Array.isArray(prev?.pageMarkets) ? prev.pageMarkets.filter(m => coreMarkets.includes(m)) : [];
  const cachedPageRows = prevPageMarkets.length ? (prev?.searches || []).filter(s => prevPageMarkets.includes(s.market)) : [];
  const useFreshCache = prevPageAge >= 0 && prevPageAge < PAGE_TTL_MS && prevPageMarkets.length === coreMarkets.length;
  let rateLimited = false;
  const googlePages = useFreshCache
    ? Promise.resolve(null)
    : pool(coreMarkets, 2, async market => {
      if (rateLimited) return null;
      try {
        const html = await get('https://trends.google.com/trending?geo=' + market, true, 5000);
        return market === 'US' || market === 'CA'
          ? await disambiguateTrendsPage(html, market, players)
          : googleTrendingPage(html, market, players);
      } catch (err) {
        if (err?.status === 429) rateLimited = true;
        return null;
      }
    });
  const googleNewsTask = (async () => {
    try {
      const xml = await get('https://news.google.com/rss/search?q=NBA+when:1d&hl=en-US&gl=US&ceid=US:en', true, 5000);
      return googleNewsTrends(xml, players);
    } catch { return null; }
  })();
  const sites = {
    Bluesky: 'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=%23NBA&limit=50&sort=latest&lang=en',
    'Bluesky top': 'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=NBA&limit=50&sort=top&lang=en',
    Mastodon: 'https://mastodon.social/api/v1/timelines/tag/nba?limit=40',
    'Lemmy c/nba': 'https://lemmy.world/api/v3/post/list?community_name=nba&sort=Hot&limit=25',
  };
  const social = pool(Object.entries(sites), 2, async ([site, url]) => {
    try { return discussion(site, await get(url), players, now); }
    catch { errors.push(site); return null; }
  });
  const cached = prev?.wikiDay === day(now) ? prev.wikipedia : [];
  const wiki = pool(teams, 2, async ([team]) => {
    const old = cached?.find(x => x.team === team);
    if (old) return old;
    const endpoint = 'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/';
    try {
      const data = await get(endpoint + team.replaceAll(' ', '_') + '/daily/' + day(now, 10) + '/' + day(now, 1));
      return readership(team, data.items);
    } catch { return null; }
  });
  const wikiPlayersTask = (async () => {
    if (prev?.wikiDay === day(now) && Array.isArray(prev.wikiPlayers) && prev.wikiPlayers.length) return prev.wikiPlayers;
    if (!players?.length) return [];
    for (const offset of [1, 2]) {
      const ymd = day(now, offset);
      const dateStr = ymd.replace(/(....)(..)(..)/, '$1-$2-$3');
      try {
        const data = await get(`https://wikimedia.org/api/rest_v1/metrics/pageviews/top/en.wikipedia/all-access/${ymd.slice(0, 4)}/${ymd.slice(4, 6)}/${ymd.slice(6, 8)}`);
        const hits = wikiTopPlayers(data, players, dateStr);
        if (hits.length) return hits;
      } catch { /* try prior day */ }
    }
    return [];
  })();
  const [rssResults, pageResults, googleNews, samples, pages, wikiPlayers] = await Promise.all([
    googleRss, googlePages, googleNewsTask, social, wiki, wikiPlayersTask,
  ]);
  let pageRows = [], pageMarkets = [], pageFetchedAt = null;
  if (useFreshCache) {
    pageRows = cachedPageRows;
    pageMarkets = prevPageMarkets;
    pageFetchedAt = prev.pageFetchedAt;
  } else {
    const freshMarkets = coreMarkets.filter((m, i) => pageResults[i]);
    const freshRows = pageResults.flatMap(x => x || []);
    const canReuseStale = prevPageAge >= 0 && prevPageAge < PAGE_STALE_MS && prevPageMarkets.length > 0;
    if (freshMarkets.length) {
      const missing = canReuseStale ? prevPageMarkets.filter(m => !freshMarkets.includes(m)) : [];
      pageRows = [...freshRows, ...cachedPageRows.filter(s => missing.includes(s.market))];
      pageMarkets = coreMarkets.filter(m => freshMarkets.includes(m) || missing.includes(m));
      pageFetchedAt = new Date(now).toISOString();
      if (rateLimited && pageMarkets.length < coreMarkets.length) errors.push('Google Trends 24h rate-limited');
    } else if (canReuseStale) {
      pageRows = cachedPageRows;
      pageMarkets = prevPageMarkets;
      pageFetchedAt = prev.pageFetchedAt;
    } else if (rateLimited) {
      errors.push('Google Trends 24h rate-limited');
    }
  }
  const checked = new Set([
    ...markets.filter((m, i) => rssResults[i]),
    ...pageMarkets,
  ]);
  for (let i = 0; i < markets.length; i++) {
    if (!rssResults[i] && !checked.has(markets[i])) errors.push('Google Trends ' + markets[i]);
  }
  const searches = mergeGoogleSearches(rssResults.flatMap(x => x || []), pageRows);
  const wikipedia = pages.filter(Boolean).sort((a, b) => b.change - a.change);
  if (pages.length !== wikipedia.length) errors.push('Wikipedia (' + (pages.length - wikipedia.length) + ' teams missing)');
  return { searches, markets: markets.filter(m => checked.has(m)), pageMarkets, pageFetchedAt,
    googleNews: googleNews || { topics: [], stories: [] },
    social: samples.filter(Boolean), wikiDay: day(now), wikipedia, wikiPlayers, errors };
}
