// Canonical NBA/BAA/ABA Franchise Identity & Lineage Resolution System.
// Single source of truth (backed by lib/franchises.json, shared with lib/warehouse-worker.py)
// for humans, Jev, and coding/writing agents (Claude & Codex).
// Handles the Hornets/Pelicans/Bobcats 2014 history split, relocations, renames,
// defunct franchises, and cross-system code differences (NBA.com / DuckDB / BRef / ESPN).
import { readFileSync } from 'node:fs';
import { validateAnswers } from './jev.mjs';
import { Q } from './jev-prompts.mjs';

const DATA = JSON.parse(readFileSync(new URL('./franchises.json', import.meta.url), 'utf8'));

export const FRANCHISES = Object.freeze(DATA.franchises);
export const AMBIGUOUS_FRANCHISE_TERMS = Object.freeze(DATA.ambiguousTerms || {});

const BY_ID = new Map(FRANCHISES.map(f => [f.id, f]));
const BY_TEAM_ID = new Map(FRANCHISES.map(f => [f.teamId, f]));

const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
const escRx = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Build deterministic phrase matchers & code maps directly from lib/franchises.json.
const FULL_TEAM_PHRASES = [];
const ERA_BY_BREF = new Map();
const FRANCHISES_BY_CODE = new Map();
const addCode = (code, entry) => {
  const k = fold(code);
  if (!k) return;
  if (!FRANCHISES_BY_CODE.has(k)) FRANCHISES_BY_CODE.set(k, []);
  const list = FRANCHISES_BY_CODE.get(k);
  if (!list.some(x => x.franchise.id === entry.franchise.id && x.era?.bref === entry.era?.bref)) list.push(entry);
};

// Specific multi-word era names & aliases sorted longest-first for span-masking detection
const PHRASE_ENTRIES = [];
const SHORT_ENTRIES = [];

for (const f of FRANCHISES) {
  addCode(f.nbaAbbr, { franchise: f, era: f.eras.at(-1), source: 'nba' });
  addCode(f.dbAbbr, { franchise: f, era: f.eras.at(-1), source: 'db' });
  if (f.espnAbbr) addCode(f.espnAbbr, { franchise: f, era: f.eras.at(-1), source: 'espn' });
  addCode(f.brefFranchise, { franchise: f, era: f.eras.at(-1), source: 'bref' });

  for (const era of f.eras) {
    if (era.bref) {
      ERA_BY_BREF.set(era.bref.toUpperCase(), { franchise: f, era });
      addCode(era.bref, { franchise: f, era, source: 'bref' });
    }
    if (era.dbAbbr) addCode(era.dbAbbr, { franchise: f, era, source: 'db' });
    if (era.espnAbbr) addCode(era.espnAbbr, { franchise: f, era, source: 'espn' });

    const names = [era.name, era.dbName, ...(era.aliases || [])].filter(Boolean);
    for (const rawName of names) {
      const n = rawName.trim();
      if (n.includes(' ') || n.includes('/')) {
        FULL_TEAM_PHRASES.push(n);
        PHRASE_ENTRIES.push({ label: era.name, match: n, franchise: f, era });
      } else if (n.length >= 4) {
        SHORT_ENTRIES.push({ label: era.name, match: n, franchise: f, era });
      }
    }
  }
  for (const alias of f.shortAliases || []) {
    const a = alias.trim();
    if (a.includes(' ') || a.includes('/')) {
      FULL_TEAM_PHRASES.push(a);
      PHRASE_ENTRIES.push({ label: f.currentName, match: a, franchise: f, era: null });
    } else if (a.length >= 3) {
      SHORT_ENTRIES.push({ label: f.currentName, match: a, franchise: f, era: null });
    }
  }
}

// Add any ambiguous terms (single-word like "hornets"/"packers" or multi-word like
// "washington capitols"/"baltimore bullets") that aren't already in phrase/short tables.
const toTitleCase = s => s.replace(/\b\w/g, c => c.toUpperCase());
for (const term of Object.keys(AMBIGUOUS_FRANCHISE_TERMS)) {
  const k = fold(term);
  if (term.includes(' ')) {
    if (!FULL_TEAM_PHRASES.some(p => fold(p) === k)) FULL_TEAM_PHRASES.push(toTitleCase(term));
    if (!PHRASE_ENTRIES.some(e => fold(e.match) === k)) {
      PHRASE_ENTRIES.push({ label: toTitleCase(term), match: toTitleCase(term), franchise: null, era: null, ambiguousTerm: k });
    }
  } else if (!SHORT_ENTRIES.some(e => fold(e.match) === k)) {
    SHORT_ENTRIES.push({ label: toTitleCase(term), match: term, franchise: null, era: null, ambiguousTerm: k });
  }
}

const UNIQUE_FULL_PHRASES = [...new Set(FULL_TEAM_PHRASES.map(p => p.trim()))]
  .sort((a, b) => b.length - a.length);

