// Chain 2: Dynamic Vault Story Alchemist (2-Stage Chained Jev + Parameterized NBA Warehouse + Basketball-Reference).
// Accepts user editorial inputs (angle/prompt, lens/category across all 23 Warehouse sources, player, team/franchise,
// era/year range, Regular/Playoffs stage, calendar MM-DD, count, skip-seen memory, and Surprise mode).
// Stage 1: Mine filtered/rotated Warehouse candidates -> single batched Jev request scoring cultureStory, debateHook,
//          storyStrength (score), bestPillar, and (when prompted) angleFit.
// Stage 2: Code filters winners -> hydrates Player Profiles & verifies top winners on Basketball-Reference ->
//          second Jev call assigns bestFormat and verifies non-circular factGrounds before returning pitches.
import { createHash } from 'node:crypto';
import { ask, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q } from './jev-prompts.mjs';
import {
  WAREHOUSE_ARCHETYPES,
  canonicalPlayerName,
  extractPlayerMentions,
  warehouseAlchemistMine,
  warehouseArchetypes,
  warehouseOnThisDay,
  warehouseRecords,
  warehouseStatus,
} from './warehouse.mjs';
import { resolveFranchise, resolveFranchisesInText } from './franchises.mjs';
import { createBrefBudget, getPlayerProfilesForNames, summarizeProfile } from './player-profile.mjs';
import { excerpt } from './review.mjs';
import { listIdeas, today } from './store.mjs';
import { deleteKv, getKv, getVaultCache, setVaultCache, updateKv } from './db.mjs';
import { logDecision } from './decisions.mjs';

const CORE_ARCHETYPES = ['draft_steals', 'playoff_risers', 'triple_double_monsters', 'five_by_five'];
const DEEP_ARCHETYPES = WAREHOUSE_ARCHETYPES.filter(k => !CORE_ARCHETYPES.includes(k));

export const ALCHEMIST_CATEGORY_LABELS = Object.freeze({
  on_this_day: 'On This Day',
  top_scoring: 'Scoring explosions',
  upsets: 'Biggest betting upsets',
  mvp_races: 'Closest MVP races',
  salaries: 'Top salaries',
  draft_steals: 'Draft steals (#30+)',
  playoff_risers: 'Playoff risers',
  triple_double_monsters: 'Monster triple-doubles',
  five_by_five: '5×5 club',
  role_player_eruptions: 'Role-player 40+ nights',
  wrong_number_shame: 'Wrong Number (0-12+)',
  kryptonite_matchups: 'Kryptonite defenders',
  long_buzzer_beaters: 'Long buzzer beaters',
  blown_leads: 'Blown 25+ leads',
  ot_marathons: '3OT+ marathons',
  combine_freaks: 'Combine freaks',
  fired_winning_coaches: 'Replaced .500+ coaches',
  boomerang_stints: 'Boomerang stints',
  suitcase_journeymen: 'Suitcase journeymen',
  franchise_lifers: 'Franchise lifers',
  crowded_jerseys: 'Crowded jerseys',
  ghost_arenas: 'Ghost arenas',
  bargain_stars: 'Toll Free bargains',
});

export const ALCHEMIST_CATEGORIES = Object.freeze(Object.keys(ALCHEMIST_CATEGORY_LABELS));

export const ALCHEMIST_LENSES = Object.freeze({
  mix: {
    label: 'Fresh mix (all 23 sources)',
    description: 'Rotates across classics, upsets, and all 18 Warehouse archetypes so each run stays fresh.',
    categories: ALCHEMIST_CATEGORIES,
  },
  classics: {
    label: 'Classics & On This Day',
    description: 'Calendar anniversaries, historic scoring explosions, monster triple-doubles, and 5×5 nights.',
    categories: ['on_this_day', 'top_scoring', 'triple_double_monsters', 'five_by_five', 'franchise_lifers'],
  },
  chaos: {
    label: 'Chaos, upsets & collapses',
    description: 'Massive underdogs, blown 25-point leads, multi-OT marathons, deep buzzer beaters, and cold nights.',
    categories: ['upsets', 'blown_leads', 'ot_marathons', 'long_buzzer_beaters', 'wrong_number_shame'],
  },
  weird: {
    label: 'Wrong Number & deep cuts',
    description: 'Absurd 0-for-12+ bricks, bench 40-point eruptions, boomerang stints, journeymen, and combine freaks.',
    categories: ['wrong_number_shame', 'role_player_eruptions', 'boomerang_stints', 'suitcase_journeymen', 'combine_freaks', 'kryptonite_matchups'],
  },
  playoffs: {
    label: 'Playoff risers & legacy',
    description: 'Postseason risers, razor-thin MVP votes, playoff eruptions, blown leads, and OT classics.',
    categories: ['playoff_risers', 'mvp_races', 'top_scoring', 'triple_double_monsters', 'blown_leads', 'ot_marathons', 'long_buzzer_beaters'],
  },
  money: {
    label: 'Draft steals, money & coaches',
    description: 'Late-pick All-Stars, underpaid scorers, top contracts, and winning coaches replaced mid-season.',
    categories: ['draft_steals', 'bargain_stars', 'salaries', 'fired_winning_coaches', 'boomerang_stints'],
  },
  culture: {
    label: 'Arenas, jerseys & franchise lore',
    description: 'Ghost arenas, crowded jersey numbers, franchise lifers, boomerang reunions, and On This Day.',
    categories: ['ghost_arenas', 'crowded_jerseys', 'franchise_lifers', 'boomerang_stints', 'suitcase_journeymen', 'on_this_day'],
  },
});

export const ALCHEMIST_ERAS = Object.freeze({
  all: { label: 'Any era (1946–2026)', fromYear: null, toYear: null },
  '2020s': { label: '2020s (2020–26)', fromYear: 2020, toYear: 2026 },
  '2010s': { label: '2010s (2010–19)', fromYear: 2010, toYear: 2019 },
  '2000s': { label: '2000s (2000–09)', fromYear: 2000, toYear: 2009 },
  '1990s': { label: '1990s (1990–99)', fromYear: 1990, toYear: 1999 },
  '1980s': { label: '1980s (1980–89)', fromYear: 1980, toYear: 1989 },
  '1970s': { label: '1970s (1970–79)', fromYear: 1970, toYear: 1979 },
  classic: { label: 'Classic (1946–69)', fromYear: 1946, toYear: 1969 },
});

export const ALCHEMIST_PRESETS = Object.freeze([
  {
    id: 'playoff-chaos-90s',
    label: '90s Playoff Chaos',
    query: { lens: 'chaos', era: '1990s', seasonType: 'Playoffs', prompt: 'wild 1990s playoff collapses, OT marathons, and stunners' },
  },
  {
    id: 'wrong-number-gems',
    label: 'Wrong Number Gems',
    query: { lens: 'weird', era: 'all', seasonType: 'all', prompt: 'absurd shooting nights, bench eruptions, and bizarre box scores' },
  },
  {
    id: 'draft-steals-money',
    label: 'Draft Steals & Bargains',
    query: { lens: 'money', era: 'all', seasonType: 'all', prompt: 'late-round steals, underpaid stars, and front-office irony' },
  },
  {
    id: 'clutch-buzzers',
    label: 'Deep Buzzer Beaters',
    query: { lens: 'long_buzzer_beaters', era: 'all', seasonType: 'all', prompt: 'improbable deep buzzer beaters and dramatic final-second shots' },
  },
  {
    id: 'arenas-jerseys',
    label: 'Arenas & Jersey Lore',
    query: { lens: 'culture', era: 'all', seasonType: 'all', prompt: 'forgotten NBA arenas, crowded jersey numbers, and franchise lifers' },
  },
  {
    id: '2000s-legacy',
    label: '2000s Legends & MVP Races',
    query: { lens: 'playoffs', era: '2000s', seasonType: 'all', prompt: 'iconic 2000s scoring duels, playoff risers, and MVP debates' },
  },
]);

