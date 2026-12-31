import { evidenceStatus, statement } from '../dashboard/player-slots.js';
import { socialLead, sourceLabel } from '../dashboard/leads.js';
// Unified multi-source Player Profile builder for Buckets HQ.
// Consults ALL available source locations for every player involved in an idea:
//   1. NBA Warehouse (DuckDB career stats, highs, draft, honors, teams, salaries, matchups)
//   2. Basketball-Reference (cache-first #meta biography, accolades, career highs)
//   3. Wikipedia (biographical summary + daily readership pageviews)
//   4. Local News Wire (180+ RSS/API feeds + YouTube channel feeds)
//   5. Live Web Search (Keenable + TinyFish + Firecrawl, cached)
//   6. NBA History Archive (full-year NBA.com On This Day milestones + retired draw pool)
//   7. Trends & Attention Signals (HQ topic counts, 36-market Google Trends, YouTube, Bluesky/Mastodon, Wiki)
//   8. League & Recent Games (rosters, injuries, transactions/moves, recent box scores)
//   9. Local Saved Media (photos, clips, photo-search cache)
// Never touches private drafts, comments, keys, or account analytics.
import { slugify } from './store.mjs';
import {
  getKv, getPhotoSearchMap, getRecentSnapshots, getRetiredPool,
  getSavedPlayerProfile, getVaultCache, setVaultCache,
} from './db.mjs';
import { historyLink } from './history.mjs';
import { storyUrl } from './feeds.mjs';
import { listAssets } from './assets.mjs';
import { readBrefPage } from './bref.mjs';
import { samePage, search as webSearchApi } from './web.mjs';
import {
  PLAYER_ALIASES, canonicalPlayerName, extractPlayerMentions,
  playerDossier, warehousePlayerCollisions, warehouseStatus,
} from './warehouse.mjs';

const WIKI_UA = 'BucketsHQ/1.0 (https://github.com/nicolas-found42/buckets-hq)';
const BIO_CACHE_TTL_MS = 7 * 864e5;
const LIVE_CACHE_TTL_MS = 6 * 3600e3;
const GAMBLING_RX = /\b(?:betting|bets?|odds|props?|(?:over|under)[\s-]+\d+\.\d+|best picks|promo code|bonus code|sportsbook|bet365|draftkings|fanduel|kalshi|polymarket)\b/i;

// Single-word aliases too generic to match standalone in news/history without full name
const GENERIC_ALIASES = new Set([
  'pistol', 'magic', 'bird', 'king', 'truth', 'answer', 'dream', 'glove', 'logo', 'admiral',
  'iceman', 'mailman', 'beard', 'claw', 'joker', 'penny', 'grant', 'hill', 'love', 'west',
  'russ', 'melo', 'dame', 'klay', 'bosh', 'dirk', 'manu', 'peja', 'yao', 'mj', 'kd', 'kg',
  'ad', 'ai', 'cp3', 'sga', 'hali', 'sheed', 'zeke', 'nique', 'hondo', 'metta', 'amare',
]);