// Flexible whitespace/punctuation regex for every full multi-word team phrase (e.g. "St. Louis Hawks", "NO/Oklahoma City Hornets")
function phraseToPattern(phrase) {
  return escRx(phrase)
    .replace(/\\\./g, '\\.?')
    .replace(/\\\//g, '\\s*/\\s*')
    .replace(/\s+/g, '\\s+');
}

const FULL_TEAM_ALTERNATION = UNIQUE_FULL_PHRASES.map(phraseToPattern).join('|');
export const FULL_TEAM_PHRASE_RX = new RegExp(`^(?:${FULL_TEAM_ALTERNATION})$`, 'i');
const FULL_TEAM_SPAN_RX = new RegExp(`(?<![a-z0-9])(?:${FULL_TEAM_ALTERNATION})(?![a-z0-9])`, 'gi');

/** Returns true if `phrase` is a recognized full multi-word NBA/BAA/ABA team name. */
export function isFullTeamPhrase(phrase) {
  return FULL_TEAM_PHRASE_RX.test(String(phrase || '').trim());
}

/** Replaces all recognized multi-word NBA/BAA/ABA team phrases with spaces of equal length (for clean player extraction). */
export function maskTeamPhrases(text) {
  return String(text || '').replace(FULL_TEAM_SPAN_RX, m => ' '.repeat(m.length));
}

// Deduplicated ordered scan list: longest multi-word phrases first, then short single-word nicknames.
// Any phrase/nickname listed in AMBIGUOUS_FRANCHISE_TERMS preserves its ambiguous identity during extraction
// instead of committing prematurely to one franchise/era (e.g. "Washington Capitols" -> WSC vs WSA).
const SCAN_PATTERNS = [];
{
  const seen = new Set();
  const sortedPhrases = [...PHRASE_ENTRIES].sort((a, b) =>
    b.match.length - a.match.length || (b.era?.from || 0) - (a.era?.from || 0));
  for (const e of sortedPhrases) {
    const k = fold(e.match);
    if (seen.has(k)) continue;
    seen.add(k);
    const isAmbig = Object.hasOwn(AMBIGUOUS_FRANCHISE_TERMS, k);
    SCAN_PATTERNS.push({
      ...(isAmbig ? { label: toTitleCase(k), match: e.match, franchise: null, era: null, ambiguousTerm: k } : e),
      isFull: true,
      rx: new RegExp(`(?<![a-z0-9])${phraseToPattern(e.match)}(?:'s)?(?![a-z0-9])`, 'i'),
    });
  }
  const sortedShorts = [...SHORT_ENTRIES].sort((a, b) =>
    b.match.length - a.match.length || (b.era?.from || 0) - (a.era?.from || 0));
  for (const e of sortedShorts) {
    const k = fold(e.match);
    if (seen.has(k)) continue;
    seen.add(k);
    const isAmbig = Object.hasOwn(AMBIGUOUS_FRANCHISE_TERMS, k);
    SCAN_PATTERNS.push({
      ...(isAmbig ? { label: toTitleCase(k), match: e.match, franchise: null, era: null, ambiguousTerm: k } : e),
      isFull: false,
      rx: new RegExp(`(?<![a-z0-9])${escRx(e.match)}(?:'s)?(?![a-z0-9])`, 'i'),
    });
  }
}

export function getFranchise(idOrTeamId) {
  if (typeof idOrTeamId === 'number') return BY_TEAM_ID.get(idOrTeamId) || null;
  return BY_ID.get(String(idOrTeamId || '').trim()) || BY_TEAM_ID.get(Number(idOrTeamId)) || null;
}

const FRANCHISE_ALL_NAMES = new Map();
for (const f of FRANCHISES) {
  const names = new Set([f.currentName, f.nbaAbbr, f.dbAbbr, f.espnAbbr, f.brefFranchise].filter(Boolean).map(fold));
  for (const era of f.eras) {
    for (const v of [era.name, era.dbName, era.bref, era.dbAbbr, era.espnAbbr, ...(era.aliases || [])]) {
      if (v) names.add(fold(v));
    }
  }
  FRANCHISE_ALL_NAMES.set(f.id, names);
}

const MONTH_MAP = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12,
};

function dateToSeasonStart(year, month) {
  if (!Number.isFinite(year) || !Number.isFinite(month)) return null;
  // Every NBA/BAA/ABA relocation & rename occurred between seasons (summer offseason);
  // Jan–Jul games belong to the season that started in the prior fall (year - 1),
  // while Aug–Dec games belong to the season starting that fall (year).
  return month <= 7 ? year - 1 : year;
}

/**
 * Extracts positioned temporal references from text: ISO dates, named dates, slash dates,
 * NBA season strings (e.g. 2008-09), and bare 4-digit years (1946..2029).
 * Longer/more specific matches win over overlapping bare years.
 */
export function extractTemporalRefs(text) {
  const s = String(text || '');
  const rawHits = [];

  // 1. ISO dates: YYYY-MM-DD
  for (const m of s.matchAll(/\b(19[4-9]\d|20[0-2]\d)-(0?[1-9]|1[0-2])-(0?[1-9]|[12]\d|3[01])\b/g)) {
    const year = Number(m[1]), month = Number(m[2]), day = Number(m[3]);
    rawHits.push({
      year, month, day,
      seasonStart: dateToSeasonStart(year, month),
      date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      raw: m[0], index: m.index, end: m.index + m[0].length, specificity: 3,
    });
  }

  // 2. Named dates: "November 1, 2008", "Nov. 1, 2008", "1 Nov 2008"
  for (const m of s.matchAll(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(19[4-9]\d|20[0-2]\d)\b/gi)) {
    const month = MONTH_MAP[m[1].toLowerCase()];
    const day = Number(m[2]), year = Number(m[3]);
    if (month && day >= 1 && day <= 31) {
      rawHits.push({
        year, month, day,
        seasonStart: dateToSeasonStart(year, month),
        date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        raw: m[0], index: m.index, end: m.index + m[0].length, specificity: 3,
      });
    }
  }
  for (const m of s.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+(19[4-9]\d|20[0-2]\d)\b/gi)) {
    const day = Number(m[1]), month = MONTH_MAP[m[2].toLowerCase()], year = Number(m[3]);
    if (month && day >= 1 && day <= 31) {
      rawHits.push({
        year, month, day,
        seasonStart: dateToSeasonStart(year, month),
        date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
        raw: m[0], index: m.index, end: m.index + m[0].length, specificity: 3,
      });
    }
  }

  // 3. Slash dates: MM/DD/YYYY
  for (const m of s.matchAll(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(19[4-9]\d|20[0-2]\d)\b/g)) {
    const month = Number(m[1]), day = Number(m[2]), year = Number(m[3]);
    rawHits.push({
      year, month, day,
      seasonStart: dateToSeasonStart(year, month),
      date: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      raw: m[0], index: m.index, end: m.index + m[0].length, specificity: 3,
    });
  }

  // 4. NBA season spans: YYYY-YY (where YY == (YYYY + 1) % 100)
  for (const m of s.matchAll(/\b(19[4-9]\d|20[0-2]\d)-(\d{2})\b(?!-\d{2}\b)/g)) {
    const year = Number(m[1]), next2 = Number(m[2]);
    if ((year + 1) % 100 === next2) {
      rawHits.push({
        year, month: null, day: null, seasonStart: year, date: null,
        raw: m[0], index: m.index, end: m.index + m[0].length, specificity: 2,
      });
    }
  }

  // 5. Bare 4-digit years: 1946..2029
  for (const m of s.matchAll(/\b(19[4-9]\d|20[0-2]\d)\b/g)) {
    const year = Number(m[1]);
    if (year < 1946) continue;
    rawHits.push({
      year, month: null, day: null, seasonStart: null, date: null,
      raw: m[0], index: m.index, end: m.index + m[0].length, specificity: 1,
    });
  }

  // Keep non-overlapping hits with highest specificity first, then sort by position
  rawHits.sort((a, b) => b.specificity - a.specificity || (b.end - b.index) - (a.end - a.index) || a.index - b.index);
  const kept = [];
  for (const h of rawHits) {
    if (kept.some(k => h.index < k.end && h.end > k.index)) continue;
    kept.push(h);
  }
  return kept.sort((a, b) => a.index - b.index);
}