const SURPRISE_RECIPES = [
  { lens: 'chaos', era: '2000s', seasonType: 'all', prompt: 'shocking 2000s upsets, blown leads, and overtime chaos' },
  { lens: 'weird', era: '2010s', seasonType: 'all', prompt: 'forgotten 2010s role-player explosions and shooting disasters' },
  { lens: 'money', era: '2010s', seasonType: 'all', prompt: 'underpaid stars, second-round steals, and fired winning coaches' },
  { lens: 'playoffs', era: '1990s', seasonType: 'Playoffs', prompt: '1990s playoff risers, marathons, and legendary scoring nights' },
  { lens: 'culture', era: 'all', seasonType: 'all', prompt: 'one-off ghost arenas, crowded jerseys, and boomerang stints' },
  { lens: 'classics', era: '1980s', seasonType: 'all', prompt: '1980s scoring eruptions, triple-doubles, and classic anniversaries' },
  { lens: 'chaos', era: '2010s', seasonType: 'Playoffs', prompt: '2010s playoff heartbreaks, blown leads, and buzzer beaters' },
  { lens: 'weird', era: '1990s', seasonType: 'all', prompt: 'cult-hero 1990s explosions, 5x5 stat sheets, and Wrong Number gems' },
  { lens: 'money', era: '2020s', seasonType: 'all', prompt: 'modern contract bargains, draft steals, and coaching shakeups' },
  { lens: 'classics', era: '1970s', seasonType: 'all', prompt: 'wild 1970s scoring nights, franchise legends, and archival lore' },
  { lens: 'kryptonite_matchups', era: 'all', seasonType: 'all', prompt: 'defenders who completely clamped NBA superstars' },
  { lens: 'fired_winning_coaches', era: 'all', seasonType: 'all', prompt: 'winning coaches who were still shown the door mid-season' },
];

export const VALID_LENSES = new Set([...Object.keys(ALCHEMIST_LENSES), ...ALCHEMIST_CATEGORIES]);

export function alchemistOptions() {
  return {
    lenses: Object.entries(ALCHEMIST_LENSES).map(([id, v]) => ({ id, label: v.label, description: v.description })),
    categories: Object.entries(ALCHEMIST_CATEGORY_LABELS).map(([id, label]) => ({ id, label })),
    eras: Object.entries(ALCHEMIST_ERAS).map(([id, v]) => ({ id, label: v.label, fromYear: v.fromYear, toYear: v.toYear })),
    presets: ALCHEMIST_PRESETS,
  };
}

// --- SQLite persistence for seen/dismissed/saved pitches, query rounds & recent runs ---
const SEEN_KEY = 'alchemist_seen';
const ROUNDS_KEY = 'alchemist_rounds';
const SURPRISE_KEY = 'alchemist_surprise_idx';
const HOUR = 36e5;
const SHOWN_TTL_MS = 14 * 24 * HOUR;
const MAX_RECENT_RUNS = 8;

const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
const isSeenAlive = (entry, now = Date.now()) =>
  entry && (entry.how === 'saved' || entry.how === 'dismissed' || now - (entry.at || 0) < SHOWN_TTL_MS);

function readSeen(now = Date.now()) {
  try {
    return getKv(SEEN_KEY, []).filter(x => isSeenAlive(x, now));
  } catch {
    return [];
  }
}

function recordSeenEntries(entries, how = 'shown', now = Date.now()) {
  if (!entries?.length) return;
  try {
    updateKv(SEEN_KEY, [], list => {
      const alive = (Array.isArray(list) ? list : []).filter(x => isSeenAlive(x, now));
      const existingById = new Map(alive.map(x => [x.id, x]));
      for (const item of entries) {
        if (!item?.id) continue;
        const prev = existingById.get(item.id);
        // Never downgrade saved/dismissed back to shown
        if (how === 'shown' && prev && (prev.how === 'saved' || prev.how === 'dismissed')) continue;
        existingById.set(item.id, { id: item.id, title: item.title || '', how, at: now });
      }
      return [...existingById.values()].slice(-2500);
    });
  } catch { /* non-fatal in isolated/mock environments */ }
}

export function alchemistSeenStats(now = Date.now()) {
  const list = readSeen(now);
  let shown = 0, dismissed = 0, saved = 0;
  for (const x of list) {
    if (x.how === 'saved') saved++;
    else if (x.how === 'dismissed') dismissed++;
    else shown++;
  }
  return { total: list.length, shown, dismissed, saved };
}

export function resetAlchemistSeen() {
  const before = readSeen().length;
  try {
    deleteKv(SEEN_KEY);
    deleteKv(ROUNDS_KEY);
  } catch { /* ignore */ }
  return { ok: true, cleared: before };
}

function filterOutHandled(run, handledSet) {
  if (!run || !Array.isArray(run.pitches)) return run;
  return { ...run, pitches: run.pitches.filter(p => !handledSet.has(p.id)) };
}

function listRecentRuns() {
  try {
    const runs = getVaultCache('alchemist', 'runs', []);
    return Array.isArray(runs) ? runs : [];
  } catch {
    return [];
  }
}

function summarizeRunMeta(run) {
  return {
    runId: run.runId,
    label: run.query?.summary || `Stories (${run.day || 'evergreen'})`,
    generatedAt: run.generatedAt,
    count: Array.isArray(run.pitches) ? run.pitches.length : 0,
    jevChecked: !!run.jevChecked,
    query: run.query || null,
  };
}

function saveRunToCache(out, { saveLegacyDay = false } = {}) {
  try {
    if (saveLegacyDay && out.day) setVaultCache('pitches', out.day, out);
    setVaultCache('alchemist', 'latest', out);
    const prev = listRecentRuns().filter(r => r?.runId && r.runId !== out.runId);
    const next = [out, ...prev].slice(0, MAX_RECENT_RUNS);
    setVaultCache('alchemist', 'runs', next);
  } catch { /* ignore */ }
}

/** Marks pitches as saved or dismissed so they don't reappear and removes them from cached runs. */
export function settleAlchemistPitches({ ids, how = 'dismissed' } = {}) {
  if (!Array.isArray(ids) || !ids.length || !['saved', 'dismissed'].includes(how)) {
    throw Object.assign(new Error('Pick at least one pitch to update.'), { code: 400 });
  }
  const cleanIds = [...new Set(ids.map(x => String(x || '').trim()).filter(Boolean))];
  if (!cleanIds.length) throw Object.assign(new Error('Pick at least one pitch to update.'), { code: 400 });
  const idSet = new Set(cleanIds);

  const runs = listRecentRuns();
  const latest = getVaultCache('alchemist', 'latest', null);
  const titleById = new Map();
  for (const r of [latest, ...runs]) {
    for (const p of r?.pitches || []) if (idSet.has(p.id)) titleById.set(p.id, p.title || '');
  }
  recordSeenEntries(cleanIds.map(id => ({ id, title: titleById.get(id) || '' })), how);

  try {
    if (latest) setVaultCache('alchemist', 'latest', filterOutHandled(latest, idSet));
    if (runs.length) setVaultCache('alchemist', 'runs', runs.map(r => filterOutHandled(r, idSet)));
    const dayKey = latest?.day;
    if (dayKey) {
      const legacy = getVaultCache('pitches', dayKey, null);
      if (legacy) setVaultCache('pitches', dayKey, filterOutHandled(legacy, idSet));
    }
  } catch { /* ignore */ }
  return { ok: true, count: cleanIds.length, seen: alchemistSeenStats() };
}

export async function cachedPitches(dayKey = today().slice(5), { runId = '' } = {}) {
  const seenList = readSeen();
  const handledSet = new Set(seenList.filter(x => x.how === 'saved' || x.how === 'dismissed').map(x => x.id));
  const runs = listRecentRuns().map(r => filterOutHandled(r, handledSet));
  let chosen = null;
  if (runId) {
    chosen = runs.find(r => r.runId === runId) || null;
  } else {
    const latest = getVaultCache('alchemist', 'latest', null);
    const legacy = dayKey ? getVaultCache('pitches', dayKey, null) : null;
    chosen = latest || legacy || null;
    if (chosen) chosen = filterOutHandled(chosen, handledSet);
  }
  const recentRuns = runs.map(summarizeRunMeta);
  const seen = alchemistSeenStats();
  if (!chosen) return null;
  return { ...chosen, seen, recentRuns };
}

function nextQueryRound(sig) {
  let next = 0;
  try {
    updateKv(ROUNDS_KEY, {}, map => {
      const cur = (map && typeof map === 'object' && !Array.isArray(map)) ? { ...map } : {};
      next = Number(cur[sig] || 0);
      cur[sig] = (next + 1) % 30;
      const keys = Object.keys(cur);
      if (keys.length > 60) {
        for (const k of keys.slice(0, keys.length - 60)) delete cur[k];
      }
      return cur;
    });
  } catch { /* ignore */ }
  return next;
}

