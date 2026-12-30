import { readBody, clean, pool, storyUrl, teams } from './feeds.mjs';
import { ask, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q } from './jev-prompts.mjs';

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
export function googleSearches(xml, market, players) {
  const entries = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi);
  if (!entries) throw new Error('unreadable search feed');
  const names = players.filter(Boolean).map(fold);
  const player = names.length && words(names);
  const roster = words(['NBA', ...names, ...teams.map(([name]) => name),
    ...nicknames.filter(t => !['Heat', 'Magic', 'Kings', 'Jazz', 'Thunder', 'Suns', 'Nets', 'Bulls', 'Rockets', 'Hawks', 'Warriors'].includes(t))]);
  const gambling = /\b(?:betting|bets?|odds|props?|(?:over|under)[\s-]+\d+\.\d+|best picks|promo code|predictions?|bonus code|sportsbook|bet365|kalshi|polymarket|sportsgambler)\b/i;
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

const AMBIGUOUS_TEAMS = ['Heat', 'Magic', 'Kings', 'Jazz', 'Thunder', 'Suns', 'Nets', 'Bulls', 'Rockets', 'Hawks', 'Warriors'];

/**
 * Recovers trending Google Searches matching the 11 ambiguous NBA team names (Heat, Magic, Jazz, ...)
 * that deterministic regex drops, using a single batched Jev NBA-context noul check.
 */
export async function disambiguateTrends(xml, market, players, { jevAsk } = {}) {
  const base = googleSearches(xml, market, players);
  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? ask : null);
  if (!fn) return base;
  const entries = xml.match(/<item\b[^>]*>[\s\S]*?<\/item>/gi) || [];
  const ambigRx = words(AMBIGUOUS_TEAMS);
  const gambling = /\b(?:betting|bets?|odds|props?|(?:over|under)[\s-]+\d+\.\d+|best picks|promo code|predictions?|bonus code|sportsbook|bet365|kalshi|polymarket|sportsgambler)\b/i;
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
  if (!candidates.length) return base;
  const q = {};
  candidates.forEach((c, i) => { q[`nba_${i}`] = Q.isNbaContext(c.term, c.about || c.url || 'no snippet'); });
  try {
    const r = await fn({ domain: 'Disambiguate whether a Google Trends search refers to an NBA team.' }, q, { signal: AbortSignal.timeout(8000) });
    validateAnswers(q, r.answers);
    const rescued = candidates.filter((_, i) => r.answers[`nba_${i}`].noul >= JEV_THRESHOLDS.nbaTeamSignal);
    return [...base, ...rescued];
  } catch {
    return base;
  }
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

// Count each account once per name within the sample. No post text or account identifiers go to disk.
export function discussion(site, data, players, now) {
  const posts = site === 'Bluesky' ? data.posts.filter(x => x?.author && x.record && !x.labels?.length && !x.author.labels?.length)
    .map(x => [x.author.did, x.record.text, x.record.createdAt]) :
    data.filter(x => x?.account && typeof x.content === 'string' && !x.account.bot && !x.sensitive && !x.reblog && x.language === 'en')
      .map(x => [x.account.id, clean(x.content), x.created_at]);
  const rows = posts.filter(([id, text, at]) => typeof id === 'string' && id && typeof text === 'string' && text && Date.parse(at) >= now - 864e5 && Date.parse(at) <= now)
    .map(([source, title]) => ({ source, title, social: true }));
  return { site, accounts: new Set(rows.map(x => x.source)).size,
    names: countMentions(rows, players).map(x => ({ name: x.name, accounts: x.sources.length }))
      .sort((a, b) => b.accounts - a.accounts).slice(0, 8) };
}

export async function attention(players, prev) {
  const now = Date.now(), deadline = AbortSignal.timeout(10000), errors = [];
  const get = async (url, xml = false) => {
    deadline.throwIfAborted();
    const r = await fetch(url, { signal: AbortSignal.any([deadline, AbortSignal.timeout(4000)]),
      headers: { 'user-agent': 'BucketsHQ/1.0 (https://github.com/nicolas-found42/buckets-hq)' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const body = await readBody(r);
    return xml ? body : JSON.parse(body);
  };
  const google = pool(markets, 6, async market => {
    try {
      const xml = await get('https://trends.google.com/trending/rss?geo=' + market, true);
      return market === 'US' || market === 'CA'
        ? await disambiguateTrends(xml, market, players)
        : googleSearches(xml, market, players);
    } catch { errors.push('Google Trends ' + market); return null; }
  });
  const sites = {
    Bluesky: 'https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=%23NBA&limit=50&sort=latest&lang=en',
    Mastodon: 'https://mastodon.social/api/v1/timelines/tag/nba?limit=40',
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
  const [results, samples, pages] = await Promise.all([google, social, wiki]);
  const wikipedia = pages.filter(Boolean).sort((a, b) => b.change - a.change);
  if (pages.length !== wikipedia.length) errors.push('Wikipedia (' + (pages.length - wikipedia.length) + ' teams missing)');
  return { searches: results.flatMap(x => x || []), markets: markets.filter((m, i) => results[i]),
    social: samples.filter(Boolean), wikiDay: day(now), wikipedia, errors };
}