/** Extracts calendar/season years from text (1946..2030), including ISO dates and season strings like 2015-16. */
export function extractYears(text) {
  return [...new Set(extractTemporalRefs(text).map(r => r.year))];
}

function eraMatchesTemporal(era, temporal) {
  if (!temporal) return true;
  const from = era.from ?? 1946;
  const to = era.to ?? 2100;
  if (Number.isFinite(temporal.seasonStart)) {
    // Eras use [firstSeasonStart, lastSeasonEnd) so relocation boundary years never overlap:
    // e.g. SEA (1967-2008) covers seasonStart 1967..2007; OKC (2008-now) covers 2008+.
    const hi = era.to != null && era.to > from ? era.to : to + 1;
    return temporal.seasonStart >= from && temporal.seasonStart < hi;
  }
  if (Number.isFinite(temporal.year)) {
    return temporal.year >= from && temporal.year <= to;
  }
  return true;
}

function pickEraForTemporal(franchise, temporal, preferredBref = '', queryHint = '') {
  const matching = temporal ? franchise.eras.filter(e => eraMatchesTemporal(e, temporal)) : [];
  if (matching.length === 1) return matching[0];
  if (matching.length > 1) {
    if (preferredBref) {
      const pref = matching.find(e => e.bref?.toUpperCase() === preferredBref.toUpperCase());
      if (pref) return pref;
    }
    if (queryHint) {
      const q = fold(queryHint);
      const hintMatch = matching.find(e =>
        [e.name, e.dbName, ...(e.aliases || [])].some(n => {
          const fn = fold(n);
          return fn === q || (q.length >= 4 && fn.split(/\s+/).includes(q));
        }));
      if (hintMatch) return hintMatch;
    }
    return matching[0];
  }
  if (preferredBref) {
    const exact = franchise.eras.find(e => e.bref?.toUpperCase() === preferredBref.toUpperCase());
    if (exact && (!temporal || eraMatchesTemporal(exact, temporal))) return exact;
  }
  return franchise.eras.at(-1) || null;
}

/** Returns canonical DuckDB/boxscore query token for an extracted franchise mention. */
function teamFilterName(entry) {
  if (entry.ambiguousTerm) return entry.label;
  // Preserve specific historical era names (e.g. "New Orleans Hornets", "Oklahoma City Hornets", "Syracuse Nationals", "Fort Wayne Pistons")
  if (entry.era && entry.franchise && (entry.franchise.eras.length > 1 || !entry.franchise.active)) {
    return entry.era.name;
  }
  // For single-era active franchises, return familiar nickname (e.g. "Lakers", "Celtics") or full name if needed
  const nick = entry.franchise?.currentName?.split(' ').at(-1);
  if (entry.franchise?.id === 'portland-trail-blazers') return 'Trail Blazers';
  return nick || entry.label;
}

// NBA player names/nicknames that contain a team nickname as a substring and must never
// be mistaken for that franchise when scanning free-text queries (e.g. "Magic Johnson" != Orlando Magic).
const BUILTIN_PLAYER_EXCLUSIONS = [
  'Earvin "Magic" Johnson',
  'Earvin Magic Johnson',
  'Magic Johnson',
  'Dan "Thunder" Majerle',
  'Thunder Dan',
];

function maskExcludedPhrases(text, exclude = []) {
  let s = String(text || '');
  const skipPhrases = [...new Set(
    [...BUILTIN_PLAYER_EXCLUSIONS, ...(exclude || [])]
      .filter(x => typeof x === 'string' && x.trim().length >= 3 && !isFullTeamPhrase(x)),
  )].sort((a, b) => b.length - a.length);
  for (const phrase of skipPhrases) {
    const escaped = escRx(phrase.trim());
    s = s.replace(new RegExp(`(?<![a-z0-9])${escaped}(?:'s)?(?![a-z0-9])`, 'gi'), m => ' '.repeat(m.length));
  }
  return s;
}

export function extractTeamMentionSpans(text, { exclude = [], playerMasker = null } = {}) {
  let s = String(text || '');
  if (typeof playerMasker === 'function') s = playerMasker(s);
  s = maskExcludedPhrases(s, exclude);
  const hits = [];
  for (const pat of SCAN_PATTERNS) {
    let m;
    while ((m = pat.rx.exec(s)) !== null) {
      hits.push({ name: teamFilterName(pat), matchedText: m[0], index: m.index, end: m.index + m[0].length, pat });
      s = s.slice(0, m.index) + ' '.repeat(m[0].length) + s.slice(m.index + m[0].length);
    }
  }
  return hits.sort((a, b) => a.index - b.index);
}

/**
 * Extracts NBA/BAA/ABA team mentions from text in order of appearance,
 * preserving specific relocation/split identities while excluding spans inside verified player names.
 */