const rows = value => (Array.isArray(value) ? value.filter(x => x && typeof x === 'object') : []);
const fold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase();
const clean = (value, max = 460) => {
  if (typeof value !== 'string') return '';
  const flat = value.replace(/\s+/g, ' ').trim().toWellFormed();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1).replace(/\s+\S*$/, '').trim();
  return (cut || flat.slice(0, max - 1)) + '…';
};
const cleanSnippet = (value, max = 280) => clean(
  String(value || '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/__(.*?)__/g, '$1')
    .replace(/(^|\s)#+\s+/g, '$1'),
  max,
);
const escapeRx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Reverse index canonical player name -> curated aliases
const REVERSE_ALIASES = new Map();
for (const [alias, canonical] of Object.entries(PLAYER_ALIASES)) {
  const k = fold(canonical);
  if (!REVERSE_ALIASES.has(k)) REVERSE_ALIASES.set(k, new Set());
  REVERSE_ALIASES.get(k).add(alias);
}

let customFetchers = null;
/** Test injection seam for external Wikipedia & Web Search fetches without hitting the network. */
export function setProfileFetchers(fns) {
  customFetchers = fns || null;
}

function externalAllowed(opts = {}) {
  if (typeof opts.allowExternal === 'boolean') return opts.allowExternal;
  if (customFetchers) return true;
  if (process.env.HQ_ROOT && process.env.HQ_PROFILE_EXTERNAL !== '1') return false;
  return true;
}

/** Returns distinctive search aliases for a canonical player name (safe for word-boundary text matching). */
export function aliasesForPlayer(canonicalName, extra = []) {
  const canon = clean(canonicalName, 80);
  if (!canon) return [];
  const out = new Set([canon]);
  const known = REVERSE_ALIASES.get(fold(canon));
  if (known) {
    for (const a of known) {
      if (a.includes(' ') || a.includes('-') || (!GENERIC_ALIASES.has(a) && a.length >= 5)) {
        out.add(a);
      }
    }
  }
  for (const nick of extra || []) {
    const n = clean(nick, 60);
    const nf = fold(n);
    if (!n) continue;
    if (n.includes(' ') || n.includes('-') || (!GENERIC_ALIASES.has(nf) && nf.length >= 6)) {
      out.add(n);
    }
  }
  return [...out];
}

const normIdentity = name => fold(name).replace(/\./g, '').replace(/\s+/g, ' ').trim();
const HAS_SUFFIX_RX = /\s+(?:jr|sr|ii|iii|iv)$/i;

/** Exact normalized identity matcher for structured player-name fields (preserves Jr./Sr./II/III/IV suffixes). */
export function buildExactIdentityMatcher(canonicalName, extraAliases = []) {
  const accepted = new Set([normIdentity(canonicalName)]);
  for (const a of aliasesForPlayer(canonicalName, extraAliases)) {
    const n = normIdentity(a);
    if (n) accepted.add(n);
  }
  return candidate => {
    const n = normIdentity(candidate);
    return !!n && accepted.has(n);
  };
}

/** Builds a word-boundary matcher for a player's canonical name and distinctive nicknames in prose text. */
export function buildPlayerMatcher(canonicalName, extraAliases = []) {
  const names = aliasesForPlayer(canonicalName, extraAliases)
    .map(fold)
    .filter(s => s.length >= 4)
    .sort((a, b) => b.length - a.length);
  if (!names.length) return () => false;
  const parts = names.map(n => {
    const esc = escapeRx(n);
    // Avoid matching generational sons ("Gary Payton II", "Tim Hardaway Jr.") on a suffix-less parent name
    const suffixGuard = HAS_SUFFIX_RX.test(n.replace(/\./g, '')) ? '' : '(?!\\s+(?:jr\\.?|sr\\.?|ii|iii|iv)(?![\\p{L}\\d]))';
    return `${esc}(?:'s)?${suffixGuard}`;
  });
  const rx = new RegExp(`(?<![\\p{L}\\d])(?:${parts.join('|')})(?![\\p{L}\\d])`, 'iu');
  // Distinguish a player reference from LSU's venue, even in show notes.
  if (fold(canonicalName) === 'pete maravich') {
    return text => rx.test(fold(text).replace(/\b(?:pete )?maravich (?:assembly )?center\b/g, ''));
  }
  return text => rx.test(fold(text));
}

/** Loads shared local HQ snapshots once so batch profiling never re-reads from SQLite per player. */
export async function loadLocalCorpora() {
  const safe = (fn, fb) => { try { return fn(); } catch { return fb; } };
  const [assets] = await Promise.all([listAssets().catch(() => [])]);
  const news = safe(() => getRecentSnapshots('news', 3), []);
  const games = safe(() => getRecentSnapshots('games', 7), []);
  const league = safe(() => getRecentSnapshots('league', 2), []);
  const trends = safe(() => getRecentSnapshots('trends', 1), []);
  const roster = safe(() => getKv('league_rosters', {}), {});
  const history = safe(() => getKv('history_nba', {}), {});
  const retiredPool = safe(() => getRetiredPool(), { players: [] });
  const photoCache = safe(() => getPhotoSearchMap(), {});
  return { news, games, league, trends, roster, history, retiredPool, assets, photoCache };
}

export function profileCacheKey(canonicalName) {
  return slugify(canonicalName) || 'player';
}

function isBasketballWiki(summary) {
  if (!summary || summary.type === 'disambiguation' || !summary.extract) return false;
  const hay = `${summary.title || ''} ${summary.description || ''} ${summary.extract || ''}`;
  return /\b(basketball|nba|aba|wnba|naismith|point guard|shooting guard|small forward|power forward|center)\b/i.test(hay);
}

async function fetchWikipediaBio(canonicalName, { wikiFetch } = {}) {
  if (wikiFetch) return wikiFetch(canonicalName);
  if (customFetchers?.wikiFetch) return customFetchers.wikiFetch(canonicalName);
  const tryTitle = async title => {
    const url = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`;
    const r = await fetch(url, { headers: { 'user-agent': WIKI_UA }, signal: AbortSignal.timeout(4500) });
    if (!r.ok) return null;
    return r.json();
  };
  let data = await tryTitle(canonicalName).catch(() => null);
  if (!isBasketballWiki(data)) {
    const disambig = await tryTitle(`${canonicalName} (basketball)`).catch(() => null);
    if (isBasketballWiki(disambig)) data = disambig;
  }
  if (!isBasketballWiki(data)) return null;
  const pageTitle = data.titles?.canonical || canonicalName.replace(/ /g, '_');
  const pageUrl = data.content_urls?.desktop?.page || `https://en.wikipedia.org/wiki/${encodeURIComponent(pageTitle)}`;

  // Best-effort full Wikipedia plain-text biography + 10-day readership trend in parallel
  let pageviews = null;
  let fullText = '';
  const dayStr = offset => new Date(Date.now() - offset * 864e5).toISOString().slice(0, 10).replaceAll('-', '');
  const pvUrl = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(pageTitle)}/daily/${dayStr(10)}/${dayStr(1)}`;
  const fullUrl = `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&titles=${encodeURIComponent(pageTitle)}`;
  const [pvRes, fullRes] = await Promise.all([
    fetch(pvUrl, { headers: { 'user-agent': WIKI_UA }, signal: AbortSignal.timeout(3500) }).then(r => r.ok ? r.json() : null).catch(() => null),
    fetch(fullUrl, { headers: { 'user-agent': WIKI_UA }, signal: AbortSignal.timeout(4500) }).then(r => r.ok ? r.json() : null).catch(() => null),
  ]);
  try {
    const items = rows(pvRes?.items).filter(i => Number.isSafeInteger(i.views)).sort((a, b) => String(a.timestamp).localeCompare(String(b.timestamp)));
    if (items.length >= 4) {
      const last = items.at(-1);
      const prior = items.slice(0, -1);
      const avg = prior.reduce((s, x) => s + x.views, 0) / prior.length;
      const ts = String(last.timestamp || '').slice(0, 8);
      pageviews = {
        date: ts.length === 8 ? `${ts.slice(0, 4)}-${ts.slice(4, 6)}-${ts.slice(6, 8)}` : '',
        views: last.views,
        average: Math.round(avg),
        change: avg > 0 ? Math.round(100 * (last.views / avg - 1)) : null,
      };
    }
  } catch { /* non-fatal */ }
  try {
    const pages = Object.values(fullRes?.query?.pages || {});
    const rawExtract = pages.find(p => typeof p?.extract === 'string')?.extract || '';
    if (rawExtract.length > 200) fullText = rawExtract.slice(0, 18000).trim();
  } catch { /* non-fatal */ }

  return {
    title: clean(data.title, 120),
    description: clean(data.description, 160),
    extract: clean(data.extract, 650),
    fullText,
    url: storyUrl(pageUrl),
    pageviews,
    fetchedAt: new Date().toISOString(),
  };
}

async function fetchPlayerWebNews(canonicalName, { webSearch } = {}) {
  const fn = webSearch || customFetchers?.webSearch || webSearchApi;
  try {
    const res = await fn(`"${canonicalName}" NBA basketball`, { limit: 8 });
    const items = rows(res?.results)
      .filter(r => r.url && r.title && !GAMBLING_RX.test(`${r.title} ${r.text || ''} ${r.url}`))
      .slice(0, 6)
      .map(r => ({
        title: clean(r.title, 200),
        snippet: cleanSnippet(r.text, 280),
        section: r.section, source: r.source,
        date: clean(r.date, 20),
        url: storyUrl(r.url),
        by: Array.isArray(r.by) ? r.by.join('+') : clean(r.by, 40) || 'Web',
      }))
      .filter(r => r.url && r.title);
    return { items, fetchedAt: new Date().toISOString() };
  } catch {
    return null;
  }
}

function collectLocalNews(corpora, matches) {
  const articles = [], videos = [];
  const seenUrl = new Set();
  for (const day of corpora.news || []) {
    for (const item of rows(day?.items)) {
      if (typeof item.title !== 'string' || socialLead(item)) continue;
      const hay = `${item.title} ${item.summary || ''}`;
      if (!matches(hay)) continue;
      const url = storyUrl(item.url);
      const dedupeKey = url ? samePage(url) : fold(item.title);
      if (seenUrl.has(dedupeKey)) continue;
      seenUrl.add(dedupeKey);
      const entry = {
        date: clean(item.published, 10),
        source: clean(item.source, 60),
        byline: clean(item.byline, 100), credit: clean(item.credit, 80),
        section: clean(item.section, 40),
        title: clean(item.title, 220),
        summary: clean(item.summary, 240),
        speculative: !!item.speculative,
        views: Number.isFinite(item.views) ? item.views : null,
        url,
      };
      if (item.section === 'Video') videos.push(entry);
      else articles.push(entry);
    }
  }
  return {
    articles: articles.slice(0, 8),
    videos: videos.sort((a, b) => (b.views || 0) - (a.views || 0)).slice(0, 6),
    seenUrl,
  };
}

function collectLocalHistory(corpora, canonicalName, matches) {
  const milestones = [];
  const days = corpora.history?.days || {};
  for (const [mmdd, events] of Object.entries(days)) {
    if (!/^\d\d-\d\d$/.test(mmdd)) continue;
    for (const e of rows(events)) {
      if (!Number.isInteger(e.year) || !clean(e.text)) continue;
      if (!matches(e.text)) continue;
      milestones.push({
        date: `${e.year}-${mmdd}`,
        year: e.year,
        text: clean(e.text, 380),
        url: historyLink(Number(mmdd.slice(0, 2))),
      });
    }
  }
  milestones.sort((a, b) => b.year - a.year || b.date.localeCompare(a.date));
  const inRetiredPool = rows(corpora.retiredPool?.players?.map(name => ({ name })))
    .some(x => fold(x.name) === fold(canonicalName));
  return { milestones: milestones.slice(0, 10), inRetiredPool };
}

function collectLocalTrends(corpora, canonicalName, teamNames, matches, exactMatch) {
  const snap = corpora.trends?.[0] || {};
  const date = clean(snap.date, 16);
  const topic = rows(snap.topics).find(t => exactMatch(t.name)) || null;
  const searches = rows(snap.searches)
    .filter(q => matches(`${q.term || q.name || q.title || ''} ${q.about || ''}`))
    .slice(0, 5)
    .map(q => ({
      date,
      market: clean(q.market || 'US', 8),
      term: clean(q.term || q.name || q.title, 120),
      traffic: clean(q.traffic, 30),
      about: clean(q.about, 180),
      url: storyUrl(q.url),
    }));
  const videos = rows(snap.videos)
    .filter(v => matches(v.title))
    .slice(0, 5)
    .map(v => ({
      date: clean(v.published, 10) || date,
      source: clean(v.source, 60),
      title: clean(v.title, 200),
      views: Number.isFinite(v.views) ? v.views : null,
      url: storyUrl(v.url),
    }));
  const social = [];
  for (const s of rows(snap.social)) {
    for (const n of rows(s.names)) {
      if (exactMatch(n.name)) {
        social.push({ site: clean(s.site, 30), accounts: n.accounts, totalAccounts: s.accounts, date });
      }
    }
  }
  const teamSet = new Set((teamNames || []).map(t => fold(t).split(' ').at(-1)).filter(Boolean));
  const teamWiki = rows(snap.wikipedia)
    .filter(w => {
      const nick = fold(w.team).split(' ').at(-1);
      return nick && teamSet.has(nick);
    })
    .slice(0, 2)
    .map(w => ({
      date: clean(w.date, 16) || date,
      team: clean(w.team, 60),
      views: w.views,
      change: w.change,
      url: storyUrl(w.url),
    }));
  return {
    date,
    topic: topic ? {
      name: topic.name,
      stories: topic.stories,
      before: topic.before ?? null,
      outlets: Array.isArray(topic.sources) ? topic.sources.length : 1,
      sample: clean(topic.sample, 180),
      url: storyUrl(topic.url),
    } : null,
    searches,
    videos,
    social,
    teamWiki,
  };
}

function collectLocalLeagueAndGames(corpora, canonicalName, matches, exactMatch) {
  const rosterHit = rows(corpora.roster?.players).find(a => exactMatch(a.name)) || null;
  const injuries = [];
  const moves = [];
  for (const day of corpora.league || []) {
    for (const i of rows(day?.injuries)) {
      if (!i.player) continue;
      if (exactMatch(i.player)) {
        injuries.push({ date: clean(day.date, 16), player: clean(i.player, 80), team: clean(i.team, 60), status: clean(i.status, 40), note: clean(i.note, 220) });
      }
    }
    for (const m of rows(day?.moves)) {
      if (matches(m.what)) {
        moves.push({ date: clean(m.date || day.date, 16), team: clean(m.team, 60), what: clean(m.what, 240) });
      }
    }
  }
  const recentGames = [];
  for (const day of corpora.games || []) {
    for (const g of rows(day?.games)) {
      if (!g.final) continue;
      for (const pl of rows(g.players)) {
        if (exactMatch(pl.name)) {
          recentGames.push({
            date: clean(day.date, 16),
            player: clean(pl.name, 80),
            matchup: `${g.away?.name || ''} ${g.away?.score ?? ''} at ${g.home?.name || ''} ${g.home?.score ?? ''}`.trim(),
            team: clean(pl.team, 12),
            pts: pl.pts, reb: pl.reb, ast: pl.ast,
            fgm: pl.fgm, fga: pl.fga,
            url: storyUrl(g.url),
          });
        }
      }
    }
  }
  return {
    rosterAvailable: Array.isArray(corpora.roster?.players),
    roster: rosterHit ? { team: rosterHit.team, abbr: rosterHit.abbr || '', jersey: rosterHit.jersey ?? null, asOf: clean(corpora.roster?.at, 16) } : null,
    injuries: injuries.slice(0, 3),
    moves: moves.slice(0, 4),
    recentGames: recentGames.slice(0, 4),
  };
}

function collectLocalMedia(corpora, matches) {
  const localPhotos = [], localClips = [];
  for (const a of corpora.assets || []) {
    const hay = `${a.title || ''} ${String(a.file || '').replace(/[_-]+/g, ' ')}`;
    if (!matches(hay)) continue;
    const entry = { file: a.file, title: clean(a.title || a.file, 140), rights: a.rights || 'unknown' };
    if (a.kind === 'video') localClips.push(entry);
    else localPhotos.push(entry);
  }
  let cachedPhotos = 0;
  for (const item of Object.values(corpora.photoCache || {})) {
    if (item && typeof item === 'object' && matches(`${item.name || ''} ${item.about || ''}`)) cachedPhotos++;
  }
  return { localPhotos: localPhotos.slice(0, 4), localClips: localClips.slice(0, 3), cachedPhotos };
}

export function createBrefBudget(maxLive = 2) {
  let remaining = Math.max(0, Number(maxLive) || 0);
  let tail = Promise.resolve();
  return {
    get remaining() { return remaining; },
    run(url) {
      const job = tail.then(async () => {
        if (remaining <= 0) return null;
        const page = await readBrefPage(url);
        if (page && !page.by?.includes('cached')) remaining = Math.max(0, remaining - 1);
        return page;
      });
      tail = job.catch(() => {});
      return job;
    },
  };
}

/**
 * Builds or loads a complete multi-source Player Profile for a single player.
 * Consults NBA Warehouse, Basketball-Reference, Wikipedia, Local News Wire, Live Web Search,
 * NBA History Archive, Trends (HQ/Google/YouTube/Social/Wiki), League/Games, and Local Media.
 */
export async function getPlayerProfile(nameOrId, opts = {}) {
  const {
    corpora: sharedCorpora,
    refresh = false,
    includeWeb = true,
    includeWiki = true,
    includeBref = true,
    brefBudget = null,
    includeCollisions = false,
    wikiFetch,
    webSearch,
  } = opts;
  const allowExt = externalAllowed(opts);

  const rawQuery = typeof nameOrId === 'number' ? nameOrId : canonicalPlayerName(nameOrId);
  if (!rawQuery && rawQuery !== 0) return { found: false, sourcesConsulted: [] };

  const [corpora, whSt] = await Promise.all([
    sharedCorpora ? Promise.resolve(sharedCorpora) : loadLocalCorpora(),
    warehouseStatus().catch(() => ({ available: false })),
  ]);

  let dossier = null;
  if (whSt?.available) {
    dossier = await playerDossier(rawQuery, { refresh }).catch(() => null);
    if (!dossier?.found) dossier = null;
  }

  const canonicalName = dossier?.player?.name || (typeof rawQuery === 'string' ? rawQuery : '');
  if (!canonicalName) return { found: false, sourcesConsulted: [] };

  // Verify player identity before hitting external Web Search so non-player phrases (e.g. "NBA Warehouse")
  // never become bogus player profiles.
  const preRosterHit = rows(corpora.roster?.players).some(a => normIdentity(a.name) === normIdentity(canonicalName));
  const preRetiredHit = rows(corpora.retiredPool?.players?.map(n => ({ n }))).some(x => normIdentity(x.n) === normIdentity(canonicalName));
  const knownAliasHit = REVERSE_ALIASES.has(fold(canonicalName));
  let identityConfirmed = !!(dossier || preRosterHit || preRetiredHit || knownAliasHit);

  if (dossier?.career?.Regular?.games) opts.onRecords?.({name:canonicalName,career:dossier.career});

  // Read SQLite cache for slow external fields (Wikipedia bio/views, BRef bio, Web news)
  // Same-name players can have different BRef pages, even in the same season.
  const personId = dossier?.player?.personId;
  const cacheKey = personId == null ? profileCacheKey(canonicalName) : `person:${personId}`;
  const cached = !refresh ? getVaultCache('profile', cacheKey, null) : null;
  const now = Date.now();
  const freshBio = cached?.wikipedia && (now - Date.parse(cached.wikipedia.fetchedAt || 0) < BIO_CACHE_TTL_MS);
  const freshWeb = cached?.web && (now - Date.parse(cached.web.fetchedAt || 0) < LIVE_CACHE_TTL_MS);
  const freshBref = cached?.bref && (!opts.terminal || Array.isArray(cached.bref.series)) && (now - Date.parse(cached.bref.fetchedAt || 0) < BIO_CACHE_TTL_MS);

  // If player identity isn't confirmed by Warehouse/Roster/Aliases yet, check Wikipedia first before Web Search
  let wikipedia = freshBio ? cached.wikipedia : null;
  if (!identityConfirmed) {
    if (includeWiki && allowExt && !wikipedia) {
      wikipedia = await fetchWikipediaBio(canonicalName, { wikiFetch }).catch(() => null);
    }
    if (wikipedia) identityConfirmed = true;
    else return { found: false, sourcesConsulted: [] };
  }

  // Parallel fetch across external & deep sources (never blocking if one fails)
  const fetchBref = () => {
    if (!includeBref || !dossier?.player?.brefUrl || freshBref) return Promise.resolve(null);
    if (brefBudget) return brefBudget.run(dossier.player.brefUrl).catch(() => null);
    return readBrefPage(dossier.player.brefUrl).catch(() => null);
  };
  const [brefPage, fetchedWiki, webRes, collisionRes] = await Promise.all([
    fetchBref(),
    (includeWiki && allowExt && !wikipedia)
      ? fetchWikipediaBio(canonicalName, { wikiFetch }).catch(() => null)
      : Promise.resolve(wikipedia),
    (includeWeb && allowExt && !freshWeb)
      ? fetchPlayerWebNews(canonicalName, { webSearch }).catch(() => null)
      : Promise.resolve(freshWeb ? cached.web : null),
    (includeCollisions && whSt?.available)
      ? warehousePlayerCollisions([canonicalName], 1).catch(() => null)
      : Promise.resolve(null),
  ]);
  wikipedia = fetchedWiki || wikipedia;

  const bref = brefPage?.parsed ? {
    url: brefPage.url,
    by: brefPage.by,
    bio: brefPage.parsed.bio || null,
    ledger: brefPage.parsed.ledger || [],
    series: brefPage.parsed.series || [],
    preNBA: brefPage.parsed.preNBA || [],
    regHighs: brefPage.parsed.regHighs || null,
    poHighs: brefPage.parsed.poHighs || null,
    careerPerGame: brefPage.parsed.careerPerGame ? {
      games: brefPage.parsed.careerPerGame.games,
      ppg: brefPage.parsed.careerPerGame.pts_per_g,
      rpg: brefPage.parsed.careerPerGame.trb_per_g,
      apg: brefPage.parsed.careerPerGame.ast_per_g,
      fgPct: brefPage.parsed.careerPerGame.fg_pct,
      fg3Pct: brefPage.parsed.careerPerGame.fg3_pct,
    } : null,
    fetchedAt: new Date().toISOString(),
  } : (freshBref ? cached.bref : null);

  // Persist external enrichment cache in SQLite vault_cache
  if ((wikipedia && !freshBio) || (webRes && !freshWeb) || (bref && !freshBref)) {
    try {
      setVaultCache('profile', cacheKey, {
        name: canonicalName,
        updatedAt: new Date().toISOString(),
        wikipedia: wikipedia || cached?.wikipedia || null,
        web: webRes || cached?.web || null,
        bref: bref || cached?.bref || null,
      });
    } catch { /* ignore */ }
  }

  const extraNicknames = bref?.bio?.nicknames || [];
  const aliases = aliasesForPlayer(canonicalName, extraNicknames);
  const matches = buildPlayerMatcher(canonicalName, extraNicknames);
  const exactMatch = buildExactIdentityMatcher(canonicalName, extraNicknames);

  // Gather ALL local corpora for this player
  const localNews = collectLocalNews(corpora, matches);
  const localHistory = collectLocalHistory(corpora, canonicalName, matches);
  const teamNames = [
    ...(dossier?.teams || []).map(t => t.team),
  ];
  const league = collectLocalLeagueAndGames(corpora, canonicalName, matches, exactMatch);
  if (league.roster?.team) teamNames.push(league.roster.team);
  const trends = collectLocalTrends(corpora, canonicalName, teamNames, matches, exactMatch);
  const media = collectLocalMedia(corpora, matches);

  // Merge local news + YouTube videos + web search articles (deduped by URL)
  const webArticles = (webRes?.items || []).filter(w =>
    !localNews.seenUrl.has(samePage(w.url)) && matches(w.title + ' ' + w.snippet));
  const mergedVideos = [...trends.videos];
  for (const v of localNews.videos) {
    if (!mergedVideos.some(x => x.url && v.url && samePage(x.url) === samePage(v.url))) {
      mergedVideos.push(v);
    }
  }

  const pInfo = dossier?.player || {};
  const bBio = bref?.bio || {};
  const active = !!league.roster || (pInfo.toYear != null && pInfo.toYear >= new Date().getFullYear() - 1);
  const bio = {
    name: canonicalName,
    aliases,
    active,
    fromYear: pInfo.fromYear ?? null,
    toYear: pInfo.toYear ?? null,
    birthDate: pInfo.birthDate || null,
    born: bBio.born || null,
    died: bBio.died || null,
    position: bBio.position || null,
    shoots: bBio.shoots || null,
    height: bBio.height || null,
    weight: bBio.weight || null,
    college: bBio.college || dossier?.draft?.college || null,
    highSchool: bBio.highSchool || null,
    relatives: bBio.relatives || null,
    draft: bBio.draft || (dossier?.draft ? `#${dossier.draft.overall ?? dossier.draft.pick} overall in ${dossier.draft.year} (${dossier.draft.team})` : null),
    nbaDebut: bBio.nbaDebut || null,
    hallOfFame: bBio.hallOfFame || null,
    accolades: bBio.accolades || [],
    currentTeam: league.roster?.team || null,
    currentJersey: league.roster?.jersey ?? null,
    summary: wikipedia?.extract || '',
    description: wikipedia?.description || '',
    wikipediaUrl: wikipedia?.url || '',
    brefUrl: pInfo.brefUrl || bref?.url || '',
  };

  const kryptonite = collisionRes?.collisions?.[0]?.kryptonite || null;
  const sourcesConsulted = [];
  const noteSource = (name, hits, status = 'ok') => sourcesConsulted.push({ name, hits, status });
  noteSource('NBA Warehouse', dossier ? 1 : 0, whSt?.available ? (dossier ? 'hit' : 'no_match') : 'unavailable');
  noteSource('Basketball-Reference', bref ? 1 : 0, bref ? 'hit' : (dossier?.player?.brefUrl ? 'no_match' : 'skipped'));
  noteSource('Wikipedia', wikipedia ? 1 : 0, allowExt ? (wikipedia ? 'hit' : 'no_match') : 'offline');
  noteSource('News Wire', localNews.articles.length + localNews.videos.length, localNews.articles.length + localNews.videos.length ? 'hit' : 'no_match');
  noteSource('Web Search', webArticles.length, allowExt ? (webRes ? (webArticles.length ? 'hit' : 'no_match') : 'unavailable') : 'offline');
  noteSource('History Archive', localHistory.milestones.length, localHistory.milestones.length ? 'hit' : 'no_match');
  const trendHits = (trends.topic ? 1 : 0) + trends.searches.length + mergedVideos.length + trends.social.length + (wikipedia?.pageviews ? 1 : 0) + trends.teamWiki.length;
  noteSource('Trends & Social', trendHits, trendHits ? 'hit' : 'no_match');
  const leagueHits = (league.roster ? 1 : 0) + league.injuries.length + league.moves.length + league.recentGames.length;
  noteSource('League & Games', leagueHits, leagueHits ? 'hit' : 'no_match');
  const mediaHits = media.localPhotos.length + media.localClips.length + (media.cachedPhotos ? 1 : 0);
  noteSource('Local Media', mediaHits, mediaHits ? 'hit' : 'no_match');

  const found = !!(dossier || bref || wikipedia || league.roster || localHistory.inRetiredPool);
  return {
    found,
    name: canonicalName,
    personId: pInfo.personId ?? null,
    coverageThrough: dossier?.coverageThrough || null,
    bio,
    career: dossier?.career || null,
    aba: dossier?.aba || null,
    regularHighs: dossier?.regularHighs || [],
    playoffHighs: dossier?.playoffHighs || [],
    draft: dossier?.draft || null,
    allStars: dossier?.allStars ?? 0,
    mvps: dossier?.mvps ?? 0,
    honors: dossier?.honors || [],
    topAwardVotes: dossier?.topAwardVotes || [],
    teams: dossier?.teams || [],
    salaries: dossier?.salaries || null,
    kryptonite,
    bref,
    wikipedia,
    news: {
      local: localNews.articles,
      web: webArticles,
    },
    history: localHistory,
    trends: {
      ...trends,
      videos: mergedVideos.slice(0, 6),
      playerWikipedia: wikipedia?.pageviews ? {
        ...wikipedia.pageviews,
        url: wikipedia.url,
      } : null,
    },
    league,
    media,
    sourcesConsulted,
  };
}

/**
 * Converts a unified Player Profile into compact (<480 char) single-record evidence items
 * across ALL populated source locations so refinement & Jev verification can cite each source independently.
 */
export function profileToEvidenceRecords(profile) {
  if (!profile?.found) return [];
  const records = [];
  const seen = new Set();
  const push = (kind, text, url = '', score = 88, speculative = false) => {
    const t = clean(text, 470);
    if (!t) return;
    const key = `${kind}:${t}`;
    if (seen.has(key)) return;
    seen.add(key);
    records.push({ kind, text: t, url: storyUrl(url), score, ...(speculative && { speculative: true }) });
  };

  const name = profile.name;

  // 1. Wikipedia Biography & Readership
  if (profile.wikipedia?.extract) {
    const desc = profile.wikipedia.description ? ` (${profile.wikipedia.description})` : '';
    push('Wikipedia', `Wikipedia biography (${name}${desc}): ${profile.wikipedia.extract}`, profile.wikipedia.url, 94);
  }
  if (profile.trends?.playerWikipedia?.views != null) {
    const pw = profile.trends.playerWikipedia;
    const chg = pw.change != null ? ` (${pw.change > 0 ? '+' : ''}${pw.change}% vs 7-day avg ${pw.average})` : '';
    push('Wikipedia', `Wikipedia readership (${pw.date}): ${name} article drew ${pw.views.toLocaleString()} daily views${chg}.`, pw.url, 86);
  }

  // 2. Basketball-Reference Biography & Accolades
  if (profile.bref?.bio) {
    const b = profile.bref.bio;
    const bits = [
      b.nicknames?.length && `Nicknames: ${b.nicknames.join(', ')}`,
      b.position && b.position,
      b.height && `${b.height}${b.weight ? ', ' + b.weight : ''}`,
      b.born && `Born ${b.born}`,
      b.died && `Died ${b.died}`,
      b.college && `College: ${b.college}`,
      b.draft && `Draft: ${b.draft}`,
      b.hallOfFame && `Hall of Fame: ${b.hallOfFame}`,
      b.accolades?.length && `Accolades: ${b.accolades.slice(0, 6).join(', ')}`,
    ].filter(Boolean);
    if (bits.length) {
      push('Basketball-Reference', `Basketball-Reference bio (${name}): ${bits.join(' · ')}.`, profile.bref.url, 95);
    }
  }

  // 3. NBA Warehouse Career Resume / Honors / Teams (supplementary to career highs)
  if (profile.teams?.length || profile.honors?.length) {
    const teamsStr = profile.teams?.length
      ? `Teams: ${profile.teams.map(t => `${t.team} (${t.from}–${t.to}, ${t.games} G)`).join(', ')}.`
      : '';
    const honorsStr = profile.honors?.length
      ? `Honors: ${profile.honors.map(h => `${h.count}× ${h.honor}${h.team ? ' ' + h.team : ''}`).join(', ')}.`
      : '';
    const draftStr = profile.draft
      ? `Draft: #${profile.draft.overall ?? profile.draft.pick} overall in ${profile.draft.year} (${profile.draft.team}${profile.draft.college ? ', ' + profile.draft.college : ''}).`
      : '';
    const body = [draftStr, honorsStr, teamsStr].filter(Boolean).join(' ');
    if (body) push('NBA Warehouse', `NBA Warehouse career profile (${name}): ${body}`, profile.bio?.brefUrl, 90);
  }

  // 4. NBA.com History Archive milestones for this player
  for (const m of (profile.history?.milestones || []).slice(0, 4)) {
    push('History', `${m.date} · ${m.text}`, m.url, 92);
  }

  // 5. Local News Wire articles for this player
  for (const n of (profile.news?.local || []).slice(0, 4)) {
    push(n.section === 'Podcasts' ? 'Podcasts' : 'News', [n.date, sourceLabel(n), n.speculative && 'Rumor', n.title, n.summary].filter(Boolean).join(' · '), n.url, 91, n.speculative);
  }

  // 6. Live Web Search articles for this player
  for (const w of (profile.news?.web || []).slice(0, 4)) {
    push('Web', [w.date, w.by, w.title, w.snippet].filter(Boolean).join(' · '), w.url, 89);
  }

  // 7. Trends, YouTube, Google Trends, Social attached to this player
  if (profile.trends?.topic) {
    const t = profile.trends.topic;
    push('Trends', [profile.trends.date, `${t.name} in ${t.stories} stories across ${t.outlets} HQ outlets`, t.sample].filter(Boolean).join(' · '), t.url, 88);
  }
  for (const q of (profile.trends?.searches || []).slice(0, 2)) {
    push('Google Trends', [q.date, q.market, q.term, q.traffic, q.about].filter(Boolean).join(' · '), q.url, 87);
  }
  for (const v of (profile.trends?.videos || []).slice(0, 3)) {
    push('YouTube', [v.date, v.source, v.title, v.views != null && `${v.views.toLocaleString()} views`].filter(Boolean).join(' · '), v.url, 86);
  }
  for (const s of (profile.trends?.social || []).slice(0, 2)) {
    push('Social', `${s.date || ''} ${s.site}: ${name} mentioned by ${s.accounts} of ${s.totalAccounts} sampled NBA accounts.`.trim(), '', 85);
  }

  // 8. Current League Status & Recent Games
  if (profile.league?.roster) {
    const r = profile.league.roster;
    push('Roster', [r.asOf, r.team, name, r.jersey != null ? `#${r.jersey}` : ''].filter(Boolean).join(' · '), '', 82);
  }
  for (const inj of (profile.league?.injuries || []).slice(0, 2)) {
    push('Injuries', [inj.date, inj.team, inj.player || name, inj.status, inj.note].filter(Boolean).join(' · '), 'https://www.espn.com/nba/injuries', 88);
  }
  for (const mv of (profile.league?.moves || []).slice(0, 2)) {
    push('Moves', [mv.date, mv.team, mv.what].filter(Boolean).join(' · '), 'https://www.espn.com/nba/transactions', 86);
  }
  for (const g of (profile.league?.recentGames || []).slice(0, 2)) {
    push('Box scores', `${g.date} ${g.matchup} · ${g.player || name} (${g.team}) ${g.pts} PTS, ${g.reb} REB, ${g.ast} AST (${g.fgm}-${g.fga} FG)`, g.url, 85);
  }

  // 9. Saved SQLite Player Dossier (verified facts, quotes, myths, co-mention stories)
  try {
    const saved = getSavedPlayerProfile(profile.personId ?? profile.name);
    for (const scan of (saved?.profile?.terminal?.discovery || []).filter(s=>s.ocr).slice(0,3)) {
      push('Newspaper OCR', `${name} · ${scan.title} · ${scan.date} · Check scan before use. ${scan.passage}`, scan.url, 78, true);
    }
    const facts = saved?.profile?.terminal?.ref?.facts || {};
    const prioritySlots = ['Public contrast', 'Signature move', 'Tactics', 'Self 1', 'Witness 1', 'Claim 1', 'Foil', 'Running mate'];
    for (const slot of prioritySlots) {
      const f = facts[slot];
      if (evidenceStatus(f) !== 'Verified') continue;
      push('Saved Dossier', `${name} (${slot} · ${statement(f)})`, f.url, 93);
    }
    const stories = saved?.profile?.terminal?.comentionStories || {};
    for (const [entity, st] of Object.entries(stories).slice(0, 2)) {
      if (!st?.story) continue;
      push('Co-mention Story', `${name} + ${entity} (${st.relationship || 'storyline'}): ${st.story}`, st.sampleUrl || '', 87, true);
    }
  } catch { /* non-fatal if db unavailable */ }

  return records;
}

/** Compact JSON-safe summary of a Player Profile for prompts, Idea Engine cards, and Dashboard UI. */
export function summarizeProfile(profile) {
  if (!profile?.found) return null;
  const reg = profile.career?.Regular;
  return {
    name: profile.name,
    active: !!profile.bio?.active,
    span: profile.bio?.fromYear ? `${profile.bio.fromYear}–${profile.bio.toYear || ''}` : '',
    position: profile.bio?.position || '',
    height: profile.bio?.height || '',
    draft: profile.bio?.draft || '',
    hallOfFame: profile.bio?.hallOfFame || '',
    accolades: (profile.bio?.accolades || []).slice(0, 5),
    careerLine: reg ? `${reg.ppg} PPG, ${reg.rpg} RPG, ${reg.apg} APG (${reg.games} G, high ${reg.careerHighPts ?? reg.maxPts} PTS)` : '',
    bioSummary: clean(profile.bio?.summary || profile.bio?.description || '', 260),
    wikipediaUrl: profile.bio?.wikipediaUrl || '',
    brefUrl: profile.bio?.brefUrl || '',
    newsCount: (profile.news?.local?.length || 0) + (profile.news?.web?.length || 0),
    topNews: [...(profile.news?.local || []), ...(profile.news?.web || [])].filter(n => !n.speculative && n.section !== 'Podcasts').slice(0, 3).map(n => ({
      title: n.title, source: n.source || n.by || 'Web', date: n.date || '', url: n.url || '',
    })),
    historyCount: profile.history?.milestones?.length || 0,
    topHistory: (profile.history?.milestones || []).slice(0, 3).map(m => ({
      date: m.date, text: clean(m.text, 180), url: m.url || '',
    })),
    trendsSummary: [
      profile.trends?.topic && `${profile.trends.topic.stories} stories across ${profile.trends.topic.outlets} outlets`,
      profile.trends?.searches?.length && `Google Trends (${profile.trends.searches.map(s => s.market).join(',')})`,
      profile.trends?.videos?.length && `${profile.trends.videos.length} YouTube clips`,
      profile.trends?.social?.length && profile.trends.social.map(s => `${s.accounts} ${s.site}`).join(', '),
      profile.trends?.playerWikipedia?.views != null && `Wiki ${profile.trends.playerWikipedia.views.toLocaleString()} views/day${profile.trends.playerWikipedia.change != null ? ` (${profile.trends.playerWikipedia.change > 0 ? '+' : ''}${profile.trends.playerWikipedia.change}%)` : ''}`,
    ].filter(Boolean),
    currentTeam: profile.bio?.currentTeam || '',
    injuries: (profile.league?.injuries || []).slice(0, 1),
    mediaCount: (profile.media?.localPhotos?.length || 0) + (profile.media?.localClips?.length || 0),
    sourcesConsulted: profile.sourcesConsulted || [],
    ...(() => {
      try {
        const saved = getSavedPlayerProfile(profile.personId ?? profile.name);
        if (!saved?.profile?.terminal) return {};
        const facts = Object.fromEntries(Object.entries(saved.profile.terminal.ref?.facts || {})
          .filter(([, f]) => evidenceStatus(f) === 'Verified'));
        return {
          savedDossier: {
            updatedAt: saved.updatedAt,
            tagline: clean(facts.Tactics?.text || '', 160),
            signatureMove: clean(facts['Signature move']?.text || '', 180),
            publicContrast: clean(facts['Public contrast']?.text || '', 180),
            topQuote: facts['Self 1']?.verbatim ? facts['Self 1'].text : '',
            topMyth: facts['Claim 1'] ? clean(`${facts['Claim 1'].text} [${facts['Claim 1'].detail || ''}]`, 180) : '',
          },
        };
      } catch {
        return {};
      }
    })(),
  };
}

/** Loads Player Profiles for a list of canonical player names, sharing one local-corpora read. */
export async function getPlayerProfilesForNames(names = [], opts = {}) {
  const unique = [];
  const seen = new Set();
  for (const n of names) {
    const canon = canonicalPlayerName(n);
    const k = fold(canon);
    if (!canon || seen.has(k)) continue;
    seen.add(k);
    unique.push(canon);
    if (unique.length >= (opts.maxPlayers || 6)) break;
  }
  if (!unique.length) return [];
  const corpora = opts.corpora || await loadLocalCorpora();
  const profiles = await Promise.all(unique.map(name => getPlayerProfile(name, { ...opts, corpora }).catch(() => null)));
  return profiles.filter(p => p?.found);
}

/** Extracts player mentions from arbitrary idea text and returns their unified Player Profiles. */
export async function getPlayerProfilesForText(text, opts = {}) {
  const { resolved } = extractPlayerMentions(String(text || ''));
  const names = resolved.map(r => r.canonical);
  return getPlayerProfilesForNames(names, opts);
}
