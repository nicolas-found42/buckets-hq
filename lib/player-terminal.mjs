import { createHash } from 'node:crypto';
import { titleKey } from '../dashboard/leads.js';
import { prepareStats } from '../dashboard/player-stats.js';
import { axes, triggers, periods, pulse } from '../dashboard/player-pulse.js';
import {
  getSnapshot, listSnapshotDates, getKv,
  getSavedPlayerProfile, savePlayerProfile, withTx,
} from './db.mjs';
import { storyUrl } from './feeds.mjs';
import { extractTeamMentionSpans, FRANCHISES } from './franchises.mjs';
import { buildPlayerMatcher, getPlayerProfile } from './player-profile.mjs';
import { playerLedger, PLAYER_ALIASES } from './warehouse.mjs';
import { samePage } from './web.mjs';
import { discover, expandSourcesForProfile, fetchSelectedArticles } from './player-sources.mjs';
import { referenceFor } from './player-references.mjs';
import { slugify } from './store.mjs';
import {
  populateProfileWithPipeline,
  PROFILE_SECTIONS,
  SLOT_SECTION_MAP,
  stage7DeltaTriage,
} from './player-jev-pipeline.mjs';
import { ask as defaultJevAsk } from './jev.mjs';

export const PROFILE_SCHEMA_VERSION = 2;

const signals = [
  /\b(?:greatest|legendary|unreal|incredible|historic|iconic|brilliant|dominant|goat)\b/gi,
  /\b(?:efficient|wins?|won|record|leads?|clutch|excellent|impressive|praise|elite|mvp)\b/gi,
  /\b(?:struggles?|criticized|loss|loses?|misses|overrated|flaw|poor|disappointing|doubt)\b/gi,
  /\b(?:feud|backlash|controversy|controversial|slams?|blasts?|ejected|hostile|fraud)\b/gi,
  /\b(?:remember|anniversary|throwback|nostalgia|legacy|what if|look back|flashback)\b/gi,
  /\b(?:funny|jokes?|laughs?|meme|hilarious|beloved|banter)\b/gi,
];
const topics = [/./, /legacy|greatest|debate|ranked|anniversary|hall of fame/i, /says|said|quote|interview|reveals/i,
  /trade|signs?|business|deal|waived|contract/i, /injur|surgery|health|return from|fracture/i, /movie|film|podcast|music|documentary|viral/i];

export function classify(text) {
  const hits = signals.map(rx => (text.match(rx) || []).length);
  const count = hits.reduce((a, b) => a + b, 0);
  const mix = hits.map(n => count ? 100 * n / count : 0);
  const polarity = [1, .65, -.65, -1, .15, .3];
  return {
    mix,
    net: count ? mix.reduce((n, x, i) => n + x * polarity[i], 0) : null,
    axis: count ? axes[hits.indexOf(Math.max(...hits))] : 'Unclassified',
    trigger: triggers[topics.findLastIndex(rx => rx.test(text))] || triggers[0],
  };
}

const normalize = s => titleKey(s.normalize('NFD').replace(/\p{M}/gu, ''));

function namedPlayers(text, names) {
  const words = normalize(text).split(' ');
  const found = new Set();
  for (let i = 0; i < words.length; i++) {
    for (let size = Math.min(5, words.length - i); size >= 2; size--) {
      const key = words.slice(i, i + size).join(' ');
      if (names.has(key)) { found.add(names.get(key)); i += size - 1; break; }
    }
  }
  return [...found];
}

// Active NBA franchise nickname -> canonical full franchise name so "Mavericks" & "Dallas Mavericks"
// or "Hawks" & "Atlanta Hawks" never duplicate as separate co-mention entities.
const ACTIVE_NICKNAME_MAP = new Map();
for (const f of FRANCHISES) {
  if (!f.active) continue;
  const nick = f.id === 'portland-trail-blazers' ? 'trail blazers' : f.currentName.split(' ').at(-1).toLowerCase();
  ACTIVE_NICKNAME_MAP.set(nick, f.currentName);
  for (const a of f.shortAliases || []) {
    if (a.length >= 4 && !ACTIVE_NICKNAME_MAP.has(a.toLowerCase())) ACTIVE_NICKNAME_MAP.set(a.toLowerCase(), f.currentName);
  }
}