export function extractTeamMentions(text, { exclude = [], playerMasker = null } = {}) {
  const seen = new Set();
  const out = [];
  for (const h of extractTeamMentionSpans(text, { exclude, playerMasker })) {
    const k = fold(h.name);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(h.name);
  }
  return out;
}

function buildResolution(franchise, era, {
  mention = '',
  resolvedBy = 'exact',
  confidence = 1,
  ambiguous = false,
  candidates = [],
  warning = '',
} = {}) {
  const chosenEra = era || franchise?.eras?.at(-1) || null;
  const isSplitOrRelocated = !!franchise && (franchise.eras.length > 1 || !franchise.active || /transfer|distinct|unrelated|shared/i.test(franchise.notes || ''));
  return {
    mention,
    resolved: !!franchise,
    ambiguous,
    confidence: Number(confidence.toFixed(2)),
    resolvedBy,
    franchiseId: franchise?.id || null,
    teamId: franchise?.teamId || null,
    league: chosenEra?.league || franchise?.league || null,
    active: franchise?.active ?? null,
    currentName: franchise?.currentName || null,
    era: chosenEra ? {
      name: chosenEra.name,
      from: chosenEra.from,
      to: chosenEra.to,
      bref: chosenEra.bref || franchise?.brefFranchise || null,
      dbName: chosenEra.dbName || chosenEra.name,
      dbAbbr: chosenEra.dbAbbr || franchise?.dbAbbr || null,
      espnAbbr: chosenEra.espnAbbr || franchise?.espnAbbr || null,
      espnTeamId: chosenEra.espnTeamId || franchise?.espnTeamId || null,
    } : null,
    codes: franchise ? {
      nba: franchise.nbaAbbr || null,
      db: chosenEra?.dbAbbr || franchise.dbAbbr || null,
      bref: chosenEra?.bref || franchise.brefFranchise || null,
      brefFranchise: franchise.brefFranchise || null,
      espnAbbr: chosenEra?.espnAbbr || franchise.espnAbbr || null,
      espnTeamId: chosenEra?.espnTeamId || franchise.espnTeamId || null,
    } : null,
    timeline: franchise ? franchise.eras.map(e => `${e.name} (${e.from}-${e.to || 'present'}, BRef ${e.bref || '?'})`) : [],
    note: franchise?.notes || warning || '',
    warning: warning || (isSplitOrRelocated ? franchise.notes : ''),
    needsContextNote: isSplitOrRelocated || ambiguous,
    ...(candidates.length ? { candidates } : {}),
  };
}

function parseSeasonStartYear(val) {
  const s = String(val || '').trim();
  const m = /^(\d{4})(?:-\d{2})?$/.exec(s);
  return m ? Number(m[1]) : null;
}

function dossierTeamNames(dossiers = []) {
  const out = [];
  for (const item of dossiers) {
    const d = item?.dossier || item;
    for (const t of d?.teams || []) {
      const from = parseSeasonStartYear(t.from);
      const to = parseSeasonStartYear(t.to) ?? from;
      out.push({
        player: d?.player?.name || '',
        team: String(t.team || ''),
        from,
        to,
      });
    }
  }
  return out;
}

function candidateErasForTerm(termKey, cand) {
  if (!cand?.franchise) return [];
  if (termKey === 'hornets' && cand.franchise.id === 'new-orleans-pelicans') {
    const eras = cand.franchise.eras.filter(e => /hornet/i.test(e.name));
    if (eras.length) return eras;
  }
  if (termKey === 'bullets' && cand.franchise.id === 'washington-wizards') {
    const eras = cand.franchise.eras.filter(e => /bullet/i.test(e.name));
    if (eras.length) return eras;
  }
  if ((termKey === 'denver nuggets' || termKey === 'nuggets') && cand.franchise.id === 'denver-nuggets') {
    const eras = cand.franchise.eras.filter(e => /nuggets/i.test(e.name));
    if (eras.length) return eras;
  }
  if (termKey === 'hawks' && cand.franchise.id === 'atlanta-hawks') {
    const eras = cand.franchise.eras.filter(e => /\bhawks\b/i.test(e.name));
    if (eras.length) return eras;
  }
  if (termKey === 'rockets' && cand.franchise.id === 'houston-rockets') {
    const eras = cand.franchise.eras.filter(e => /rockets/i.test(e.name));
    if (eras.length) return eras;
  }
  return cand.era ? [cand.era] : [];
}

function stintOverlapsEra(st, era) {
  if (!st.from) return true;
  const stTo = st.to ?? st.from;
  const eraFrom = era.from ?? 1946;
  const eraLastSeasonStart = era.to != null && era.to > eraFrom ? era.to - 1 : (era.to ?? 2100);
  return st.from <= eraLastSeasonStart && stTo >= eraFrom;
}

function stripTemporalSpans(text, refs) {
  if (!refs.length) return text;
  let out = text;
  for (const r of [...refs].sort((a, b) => b.index - a.index)) {
    out = out.slice(0, r.index) + ' ' + out.slice(r.end);
  }
  return out;
}

function assignTemporalRefsToMentions(mentionSpans, temporalRefs) {
  if (!mentionSpans.length || !temporalRefs.length) return mentionSpans.map(() => null);
  if (temporalRefs.length === 1) return mentionSpans.map(() => temporalRefs[0]);

  const buckets = mentionSpans.map(() => []);
  for (const tr of temporalRefs) {
    let bestIdx = 0;
    let bestDist = Infinity;
    let bestIsFollowing = false;
    for (let i = 0; i < mentionSpans.length; i++) {
      const m = mentionSpans[i];
      const dist = tr.end <= m.index ? m.index - tr.end
        : tr.index >= m.end ? tr.index - m.end
          : 0;
      const isFollowing = tr.end <= m.index;
      if (dist < bestDist || (dist === bestDist && isFollowing && !bestIsFollowing)) {
        bestDist = dist;
        bestIdx = i;
        bestIsFollowing = isFollowing;
      }
    }
    buckets[bestIdx].push({ tr, dist: bestDist });
  }

  // Fallback only if all temporal refs in the text refer to the exact same NBA season/year
  const seasonKeys = new Set(temporalRefs.map(r => (r.seasonStart ?? r.year)));
  const sharedFallback = seasonKeys.size === 1
    ? [...temporalRefs].sort((a, b) => b.specificity - a.specificity)[0]
    : null;

  return buckets.map(list => {
    if (!list.length) return sharedFallback;
    list.sort((a, b) => b.tr.specificity - a.tr.specificity || a.dist - b.dist);
    return list[0].tr;
  });
}

