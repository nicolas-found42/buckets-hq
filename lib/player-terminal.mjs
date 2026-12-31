import { createHash } from 'node:crypto';
import { titleKey } from '../dashboard/leads.js';
import { readingPreview, profileChanges } from '../dashboard/player-reader.js';
import { prepareStats } from '../dashboard/player-stats.js';
import { mentionImpact, axes, triggers, periods, pulse } from '../dashboard/player-pulse.js';
import {
  getSnapshot, listSnapshotDates, getKv,
  getSavedPlayerProfile, savePlayerProfile, withTx,
} from './db.mjs';
import { storyUrl } from './feeds.mjs';
import { extractTeamMentionSpans, FRANCHISES } from './franchises.mjs';
import { buildPlayerMatcher, getPlayerProfile } from './player-profile.mjs';
import { playerDirectory, playerLedger, PLAYER_ALIASES } from './warehouse.mjs';
import { confirmedScoringGames, discoveryArchive, retainFindings, retainProfile, retainStats, sourcesByPage } from './player-retention.mjs';
import { samePage } from './web.mjs';
import { discover, expandSourcesForProfile, fetchSelectedArticles, invalidateArticles } from './player-sources.mjs';
import { playerTranscripts, recordingKey } from './player-transcripts.mjs';
import { referenceFor } from './player-references.mjs';
import { slugify } from './store.mjs';
import {
  buildDeterministicFallback,
  buildSourceManifest,
  populateProfileWithPipeline,
  PROFILE_SECTIONS,
  SLOT_SECTION_MAP,
  stage7DeltaTriage,
} from './player-jev-pipeline.mjs';
import { newspaperPages } from './player-newspapers.mjs';
import { askProfile as defaultJevAsk } from './jev.mjs';

export const PROFILE_SCHEMA_VERSION = 2;

const currentDay = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });

function advanceWindow(terminal) {
  terminal.today = currentDay();
  for (const m of terminal.mentions) {
    if (m.period === periods[0] && Date.parse(terminal.today) - m.at > 365 * 864e5) m.period = periods[1];
  }
}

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
  // A keyword match cannot tell whether a negated comparison is praise.
  // Leave ambiguous language to the contextual classifier.
  const negated = /\b(?:not|never|no|\w+n['’]t)\b/i.test(text);
  const hits = signals.map(rx => negated ? 0 : (text.match(rx) || []).length);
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
export async function buildWire(profile, names, snapshots, today, end, active, supplemental = []) {
  const matches = buildPlayerMatcher(profile.name, profile.bref?.bio?.nicknames);
  const directory = new Map([...names, profile.name].map(name => [normalize(name), name]));
  for (const [key, name] of Object.entries(PLAYER_ALIASES)) if (key.includes(' ') || key.includes('-')) directory.set(normalize(key), name);
  const byUrl = new Map(), byTitle = new Map(), mentions = [], census = {}, episodes = [];
  const monitoredCounts = {};
  function add(item, monitored) {
    const url = storyUrl(item?.url);
    const title = String(item?.title || '').trim();
    const date = String(item?.published || item?.date || '').slice(0, 10);
    const at = Date.parse(date);
    if (!url || !title || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(at) || date > today || new Date(at).toISOString().slice(0, 10) !== date) return;
    const page = recordingKey(url), key = titleKey(title);
    const copy = byUrl.get(page) || byTitle.get(item.review?.sameAs) || byTitle.get(key);
    if (copy) {
      if (!byUrl.has(page) && copy.mention) copy.mention.pickups++;
      byUrl.set(page, copy);
      byTitle.set(key, copy);
      return;
    }
    const description = String(item.episodeDescription || item.summary || item.snippet || '');
    let summary = description.slice(0, 320);
    if (description.length > 320 && matches(description) && !matches(title + ' ' + summary)) {
      // Keep the relevant part of long show notes even for late chapters.
      for (let start = 240; start < description.length; start += 240) {
        const part = description.slice(start, start + 320);
        if (matches(part)) { summary = part; break; }
      }
    }
    const text = title + ' ' + summary;
    const players = namedPlayers(text, directory);
    const hit = matches(text);
    if (hit && !players.includes(profile.name)) players.push(profile.name);
    const record = {};
    byUrl.set(page, record);
    byTitle.set(key, record);
    if (item.review?.sameAs) byTitle.set(item.review.sameAs, record);
    if (monitored && players.length) census[at] = (census[at] || 0) + players.length;
    if (!hit) return;
    if (monitored) monitoredCounts[at] = (monitoredCounts[at] || 0) + 1;
    const source = item.source || new URL(url).hostname;
    const section = item.section || sourceSection(item);
    if (/video|podcast|broadcast/i.test(section)) episodes.push(item);
    const tier = section === 'Discussion' ? 'T4' : /video|podcast|broadcast/i.test(section) ? 'T3'
      : /coach|teammate/i.test(section) || peerAccount(text, players.filter(p => p !== profile.name), profile.name) ? 'T2' : 'T1';
    const voice = section === 'Player interview' || (tier === 'T2' && matches(item.byline || '')) ? 'Self'
      : tier === 'T2' ? 'Peer' : 'Press';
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
  for await (const day of snapshots) for (const item of day.items || []) add(item, true);
  for (const item of [...supplemental, ...(profile.news?.web || []), ...(profile.trends?.videos || [])]) add(item, false);
  for (const m of mentions) m.impact = mentionImpact(m);
  return { mentions, census, monitoredCounts, episodes };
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
  const lastGame = lines.map(r => r.last || '').filter(Boolean).sort().at(-1) || '';
  // The warehouse file modification time changes even for unrelated players.
  const { through, ...snapshot } = stats || {};
  return {
    fingerprint: hashFingerprint(snapshot),
    totalGames,
    lastGameDate: lastGame,
  };
}

export function computeNewsFingerprint(mentions = []) {
  const keys = mentions.map(m => JSON.stringify([m.date, samePage(m.url), m.title, m.summary, m.transcriptUrl])).sort();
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

function mergeWire(wire, saved) {
  const mentions = structuredClone(saved?.mentions || []);
  const byPage = new Map(mentions.map(m => [recordingKey(m.url), m]));
  const byTitle = new Map(mentions.map(m => [titleKey(m.title), m]));
  const newMentions = [], revised = [];
  for (const m of wire.mentions) {
    const page = recordingKey(m.url), title = titleKey(m.title);
    const previous = byPage.get(page) || (title && byTitle.get(title));
    if (!previous) {
      m.id = 'W' + (mentions.length + 1);
      mentions.push(m);
      newMentions.push(m);
      byPage.set(page, m);
      byTitle.set(title, m);
      continue;
    }
    // Compare original reporting, not later transcript enrichment. A
    // missing summary is a partial fetch, not a retraction.
    if (byPage.has(page)) {
      const changed = previous.title !== m.title || previous.date !== m.date ||
        (!previous.transcriptUrl && m.summary && previous.summary !== m.summary);
      if (changed) {
        const { revisions = [], ...prior } = previous;
        const next = { ...m, id: prior.id, pickups: Math.max(m.pickups, prior.pickups || 0) };
        if (prior.transcriptUrl || (!m.summary && m.title === prior.title)) {
          next.summary = prior.summary;
          if (prior.transcriptUrl) next.transcriptUrl = prior.transcriptUrl;
          Object.assign(next, classify(next.title + ' ' + next.summary));
        }
        const index = mentions.indexOf(previous);
        next.revisions = [...revisions, prior];
        mentions[index] = next;
        byPage.set(page, next);
        byTitle.delete(titleKey(prior.title));
        byTitle.set(title, next);
        revised.push(next);
        continue;
      }
    }
    // Keep explicit source metadata, including when the first result was
    // a generic wire hit and this lookup supplies the missing attribution.
    if (previous.tier === 'T1' && m.tier !== 'T1') {
      previous.tier = m.tier;
      if (!previous.jevScored) previous.voice = m.voice;
    }
    previous.entities = [...new Set([...previous.entities, ...m.entities])];
    previous.entityKinds = { ...m.entityKinds, ...previous.entityKinds };
    previous.pickups = Math.max(previous.pickups || 0, m.pickups);
    if (!previous.transcriptUrl && m.summary.length > (previous.summary || '').length) previous.summary = m.summary;
  }

  // Refresh both sides of the measurement from the same archive scan.
  // The accumulated reading list can include pages outside that sample.
  return { mentions, newMentions, revised, census: wire.census, monitoredCounts: wire.monitoredCounts };
}

// Require attribution, not just a story about a coach or a teammate.
const testimony = /^(?:said|says?|told|recall(?:s|ed)?|remember(?:s|ed)?|praise[ds]?|share[ds]?|explain(?:s|ed)?|reflect(?:s|ed)?|reveal(?:s|ed)?|describe[ds]?|weighs? in|opens? up|talks? about)\b/i;
function peerAccount(text, peers, player) {
  const words = normalize(text);
  for (const match of words.matchAll(/\b(?:teammates?|coaches|coach|opponents?)\s+/g)) {
    if (testimony.test(words.slice(match.index + match[0].length))) return true;
  }
  return peers.some(name => {
    const id = normalize(name);
    const start = (' ' + words).indexOf(' ' + id + ' ');
    if (start < 0) return false;
    const statement = words.slice(start + id.length + 1);
    return testimony.test(statement) || (statement + ' ').startsWith('on ' + normalize(player) + ' ');
  });
}

// Older profiles assigned every unlabelled search result to press before
// Jev identified the speaker. Reuse that evidence without another model call.
function reconcileTiers(mentions, player) {
  for (const m of mentions) {
    if (m.tier !== 'T1') continue;
    const section = sourceSection(m);
    if (section === 'Discussion') m.tier = 'T4';
    else if (section === 'Broadcast') m.tier = 'T3';
    else if (m.voice === 'Peer' || (!m.jevScored && peerAccount(m.title + ' ' + m.summary,
      (m.entities || []).filter(name => m.entityKinds?.[name] === 'player'), player))) {
      m.tier = 'T2';
      m.voice = 'Peer';
    }
  }
  for (const m of mentions) m.impact = mentionImpact(m);
}

function sourceSection(result) {
  const host = URL.canParse(result.url) ? new URL(result.url).hostname : '';
  if (host === 'news.ycombinator.com' || /(^|\.)reddit\.com$/.test(host) || /^reddit$/i.test(result.source)) return 'Discussion';
  if (/(^|\.)(youtube\.com|youtu\.be|spotify\.com|podcasts\.apple\.com)$/.test(host) || /\b(podcast|broadcast|documentary)\b/i.test(result.title)) return 'Broadcast';
  if (/\binterview with\b/i.test(result.title)) return 'Player interview';
  return 'Web';
}

// Serialize writes for a single player, including retries, while other players
// and read-only cache hits remain independent. No SQLite lock during network I/O.
const pending = new Map();
export async function withPlayer(key, work) {
  const previous = pending.get(key);
  const task = (previous || Promise.resolve()).catch(() => {}).then(work);
  pending.set(key, task);
  try { return await task; }
  finally { if (pending.get(key) === task) pending.delete(key); }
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
  if (existingRecord?.profile?.found && existingRecord.schemaVersion >= PROFILE_SCHEMA_VERSION && !refresh && !rebuild && !options.refineTone) {
    emit(100, `Opened saved profile for ${existingRecord.playerName}`, 'Loaded directly from your local database.', 'done');
    const savedProfile = structuredClone(existingRecord.profile);
    advanceWindow(savedProfile.terminal);
    reconcileTiers(savedProfile.terminal.mentions, savedProfile.name);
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

  const refineTone = Boolean(options.refineTone && existingRecord?.profile?.found);
  if (existingRecord?.profile?.terminal) emit({pct:9,stage:'saved_preview',label:'Showing your saved records',
    detail:'You can read the last saved season totals while we check for changes.',
    preview:readingPreview(existingRecord.profile,existingRecord.profile.terminal.stats,true)});
  const isIncremental = Boolean(refresh && !rebuild && existingRecord?.profile?.found);
  const labelName = existingRecord?.playerName || (typeof target === 'string' ? target : 'this player');

  // 2. Gather career stats, BRef bio, Wikipedia full biography & local snapshots
  emit(
    14,
    isIncremental ? `Checking for new stats and games for ${labelName}` : `Gathering career stats and biography for ${labelName}`,
    'Reading career game logs, season averages, awards, and biographical records…',
    'stats_bio',
  );
  const fresh = refineTone ? existingRecord.profile : await getPlayerProfile(target, {
    ...options, refresh: refresh || rebuild, terminal: true,
    onRecords:records=>{
      if (!existingRecord) emit({pct:20,stage:'career_preview',label:'Career totals ready',
        detail:'Checking biographical records and reporting.',preview:readingPreview(records)});
    },
  });
  if (!fresh.found && !existingRecord?.profile?.found) return fresh;
  const pKey = profileKeyFor(fresh.found ? fresh : existingRecord.profile);
  return withPlayer(pKey, () => assemble(pKey, fresh, options, refineTone, extAllowed, emit));
}

function researchRun(result, ...searches) {
  const attempts = searches.flatMap(s => s.attempts || []);
  for (const [topic, section] of Object.entries(result.sectionsStatus)) {
    attempts.push({topic, outcome:section.status, mode:section.mode || result.telemetry.mode});
  }
  return {sources:result.sources, passages:result.passages, candidates:result.facts, attempts};
}

async function assemble(pKey, fresh, options, refineTone, extAllowed, emit) {
  const { refresh, rebuild, persist = true, jevAsk, searchWeb, pageReader } = options;
  const savedRecord = persist ? getSavedPlayerProfile(pKey) : null;
  const savedProfile = savedRecord?.profile?.found ? savedRecord.profile : null;
  const incrementalMode = Boolean((refresh || refineTone) && !rebuild && savedProfile);
  const previous = savedProfile?.terminal;
  const profile = { ...(refineTone || !fresh.found ? savedProfile : fresh) };
  delete profile.terminal;
  if (!refineTone && fresh.found) retainProfile(profile, savedProfile);

  emit(
    28,
    `Loading full career history and matchups for ${profile.name}`,
    'Compiling season-by-season stats, playoffs, teammates, opponents, and similar players…',
    'ledger_sources',
  );

  // 3. Parallel fetch: DuckDB full ledger + Public Discovery (Wikidata, Google News, Wikiquote, ESPN, Books, Podcasts) + Expanded Web Search
  const afterDate = incrementalMode && !refineTone && savedRecord?.lastNewsDate ? savedRecord.lastNewsDate : '';
  const loadLedger = async () => {
    const raw = refineTone || profile.personId == null ? null :
      await playerLedger(profile.personId, { refresh: refresh || rebuild }).catch(() => null);
    const {names=[],...data}=raw || {};
    const stats = !raw && previous?.stats ? structuredClone(previous.stats) :
      retainStats(prepareStats(data, profile.bref?.ledger), previous?.stats);
    const preview=readingPreview(profile,stats,!raw && !!previous?.stats);
    if (preview.seasons.length) emit({pct:38,stage:'season_preview',label:'Season records ready',
      detail:'Season totals cover '+preview.seasons.reduce((n,r)=>n+r.games,0)+' games. You can inspect them now.',preview});
    return {raw,names,stats};
  };
  const [{raw,names,stats}, extra, expanded, directory, newspapers] = await Promise.all([
    loadLedger(),
    discover(profile, { ...options, refresh: refresh || rebuild || refineTone, allowExternal: extAllowed }),
    expandSourcesForProfile(profile, { refresh: refresh || rebuild || refineTone, afterDate, refineTone, previous, toneRound:previous?.toneRound, allowExternal: extAllowed, searchWeb }),
    refineTone ? playerDirectory().catch(() => null) : null,
    extAllowed && !refineTone && (!searchWeb || options.newspaperReader)
      ? newspaperPages(profile,previous?.newspaperCursors,options.newspaperReader) : null,
  ]);

  emit(
    44,
    `Collected public sources for ${profile.name}`,
    `Checked news wire, books, podcasts, Wikipedia, ${newspapers?.status ? 'newspaper scans, ' : ''}and web reporting (${(extra.items?.length || 0) + (expanded.results?.length || 0) + (newspapers?.pages.length || 0)} leads found).`,
    'sources_ready',
  );

  const peerNames = Array.isArray(directory) ? directory.map(row => row[1]).filter(Boolean) : names;
  const ref = referenceFor(profile);
  const manual = profile.personId == null ? {} : getKv('player_evidence_' + profile.personId, {});
  for (const r of stats.lines) if (r.age == null && profile.bio.birthDate) {
    r.age = r.yr - 1 - Number(profile.bio.birthDate.slice(0, 4));
  }
  if (profile.bref?.series?.length && !refineTone) {
    const series = profile.bref.series;
    stats.series = [...series, ...stats.series.filter(r => !series.some(s => s.yr === r.yr && s.opponent === r.opponent))];
  }
  if (extra.identity?.died) ref.died = extra.identity.died;
  if (extra.identity?.born) ref.born = extra.identity.born;
  ref.born ||= previous?.ref.born;
  ref.died ||= previous?.ref.died;
  ref.aliases = [...new Set([...ref.aliases || [], ...previous?.ref.aliases || [], ...(extra.identity?.aliases || []).map(n => n + ' [Wikidata]')])];
  ref.tagline = previous?.ref.tagline || ref.tagline;
  ref.origin = previous?.ref.origin || ref.origin;
  let discovery = sourcesByPage(newspapers?.pages, expanded.results, extra.sources, extra.items, previous?.discovery);

  const supplemental = [
    ...(extra.items || []),
    ...discovery.filter(r => !r.archiveLead && r.date && r.topics).map(r => ({
      title: r.title,
      published: r.date,
      source: r.source || 'Web',
      url: r.url,
      summary: r.snippet || '',
      section: r.section || sourceSection(r),
    })),
  ];
  const reports = new Map(ref.reports.map(f => [f.url, f]));
  for (const f of reports.values()) supplemental.push({
    title: profile.name + ' · ' + f.title, date: f.date,
    url: f.url, summary: '', source: 'NBA', section: 'Official',
  });
  if (ref.source && !reports.has(ref.source.url)) supplemental.push({ ...ref.source, source: 'NBA', section: 'Official' });
  delete ref.reports;

  const today = currentDay();
  const start = (stats.lines[0]?.yr - 1) || profile.bio.fromYear || ref.entry?.slice(0, 4) * 1 || +today.slice(0, 4);
  const end = stats.lines.at(-1)?.yr || profile.bio.toYear || +today.slice(0, 4);
  const died = profile.bio.died || ref.died;
  const currentSeason = +today.slice(0, 4) + (today.slice(5, 7) >= '10' ? 1 : 0);
  const retired = stats.moves?.at(-1)?.kind?.toLowerCase().includes('retir') || /\bformer professional basketball player\b/i.test(profile.bio.summary);
  const active = !died && !retired && (profile.league.roster || (stats.lines.length ? end >= currentSeason : profile.bio.active));
  const state = died ? 'DECEASED' : active ? 'ACTIVE' : 'RETIRED';
  const roster = getKv('league_rosters', {})?.players || [];
  const current = await buildWire(profile, [...peerNames, ...roster.map(p => p.name).filter(Boolean)], archive(), today, end, active, supplemental);
  const wire = mergeWire(current, previous);
  if (extAllowed) emit(46, 'Checking episode transcripts', 'Looking for timed passages about ' + profile.name + '…', 'transcripts');
  const transcripts = await playerTranscripts(profile, [...current.episodes, ...discovery], {
    allowExternal: extAllowed, pageReader: pageReader ?? (searchWeb ? null : undefined), loadVideo: options.loadVideo,
  });
  discovery = sourcesByPage(transcripts, previous?.discovery?.filter(r => r.transcriptOf), discovery);
  const byEpisode = new Map(transcripts.map(r => [recordingKey(r.transcriptOf), r]));
  for (const m of wire.mentions) {
    const evidence = byEpisode.get(recordingKey(m.url));
    if (evidence) {
      m.summary = evidence.passage.slice(0, 320);
      m.transcriptUrl = evidence.url;
      if (evidence.speaker) m.transcriptSpeaker = evidence.speaker;
      m.transcriptPending = true;
      if (!m.jevScored) Object.assign(m, classify(m.title + ' ' + m.summary));
    }
  }

  const statsFp = computeStatsFingerprint(stats);
  const newsFp = computeNewsFingerprint(wire.mentions);
  const prevStatus = savedRecord?.sectionsStatus || {};
  const failedPrevSections = PROFILE_SECTIONS.filter(k => prevStatus[k]?.status && prevStatus[k].status !== 'ok');

  // Determine incremental diff vs full build
  let sectionsToRun = [...PROFILE_SECTIONS];
  const { mentions: mentionsForPipeline, newMentions, revised } = wire;
  const existingFacts = { ...ref.facts, ...previous?.ref.facts, ...manual };
  // Derived notes are snapshots too. Refresh them even when no writing section
  // runs (for example, a roster change without a new game).
  const derived = Object.keys(existingFacts).filter(slot => existingFacts[slot]?.offlineFallback);
  if (!refineTone && derived.length) {
    const manifest = buildSourceManifest(profile, stats, discovery);
    const { facts } = buildDeterministicFallback(profile, stats, manifest);
    for (const slot of derived) existingFacts[slot] = ref.facts[slot] || facts[slot] || existingFacts[slot];
  }
  const existingComentionStories = previous?.comentionStories || {};
  const existingClusterStories = previous?.clusterStories || {};
  const existingPeerStories = previous?.peerStories || {};
  const statsChanged = statsFp.fingerprint !== savedRecord?.statsFingerprint;
  const newGames = Math.max(0, statsFp.totalGames - computeStatsFingerprint(previous?.stats).totalGames);
  // A targeted refine scores the wire now. Let the next Update triage those
  // additions for narrative, craft, persona and voice instead of losing the delta.
  const priorPages = new Set((previous?.discovery || []).map(r => samePage(r.url)));
  const wirePages = new Set(mentionsForPipeline.map(m => samePage(m.url)));
  const newLeads = discovery.filter(r => !r.ocr && !priorPages.has(samePage(r.url)) && !wirePages.has(samePage(r.url)));
  const pendingIds = new Set(previous?.pendingNews || []);
  const changes = [...new Set([...mentionsForPipeline.filter(m => pendingIds.has(m.id)), ...newMentions, ...revised])];
  const revisedPages = new Map(changes.filter(m => m.revisions?.length).map(m => [samePage(m.url), m]));
  const affected = new Set(), invalidated = new Set();
  for (const [slot, fact] of Object.entries(existingFacts)) {
    if (!fact?.autoPopulated || fact.offlineFallback) continue;
    const ledger = fact.url === profile.bio.brefUrl || fact.url === `https://www.nba.com/stats/player/${profile.personId}/career`;
    if (!revisedPages.has(samePage(fact.url)) && !(statsChanged && (ledger || slot.startsWith('Claim ')))) continue;
    // An earlier approval applies only to the previous source version.
    const { jevCheck, pendingCheck, ...unverified } = fact;
    existingFacts[slot] = unverified;
    invalidated.add(slot);
    if (revisedPages.has(samePage(fact.url))) {
      for (const [section, slots] of Object.entries(SLOT_SECTION_MAP)) if (slots.includes(slot)) affected.add(section);
    }
  }
  if (revisedPages.size) {
    invalidateArticles(revisedPages.keys());
    // Prioritize the corrected passage even if it was outside the first
    // thirty mentions used by the generation manifest.
    discovery = sourcesByPage([...revisedPages.values()].map(m => ({
      url:m.url, title:m.title, date:m.date, source:m.source, section:sourceSection(m),
    })), discovery).map(source => {
      const current = revisedPages.get(samePage(source.url));
      if (!current) return source;
      const { text, ...meta } = source;
      return { ...meta, title:current.title, date:current.date, snippet:current.summary, summary:current.summary };
    });
  }
  if (refineTone) sectionsToRun = [];
  else if (incrementalMode) {
    const toRun = new Set([...failedPrevSections, ...affected]);
    if (newLeads.length || transcripts.length || previous?.pendingLeads) {
      for (const section of ['impact_craft', 'persona', 'voice_history', 'narrative_comentions']) toRun.add(section);
    }
    if (statsChanged) {
      toRun.add('impact_craft');
      toRun.add('peers_enrichment');
      toRun.add('voice_history');
    }
    if (changes.length > 0) {
      toRun.add('narrative_comentions');
      const liveJev = typeof jevAsk === 'function' ? jevAsk : (extAllowed && process.env.OPENROUTER_API_KEY ? defaultJevAsk : null);
      if (liveJev) {
        emit(50, 'Checking what changed in new coverage', `Found ${changes.length} new or changed ${changes.length === 1 ? 'story' : 'stories'} — checking which sections need updates…`, 'delta_triage');
        const delta = await stage7DeltaTriage(profile.name, changes, liveJev, { jevCalls: 0, jevTokens: 0, jevCost: 0, jevStages: [] });
        if (delta.affectsCraft) toRun.add('impact_craft');
        if (delta.affectsPersona) toRun.add('persona');
        if (delta.hasNewQuote) toRun.add('voice_history');
      }
    }
    sectionsToRun = PROFILE_SECTIONS.filter(k => toRun.has(k));
  }

  // Compute preliminary clusters for narrative synthesis
  const prelimPulse = pulse({ mentions: mentionsForPipeline, census: wire.census, start, end, today }, 'Full lifecycle');

  // 4. Run 6-stage Chained Jev + DeepSeek V4.1 Flash (high reasoning) pipeline on sectionsToRun
  const pipelineResult = await populateProfileWithPipeline({
    profile,
    stats,
    mentions: mentionsForPipeline,
    clusters: prelimPulse.clusters,
    expandedSources: discovery,
    refineTone,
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

  advanceWindow({ mentions: pipelineResult.mentions });
  reconcileTiers(pipelineResult.mentions, profile.name);
  ref.facts = { ...pipelineResult.facts, ...manual };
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
    mode: refineTone ? 'tone' : 'incremental',
    focus: expanded.focus,
    searchUnavailable: refineTone && !expanded.topicsQueried && !(extra.status || []).some(s => / · \d+$/.test(s)),
    upToDate: !refineTone && !statsChanged && !newMentions.length && !sectionsToRun.length,
    statsChanged,
    newGames,
    newArticles: newMentions.length,
    revisedArticles: revised.length,
    sectionsUpdated: sectionsToRun,
    sectionsKept: PROFILE_SECTIONS.filter(k => !sectionsToRun.includes(k)),
  } : {
    mode: rebuild ? 'rebuild' : 'initial',
    upToDate: false,
    statsChanged: true,
    newGames: statsFp.totalGames,
    newArticles: newMentions.length,
    revisedArticles: revised.length,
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
      discovery: discoveryArchive(discovery, pipelineResult.sources, previous?.discovery?.filter(s => !revisedPages.has(samePage(s.url)))),
      confirmedScoringGames: refineTone ? previous?.confirmedScoringGames : confirmedScoringGames(profile,raw?.games),
      newspaperCursors: newspapers?.next || previous?.newspaperCursors,
      status: [...(extra.status || []), newspapers?.status, expanded.status, extAllowed && 'New transcripts · ' + transcripts.length].filter(Boolean),
      mentions: pipelineResult.mentions,
      toneRound:(previous?.toneRound || 0) + (refineTone && expanded.topicsQueried ? 1 : 0),
      pendingLeads: refineTone && Boolean(newLeads.length || transcripts.length || previous?.pendingLeads),
      pendingNews: refineTone ? changes.map(m => m.id) : [],
      census: wire.census,
      monitoredCounts: wire.monitoredCounts,
      warehouse: !!raw || !!previous?.warehouse,
      comentionStories: pipelineResult.comentionStories,
      clusterStories: pipelineResult.clusterStories,
      peerStories: pipelineResult.peerStories,
      sectionsStatus: mergedSectionsStatus,
      pipeline: sectionsToRun.length || pipelineResult.telemetry.jevCalls ? pipelineResult.telemetry : previous?.pipeline,
      updateSummary,
    },
  };

  retainFindings(assembled.terminal, previous, invalidated);
  assembled.terminal.changes=profileChanges(assembled.terminal,previous);
  if (assembled.terminal.changes.length) updateSummary.upToDate=false;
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
    }, researchRun(pipelineResult,extra,expanded));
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

  const unfinished=Object.values(mergedSectionsStatus).filter(s=>s?.status && s.status!=='ok').length;
  emit(100, 'Profile ready for '+profile.name, unfinished ? unfinished+(unfinished===1?' section needs':' sections need')+' a retry. You can read the other sections now.' :
    (persist?'Available records saved locally.':'Available records ready.'), 'done');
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
  const key = getSavedPlayerProfile(lookup)?.profileKey;
  return withPlayer(key, () => retrySection(key, section, options));
}

async function retrySection(key, section, options) {
  const savedRecord = getSavedPlayerProfile(key);
  if (!savedRecord?.profile?.found) {
    throw Object.assign(new Error('No saved profile found for this player yet. Load the profile first.'), { code: 404 });
  }
  const profile = structuredClone(savedRecord.profile);
  const t = profile.terminal;
  advanceWindow(t);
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
    expandedSources: sourcesByPage(expanded.results, t.discovery),
    existingFacts: t.ref?.facts || {},
    existingComentionStories: t.comentionStories || {},
    existingClusterStories: t.clusterStories || {},
    existingPeerStories: t.peerStories || {},
    sectionsToRun: [section],
    retrySection: true,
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
    if (latestProfile.personId != null) Object.assign(lt.ref.facts, getKv('player_evidence_' + latestProfile.personId, {}));
    if (section === 'impact_craft') {
      if (pipelineResult.tagline) lt.ref.tagline = pipelineResult.tagline;
      if (pipelineResult.origin) lt.ref.origin = pipelineResult.origin;
    }
    if (section === 'narrative_comentions') {
      lt.comentionStories = { ...(lt.comentionStories || {}), ...(pipelineResult.comentionStories || {}) };
      lt.clusterStories = { ...(lt.clusterStories || {}), ...(pipelineResult.clusterStories || {}) };
    }
    if (section === 'peers_enrichment') {
      lt.peerStories = { ...(lt.peerStories || {}), ...(pipelineResult.peerStories || {}) };
    }
    lt.sectionsStatus = { ...(lt.sectionsStatus || {}), [section]: pipelineResult.sectionsStatus[section] };

    const priorPages = new Set((lt.discovery || []).map(r => samePage(r.url)));
    if (expanded.results.some(r => !priorPages.has(samePage(r.url)))) lt.pendingLeads = true;
    advanceWindow(lt);
    reconcileTiers(lt.mentions, latestProfile.name);
    lt.discovery = discoveryArchive(expanded.results, pipelineResult.sources, lt.discovery);
    retainFindings(lt, latestRecord.profile.terminal);
    lt.changes=profileChanges(lt,latestRecord.profile.terminal);
    lt.updateSummary={mode:'retry',section};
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
    }, researchRun(pipelineResult,expanded));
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