/** Canonicalizes team mentions so "Nets" and "Brooklyn Nets" or "Mavericks" and "Dallas Mavericks" collapse into one entity. */
export function extractCanonicalTeamMentions(text) {
  const seen = new Set();
  const out = [];
  for (const hit of extractTeamMentionSpans(text)) {
    const rawLabel = hit.pat?.franchise?.currentName || hit.pat?.era?.name || hit.name;
    if (!rawLabel) continue;
    const label = ACTIVE_NICKNAME_MAP.get(rawLabel.toLowerCase()) || rawLabel;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
  }
  return out;
}

// Scan one snapshot at a time. Retain counts for the league, text only for
// this subject. Syndication never inflates the confidence sample.
export async function buildWire(profile, names, snapshots, today, end, active) {
  const matches = buildPlayerMatcher(profile.name, profile.bref?.bio?.nicknames);
  const directory = new Map([...names, profile.name].map(name => [normalize(name), name]));
  for (const [key, name] of Object.entries(PLAYER_ALIASES)) if (key.includes(' ') || key.includes('-')) directory.set(normalize(key), name);
  const byUrl = new Map(), byTitle = new Map(), mentions = [], census = {};
  function add(item) {
    const url = storyUrl(item?.url);
    const title = String(item?.title || '').trim();
    const date = String(item?.published || item?.date || '').slice(0, 10);
    const at = Date.parse(date);
    if (!url || !title || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(at) || date > today || new Date(at).toISOString().slice(0, 10) !== date) return;
    const page = samePage(url), key = titleKey(title);
    const copy = byUrl.get(page) || byTitle.get(item.review?.sameAs) || byTitle.get(key);
    if (copy) {
      if (!byUrl.has(page) && copy.mention) copy.mention.pickups++;
      byUrl.set(page, copy);
      byTitle.set(key, copy);
      return;
    }
    const summary = String(item.summary || item.snippet || '').slice(0, 320);
    const text = title + ' ' + summary;
    const players = namedPlayers(text, directory);
    const hit = matches(text);
    if (hit && !players.includes(profile.name)) players.push(profile.name);
    const record = {};
    byUrl.set(page, record);
    byTitle.set(key, record);
    if (item.review?.sameAs) byTitle.set(item.review.sameAs, record);
    if (players.length) census[at] = (census[at] || 0) + players.length;
    if (!hit) return;
    const source = item.source || new URL(url).hostname;
    const tier = item.section === 'Discussion' ? 'T4' : /video|podcast|broadcast/i.test(item.section) ? 'T3'
      : /coach|teammate|player interview/i.test(item.section) ? 'T2' : 'T1';
    const voice = tier === 'T2' ? (matches(item.byline || '') || item.section === 'Player interview' ? 'Self' : 'Peer') : 'Press';
    const period = /throwback|anniversary|look back|legacy|flashback|retrospective/i.test(text) || (!active && +date.slice(0, 4) > end)
      ? periods[2] : Date.parse(today) - at > 365 * 864e5 ? periods[1] : periods[0];
    const context = /rival|versus|against/i.test(text) ? 'Rivalry' : /teammate|team up/i.test(text) ? 'Teammate'
      : /record|surpass/i.test(text) ? 'Record comp' : /rank|greatest|goat/i.test(text) ? 'Rank' : 'Co-coverage';
    const peerPlayers = players.filter(p => p !== profile.name);
    const teams = extractCanonicalTeamMentions(text);
    const entityKinds = {};
    for (const p of peerPlayers) entityKinds[p] = 'player';
    for (const t of teams) if (!entityKinds[t]) entityKinds[t] = 'team';
    const entities = [...new Set([...peerPlayers, ...teams])].slice(0, 12);
    record.mention = {
      id: 'W' + (mentions.length + 1), date, at, title: title.slice(0, 110), summary, source, url,
      tier, voice, period, context, entities, entityKinds, pickups: 0, ...classify(text),
    };
    mentions.push(record.mention);
  }
  for await (const day of snapshots) for (const item of day.items || []) add(item);
  for (const item of [...(profile.news?.web || []), ...(profile.trends?.videos || [])]) add(item);
  for (const m of mentions) m.impact = Math.min(100, Math.round(15 + (5 - Number(m.tier[1])) * 9 + Math.abs(m.net || 0) * .25 + 10 * Math.log1p(m.pickups)));
  return { mentions, census };
}