/**
 * Resolves a single franchise reference (name, nickname, historical era, BRef/NBA/ESPN code, or BRef URL)
 * using temporal clues (`year`/`date`), resolved player career stints (`dossiers`), and optional Jev disambiguation.
 */
export async function resolveFranchise(rawQuery, {
  year = null,
  date = '',
  temporal = null,
  useContextDate = true,
  context = '',
  dossiers = [],
  exclude = [],
  jevAsk = null,
} = {}) {
  const raw = String(rawQuery || '').trim();
  if (!raw) return buildResolution(null, null, { mention: '', resolvedBy: 'empty', confidence: 0 });
  const ctx = context || raw;

  // 0. Direct BRef boxscore or team URL (e.g. /boxscores/200803080NOH.html or /teams/CHH/1995.html)
  const brefBox = /\/boxscores\/(\d{4})(\d{2})(\d{2})[0-9A-Z]([A-Z]{2,4})\.html/i.exec(raw);
  if (brefBox) {
    const code = brefBox[4].toUpperCase();
    const y = Number(brefBox[1]), mo = Number(brefBox[2]), dy = Number(brefBox[3]);
    const tRef = { year: y, month: mo, day: dy, seasonStart: dateToSeasonStart(y, mo) };
    const hit = ERA_BY_BREF.get(code);
    if (hit) return buildResolution(hit.franchise, pickEraForTemporal(hit.franchise, tRef, code), { mention: raw, resolvedBy: 'bref_url', confidence: 1 });
  }
  const brefTeam = /\/teams\/([A-Z]{2,4})\/(\d{4})\.html/i.exec(raw);
  if (brefTeam) {
    const code = brefTeam[1].toUpperCase();
    const y = Number(brefTeam[2]);
    // Basketball-Reference /teams/CODE/YYYY.html uses the season END year (e.g. /teams/OKC/2009.html = 2008-09).
    const tRef = { year: y, month: null, day: null, seasonStart: y - 1 };
    const hit = ERA_BY_BREF.get(code);
    if (hit) return buildResolution(hit.franchise, pickEraForTemporal(hit.franchise, tRef, code), { mention: raw, resolvedBy: 'bref_url', confidence: 1 });
  }

  const rawTemporalRefs = extractTemporalRefs(raw);
  const dateTemporal = date ? extractTemporalRefs(date)[0] || null : null;
  const yearTemporal = Number.isFinite(Number(year)) && Number(year) >= 1946
    ? { year: Number(year), month: null, day: null, seasonStart: null, date: null }
    : null;
  const ctxTemporal = useContextDate && ctx !== raw ? extractTemporalRefs(ctx)[0] || null : null;
  const refTemporal = temporal || dateTemporal || yearTemporal || rawTemporalRefs[0] || ctxTemporal || null;
  const refYear = refTemporal?.year ?? null;

  // Strip embedded dates/seasons/years from lookup key while retaining full temporal context in `refTemporal`
  const cleanedKey = fold(stripTemporalSpans(raw, rawTemporalRefs));

  // 1. Exact BRef / NBA / ESPN / DB abbreviation (e.g. CHH, NOH, NOK, CHO, CHA, NO, SYR, BRK, BLB, BAL, GS, SA, UTAH, WSH)
  if (/^[a-z]{2,4}$/.test(cleanedKey)) {
    const codeUpper = cleanedKey.toUpperCase();
    // Exact unique BRef era code (CHH, CHO, NOH, NOK, SYR, FTW, PHW, SFW, MNL, NJN, NYN, BRK, WSB, BLB, BAL, DNN, etc.)
    const exactBref = ERA_BY_BREF.get(codeUpper);
    // Special case: CHA (Charlotte lineage across 3 eras), BAL (BLB vs BAL in DuckDB), NO (ESPN Pelicans/Hornets), WAS (Wizards vs Capitols), CHI (Bulls vs Packers/Zephyrs)
    if (codeUpper === 'CHA') {
      const ch = BY_ID.get('charlotte-hornets');
      const era = refTemporal ? pickEraForTemporal(ch, refTemporal) : ch.eras.find(e => e.bref === 'CHA');
      return buildResolution(ch, era, {
        mention: raw,
        resolvedBy: refTemporal ? 'code+year' : 'code',
        confidence: refTemporal ? 1 : 0.85,
        warning: ch.notes,
      });
    }
    if (codeUpper === 'NO') {
      const nop = BY_ID.get('new-orleans-pelicans');
      const era = pickEraForTemporal(nop, refTemporal);
      return buildResolution(nop, era, { mention: raw, resolvedBy: refTemporal ? 'espn_code+year' : 'espn_code', confidence: 0.95 });
    }
    if (codeUpper === 'BAL') {
      const wiz = BY_ID.get('washington-wizards');
      const old = BY_ID.get('baltimore-bullets-1947');
      if (refYear && refYear <= 1955) return buildResolution(old, old.eras[0], { mention: raw, resolvedBy: 'code+year', confidence: 1 });
      if (refYear && refYear >= 1963) return buildResolution(wiz, pickEraForTemporal(wiz, refTemporal, 'BAL'), { mention: raw, resolvedBy: 'code+year', confidence: 1 });
      return buildResolution(wiz, wiz.eras.find(e => e.bref === 'BAL'), {
        mention: raw, resolvedBy: 'code', confidence: 0.6, ambiguous: true,
        candidates: AMBIGUOUS_FRANCHISE_TERMS['baltimore bullets'].candidates,
        warning: AMBIGUOUS_FRANCHISE_TERMS['baltimore bullets'].note,
      });
    }
    const exactBrefCompatible = exactBref && (
      !refTemporal
      || exactBref.franchise.eras.some(e => e.bref?.toUpperCase() === codeUpper && eraMatchesTemporal(e, refTemporal))
    );
    if (exactBrefCompatible) {
      return buildResolution(exactBref.franchise, pickEraForTemporal(exactBref.franchise, refTemporal, codeUpper), {
        mention: raw, resolvedBy: 'bref_code', confidence: 1,
      });
    }
    const byCode = FRANCHISES_BY_CODE.get(cleanedKey);
    if (byCode?.length) {
      const yearMatched = refTemporal ? byCode.filter(c => eraMatchesTemporal(c.era, refTemporal)) : byCode;
      const pick = (yearMatched.length ? yearMatched : byCode).find(c => c.franchise.active) || (yearMatched[0] || byCode[0]);
      return buildResolution(pick.franchise, pickEraForTemporal(pick.franchise, refTemporal, pick.era?.bref), {
        mention: raw, resolvedBy: refTemporal ? 'code+year' : 'code', confidence: yearMatched.length === 1 ? 1 : 0.9,
      });
    }
  }

  // 2. Check known multi-franchise ambiguous terms ("hornets", "baltimore bullets", "bullets", "denver nuggets", "washington capitols", "packers")
  const amb = AMBIGUOUS_FRANCHISE_TERMS[cleanedKey];
  if (amb) {
    const cands = amb.candidates.map(c => {
      const f = BY_ID.get(c.franchiseId);
      const era = f?.eras.find(e => e.bref === c.eraBref) || f?.eras.at(-1);
      const candEras = candidateErasForTerm(cleanedKey, { franchise: f, era });
      return { ...c, franchise: f, era, candEras };
    }).filter(c => c.franchise);

    // 2a. Temporal disambiguation via full date, season string, or year
    if (refTemporal) {
      const byTemporal = cands.filter(c => c.candEras.some(e => eraMatchesTemporal(e, refTemporal)));
      if (byTemporal.length === 1) {
        const win = byTemporal[0];
        return buildResolution(win.franchise, pickEraForTemporal(win.franchise, refTemporal, win.eraBref), {
          mention: raw, resolvedBy: Number.isFinite(refTemporal.seasonStart) ? 'date' : 'year', confidence: 0.98,
        });
      }
    }

    // 2b. Player-career disambiguation via Warehouse dossiers (matches historical era labels like
    // "New Orleans Hornets", "Oklahoma City Hornets", "Charlotte Bobcats", as well as currentName)
    const stints = dossierTeamNames(dossiers);
    if (stints.length) {
      const matched = [];
      for (const c of cands) {
        const validNames = FRANCHISE_ALL_NAMES.get(c.franchise.id);
        const hits = stints.filter(st => {
          if (!validNames?.has(fold(st.team))) return false;
          return c.candEras.some(e => stintOverlapsEra(st, e));
        });
        if (hits.length) matched.push({ cand: c, hits });
      }
      const uniqueFranchises = new Set(matched.map(m => m.cand.franchise.id));
      if (uniqueFranchises.size === 1 && matched.length >= 1) {
        const win = matched[0].cand;
        let chosenEra = refTemporal ? pickEraForTemporal(win.franchise, refTemporal, win.eraBref) : null;
        if (!chosenEra) {
          // Pick the candidate era with the most overlapping seasons across the player's matching stints
          let bestEra = win.era, bestSeasons = -1;
          for (const e of win.candEras) {
            const eFrom = e.from ?? 1946;
            const eLast = e.to != null && e.to > eFrom ? e.to - 1 : (e.to ?? 2100);
            let overlap = 0;
            for (const st of matched[0].hits) {
              if (!st.from) { overlap += 1; continue; }
              const lo = Math.max(st.from, eFrom);
              const hi = Math.min(st.to ?? st.from, eLast);
              if (hi >= lo) overlap += hi - lo + 1;
            }
            if (overlap > bestSeasons || (overlap === bestSeasons && e.bref === win.eraBref)) {
              bestSeasons = overlap;
              bestEra = e;
            }
          }
          chosenEra = bestEra;
        }
        return buildResolution(win.franchise, chosenEra, {
          mention: raw, resolvedBy: 'player_career', confidence: 0.95,
        });
      }
      if (uniqueFranchises.size > 1) {
        // E.g. Baron Davis played for BOTH 1999-2002 Charlotte Hornets (CHH) AND 2002-2005 New Orleans Hornets (NOH)!
        return buildResolution(matched[0].cand.franchise, matched[0].cand.era, {
          mention: raw,
          resolvedBy: 'player_split',
          confidence: 0.55,
          ambiguous: true,
          candidates: matched.map(m => ({ franchiseId: m.cand.franchise.id, eraBref: m.cand.eraBref, label: m.cand.label })),
          warning: `${matched[0].hits[0]?.player || 'This player'} played across BOTH franchises in the split (${matched.map(m => m.cand.label).join(' and ')}). ${amb.note}`,
        });
      }
    }

    // 2c. Jev 1.16 disambiguation when still ambiguous and context exists
    if (typeof jevAsk === 'function' && ctx.length > raw.length) {
      const criteria = {};
      cands.forEach((c, i) => {
        criteria[`f_${i}`] = {
          what: c.label,
          not_for: cands.filter((_, j) => j !== i).map(x => x.label).join('; '),
        };
      });
      try {
        const qs = { pick: Q.pickFranchise(raw, ctx.slice(0, 600), criteria) };
        const res = await jevAsk({ domain: 'NBA franchise lineage disambiguation.' }, qs, { signal: AbortSignal.timeout(10000) });
        validateAnswers(qs, res.answers);
        const pick = res.answers.pick;
        const probs = Object.values(pick.probabilities).sort((a, b) => b - a);
        const top = probs[0] || 0, second = probs[1] || 0;
        if (top >= 0.70 && top - second >= 0.20) {
          const idx = Number(pick.choice.replace(/^f_/, ''));
          const win = cands[idx];
          if (win) {
            return buildResolution(win.franchise, pickEraForTemporal(win.franchise, refTemporal, win.eraBref), {
              mention: raw, resolvedBy: 'jev', confidence: top,
            });
          }
        }
      } catch {
        // Fall through to honest ambiguity
      }
    }

    // Default honest ambiguous result (still highlights the primary modern franchise while flagging ambiguity)
    const primary = cands[0];
    return buildResolution(primary.franchise, primary.era, {
      mention: raw,
      resolvedBy: 'ambiguous',
      confidence: 0.45,
      ambiguous: true,
      candidates: cands.map(c => ({ franchiseId: c.franchise.id, eraBref: c.eraBref, label: c.label })),
      warning: amb.note,
    });
  }

  // 3. Exact or phrase match against canonical names, historical eras, and short aliases
  const maskedRaw = maskExcludedPhrases(raw, [
    ...exclude,
    ...dossiers.flatMap(d => [d?.alias, d?.dossier?.player?.name, d?.player?.name]).filter(Boolean),
  ]);
  for (const pat of SCAN_PATTERNS) {
    if (!pat.rx.test(maskedRaw)) continue;
    if (pat.ambiguousTerm) {
      return resolveFranchise(pat.ambiguousTerm, {
        temporal: refTemporal, useContextDate, date, context: ctx, dossiers, exclude, jevAsk,
      });
    }
    const era = pickEraForTemporal(pat.franchise, refTemporal, pat.era?.bref || '', cleanedKey);
    return buildResolution(pat.franchise, era, {
      mention: raw,
      resolvedBy: refTemporal && pat.franchise.eras.length > 1
        ? (Number.isFinite(refTemporal.seasonStart) ? 'name+date' : 'name+year')
        : 'name',
      confidence: 1,
    });
  }

  return buildResolution(null, null, { mention: raw, resolvedBy: 'not_found', confidence: 0 });
}