function nextSurpriseRecipe() {
  let idx = 0;
  try {
    updateKv(SURPRISE_KEY, 0, cur => {
      const prev = Number.isInteger(cur) ? cur : Math.floor(Math.random() * SURPRISE_RECIPES.length);
      idx = (prev + 1 + Math.floor(Math.random() * 3)) % SURPRISE_RECIPES.length;
      return idx;
    });
  } catch {
    idx = Math.floor(Math.random() * SURPRISE_RECIPES.length);
  }
  return SURPRISE_RECIPES[idx];
}

// --- Keyword routing & lightweight prompt parsing ---
const PROMPT_CATEGORY_HINTS = [
  ['upsets', /\b(upsets?|underdogs?|stunn?(?:ed|er|ers)?|odds|betting|shocker|david)\b/i],
  ['blown_leads', /\b(blown|collaps(?:e|es|ed)|chok(?:e|ed|es|ing)|comebacks?|squander(?:ed)?|lead)\b/i],
  ['long_buzzer_beaters', /\b(buzzer|half[\s-]?court|heave|game[\s-]?winner|last[\s-]?second|beat the clock|shot)\b/i],
  ['ot_marathons', /\b(overtime|(?:\d\s*)?ot\b|marathons?|exhausting|triple[\s-]?ot|quadruple)\b/i],
  ['wrong_number_shame', /\b(wrong number|brick(?:s|ed)?|0[\s-]*(?:for|-)[\s-]*\d+|cold(?:est)?|worst shooting|atroci(?:ous|ty)|cardio|miss(?:es|ed)?)\b/i],
  ['role_player_eruptions', /\b(role[\s-]?player|bench|random|out of nowhere|unheralded|forgotten|obscure|cult hero|backup)\b/i],
  ['kryptonite_matchups', /\b(kryptonite|clamp(?:s|ed)?|lock(?:ed|down)?|defend(?:er|ers|ing)|defense|stopper|matchup|nemesis)\b/i],
  ['combine_freaks', /\b(combine|wingspan|vertical|athlet(?:e|ic)|freak|measurements?|tallest|longest)\b/i],
  ['fired_winning_coaches', /\b(coach(?:es|ing)?|fired|replaced|front office|operator|hot seat|mid[\s-]?season)\b/i],
  ['boomerang_stints', /\b(boomerang|reunion|returned|stints?|came back|second stint|third stint)\b/i],
  ['suitcase_journeymen', /\b(journeym[ae]n|suitcase|bounced around|most teams|traded everywhere|nomad)\b/i],
  ['franchise_lifers', /\b(lifer|lifers|loyal(?:ty)?|one[\s-]?team|entire career|franchise icon)\b/i],
  ['crowded_jerseys', /\b(jersey|jerseys|uniform|numbers?|wore #)\b/i],
  ['ghost_arenas', /\b(arena|arenas|venue|venues|building|stadium|ghost|cities|city|neutral site)\b/i],
  ['bargain_stars', /\b(bargain|underpaid|value|cheap|minimum|toll free|steal of a contract)\b/i],
  ['salaries', /\b(salar(?:y|ies)|contract|contracts|money|paid|million|richest|payroll)\b/i],
  ['draft_steals', /\b(draft|steals?|second[\s-]?round|late[\s-]?pick|undrafted|sleeper|overlooked)\b/i],
  ['playoff_risers', /\b(playoff|postseason|riser|risers|clutch|bright lights|elevate|big stage|finals)\b/i],
  ['triple_double_monsters', /\b(triple[\s-]?double|stat[\s-]?stuff(?:er|ing)|all[\s-]?around)\b/i],
  ['five_by_five', /\b(5\s*[x×]\s*5|five[\s-]?by[\s-]?five|blocks? and steals?|two[\s-]?way)\b/i],
  ['mvp_races', /\b(mvp|snub|snubs|robbed|vote|voting|ballot|award|debate)\b/i],
  ['top_scoring', /\b(scor(?:ing|ed|er)|points?|50[\s-]?pt|60[\s-]?pt|70[\s-]?pt|eruption|explosion|bucket|duel)\b/i],
  ['on_this_day', /\b(on this day|anniversary|today in history|this date|calendar)\b/i],
];

function inferEraFromPrompt(prompt) {
  const s = String(prompt || '');
  const dec = /\b(?:(19[5-9]0|20[0-2]0)s|'?([789]0)s)\b/i.exec(s);
  if (dec) {
    if (dec[1]) {
      const y = Number(dec[1]);
      if (y === 2020) return { era: '2020s', fromYear: 2020, toYear: 2026 };
      if (y >= 1970 && y <= 2010) return { era: `${y}s`, fromYear: y, toYear: y + 9 };
      return { era: 'classic', fromYear: 1946, toYear: 1969 };
    }
    const short = Number(dec[2]);
    const y = 1900 + short;
    return { era: `${y}s`, fromYear: y, toYear: y + 9 };
  }
  const yr = /\b(19[4-9]\d|20[0-2]\d)\b/.exec(s);
  if (yr) {
    const y = Number(yr[1]);
    return { era: 'custom', fromYear: Math.max(1946, y - 1), toYear: Math.min(2026, y + 1) };
  }
  return null;
}

function promptHintCategories(prompt) {
  if (!prompt) return [];
  const hits = [];
  for (const [cat, rx] of PROMPT_CATEGORY_HINTS) {
    if (rx.test(prompt)) hits.push(cat);
  }
  return hits;
}

function selectCategoriesForRun({ lens, prompt, day, round, hasEntityFilter, legacyDefault }) {
  if (ALCHEMIST_CATEGORIES.includes(lens)) return [lens];
  const lensDef = ALCHEMIST_LENSES[lens] || ALCHEMIST_LENSES.mix;
  if (lens !== 'mix') {
    const list = lensDef.categories.filter(c => c !== 'on_this_day' || !!day);
    return list.length ? list : [...lensDef.categories];
  }

  // Legacy bare default call (round 0, no prompt, no entity filter): keep core 9 pools first.
  if (legacyDefault) {
    const base = [...(day ? ['on_this_day'] : []), 'top_scoring', 'upsets', 'mvp_races', 'salaries', ...CORE_ARCHETYPES];
    return base;
  }

  // Dynamic 'mix': prioritize prompt-matched categories, then rotate across core + all 14 deep archetypes!
  const hinted = promptHintCategories(prompt).filter(c => c !== 'on_this_day' || !!day);
  if (hasEntityFilter) {
    const entityCats = [
      ...hinted,
      'top_scoring', 'triple_double_monsters', 'wrong_number_shame', 'playoff_risers',
      'upsets', 'blown_leads', 'ot_marathons', 'long_buzzer_beaters',
      'role_player_eruptions', 'kryptonite_matchups', 'draft_steals', 'bargain_stars',
      'mvp_races', 'boomerang_stints', 'fired_winning_coaches', 'crowded_jerseys',
      'franchise_lifers', 'five_by_five', 'salaries', 'combine_freaks',
      ...(day ? ['on_this_day'] : []),
    ];
    const uniq = [...new Set(entityCats)];
    const start = round > 0 ? (round * 3) % Math.max(1, uniq.length - 4) : 0;
    const pinned = hinted.slice(0, 4);
    const rest = uniq.filter(c => !pinned.includes(c));
    const rotated = [...rest.slice(start), ...rest.slice(0, start)];
    return [...pinned, ...rotated].slice(0, 12);
  }

  // Broad dynamic mix: always include a balanced rotation across all 23 categories.
  const deepCount = 5;
  const deepStart = (round * 4) % DEEP_ARCHETYPES.length;
  const deepSlice = [];
  for (let i = 0; i < deepCount; i++) deepSlice.push(DEEP_ARCHETYPES[(deepStart + i) % DEEP_ARCHETYPES.length]);
  const coreStart = round % CORE_ARCHETYPES.length;
  const coreSlice = [];
  for (let i = 0; i < (round === 0 ? 4 : 2); i++) coreSlice.push(CORE_ARCHETYPES[(coreStart + i) % CORE_ARCHETYPES.length]);
  const recPool = ['top_scoring', 'upsets', 'mvp_races', 'salaries'];
  const recSlice = round === 0 ? recPool : [recPool[round % recPool.length], recPool[(round + 1) % recPool.length]];
  const combined = [...new Set([...hinted, ...(day ? ['on_this_day'] : []), ...deepSlice, ...coreSlice, ...recSlice])];
  return combined.slice(0, 12);
}

// --- Card formatters across all 23 Warehouse categories ---
function formatCategoryRow(kind, row) {
  if (!row) return null;
  if (kind === 'on_this_day') {
    const when = row.date || String(row.year || '');
    const bref = row.brefUrl || row.source || '';
    return {
      id: `otd-${when}-${row.title || 'evt'}`.replace(/\W+/g, '-').slice(0, 64),
      sourceCategory: kind,
      category: 'On This Day',
      headline: when ? `${when}: ${row.title}` : row.title,
      summary: row.detail,
      url: bref,
      brefUrl: bref,
      rawFields: null, // On This Day summaries come from pre-formatted event strings; require independent BRef for Jev verification
      defaultPillar: 'history',
      defaultFormat: 'White Pages',
    };
  }
  if (kind === 'upsets') {
    const detail = `${row.date} (${row.season}): ${row.winner} beat ${row.loser} ${row.score} as a ${row.underdogDecimal}x decimal underdog.`;
    return {
      id: `upset-${row.date}-${row.winner}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Massive Upset',
      headline: `${row.date}: ${row.winner} stun ${row.loser} at ${row.underdogDecimal}x odds`,
      summary: detail,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: { date: row.date, season: row.season, winner: row.winner, loser: row.loser, awayTeam: row.awayTeam, awayScore: row.awayScore, homeTeam: row.homeTeam, homeScore: row.homeScore, underdogDecimalOdds: row.underdogDecimal },
      defaultPillar: 'story',
      defaultFormat: 'Long Distance',
    };
  }
  if (kind === 'mvp_races') {
    const detail = `${row.season} NBA MVP vote: #1 ${row.winner} (${row.winnerPts}) edged #2 ${row.runnerUp} (${row.runnerUpPts}) by just ${row.margin}.`;
    return {
      id: `mvp-${row.season}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Closest MVP Race',
      headline: `${row.season} MVP Race: ${row.winner} edged ${row.runnerUp} by ${row.margin}`,
      summary: detail,
      url: row.winnerUrl || '',
      brefUrl: row.winnerUrl || '',
      rawFields: { season: row.season, winner: row.winner, winnerShare: row.winnerShare, runnerUp: row.runnerUp, runnerUpShare: row.runnerUpShare, gap: row.gap },
      defaultPillar: 'talk',
      defaultFormat: 'Party Line',
    };
  }
  if (kind === 'top_scoring') {
    const fg = row.fgm != null && row.fga != null ? ` (${row.fgm}-${row.fga} FG)` : '';
    const detail = `${row.date} (${row.seasonType}): ${row.player} erupted for ${row.pts} PTS, ${row.reb ?? 0} REB, ${row.ast ?? 0} AST${fg} in ${row.matchup}.`;
    return {
      id: `score-${row.date}-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Scoring Explosion',
      headline: `${row.player}'s ${row.pts}-point eruption (${row.date})`,
      summary: detail,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: { date: row.date, seasonType: row.seasonType, player: row.player, team: row.team, teamScore: row.teamScore, opponent: row.opponent, oppScore: row.oppScore, pts: row.pts, reb: row.reb, ast: row.ast, fgm: row.fgm, fga: row.fga },
      defaultPillar: 'history',
      defaultFormat: 'White Pages',
    };
  }
  if (kind === 'salaries') {
    const amount = Number(row.salary ?? row.salaryUsd ?? 0);
    const detail = `${row.season}: ${row.player} (${row.team}) earned $${amount.toLocaleString()} in single-season NBA salary.`;
    return {
      id: `sal-${row.season}-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Salary Snapshot',
      headline: `${row.player}'s $${(amount / 1e6).toFixed(1)}M season (${row.season})`,
      summary: detail,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: { season: row.season, player: row.player, team: row.team, salaryUsd: amount },
      defaultPillar: 'talk',
      defaultFormat: 'The 411',
    };
  }
  if (kind === 'draft_steals') {
    return {
      id: `steal-${row.draftYear}-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Draft Steal',
      headline: `Drafted #${row.pick} in ${row.draftYear}: ${row.player} (${row.allStars}× All-Star${row.mvps ? `, ${row.mvps}× MVP` : ''})`,
      summary: `${row.player} was selected #${row.pick} overall in ${row.draftYear}${row.team ? ` by ${row.team}` : ''} and went on to average ${row.careerPpg} PPG across ${row.careerGames} games (${row.allStars}× All-Star${row.mvps ? `, ${row.mvps}× MVP` : ''}).`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'talk',
      defaultFormat: 'Collect Call',
    };
  }
  if (kind === 'playoff_risers') {
    return {
      id: `riser-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Playoff Riser',
      headline: `${row.player} jumped +${row.diff} PPG in the playoffs (${row.regPpg} → ${row.poPpg})`,
      summary: `Across ${row.poGames} career playoff games, ${row.player} elevated from ${row.regPpg} regular-season PPG to ${row.poPpg} playoff PPG (+${row.diff} PPG).`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'talk',
      defaultFormat: 'Party Line',
    };
  }
  if (kind === 'triple_double_monsters') {
    return {
      id: `td-${row.date}-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Triple-Double Monster',
      headline: `${row.player}'s ${row.pts}/${row.reb}/${row.ast} triple-double (${row.date})`,
      summary: `${row.date} (${row.seasonType}): ${row.player} (${row.team}) posted ${row.pts} PTS, ${row.reb} REB, ${row.ast} AST vs ${row.opponent}.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'history',
      defaultFormat: 'White Pages',
    };
  }
  if (kind === 'five_by_five') {
    return {
      id: `5x5-${row.date}-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: '5×5 Club',
      headline: `${row.player}'s 5×5 night: ${row.pts}p/${row.reb}r/${row.ast}a/${row.stl}s/${row.blk}b (${row.date})`,
      summary: `${row.date}: ${row.player} (${row.team}) recorded an official 5×5 vs ${row.opponent} with ${row.pts} PTS, ${row.reb} REB, ${row.ast} AST, ${row.stl} STL, ${row.blk} BLK.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'history',
      defaultFormat: 'Collect Call',
    };
  }
  if (kind === 'role_player_eruptions') {
    const fg = row.fgm != null && row.fga != null ? ` (${row.fgm}-${row.fga} FG)` : '';
    return {
      id: `rpe-${row.date}-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Role-Player Eruption',
      headline: `${row.player} (${row.careerPpg} career PPG) erupted for ${row.pts} points (${row.date})`,
      summary: `On ${row.date}, ${row.player} — a ${row.careerPpg} PPG career scorer across ${row.careerGames} games — exploded for ${row.pts} PTS, ${row.reb} REB, ${row.ast} AST${fg} for ${row.team} vs ${row.opponent}.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'retired',
      defaultFormat: 'Collect Call',
    };
  }
  if (kind === 'wrong_number_shame') {
    const outcome = row.isWin ? 'and his team still won' : 'in a brutal shooting night';
    return {
      id: `wn-${row.date}-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Wrong Number Classic',
      headline: `${row.player} went ${row.fgm}-${row.fga} FG in ${row.min} minutes (${row.date})`,
      summary: `On ${row.date}, ${row.player} (${row.team} vs ${row.opponent}) shot ${row.fgm}-${row.fga} FG for ${row.pts} PTS (${row.reb} REB, ${row.ast} AST, ${row.tov} TOV) in ${row.min} minutes — ${outcome}.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'meme',
      defaultFormat: 'Wrong Number',
    };
  }
  if (kind === 'kryptonite_matchups') {
    const pct = (Number(row.fgPct) * 100).toFixed(1);
    return {
      id: `kry-${row.seasonId}-${row.scorer}-${row.defender}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Kryptonite Matchup',
      headline: `${row.defender} held ${row.scorer} to ${row.fgm}-${row.fga} (${pct}% FG)`,
      summary: `In ${row.seasonId} across ${row.possessions} partial possessions (${row.games} games), ${row.defender} locked up ${row.scorer} to ${row.fgm}-${row.fga} (${pct}% FG), ${row.ptsAllowed} PTS, and ${row.tov} turnovers.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'talk',
      defaultFormat: 'Busy Signal',
    };
  }
  if (kind === 'combine_freaks') {
    const vert = row.maxVertIn ? `, ${row.maxVertIn}" max vertical` : '';
    return {
      id: `cmb-${row.season}-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Combine Freak',
      headline: `${row.player}'s +${row.plusWingspanIn}" wingspan combine anomaly (${row.season})`,
      summary: `At the ${row.season} NBA Draft Combine, ${row.player} measured ${row.height} barefoot with a ${row.wingspan} wingspan (+${row.plusWingspanIn}"${vert}), averaging ${row.careerPpg} PPG over ${row.careerGames} games.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'talk',
      defaultFormat: 'The 411',
    };
  }
  if (kind === 'long_buzzer_beaters') {
    return {
      id: `bb-${row.date}-${row.player}-${row.distanceFeet}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Long Buzzer Beater',
      headline: `${row.player}'s ${row.distanceFeet}-foot Q${row.period} buzzer beater (${row.date})`,
      summary: `On ${row.date}, with ${row.secondsLeft}s left in period ${row.period}, ${row.player} (${row.team}) buried a ${row.distanceFeet}-foot ${row.action} vs ${row.opponent}.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'story',
      defaultFormat: 'Long Distance',
    };
  }
  if (kind === 'blown_leads') {
    return {
      id: `bl-${row.date}-${row.loser}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Historic Blown Lead',
      headline: `The night the ${row.loser} blew a ${row.biggestLead}-point lead (${row.date})`,
      summary: `On ${row.date} (${row.seasonType}), the ${row.loser} led by ${row.biggestLead} points yet lost ${row.winnerPts}-${row.loserPts} to the ${row.winner}.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'story',
      defaultFormat: 'Long Distance',
    };
  }
  if (kind === 'fired_winning_coaches') {
    const via = row.replacedBy ? ` (replaced by ${row.replacedBy})` : '';
    return {
      id: `fc-${row.season}-${row.coach}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Replaced Winning Coach',
      headline: `${row.coach} went ${row.wins}-${row.losses} (${row.season}) and still got replaced`,
      summary: `In ${row.season}, ${row.coach} guided the ${row.team} to a ${row.wins}-${row.losses} record (${(Number(row.winPct) * 100).toFixed(1)}% win rate) before departing mid-season${via}.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'story',
      defaultFormat: 'Long Distance',
    };
  }
  if (kind === 'boomerang_stints') {
    return {
      id: `bs-${row.player}-${row.team}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Boomerang Stint',
      headline: `${row.player} had ${row.stints} separate stints with the ${row.team}`,
      summary: `Between ${row.firstDate} and ${row.lastDate}, ${row.player} returned to the ${row.team} ${row.stints} separate times, logging ${row.games} games across those runs.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'story',
      defaultFormat: 'Long Distance',
    };
  }
  if (kind === 'crowded_jerseys') {
    return {
      id: `cj-${row.team}-${row.jersey}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Crowded Jersey Number',
      headline: `${row.players} different ${row.team} players wore #${row.jersey}`,
      summary: `From ${row.fromSeason} to ${row.toSeason}, ${row.players} different players suited up in #${row.jersey} for the ${row.team}.`,
      url: '',
      brefUrl: '',
      rawFields: row,
      defaultPillar: 'style',
      defaultFormat: 'The 411',
    };
  }
  if (kind === 'ghost_arenas') {
    const place = [row.city, row.state].filter(Boolean).join(', ');
    return {
      id: `ga-${row.arena}-${row.city}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Ghost Arena',
      headline: `${row.arena}${place ? ` (${place})` : ''}: only ${row.games} NBA ${row.games === 1 ? 'game' : 'games'} ever`,
      summary: `${row.arena}${place ? ` in ${place}` : ''} hosted just ${row.games} NBA ${row.games === 1 ? 'game' : 'games'} (${row.firstDate}${row.lastDate !== row.firstDate ? ` to ${row.lastDate}` : ''}).`,
      url: '',
      brefUrl: '',
      rawFields: row,
      defaultPillar: 'city',
      defaultFormat: 'White Pages',
    };
  }
  if (kind === 'bargain_stars') {
    const m = (Number(row.salaryUsd) / 1e6).toFixed(2);
    return {
      id: `bg-${row.season}-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Toll Free Bargain',
      headline: `${row.player} averaged ${row.ppg} PPG while making $${m}M (${row.season})`,
      summary: `In ${row.season}, ${row.player}${row.team ? ` (${row.team})` : ''} put up ${row.ppg} PPG over ${row.games} games on a listed salary of $${Number(row.salaryUsd).toLocaleString()}.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'talk',
      defaultFormat: 'The 411',
    };
  }
  if (kind === 'suitcase_journeymen') {
    return {
      id: `sj-${row.player}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Suitcase Journeyman',
      headline: `${row.player} played for ${row.teams} different NBA franchises`,
      summary: `From ${row.fromSeason} to ${row.toSeason}, ${row.player} logged ${row.games} regular-season games across ${row.teams} different NBA teams.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'retired',
      defaultFormat: 'Collect Call',
    };
  }
  if (kind === 'ot_marathons') {
    return {
      id: `ot-${row.date}-${row.awayTeam}-${row.homeTeam}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Overtime Marathon',
      headline: `${row.overtimes}OT marathon: ${row.awayTeam} ${row.awayScore} at ${row.homeTeam} ${row.homeScore} (${row.date})`,
      summary: `On ${row.date} (${row.seasonType}), ${row.awayTeam} and ${row.homeTeam} battled through ${row.overtimes} overtimes before finishing ${row.awayScore}-${row.homeScore}.`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'history',
      defaultFormat: 'Long Distance',
    };
  }
  if (kind === 'franchise_lifers') {
    return {
      id: `fl-${row.player}-${row.team}`.replace(/\W+/g, '-'),
      sourceCategory: kind,
      category: 'Franchise Lifer',
      headline: `${row.player}: ${row.games} regular-season games, all with the ${row.team}`,
      summary: `From ${row.fromSeason} to ${row.toSeason}, ${row.player} played ${row.games} regular-season games exclusively for the ${row.team} (${row.ppg} career PPG).`,
      url: row.brefUrl || '',
      brefUrl: row.brefUrl || '',
      rawFields: row,
      defaultPillar: 'retired',
      defaultFormat: 'Collect Call',
    };
  }
  return null;
}

const POOL_CAPS = {
  on_this_day: 4,
  top_scoring: 4,
  upsets: 4,
  mvp_races: 3,
  salaries: 2,
  draft_steals: 2,
  playoff_risers: 2,
  triple_double_monsters: 2,
  five_by_five: 1,
};

function interleavePools(poolList, maxCards = 16, seenIds = null, savedTitles = null) {
  const seenCardIds = new Set();
  const pools = poolList
    .map(p => p.filter(c => {
      if (!c || !c.id || seenCardIds.has(c.id)) return false;
      if (seenIds && seenIds.has(c.id)) return false;
      if (savedTitles && savedTitles.has(clean(c.headline).toLowerCase())) return false;
      seenCardIds.add(c.id);
      return true;
    }))
    .filter(p => p.length);

  const cards = [];
  while (cards.length < maxCards && pools.length) {
    for (let i = 0; i < pools.length && cards.length < maxCards;) {
      cards.push(pools[i].shift());
      if (!pools[i].length) pools.splice(i, 1);
      else i += 1;
    }
  }
  return cards;
}

function lexicalPromptScore(card, prompt) {
  if (!prompt) return 0;
  const tokens = clean(prompt).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3);
  if (!tokens.length) return 0;
  const hay = `${card.category} ${card.headline} ${card.summary}`.toLowerCase();
  let hits = 0;
  for (const t of tokens) if (hay.includes(t)) hits++;
  return hits / tokens.length;
}

async function fetchLegacyFallback({ day, categories, offset, perCategory, legacyDefault }) {
  const out = {};
  await Promise.all(categories.map(async cat => {
    try {
      if (cat === 'on_this_day') {
        out[cat] = day ? (await warehouseOnThisDay(day))?.events || [] : [];
      } else if (['top_scoring', 'upsets', 'mvp_races', 'salaries'].includes(cat)) {
        const lim = legacyDefault
          ? (cat === 'top_scoring' || cat === 'upsets' ? 8 : cat === 'mvp_races' ? 6 : 4)
          : perCategory;
        out[cat] = (await warehouseRecords(cat, lim, offset))?.rows || [];
      } else if (WAREHOUSE_ARCHETYPES.includes(cat)) {
        const lim = legacyDefault
          ? (cat === 'five_by_five' ? 2 : 3)
          : perCategory;
        out[cat] = (await warehouseArchetypes(cat, lim, offset))?.rows || [];
      }
    } catch {
      out[cat] = [];
    }
  }));
  return out;
}

function filterRowsInMemory(cat, rows, { player, team, fromYear, toYear, seasonType }) {
  return (rows || []).filter(row => {
    const text = JSON.stringify(row).toLowerCase();
    if (player && !text.includes(canonicalPlayerName(player).toLowerCase()) && !text.includes(player.toLowerCase())) return false;
    if (team && !text.includes(team.toLowerCase())) return false;
    if (seasonType && seasonType !== 'all' && row.seasonType && row.seasonType !== seasonType) return false;
    if (fromYear || toYear) {
      const yrMatch = String(row.date || row.draftYear || row.year || row.season || row.firstDate || '').match(/(19[4-9]\d|20[0-2]\d)/);
      if (yrMatch) {
        const y = Number(yrMatch[1]);
        if (fromYear && y < fromYear) return false;
        if (toYear && y > toYear) return false;
      }
    }
    return true;
  });
}

function buildQuerySummary(q) {
  const parts = [];
  if (q.player) parts.push(q.resolvedPlayer || q.player);
  if (q.team) parts.push(q.resolvedTeam || q.team);
  if (q.era && q.era !== 'all') parts.push(ALCHEMIST_ERAS[q.era]?.label || q.era);
  else if (q.fromYear || q.toYear) parts.push(`${q.fromYear || 1946}–${q.toYear || 2026}`);
  if (q.seasonType && q.seasonType !== 'all') parts.push(q.seasonType);
  if (q.lens && q.lens !== 'mix') parts.push(ALCHEMIST_LENSES[q.lens]?.label || ALCHEMIST_CATEGORY_LABELS[q.lens] || q.lens);
  else if (!parts.length && !q.prompt) parts.push(q.day ? `Fresh mix (${q.day})` : 'Fresh mix');
  if (q.prompt) parts.push(`“${q.prompt.slice(0, 60)}${q.prompt.length > 60 ? '…' : ''}”`);
  return parts.join(' · ') || 'Fresh mix';
}

/**
 * Runs the dynamic 2-stage Vault Story Alchemist chain.
 * Backward compatible with bare calls: `mineVaultStories({ day, limit, useBref, jevAsk })`.
 */
export async function mineVaultStories({
  day = today().slice(5),
  limit = 6,
  useBref = true,
  jevAsk,
  prompt = '',
  lens = 'mix',
  player = '',
  team = '',
  era = 'all',
  fromYear = null,
  toYear = null,
  seasonType = 'all',
  skipSeen = false,
  recordSeen = false,
  round = null,
  surprise = false,
} = {}) {
  const st = await warehouseStatus().catch(() => ({ available: false }));
  if (!st?.available) {
    return { day, available: false, pitches: [], error: 'NBA Warehouse is not available.' };
  }

  let activePrompt = clean(prompt).slice(0, 240);
  let activeLens = VALID_LENSES.has(lens) ? lens : 'mix';
  let activePlayer = clean(player).slice(0, 80);
  let activeTeam = clean(team).slice(0, 80);
  let activeEra = Object.hasOwn(ALCHEMIST_ERAS, era) ? era : 'all';
  let activeSeasonType = ['Regular', 'Playoffs'].includes(seasonType) ? seasonType : 'all';
  let activeDay = typeof day === 'string' && /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(day.trim()) ? day.trim() : '';

  if (surprise) {
    const pick = nextSurpriseRecipe();
    activeLens = pick.lens;
    activeEra = pick.era;
    activeSeasonType = pick.seasonType;
    activePrompt = pick.prompt;
    activePlayer = '';
    activeTeam = '';
  }

  const eraDef = ALCHEMIST_ERAS[activeEra] || ALCHEMIST_ERAS.all;
  let yrFrom = Number.isFinite(Number(fromYear)) && fromYear !== null && fromYear !== '' ? Number(fromYear) : eraDef.fromYear;
  let yrTo = Number.isFinite(Number(toYear)) && toYear !== null && toYear !== '' ? Number(toYear) : eraDef.toYear;

  const hasExplicitInputs = !!(
    activePrompt || activePlayer || activeTeam || activeLens !== 'mix'
    || activeEra !== 'all' || yrFrom != null || yrTo != null || activeSeasonType !== 'all' || surprise
  );
  const effectiveSkipSeen = Boolean(skipSeen);
  const effectiveRecordSeen = Boolean(recordSeen || skipSeen);

  // Resolve explicit team/franchise (auto-scopes historical eras like Seattle SuperSonics -> 1967-2008 when no era chosen)
  let resolvedTeamId = null;
  let resolvedTeamLabel = '';
  if (activeTeam) {
    const midYear = yrFrom != null && yrTo != null ? Math.round((yrFrom + yrTo) / 2) : (yrFrom ?? yrTo ?? null);
    const fr = await resolveFranchise(activeTeam, { year: midYear }).catch(() => null);
    if (!fr?.resolved || !fr.teamId) {
      return {
        day: activeDay,
        available: true,
        jevChecked: false,
        pitches: [],
        warning: `Could not recognize franchise "${activeTeam}". Try a team name or code like Knicks, LAL, or Seattle SuperSonics.`,
        query: { prompt: activePrompt, lens: activeLens, player: activePlayer, team: activeTeam, era: activeEra, seasonType: activeSeasonType, day: activeDay, limit, summary: activeTeam },
        seen: alchemistSeenStats(),
        recentRuns: listRecentRuns().map(summarizeRunMeta),
      };
    }
    resolvedTeamId = fr.teamId;
    resolvedTeamLabel = fr.era?.name || fr.currentName;
    if (yrFrom == null && yrTo == null && fr.era && fr.era.name && fr.era.name !== fr.currentName && fr.era.from) {
      yrFrom = fr.era.from;
      yrTo = fr.era.to || 2026;
      resolvedTeamLabel = `${fr.era.name} (${yrFrom}–${fr.era.to || 'now'})`;
    }
  }

  // Soft inference from free-text prompt (only when explicit controls are unset)
  const inferredEra = (!yrFrom && !yrTo && activePrompt) ? inferEraFromPrompt(activePrompt) : null;
  const effectiveFromYear = yrFrom ?? inferredEra?.fromYear ?? null;
  const effectiveToYear = yrTo ?? inferredEra?.toYear ?? null;
  const effectiveStage = activeSeasonType !== 'all'
    ? activeSeasonType
    : (activePrompt && /\b(playoff|playoffs|postseason|nba finals)\b/i.test(activePrompt) ? 'Playoffs' : 'all');

  const querySig = createHash('sha1').update(JSON.stringify({
    day: activeDay, prompt: activePrompt.toLowerCase(), lens: activeLens,
    player: activePlayer.toLowerCase(), teamId: resolvedTeamId,
    fromYear: effectiveFromYear, toYear: effectiveToYear, seasonType: effectiveStage,
  })).digest('hex').slice(0, 10);

  const activeRound = Number.isInteger(round) && round >= 0
    ? round
    : (effectiveRecordSeen ? nextQueryRound(querySig) : 0);

  const legacyDefault = !hasExplicitInputs && activeRound === 0 && !effectiveSkipSeen;
  const hasEntityFilter = Boolean(activePlayer || resolvedTeamId != null || effectiveFromYear != null || effectiveToYear != null || effectiveStage !== 'all');

  const categories = selectCategoriesForRun({
    lens: activeLens,
    prompt: activePrompt,
    day: activeDay,
    round: activeRound,
    hasEntityFilter,
    legacyDefault,
  });

  // Load seen IDs & saved Idea titles when skipSeen is active
  const seenEntries = effectiveSkipSeen ? readSeen() : [];
  const seenIds = effectiveSkipSeen ? new Set(seenEntries.map(x => x.id)) : null;
  const existingIdeas = effectiveSkipSeen ? await listIdeas().catch(() => []) : [];
  const savedTitles = effectiveSkipSeen ? new Set(existingIdeas.map(i => clean(i.title).toLowerCase()).filter(Boolean)) : null;

  const isSingleCategory = categories.length === 1;
  const perCategory = isSingleCategory ? 12 : (effectiveSkipSeen ? 6 : 4);
  const maxCards = Math.min(18, Math.max(16, limit * 2 + 4));

  // Mine Warehouse candidates (parameterized single-connection DuckDB slice, with clean fallback for mocked runners)
  const runSlice = async (sliceParams) => {
    const res = await warehouseAlchemistMine(sliceParams).catch(() => null);
    if (res && res.supported === true) return res;
    // Fallback for mocked warehouse runners in tests (or older workers)
    const rawCats = await fetchLegacyFallback({
      day: sliceParams.day,
      categories: sliceParams.categories,
      offset: sliceParams.offset || 0,
      perCategory: sliceParams.perCategory || 4,
      legacyDefault,
    });
    if (hasEntityFilter) {
      for (const [k, rows] of Object.entries(rawCats)) {
        rawCats[k] = filterRowsInMemory(k, rows, {
          player: activePlayer,
          team: activeTeam,
          fromYear: sliceParams.fromYear,
          toYear: sliceParams.toYear,
          seasonType: sliceParams.seasonType,
        });
      }
    }
    return { supported: false, resolvedPlayer: activePlayer || null, categories: rawCats };
  };

  let offsetUsed = isSingleCategory ? activeRound * Math.max(4, limit) : activeRound * 2;
  let mined = await runSlice({
    day: activeDay,
    categories,
    player: activePlayer || undefined,
    teamId: resolvedTeamId ?? undefined,
    fromYear: effectiveFromYear ?? undefined,
    toYear: effectiveToYear ?? undefined,
    seasonType: effectiveStage,
    offset: offsetUsed,
    perCategory,
  });

  if (mined?.playerNotFound) {
    return {
      day: activeDay,
      available: true,
      jevChecked: false,
      pitches: [],
      warning: `Could not find player "${mined.playerNotFound}" in the NBA Warehouse. Try a full name or nickname like T-Mac or Pistol Pete.`,
      query: { prompt: activePrompt, lens: activeLens, player: activePlayer, team: activeTeam, era: activeEra, seasonType: activeSeasonType, day: activeDay, limit, summary: activePlayer },
      seen: alchemistSeenStats(),
      recentRuns: listRecentRuns().map(summarizeRunMeta),
    };
  }

  // Soft prompt entity seeding: if user typed a player or team inside `prompt` without setting the explicit filter,
  // merge targeted cards for that player/team into the front of the pool!
  let seededPools = [];
  if (activePrompt && !activePlayer && !resolvedTeamId && mined?.supported) {
    const pMentions = extractPlayerMentions(activePrompt).resolved;
    const fRes = await resolveFranchisesInText(activePrompt).catch(() => ({ resolutions: [] }));
    const mentionedPlayer = pMentions[0]?.canonical || '';
    const mentionedTeamId = fRes.resolutions?.find(r => r.resolved && r.teamId)?.teamId ?? null;
    if (mentionedPlayer || mentionedTeamId != null) {
      const seedCats = ['top_scoring', 'triple_double_monsters', 'wrong_number_shame', 'playoff_risers', 'upsets', 'blown_leads', 'long_buzzer_beaters', 'ot_marathons'];
      const seedRes = await runSlice({
        day: activeDay,
        categories: seedCats,
        player: mentionedPlayer || undefined,
        teamId: mentionedTeamId ?? undefined,
        fromYear: effectiveFromYear ?? undefined,
        toYear: effectiveToYear ?? undefined,
        seasonType: effectiveStage,
        offset: activeRound,
        perCategory: 3,
      });
      if (seedRes?.categories) {
        seededPools = Object.entries(seedRes.categories)
          .map(([k, rows]) => (rows || []).map(r => formatCategoryRow(k, r)).filter(Boolean))
          .filter(p => p.length);
      }
    }
  }

  const assembleCards = (catMap, extraHeadPools = [], useSeenFilter = true) => {
    const capFor = k => (isSingleCategory ? 16 : (legacyDefault && POOL_CAPS[k] ? POOL_CAPS[k] : 4));
    const pools = [
      ...extraHeadPools,
      ...categories.map(k => (catMap?.[k] || []).map(r => formatCategoryRow(k, r)).filter(Boolean).slice(0, effectiveSkipSeen ? capFor(k) + 4 : capFor(k))),
    ];
    return interleavePools(pools, legacyDefault ? 16 : maxCards, useSeenFilter ? seenIds : null, useSeenFilter ? savedTitles : null);
  };

  let cards = assembleCards(mined?.categories, seededPools, effectiveSkipSeen);
  let skippedSeenCount = 0;

  if (effectiveSkipSeen) {
    const allCount = assembleCards(mined?.categories, seededPools, false).length;
    skippedSeenCount = Math.max(0, allCount - cards.length);
    // If seen-filtering starved this offset, step deeper into the Warehouse once automatically.
    if (skippedSeenCount > 0 && cards.length < Math.min(limit, 3) && mined?.supported) {
      const nextOff = offsetUsed + perCategory;
      const deeper = await runSlice({
        day: activeDay,
        categories,
        player: activePlayer || undefined,
        teamId: resolvedTeamId ?? undefined,
        fromYear: effectiveFromYear ?? undefined,
        toYear: effectiveToYear ?? undefined,
        seasonType: effectiveStage,
        offset: nextOff,
        perCategory,
      });
      const deeperCards = assembleCards(deeper?.categories, [], true);
      if (deeperCards.length) {
        const have = new Set(cards.map(c => c.id));
        cards = [...cards, ...deeperCards.filter(c => !have.has(c.id))].slice(0, maxCards);
        offsetUsed = nextOff;
      }
    }
  }

  // If inferred prompt era/stage was too tight (0 rows), relax only the INFERRED constraints (never explicit filters)
  if (!cards.length && mined?.supported && (inferredEra || (activeSeasonType === 'all' && effectiveStage !== 'all'))) {
    const relaxed = await runSlice({
      day: activeDay,
      categories,
      player: activePlayer || undefined,
      teamId: resolvedTeamId ?? undefined,
      fromYear: yrFrom ?? undefined,
      toYear: yrTo ?? undefined,
      seasonType: activeSeasonType,
      offset: offsetUsed,
      perCategory,
    });
    cards = assembleCards(relaxed?.categories, seededPools, effectiveSkipSeen);
  }

  const queryInfo = {
    prompt: activePrompt,
    lens: activeLens,
    player: activePlayer,
    resolvedPlayer: mined?.resolvedPlayer || activePlayer || '',
    team: activeTeam,
    resolvedTeam: resolvedTeamLabel || activeTeam || '',
    era: activeEra,
    fromYear: effectiveFromYear,
    toYear: effectiveToYear,
    seasonType: activeSeasonType,
    day: activeDay,
    limit,
    skipSeen: effectiveSkipSeen,
    useBref,
    surprise: Boolean(surprise),
    round: activeRound,
    offset: offsetUsed,
    categories,
  };
  queryInfo.summary = buildQuerySummary(queryInfo);

  const runId = `alc-${Date.now().toString(36)}-${querySig.slice(0, 6)}`;

  if (!cards.length) {
    return {
      runId,
      day: activeDay,
      available: true,
      jevChecked: false,
      screened: 0,
      skippedSeen: skippedSeenCount,
      exhaustedSeen: skippedSeenCount > 0,
      query: queryInfo,
      pitches: [],
      seen: alchemistSeenStats(),
      recentRuns: listRecentRuns().map(summarizeRunMeta),
    };
  }

  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? ask : null);
  if (!fn) {
    // Graceful offline deterministic preview when no Jev key is configured (also respects prompt lexical relevance!)
    const ranked = activePrompt
      ? [...cards].sort((a, b) => lexicalPromptScore(b, activePrompt) - lexicalPromptScore(a, activePrompt))
      : cards;
    const pitches = ranked.slice(0, limit).map(c => ({
      id: c.id,
      category: c.category,
      sourceCategory: c.sourceCategory,
      title: c.headline,
      body: c.summary + (c.brefUrl ? `\n\nSource: ${c.brefUrl}` : ''),
      pillar: c.defaultPillar || (c.category === 'On This Day' ? 'history' : 'talk'),
      format: c.defaultFormat || (c.category === 'On This Day' ? 'White Pages' : 'Long Distance'),
      url: c.brefUrl || '',
      brefVerified: false,
      grounded: 'warehouse',
      groundScore: null,
      scores: null,
    }));
    const out = {
      runId,
      day: activeDay,
      available: true,
      jevChecked: false,
      generatedAt: new Date().toISOString(),
      screened: cards.length,
      skippedSeen: skippedSeenCount,
      query: queryInfo,
      pitches,
    };
    if (effectiveRecordSeen) {
      recordSeenEntries(pitches, 'shown');
      saveRunToCache(out, { saveLegacyDay: !hasExplicitInputs && !!activeDay });
    }
    return { ...out, seen: alchemistSeenStats(), recentRuns: listRecentRuns().map(summarizeRunMeta) };
  }

  // Stage 1: Single batched Jev call evaluating cultureStory + debateHook + storyStrength + bestPillar (+ angleFit when prompted)
  const q1 = {};
  cards.forEach((c, i) => {
    const compact = c.headline && !String(c.summary || '').includes(c.headline)
      ? `${c.category}: ${c.headline} — ${c.summary}`
      : `${c.category}: ${c.summary}`;
    q1[`cult_${i}`] = Q.cultureStory(compact);
    q1[`deb_${i}`] = Q.debateHook(compact);
    q1[`str_${i}`] = Q.storyStrength(compact);
    q1[`pil_${i}`] = Q.bestPillar(compact);
    if (activePrompt) q1[`fit_${i}`] = Q.angleFit(compact, activePrompt);
  });
  const stage1State = {
    domain: 'Buckets HQ NBA Instagram editorial pitch screening.',
    ...(activePrompt ? { requested_angle: activePrompt } : {}),
  };
  const r1 = await fn(stage1State, q1, { signal: AbortSignal.timeout(25000) });
  validateAnswers(q1, r1.answers);

  // Code truth table: rank by weighted composite score (weighting angleFit when a prompt was supplied)
  const allScored = cards.map((c, i) => {
    const cult = r1.answers[`cult_${i}`].noul;
    const deb = r1.answers[`deb_${i}`].noul;
    const str = r1.answers[`str_${i}`].score; // 0..3
    const pillar = r1.answers[`pil_${i}`].choice;
    const fit = activePrompt ? r1.answers[`fit_${i}`].noul : null;
    const composite = activePrompt
      ? Number((fit * 0.40 + (str / 3) * 0.30 + cult * 0.18 + deb * 0.12).toFixed(3))
      : Number(((str / 3) * 0.45 + cult * 0.35 + deb * 0.20).toFixed(3));
    return {
      ...c,
      pillar,
      scores: {
        culture: Number(cult.toFixed(2)),
        debate: Number(deb.toFixed(2)),
        strength: Number(str.toFixed(2)),
        ...(fit != null ? { angleFit: Number(fit.toFixed(2)) } : {}),
        composite,
      },
    };
  });

  const filtered = allScored
    .filter(x => {
      const qualityOk = x.scores.culture >= JEV_THRESHOLDS.cultureKeep || x.scores.debate >= JEV_THRESHOLDS.argueBoost;
      if (!activePrompt) return qualityOk;
      return x.scores.angleFit >= 0.45 && (qualityOk || x.scores.angleFit >= 0.72);
    })
    .sort((a, b) => b.scores.composite - a.scores.composite);

  const rankedFallback = [...allScored].sort((a, b) => b.scores.composite - a.scores.composite);
  const winners = (filtered.length >= Math.min(limit, 2) ? filtered : rankedFallback).slice(0, limit);
  const angleNote = activePrompt && !filtered.length
    ? 'No strong exact angle matches in this slice; showing the closest candidates.'
    : '';

  // Shared live Basketball-Reference fetch budget across profile hydration & Stage 2 verification
  const brefBudget = useBref ? createBrefBudget(2) : null;

  // Hydrate unified multi-source Player Profiles onto winning Alchemist pitches
  const winnerPlayers = [...new Set(winners.flatMap(w => extractPlayerMentions(`${w.headline} ${w.summary}`).resolved.map(r => r.canonical)))];
  const winnerProfiles = winnerPlayers.length
    ? await getPlayerProfilesForNames(winnerPlayers, { maxPlayers: 6, includeWeb: false, includeBref: useBref, brefBudget }).catch(() => [])
    : [];
  const profileByName = new Map(winnerProfiles.map(prof => [prof.name.toLowerCase(), summarizeProfile(prof)]));

  // Code middle step: enrich top winners with cache-first Basketball-Reference corroboration (shared live budget)
  for (const w of winners) {
    if (!w.brefUrl || !brefBudget || brefBudget.remaining <= 0) continue;
    try {
      const page = await brefBudget.run(w.brefUrl);
      if (!page) continue;
      w.brefVerified = true;
      w.brefExcerpt = excerpt(page.text, w.summary);
    } catch {
      w.brefVerified = false;
    }
  }

  // Stage 2: Second Jev call -> bestFormat + non-circular factGrounds gate against independent BRef or raw Warehouse columns
  const q2 = {};
  winners.forEach((w, i) => {
    const rawRec = w.rawFields ? `NBA Warehouse structured fields: ${JSON.stringify(w.rawFields)}` : '';
    q2[`fmt_${i}`] = Q.bestFormat(w.headline, w.brefExcerpt || rawRec || w.summary);
    const groundSource = w.brefExcerpt ? `Basketball-Reference box score excerpt:\n${w.brefExcerpt}` : rawRec;
    if (groundSource) q2[`grd_${i}`] = Q.factGrounds(w.summary, groundSource);
  });
  const r2 = await fn({ domain: 'Buckets HQ series format selection and independent fact grounding.' }, q2, { signal: AbortSignal.timeout(25000) });
  validateAnswers(q2, r2.answers);

  const pitches = winners.map((w, i) => {
    const fmt = r2.answers[`fmt_${i}`];
    const grd = r2.answers[`grd_${i}`];
    const ok = !!grd && grd.choice === 'supports' && (grd.probabilities.supports || 0) >= JEV_THRESHOLDS.factSupport;
    const brefConfirmed = !!(w.brefExcerpt && ok);
    const mentioned = extractPlayerMentions(`${w.headline} ${w.summary}`).resolved.map(r => r.canonical);
    const profiles = mentioned.map(n => profileByName.get(n.toLowerCase())).filter(Boolean);
    const extraLinks = profiles.flatMap(pr => [
      pr.wikipediaUrl && `Wikipedia (${pr.name}): ${pr.wikipediaUrl}`,
      pr.topNews?.[0]?.url && `${pr.topNews[0].source} (${pr.name}): ${pr.topNews[0].url}`,
    ].filter(Boolean));
    return {
      id: w.id,
      category: w.category,
      sourceCategory: w.sourceCategory,
      title: w.headline,
      body: [w.summary, w.brefUrl ? `Source: ${w.brefUrl}` : '', ...extraLinks].filter(Boolean).join('\n\n'),
      pillar: w.pillar,
      format: fmt.choice,
      url: w.brefUrl || '',
      brefVerified: brefConfirmed,
      grounded: !grd ? 'warehouse' : brefConfirmed ? 'verified' : (ok ? 'warehouse-verified' : grd.choice),
      groundScore: grd ? Number((grd.probabilities[grd.choice] || 0).toFixed(2)) : null,
      scores: w.scores,
      playerProfiles: profiles,
    };
  });

  const out = {
    runId,
    day: activeDay,
    available: true,
    jevChecked: true,
    generatedAt: new Date().toISOString(),
    model: r1.model,
    cost: Number(((r1.cost || 0) + (r2.cost || 0)).toFixed(6)),
    screened: cards.length,
    skippedSeen: skippedSeenCount,
    ...(angleNote ? { note: angleNote } : {}),
    query: queryInfo,
    pitches,
  };
  if (effectiveRecordSeen) {
    recordSeenEntries(pitches, 'shown');
    saveRunToCache(out, { saveLegacyDay: !hasExplicitInputs && !!activeDay });
  } else {
    try {
      if (activeDay) setVaultCache('pitches', activeDay, out);
    } catch { /* ignore */ }
  }
  await logDecision({
    question: `Vault Story Alchemist (${queryInfo.summary}): screen ${cards.length} NBA Warehouse candidates`,
    picked: `${pitches.length} pitches (${pitches.filter(x => x.grounded === 'verified').length} verified)`,
    tool: 'jev-alchemist',
  }).catch(() => {});
  return { ...out, seen: alchemistSeenStats(), recentRuns: listRecentRuns().map(summarizeRunMeta) };
}