async function* archive() {
  for (const date of listSnapshotDates('news').reverse()) {
    yield getSnapshot('news', date, {});
    await new Promise(resolve => setImmediate(resolve));
  }
}

function hashFingerprint(obj) {
  return createHash('sha256').update(JSON.stringify(obj)).digest('hex').slice(0, 20);
}

export function computeStatsFingerprint(stats) {
  const lines = stats?.lines || [];
  const totalGames = lines.reduce((n, r) => n + (Number(r.g) || 0), 0);
  const totalPts = lines.reduce((n, r) => n + (Number(r.pts) || 0), 0);
  const lastGame = lines.map(r => r.last || '').filter(Boolean).sort().at(-1) || '';
  return {
    fingerprint: hashFingerprint({
      totalGames,
      totalPts,
      lastGame,
      seasons: lines.length,
      moves: (stats?.moves || []).length,
      honors: (stats?.honors || []).length,
      votes: (stats?.votes || []).length,
      comps: (stats?.comps || []).map(c => `${c.pid}:${c.similarity}`),
    }),
    totalGames,
    lastGameDate: lastGame,
  };
}

export function computeNewsFingerprint(mentions = []) {
  const keys = mentions.map(m => `${m.date}|${samePage(m.url)}`).sort();
  const lastNewsDate = mentions.map(m => m.date || '').filter(Boolean).sort().at(-1) || '';
  return {
    fingerprint: hashFingerprint(keys),
    count: mentions.length,
    lastNewsDate,
  };
}

function profileKeyFor(profile) {
  return profile.personId != null ? `person:${profile.personId}` : `name:${slugify(profile.name) || 'player'}`;
}

function mergeWirePreservingScores(freshMentions, savedMentions = []) {
  const byPage = new Map();
  const byTitle = new Map();
  const merged = [];
  const seenPages = new Set();
  const seenTitles = new Set();

  for (const old of savedMentions) {
    if (!old?.url || !old?.title) continue;
    const page = samePage(old.url);
    const tKey = titleKey(old.title);
    byPage.set(page, old);
    if (tKey) byTitle.set(tKey, old);
  }

  const newMentions = [];
  for (const m of freshMentions) {
    const page = samePage(m.url);
    const tKey = titleKey(m.title);
    if (seenPages.has(page) || (tKey && seenTitles.has(tKey))) continue;
    seenPages.add(page);
    if (tKey) seenTitles.add(tKey);
    const prev = byPage.get(page) || (tKey ? byTitle.get(tKey) : null);
    if (prev) {
      merged.push(prev.jevScored ? {
        ...m,
        mix: prev.mix,
        net: prev.net,
        axis: prev.axis,
        trigger: prev.trigger,
        voice: prev.voice,
        impact: prev.impact,
        jevScored: true,
      } : { ...m });
    } else {
      merged.push({ ...m });
      newMentions.push(m);
    }
  }

  // Preserve previously saved historical mentions even if they rolled off a rolling RSS feed
  for (const old of savedMentions) {
    if (!old?.url || !old?.title) continue;
    const page = samePage(old.url);
    const tKey = titleKey(old.title);
    if (seenPages.has(page) || (tKey && seenTitles.has(tKey))) continue;
    seenPages.add(page);
    if (tKey) seenTitles.add(tKey);
    merged.push({ ...old });
  }

  merged.forEach((m, idx) => { m.id = 'W' + (idx + 1); });
  return { merged, newMentions };
}