/**
 * Resolves all NBA/BAA/ABA franchise references in a free-text query, idea, or draft.
 * Associates each mention with its own local date/season/year rather than applying one global year.
 * Returns `{ mentions, resolutions, notes, warnings, contextBlock }` for agents, Jev, and UI.
 */
export async function resolveFranchisesInText(text, {
  dossiers = [],
  exclude = [],
  playerMasker = null,
  jevAsk = null,
  year = null,
  date = '',
} = {}) {
  const raw = String(text || '');
  const extractedRefs = extractTemporalRefs(raw);
  const explicitDateRef = date ? extractTemporalRefs(date)[0] || null : null;
  const explicitYearRef = Number.isFinite(Number(year)) && Number(year) >= 1946
    ? { year: Number(year), month: null, day: null, seasonStart: null, date: null, specificity: 1, index: 0, end: 0 }
    : null;
  const temporalRefs = extractedRefs.length
    ? extractedRefs
    : [explicitDateRef || explicitYearRef].filter(Boolean);

  // Also pick up explicit BRef URLs pointing to a team/boxscore (preserving full date for boxscores)
  const brefTargets = [];
  for (const m of raw.matchAll(/basketball-reference\.com\/(?:boxscores\/(\d{4})(\d{2})(\d{2})[0-9A-Z]([A-Z]{2,4})|teams\/([A-Z]{2,4})\/(\d{4}))\.html/gi)) {
    if (m[4]) {
      const y = Number(m[1]), mo = Number(m[2]), dy = Number(m[3]);
      brefTargets.push({
        code: m[4].toUpperCase(),
        temporal: {
          year: y, month: mo, day: dy,
          seasonStart: dateToSeasonStart(y, mo),
          date: `${m[1]}-${m[2]}-${m[3]}`,
        },
      });
    } else if (m[5]) {
      const y = Number(m[6]);
      brefTargets.push({
        code: m[5].toUpperCase(),
        temporal: { year: y, month: null, day: null, seasonStart: y - 1 },
      });
    }
  }

  const mentionSpans = extractTeamMentionSpans(raw, { exclude, playerMasker });
  const mentionTemporals = assignTemporalRefsToMentions(mentionSpans, temporalRefs);
  const mentions = [...new Set(mentionSpans.map(h => h.name))];
  const resolutions = [];
  const byKey = new Map();
  const recordResolution = (r, key, dateStr) => {
    const existing = byKey.get(key);
    if (existing) {
      if (dateStr) {
        if (!existing.matchedDates.includes(dateStr)) existing.matchedDates.push(dateStr);
        if (!existing.matchedDate) existing.matchedDate = dateStr;
      } else {
        existing.hasUndatedMention = true;
      }
      return;
    }
    const entry = {
      ...r,
      matchedDate: dateStr || null,
      matchedDates: dateStr ? [dateStr] : [],
      hasUndatedMention: !dateStr,
    };
    byKey.set(key, entry);
    resolutions.push(entry);
  };

  for (let i = 0; i < mentionSpans.length; i++) {
    const span = mentionSpans[i];
    const localTemporal = mentionTemporals[i];
    const r = await resolveFranchise(span.name, {
      temporal: localTemporal,
      useContextDate: false,
      context: raw,
      dossiers,
      jevAsk,
    });
    const key = `${r.franchiseId || span.name}:${r.era?.bref || ''}`;
    recordResolution(r, key, localTemporal?.date || null);
  }
  for (const b of brefTargets) {
    const r = await resolveFranchise(b.code, {
      temporal: b.temporal,
      useContextDate: false,
      context: raw,
      dossiers,
      jevAsk,
    });
    const key = `${r.franchiseId || b.code}:${r.era?.bref || ''}`;
    recordResolution(r, key, b.temporal?.date || null);
  }

  const notes = [];
  const warnings = [];
  for (const r of resolutions) {
    if (r.ambiguous) {
      warnings.push(`${r.mention}: ${r.warning}`);
    } else if (r.needsContextNote && r.note) {
      const header = r.era
        ? `${r.era.name} (${r.era.from}-${r.era.to || 'present'}, BRef ${r.codes?.bref}, NBA ${r.codes?.nba}, ESPN ${r.codes?.espnAbbr || 'n/a'})`
        : r.currentName;
      notes.push(`${header}: ${r.note}`);
    }
  }

  const contextBlock = [...warnings.map(w => `AMBIGUOUS FRANCHISE — ${w}`), ...notes].join('\n');
  return { mentions, resolutions, notes, warnings, contextBlock };
}

/**
 * Shared entrypoint for both the Vault API (/api/vault/franchise) and the writer MCP tool (resolve_franchise).
 * Routes multi-team sentences (e.g. "Lakers vs Celtics", "Compare the 1995 Hornets to the 2008 Hornets")
 * through resolveFranchisesInText() while preserving single-team/code/URL responses.
 */
export async function resolveFranchiseQuery(query, {
  year = null,
  date = '',
  dossiers = [],
  exclude = [],
  jevAsk = null,
} = {}) {
  const q = String(query || '').trim();
  const playerExcludes = [
    ...exclude,
    ...dossiers.flatMap(d => [d?.alias, d?.dossier?.player?.name, d?.player?.name]).filter(Boolean),
  ];
  const multi = await resolveFranchisesInText(q, { dossiers, exclude: playerExcludes, jevAsk, year, date });
  if (multi.resolutions.length > 1) return { mode: 'text', ...multi };
  const single = await resolveFranchise(q, { year, date, dossiers, exclude: playerExcludes, jevAsk });
  if (single.resolved) return { mode: 'single', resolution: single };
  if (multi.resolutions.length) return { mode: 'text', ...multi };
  return { mode: 'single', resolution: single };
}

/**
 * Expands full current active NBA franchise names (and unambiguous historical nicknames like
 * "Seattle SuperSonics" / "Charlotte Bobcats") with their familiar nickname for media-readiness
 * filename/title matching, while keeping cross-franchise ambiguous names ("New Orleans Hornets",
 * "Charlotte Hornets", "Baltimore Bullets") strictly city-qualified.
 */