/**
 * Builds, loads from local SQLite, or incrementally updates a complete Player Profile.
 * - Saved profiles load instantly from SQLite (`player_profiles`).
 * - `refresh: true` runs an incremental update: checks what changed (new games/stats, new news)
 *   and updates ONLY affected sections + any previously timed-out sections.
 * - `rebuild: true` forces a complete regeneration of all sections.
 * - `onProgress` emits plain-English progress steps for the XP progress bar.
 */
export async function terminalProfile(target, options = {}) {
  const {
    refresh = false,
    rebuild = false,
    persist = true,
    onProgress = null,
    sectionTimeoutMs = 55000,
    jevAsk = null,
    searchWeb = null,
    pageReader = null,
    allowExternal,
  } = options;

  const emit = (pctOrEv, label, detail, stage = 'loading') => {
    try {
      if (pctOrEv && typeof pctOrEv === 'object') onProgress?.(pctOrEv);
      else onProgress?.({ pct: pctOrEv, label, detail, stage });
    } catch { /* ignore */ }
  };

  const extAllowed = allowExternal ?? (!process.env.HQ_ROOT || process.env.HQ_PROFILE_EXTERNAL === '1');

  // 1. Instant load from SQLite if saved and no refresh/rebuild requested
  emit(5, 'Checking your saved profiles', 'Looking to see if this player profile is already saved on your computer…', 'check_saved');
  const existingRecord = persist ? getSavedPlayerProfile(target) : null;
  if (existingRecord?.profile?.found && existingRecord.schemaVersion >= PROFILE_SCHEMA_VERSION && !refresh && !rebuild) {
    emit(100, `Opened saved profile for ${existingRecord.playerName}`, 'Loaded directly from your local database.', 'done');
    const savedProfile = structuredClone(existingRecord.profile);
    savedProfile.terminal.persistence = {
      saved: true,
      fromCache: true,
      profileKey: existingRecord.profileKey,
      createdAt: existingRecord.createdAt,
      updatedAt: existingRecord.updatedAt,
      lastGameDate: existingRecord.lastGameDate,
      lastNewsDate: existingRecord.lastNewsDate,
      sectionsStatus: existingRecord.sectionsStatus,
    };
    return savedProfile;
  }

  const isIncremental = Boolean(refresh && !rebuild && existingRecord?.profile?.found);
  const labelName = existingRecord?.playerName || (typeof target === 'string' ? target : 'this player');

  // 2. Gather career stats, BRef bio, Wikipedia full biography & local snapshots
  emit(
    14,
    isIncremental ? `Checking for new stats and games for ${labelName}` : `Gathering career stats and biography for ${labelName}`,
    'Reading career game logs, season averages, awards, and biographical records…',
    'stats_bio',
  );
  const profile = await getPlayerProfile(target, { ...options, refresh: refresh || rebuild, terminal: true });
  if (!profile.found) return profile;

  const pKey = profileKeyFor(profile);
  const savedRecord = existingRecord || (persist ? getSavedPlayerProfile(pKey) : null);
  const savedProfile = savedRecord?.profile?.found ? savedRecord.profile : null;
  const incrementalMode = Boolean(refresh && !rebuild && savedProfile);

  emit(
    28,
    `Loading full career history and matchups for ${profile.name}`,
    'Compiling season-by-season stats, playoffs, teammates, opponents, and similar players…',
    'ledger_sources',
  );

  // 3. Parallel fetch: DuckDB full ledger + Public Discovery (Wikidata, Google News, Wikiquote, ESPN, Books, Podcasts) + Expanded Web Search
  const afterDate = incrementalMode && savedRecord?.lastNewsDate ? savedRecord.lastNewsDate : '';
  const [raw, extra, expanded] = await Promise.all([
    profile.personId == null ? null : playerLedger(profile.personId, { refresh: refresh || rebuild }).catch(() => null),
    discover(profile, { ...options, refresh: refresh || rebuild, allowExternal: extAllowed }),
    expandSourcesForProfile(profile, { refresh: refresh || rebuild, afterDate, allowExternal: extAllowed, searchWeb }),
  ]);

  emit(
    44,
    `Collected public sources for ${profile.name}`,
    `Checked news wire, books, podcasts, Wikipedia, and web reporting (${(extra.items?.length || 0) + (expanded.results?.length || 0)} leads found).`,
    'sources_ready',
  );

  const { names = [], ...data } = raw || {};
  const stats = prepareStats(data, profile.bref?.ledger);
  const ref = referenceFor(profile);
  for (const r of stats.lines) if (r.age == null && profile.bio.birthDate) {
    r.age = r.yr - 1 - Number(profile.bio.birthDate.slice(0, 4));
  }
  if (profile.bref?.series?.length) stats.series = profile.bref.series;
  if (extra.identity?.died) ref.died = extra.identity.died;
  if (extra.identity?.born) ref.born = extra.identity.born;
  ref.aliases = [...ref.aliases || [], ...(extra.identity?.aliases || []).map(n => n + ' [Wikidata]')];

  const supplemental = [
    ...(extra.items || []),
    ...(expanded.results || []).filter(r => r.date).map(r => ({
      title: r.title,
      published: r.date,
      source: r.source || 'Web',
      url: r.url,
      summary: r.snippet || '',
      section: 'Web',
    })),
  ];
  const reports = new Map(ref.reports.map(f => [f.url, f]));
  for (const f of reports.values()) supplemental.push({
    title: profile.name + ' · ' + f.title, date: f.date,
    url: f.url, summary: '', source: 'NBA', section: 'Official',
  });
  if (ref.source && !reports.has(ref.source.url)) supplemental.push({ ...ref.source, source: 'NBA', section: 'Official' });
  delete ref.reports;

  const sources = async function* () { yield* archive(); yield { items: supplemental }; };
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const start = (stats.lines[0]?.yr - 1) || profile.bio.fromYear || ref.entry?.slice(0, 4) * 1 || +today.slice(0, 4);
  const end = stats.lines.at(-1)?.yr || profile.bio.toYear || +today.slice(0, 4);
  const died = profile.bio.died || ref.died;
  const currentSeason = +today.slice(0, 4) + (today.slice(5, 7) >= '10' ? 1 : 0);
  const retired = stats.moves?.at(-1)?.kind?.toLowerCase().includes('retir') || /\bformer professional basketball player\b/i.test(profile.bio.summary);
  const active = !died && !retired && (profile.league.roster || (stats.lines.length ? end >= currentSeason : profile.bio.active));
  const state = died ? 'DECEASED' : active ? 'ACTIVE' : 'RETIRED';
  const roster = getKv('league_rosters', {})?.players || [];
  const wire = await buildWire(profile, [...names, ...roster.map(p => p.name).filter(Boolean)], sources(), today, end, active);

  const statsFp = computeStatsFingerprint(stats);
  const newsFp = computeNewsFingerprint(wire.mentions);
  const prevStatus = savedRecord?.sectionsStatus || {};
  const failedPrevSections = PROFILE_SECTIONS.filter(k => prevStatus[k]?.status && prevStatus[k].status !== 'ok');

  // Determine incremental diff vs full build
  let sectionsToRun = [...PROFILE_SECTIONS];
  let mentionsForPipeline = wire.mentions;
  let newMentionsCount = wire.mentions.length;
  let statsChanged = true;
  let newGames = 0;
  let existingFacts = { ...ref.facts };
  let existingComentionStories = {};
  let existingClusterStories = {};
  let existingPeerStories = {};

  if (incrementalMode) {
    const oldStatsFp = savedRecord.statsFingerprint || '';
    const oldGames = computeStatsFingerprint(savedProfile.terminal?.stats).totalGames;
    statsChanged = statsFp.fingerprint !== oldStatsFp;
    newGames = Math.max(0, statsFp.totalGames - oldGames);

    const { merged, newMentions } = mergeWirePreservingScores(wire.mentions, savedProfile.terminal?.mentions || []);
    mentionsForPipeline = merged;
    newMentionsCount = newMentions.length;

    existingFacts = { ...(savedProfile.terminal?.ref?.facts || {}), ...ref.facts };
    existingComentionStories = { ...(savedProfile.terminal?.comentionStories || {}) };
    existingClusterStories = { ...(savedProfile.terminal?.clusterStories || {}) };
    existingPeerStories = { ...(savedProfile.terminal?.peerStories || {}) };
    if (savedProfile.terminal?.ref?.tagline && !ref.tagline) ref.tagline = savedProfile.terminal.ref.tagline;
    if (savedProfile.terminal?.ref?.origin && !ref.origin) ref.origin = savedProfile.terminal.ref.origin;

    const toRun = new Set(failedPrevSections);
    if (statsChanged) {
      toRun.add('impact_craft');
      toRun.add('peers_enrichment');
    }
    if (newMentions.length > 0) {
      toRun.add('narrative_comentions');
      const liveJev = typeof jevAsk === 'function' ? jevAsk : (extAllowed && process.env.OPENROUTER_API_KEY ? defaultJevAsk : null);
      if (liveJev) {
        emit(50, 'Checking what changed in new coverage', `Found ${newMentions.length} new ${newMentions.length === 1 ? 'story' : 'stories'} — checking which sections need updates…`, 'delta_triage');
        const delta = await stage7DeltaTriage(profile.name, newMentions, liveJev, { jevCalls: 0, jevTokens: 0, jevCost: 0, jevStages: [] });
        if (delta.affectsCraft) toRun.add('impact_craft');
        if (delta.affectsPersona) toRun.add('persona');
        if (delta.hasNewQuote) toRun.add('voice_history');
      }
    }
    sectionsToRun = PROFILE_SECTIONS.filter(k => toRun.has(k));

    // Short-circuit if nothing changed at all!
    if (!statsChanged && newMentions.length === 0 && sectionsToRun.length === 0) {
      const updated = structuredClone(savedProfile);
      updated.terminal.today = today;
      updated.terminal.status = [...(extra.status || []), expanded.status].filter(Boolean);
      const updateSummary = {
        mode: 'incremental',
        upToDate: true,
        statsChanged: false,
        newGames: 0,
        newArticles: 0,
        sectionsUpdated: [],
        sectionsKept: [...PROFILE_SECTIONS],
      };
      updated.terminal.updateSummary = updateSummary;
      if (persist) {
        const rec = savePlayerProfile({
          profileKey: pKey,
          personId: profile.personId,
          playerName: profile.name,
          brefId: stats.bio?.bref_player_id || profile.bio.brefUrl?.split('/').pop()?.split('.')[0] || '',
          state,
          schemaVersion: PROFILE_SCHEMA_VERSION,
          statsFingerprint: statsFp.fingerprint,
          newsFingerprint: newsFp.fingerprint,
          sectionsStatus: prevStatus,
          lastGameDate: statsFp.lastGameDate,
          lastNewsDate: newsFp.lastNewsDate,
          createdAt: savedRecord.createdAt,
          profile: updated,
        });
        updated.terminal.persistence = {
          saved: true,
          fromCache: false,
          profileKey: rec.profileKey,
          createdAt: rec.createdAt,
          updatedAt: rec.updatedAt,
          lastGameDate: rec.lastGameDate,
          lastNewsDate: rec.lastNewsDate,
          sectionsStatus: rec.sectionsStatus,
        };
      }
      emit(100, `${profile.name} is already up to date`, 'No new games or coverage since the last save.', 'done');
      return updated;
    }
  }

  // Compute preliminary clusters for narrative synthesis
  const prelimPulse = pulse({ mentions: mentionsForPipeline, census: wire.census, start, end, today }, 'Full lifecycle');

  // 4. Run 6-stage Chained Jev + DeepSeek V4.1 Flash (high reasoning) pipeline on sectionsToRun
  const pipelineResult = await populateProfileWithPipeline({
    profile,
    stats,
    mentions: mentionsForPipeline,
    clusters: prelimPulse.clusters,
    expandedSources: expanded.results || [],
    discoverySources: extra.sources || [],
    wikiquote: extra.wikiquote || null,
    existingFacts,
    existingComentionStories,
    existingClusterStories,
    existingPeerStories,
    sectionsToRun,
    allowExternal: extAllowed,
    jevAsk,
    fetchArticles: urls => fetchSelectedArticles(urls, { allowExternal: extAllowed, pageReader, playerName: profile.name }),
    onProgress: emit,
    sectionTimeoutMs: options.sectionTimeoutMs || 75000,
  });

  ref.facts = pipelineResult.facts;
  if (pipelineResult.tagline) ref.tagline = pipelineResult.tagline;
  if (pipelineResult.origin) ref.origin = pipelineResult.origin;

  const mergedSectionsStatus = {
    ...(incrementalMode ? prevStatus : {}),
    ...pipelineResult.sectionsStatus,
  };
  for (const k of PROFILE_SECTIONS) {
    if (!mergedSectionsStatus[k]) mergedSectionsStatus[k] = { status: 'ok', updatedAt: new Date().toISOString() };
  }

  const updateSummary = incrementalMode ? {
    mode: 'incremental',
    upToDate: false,
    statsChanged,
    newGames,
    newArticles: newMentionsCount,
    sectionsUpdated: sectionsToRun,
    sectionsKept: PROFILE_SECTIONS.filter(k => !sectionsToRun.includes(k)),
  } : {
    mode: rebuild ? 'rebuild' : 'initial',
    upToDate: false,
    statsChanged: true,
    newGames: statsFp.totalGames,
    newArticles: mentionsForPipeline.length,
    sectionsUpdated: sectionsToRun,
    sectionsKept: [],
  };

  const assembled = {
    ...profile,
    terminal: {
      stats,
      start,
      end,
      today,
      state,
      ref,
      discovery: [...(extra.sources || []), ...(expanded.results || []).slice(0, 12).map(r => ({
        title: r.title, url: r.url, date: r.date, category: 'Press & oral history',
      }))],
      status: [...(extra.status || []), expanded.status].filter(Boolean),
      mentions: pipelineResult.mentions,
      census: wire.census,
      warehouse: !!raw,
      comentionStories: pipelineResult.comentionStories,
      clusterStories: pipelineResult.clusterStories,
      peerStories: pipelineResult.peerStories,
      sectionsStatus: mergedSectionsStatus,
      pipeline: pipelineResult.telemetry,
      updateSummary,
    },
  };

  if (persist) {
    emit(98, `Saving ${profile.name}'s profile locally`, 'Storing the finished profile in your local database so it opens instantly next time…', 'saving');
    const saved = savePlayerProfile({
      profileKey: pKey,
      personId: profile.personId,
      playerName: profile.name,
      brefId: stats.bio?.bref_player_id || profile.bio.brefUrl?.split('/').pop()?.split('.')[0] || '',
      state,
      schemaVersion: PROFILE_SCHEMA_VERSION,
      statsFingerprint: statsFp.fingerprint,
      newsFingerprint: newsFp.fingerprint,
      sectionsStatus: mergedSectionsStatus,
      lastGameDate: statsFp.lastGameDate,
      lastNewsDate: newsFp.lastNewsDate,
      createdAt: savedRecord?.createdAt,
      profile: assembled,
    });
    assembled.terminal.persistence = {
      saved: true,
      fromCache: false,
      profileKey: saved.profileKey,
      createdAt: saved.createdAt,
      updatedAt: saved.updatedAt,
      lastGameDate: saved.lastGameDate,
      lastNewsDate: saved.lastNewsDate,
      sectionsStatus: saved.sectionsStatus,
    };
  }

  emit(100, `Profile ready for ${profile.name}`, 'All available sections have been populated and saved locally.', 'done');
  return assembled;
}