export function expandTeamMediaTerms(teams = []) {
  const out = [];
  const seen = new Set();
  const add = (v) => {
    const k = fold(v);
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(v);
  };
  for (const raw of teams || []) {
    const t = String(raw || '').trim();
    if (!t) continue;
    add(t);
    const ft = fold(t);
    for (const f of FRANCHISES) {
      if (f.active && fold(f.currentName) === ft) {
        const nick = f.id === 'portland-trail-blazers' ? 'Trail Blazers' : f.currentName.split(' ').at(-1);
        // Never strip the city off "Charlotte Hornets" since bare "hornets" spans Charlotte & New Orleans
        if (nick && nick.length >= 4 && !Object.hasOwn(AMBIGUOUS_FRANCHISE_TERMS, fold(nick))) add(nick);
        if (f.id === 'denver-nuggets') add('Nuggets');
        if (f.id === 'philadelphia-76ers') add('Sixers');
        break;
      }
    }
    if (ft === 'seattle supersonics') { add('SuperSonics'); add('Sonics'); }
    if (ft === 'charlotte bobcats') add('Bobcats');
  }
  return out;
}

/**
 * Resolves ESPN roster/historical scoreboard matching rules for a jersey/uniform query,
 * replacing hardcoded franchise maps in lib/idea-evidence.mjs.
 * Restricts `abbrs` strictly to ESPN abbreviations (never DuckDB/BRef historical aliases like
 * MIL/NYK/PHI/CHI that collide with unrelated active NBA franchises on ESPN scoreboards).
 */
export function espnFranchiseForQuery(query) {
  const s = String(query || '');
  // Check multi-word phrases and era-specific aliases (e.g. "New Orleans Hornets", "Bobcats", "Sonics", "Bullets")
  for (const pat of SCAN_PATTERNS) {
    if (!pat.rx.test(s)) continue;
    let f = pat.franchise;
    if (!f && pat.ambiguousTerm) {
      const amb = AMBIGUOUS_FRANCHISE_TERMS[pat.ambiguousTerm];
      const activeCands = [...new Map(
        (amb?.candidates || [])
          .map(c => BY_ID.get(c.franchiseId))
          .filter(cand => cand?.active)
          .map(cand => [cand.id, cand]),
      ).values()];
      // Only map an ambiguous term to ESPN if it maps to a single active NBA franchise
      // (e.g. "Bullets" -> Wizards, "Denver Nuggets" -> Nuggets; bare "Hornets" stays skipped)
      if (activeCands.length === 1) f = activeCands[0];
    }
    if (!f || !f.active) continue;
    if (!pat.isFull && !pat.era && !pat.ambiguousTerm) continue;
    const targetNickname = f.currentName.split(' ').at(-1).toLowerCase();
    const abbrs = [...new Set([
      f.espnAbbr,
      ...f.eras.map(e => e.espnAbbr),
    ].filter(Boolean))];
    // Build archive regex keeping New Orleans Hornets and Charlotte Hornets strictly separate
    let archiveRx = null;
    if (f.id === 'new-orleans-pelicans' && /hornet/i.test(pat.match)) {
      archiveRx = /\b(?:new\s+orleans|oklahoma\s+city)\b.*\bhornets\b/i;
    } else if (f.id === 'charlotte-hornets' && /bobcat/i.test(pat.match)) {
      archiveRx = /\b(?:bobcats|charlotte\s+hornets)\b/i;
    } else if (f.id === 'oklahoma-city-thunder' && /sonic/i.test(pat.match)) {
      archiveRx = /\b(?:supersonics|sonics|thunder)\b/i;
    } else if (f.id === 'washington-wizards' && /bullet/i.test(pat.match)) {
      archiveRx = /\b(?:bullets|wizards)\b/i;
    }
    return { franchise: f, targetNickname, abbrs, archiveRx };
  }
  return null;
}