/**
 * Retries a single timed-out or failed profile section and persists the result to SQLite.
 */
export async function retryProfileSection({ profileKey, personId, name, section }, options = {}) {
  if (!PROFILE_SECTIONS.includes(section)) {
    throw Object.assign(new Error(`Choose a valid section: ${PROFILE_SECTIONS.join(', ')}.`), { code: 400 });
  }
  const lookup = profileKey || (Number.isSafeInteger(personId) ? personId : name);
  const savedRecord = getSavedPlayerProfile(lookup);
  if (!savedRecord?.profile?.found) {
    throw Object.assign(new Error('No saved profile found for this player yet. Load the profile first.'), { code: 404 });
  }
  const profile = structuredClone(savedRecord.profile);
  const t = profile.terminal;
  const extAllowed = options.allowExternal ?? (!process.env.HQ_ROOT || process.env.HQ_PROFILE_EXTERNAL === '1');
  const prelimPulse = pulse({ mentions: t.mentions || [], census: t.census || {}, start: t.start, end: t.end, today: t.today }, 'Full lifecycle');

  const expanded = await expandSourcesForProfile(profile, {
    refresh: false,
    allowExternal: extAllowed,
    searchWeb: options.searchWeb,
  }).catch(() => ({ results: [] }));

  const pipelineResult = await populateProfileWithPipeline({
    profile,
    stats: t.stats,
    mentions: t.mentions || [],
    clusters: prelimPulse.clusters,
    expandedSources: expanded.results || [],
    discoverySources: t.discovery || [],
    existingFacts: t.ref?.facts || {},
    existingComentionStories: t.comentionStories || {},
    existingClusterStories: t.clusterStories || {},
    existingPeerStories: t.peerStories || {},
    sectionsToRun: [section],
    allowExternal: extAllowed,
    jevAsk: options.jevAsk || null,
    fetchArticles: urls => fetchSelectedArticles(urls, { allowExternal: extAllowed, pageReader: options.pageReader }),
    sectionTimeoutMs: options.sectionTimeoutMs || 60000,
  });

  // Atomically reload the latest saved profile inside a SQLite transaction and merge ONLY
  // the retried section's outputs so concurrent section retries never overwrite each other.
  let mergedProfile = null;
  let updated = null;
  withTx(() => {
    const latestRecord = getSavedPlayerProfile(savedRecord.profileKey) || savedRecord;
    const latestProfile = structuredClone(latestRecord.profile);
    const lt = latestProfile.terminal;
    lt.ref ||= {};
    lt.ref.facts ||= {};

    const sectionSlots = SLOT_SECTION_MAP[section] || [];
    for (const slot of sectionSlots) {
      if (pipelineResult.facts[slot]) lt.ref.facts[slot] = pipelineResult.facts[slot];
    }
    if (section === 'impact_craft') {
      if (pipelineResult.tagline && !lt.ref.tagline) lt.ref.tagline = pipelineResult.tagline;
      if (pipelineResult.origin && !lt.ref.origin) lt.ref.origin = pipelineResult.origin;
    }
    if (section === 'narrative_comentions') {
      lt.comentionStories = { ...(lt.comentionStories || {}), ...(pipelineResult.comentionStories || {}) };
      lt.clusterStories = { ...(lt.clusterStories || {}), ...(pipelineResult.clusterStories || {}) };
    }
    if (section === 'peers_enrichment') {
      lt.peerStories = { ...(lt.peerStories || {}), ...(pipelineResult.peerStories || {}) };
    }
    lt.sectionsStatus = { ...(lt.sectionsStatus || {}), [section]: pipelineResult.sectionsStatus[section] };

    updated = savePlayerProfile({
      profileKey: latestRecord.profileKey,
      personId: latestRecord.personId,
      playerName: latestRecord.playerName,
      brefId: latestRecord.brefId,
      state: latestRecord.state,
      schemaVersion: PROFILE_SCHEMA_VERSION,
      statsFingerprint: latestRecord.statsFingerprint,
      newsFingerprint: latestRecord.newsFingerprint,
      sectionsStatus: lt.sectionsStatus,
      lastGameDate: latestRecord.lastGameDate,
      lastNewsDate: latestRecord.lastNewsDate,
      createdAt: latestRecord.createdAt,
      profile: latestProfile,
    });
    mergedProfile = latestProfile;
  });

  mergedProfile.terminal.persistence = {
    saved: true,
    fromCache: false,
    profileKey: updated.profileKey,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
    lastGameDate: updated.lastGameDate,
    lastNewsDate: updated.lastNewsDate,
    sectionsStatus: updated.sectionsStatus,
  };
  return {
    ok: mergedProfile.terminal.sectionsStatus[section]?.status === 'ok',
    section,
    status: mergedProfile.terminal.sectionsStatus[section],
    profile: mergedProfile,
  };
}
