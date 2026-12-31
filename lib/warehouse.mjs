// Read-only interface to the local 42 GiB DuckDB NBA Warehouse (via warm Python worker)
// + curated NBA nickname/alias resolution + inode/mtime-keyed caching + strict HQ_ROOT test isolation.
import { spawn } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { p } from './store.mjs';
import { PLACES } from './codex.mjs';
import {
  extractTeamMentions as extractRegistryTeams,
  isFullTeamPhrase,
  maskTeamPhrases,
} from './franchises.mjs';

const WORKER_SCRIPT = fileURLToPath(new URL('./warehouse-worker.py', import.meta.url));
const APP_SUPPORT_DATA = path.join(homedir(), 'Library', 'Application Support', 'NBA Warehouse', 'data', 'nba-warehouse.duckdb');
const APP_SUPPORT_BREF = path.join(homedir(), 'Library', 'Application Support', 'NBA Warehouse', 'evidence', 'bref-cache');

// Curated unambiguous NBA nicknames & short forms -> canonical display names in core.dim_person
export const PLAYER_ALIASES = Object.freeze({
  'pistol pete': 'Pete Maravich',
  'pistol': 'Pete Maravich',
  't-mac': 'Tracy McGrady',
  'tmac': 'Tracy McGrady',
  'dr. j': 'Julius Erving',
  'dr j': 'Julius Erving',
  'the answer': 'Allen Iverson',
  'the dream': 'Hakeem Olajuwon',
  'hakeem': 'Hakeem Olajuwon',
  'mj': 'Michael Jordan',
  'his airness': 'Michael Jordan',
  'shaq': "Shaquille O'Neal",
  'big diesel': "Shaquille O'Neal",
  'kobe': 'Kobe Bryant',
  'black mamba': 'Kobe Bryant',
  'wilt': 'Wilt Chamberlain',
  'the stilt': 'Wilt Chamberlain',
  'kareem': 'Kareem Abdul-Jabbar',
  'lew alcindor': 'Kareem Abdul-Jabbar',
  'magic johnson': 'Magic Johnson',
  'larry legend': 'Larry Bird',
  'steph': 'Stephen Curry',
  'steph curry': 'Stephen Curry',
  'chef curry': 'Stephen Curry',
  'lebron': 'LeBron James',
  'king james': 'LeBron James',
  'kd': 'Kevin Durant',
  'slim reaper': 'Kevin Durant',
  'cp3': 'Chris Paul',
  'point god': 'Chris Paul',
  'kg': 'Kevin Garnett',
  'big ticket': 'Kevin Garnett',
  'pg13': 'Paul George',
  'wemby': 'Victor Wembanyama',
  'sga': 'Shai Gilgeous-Alexander',
  'greek freak': 'Giannis Antetokounmpo',
  'giannis': 'Giannis Antetokounmpo',
  'joker': 'Nikola Jokic',
  'jokic': 'Nikola Jokic',
  'luka': 'Luka Doncic',
  'dame': 'Damian Lillard',
  'dame time': 'Damian Lillard',
  'dirk': 'Dirk Nowitzki',
  'big fundamental': 'Tim Duncan',
  'timmy d': 'Tim Duncan',
  'the mailman': 'Karl Malone',
  'reign man': 'Shawn Kemp',
  'the glove': 'Gary Payton',
  'vinsanity': 'Vince Carter',
  'half-man half-amazing': 'Vince Carter',
  'agent zero': 'Gilbert Arenas',
  'hibachi': 'Gilbert Arenas',
  'white chocolate': 'Jason Williams',
  'spud webb': 'Spud Webb',
  'muggsy': 'Muggsy Bogues',
  'muggsy bogues': 'Muggsy Bogues',
  'iceman': 'George Gervin',
  'the iceman': 'George Gervin',
  'big o': 'Oscar Robertson',
  'the logo': 'Jerry West',
  'sir charles': 'Charles Barkley',
  'round mound': 'Charles Barkley',
  'the admiral': 'David Robinson',
  'the truth': 'Paul Pierce',
  'd-wade': 'Dwyane Wade',
  'dwade': 'Dwyane Wade',
  'uncle drew': 'Kyrie Irving',
  'kyrie': 'Kyrie Irving',
  'the claw': 'Kawhi Leonard',
  'kawhi': 'Kawhi Leonard',
  'the beard': 'James Harden',
  'brodie': 'Russell Westbrook',
  'russ': 'Russell Westbrook',
  'swaggy p': 'Nick Young',
  'iso joe': 'Joe Johnson',
  'z-bo': 'Zach Randolph',
  'rip hamilton': 'Richard Hamilton',
  'mr. big shot': 'Chauncey Billups',
  'sheed': 'Rasheed Wallace',
  'metta': 'Metta World Peace',
  'ron artest': 'Metta World Peace',
  'manu': 'Manu Ginobili',
  'ak-47': 'Andrei Kirilenko',
  'ak47': 'Andrei Kirilenko',
  'yao': 'Yao Ming',
  'j-kidd': 'Jason Kidd',
  'penny': 'Anfernee Hardaway',
  'penny hardaway': 'Anfernee Hardaway',
  'clyde drexler': 'Clyde Drexler',
  'clyde frazier': 'Walt Frazier',
  'zeke': 'Isiah Thomas',
  'human highlight film': 'Dominique Wilkins',
  'nique': 'Dominique Wilkins',
  'hondo': 'John Havlicek',
  'melo': 'Carmelo Anthony',
  'carmelo': 'Carmelo Anthony',
  'klay': 'Klay Thompson',
  'draymond': 'Draymond Green',
  'jimmy buckets': 'Jimmy Butler',
  'ant-man': 'Anthony Edwards',
  'spida': 'Donovan Mitchell',
  'hali': 'Tyrese Haliburton',
  'embiid': 'Joel Embiid',
  'tatum': 'Jayson Tatum',
  'zion': 'Zion Williamson',
  'ja morant': 'Ja Morant',
  'pau gasol': 'Pau Gasol',
  'bosh': 'Chris Bosh',
  'pippen': 'Scottie Pippen',
  'rodman': 'Dennis Rodman',
  'scottie': 'Scottie Pippen',
  'stockton': 'John Stockton',
  'reggie miller': 'Reggie Miller',
  'patrick ewing': 'Patrick Ewing',
  'moses malone': 'Moses Malone',
  'bill russell': 'Bill Russell',
  'elgin baylor': 'Elgin Baylor',
  'bob pettit': 'Bob Pettit',
  'george mikan': 'George Mikan',
  'bill walton': 'Bill Walton',
  'grant hill': 'Grant Hill',
  'steve nash': 'Steve Nash',
  'amare': "Amar'e Stoudemire",
  'stoudemire': "Amar'e Stoudemire",
  'peja': 'Peja Stojakovic',
  'c-webb': 'Chris Webber',
  'cwebb': 'Chris Webber',
});

// Ambiguous names / multi-generation surnames where Jev disambiguation should run when present
export const AMBIGUOUS_MENTIONS = new Set([
  'hardaway', 'payton', 'nance', 'sabonis', 'curry', 'curry jr', 'thomas', 'barry', 'walton',
  'rivers', 'bol', 'thompson', 'porter', 'bridg', 'williams', 'jackson', 'johnson', 'smith',
  'brown', 'green', 'white', 'young', 'love', 'west', 'smart', 'ball', 'hill', 'grant', 'rose',
  'king', 'bird', 'magic', 'jordan', 'ai', 'ad', 'ant', 'book', 'fox', 'price', 'cook', 'cash',
]);

export function findUv() {
  for (const dir of [...PLACES, '/opt/homebrew/bin', path.join(homedir(), '.local', 'bin'), '/usr/local/bin']) {
    const cand = path.join(dir, 'uv');
    if (existsSync(cand)) return cand;
  }
  return null;
}

/**
 * Resolves the local NBA Warehouse DuckDB path.
 * Strict test isolation: when HQ_ROOT is set (isolated test root) and NBA_WAREHOUSE_PATH is not set,
 * never fall back to ~/Library/Application Support/NBA Warehouse so npm test stays 100% isolated.
 */
export function warehousePath() {
  const env = process.env.NBA_WAREHOUSE_PATH;
  if (env === 'off' || env === 'none' || env === '0') return null;
  if (env) return existsSync(env) ? env : null;
  const local = process.env.HQ_ROOT
    ? path.join(process.env.HQ_ROOT, 'data', 'nba-warehouse.duckdb')
    : p('data', 'nba-warehouse.duckdb');
  if (existsSync(local)) return local;
  if (!process.env.HQ_ROOT && existsSync(APP_SUPPORT_DATA)) return APP_SUPPORT_DATA;
  return null;
}

export function sharedBrefCacheDir() {
  if (process.env.BREF_CACHE_DIR === 'off') return null;
  if (process.env.HQ_ROOT && !process.env.BREF_SHARED_CACHE) return null;
  const dir = process.env.BREF_SHARED_CACHE || APP_SUPPORT_BREF;
  return existsSync(dir) ? dir : null;
}

export function localBrefCacheDir() {
  return process.env.BREF_CACHE_DIR || p('data', 'bref-cache');
}

export function warehouseFingerprint(dbPath = warehousePath()) {
  if (!dbPath) return null;
  try {
    const real = realpathSync(dbPath);
    const st = statSync(real);
    return `${st.dev}:${st.ino}:${st.mtimeMs}:${st.size}`;
  } catch {
    return null;
  }
}

// Separate persistent warm Python workers for DuckDB queries vs. BRef network/flock fetches
// so slow uncached scrapes never queue-block local Warehouse queries.
const slots = {
  db: { worker: null, idleTimer: null, pending: new Map() },
  bref: { worker: null, idleTimer: null, pending: new Map() },
};
let seq = 0;
let customRunner = null;

/** Test injection seam: replace the worker runner in unit tests without spawning Python/DuckDB. */
export function setWarehouseRunner(fn) {
  customRunner = fn || null;
  cache.clear();
}

function killSlot(slot) {
  clearTimeout(slot.idleTimer);
  slot.idleTimer = null;
  if (slot.worker) {
    try { slot.worker.kill('SIGTERM'); } catch { /* already gone */ }
    slot.worker = null;
  }
  for (const [, { reject, timer }] of slot.pending) {
    clearTimeout(timer);
    reject(new Error('Warehouse worker stopped'));
  }
  slot.pending.clear();
}

function killWorker() {
  killSlot(slots.db);
  killSlot(slots.bref);
}
export const closeWarehouseWorker = killWorker;
process.once('exit', killWorker);

function ensureWorker(slotName, dbPath) {
  const slot = slots[slotName];
  if (slot.worker && !slot.worker.killed) return slot;
  const uv = findUv();
  if (!uv) throw new Error('uv runtime is not installed; NBA Warehouse unavailable.');
  const child = spawn(uv, ['run', '--offline', '-q', '--no-project', '--with', 'duckdb==2.0.0', 'python', WORKER_SCRIPT, dbPath || ''], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
  });
  child.unref();
  child.stdin?.unref?.();
  child.stdout?.unref?.();
  child.stderr?.resume?.();
  child.stderr?.unref?.();
  slot.worker = child;
  const rl = createInterface({ input: child.stdout });
  rl.on('line', line => {
    let msg;
    try { msg = JSON.parse(line); } catch { return; }
    const entry = slot.pending.get(msg.id);
    if (!entry) return;
    slot.pending.delete(msg.id);
    clearTimeout(entry.timer);
    if (slot.pending.size === 0) {
      child.stdout?.unref?.();
      child.unref();
    }
    if (msg.ok) entry.resolve(msg.result);
    else entry.reject(Object.assign(new Error(msg.error || 'Warehouse query failed'), { kind: msg.kind }));
  });
  child.on('exit', () => {
    if (slot.worker === child) slot.worker = null;
    for (const [, { reject, timer }] of slot.pending) {
      clearTimeout(timer);
      reject(new Error('Warehouse worker exited unexpectedly'));
    }
    slot.pending.clear();
  });
  return slot;
}

export async function callWorker(action, params = {}, { timeout = 15000 } = {}) {
  if (customRunner) return customRunner(action, params);
  const isBref = action === 'bref_fetch';
  const dbPath = isBref ? '' : warehousePath();
  if (!isBref && !dbPath) throw new Error('NBA Warehouse is not available.');
  const slot = ensureWorker(isBref ? 'bref' : 'db', dbPath);
  const child = slot.worker;
  const id = ++seq;
  clearTimeout(slot.idleTimer);
  slot.idleTimer = setTimeout(() => killSlot(slot), 90000);
  slot.idleTimer.unref();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      slot.pending.delete(id);
      if (slot.pending.size === 0) {
        child.stdout?.unref?.();
        child.unref();
      }
      reject(new Error(`Warehouse ${action} timed out`));
    }, timeout);
    slot.pending.set(id, { resolve, reject, timer });
    child.ref();
    child.stdout?.ref?.();
    try {
      child.stdin.write(JSON.stringify({ id, action, params: isBref ? params : { ...params, dbPath } }) + '\n');
    } catch (e) {
      clearTimeout(timer);
      slot.pending.delete(id);
      if (slot.pending.size === 0) {
        child.stdout?.unref?.();
        child.unref();
      }
      reject(e);
    }
  });
}

// In-memory LRU cache keyed by DB fingerprint (invalidates instantly on atomic os.replace swap)
const cache = new Map();
async function cachedQuery(key, fn, { ttlMs = 10 * 60e3, refresh = false } = {}) {
  const fp = customRunner ? 'mock' : warehouseFingerprint();
  if (!fp) return null;
  const fullKey = `${fp}:${key}`;
  const hit = !refresh && cache.get(fullKey);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  cache.set(fullKey, { at: Date.now(), value });
  return value;
}

/** Fast metadata check safe for GET /api/state (stat-keyed cache; never blocks on 30s polls). */
export async function warehouseStatus() {
  if (!customRunner && !warehousePath()) return { available: false };
  try {
    return await cachedQuery('status', () => callWorker('status', {}, { timeout: 8000 }), { ttlMs: 30 * 60e3 });
  } catch {
    return { available: false };
  }
}

const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Resolves a curated NBA nickname/alias to its canonical dim_person display name, or trims the original. */
export function canonicalPlayerName(name) {
  const raw = String(name || '').replace(/[’‘]/g, "'").trim();
  if (!raw) return '';
  const low = fold(raw).replace(/'s$/i, '').trim();
  return PLAYER_ALIASES[low] || raw;
}

/**
 * Extracts deterministic NBA player mentions (curated aliases + capitalized multi-word names) from free text.
 * Returns { resolved: [{ mention, canonical, alias }], ambiguous: [mention] }.
 */
export function extractPlayerMentions(text) {
  const raw = String(text || '').replace(/[’‘]/g, "'");
  const folded = fold(raw);
  const resolved = [], seen = new Set();
  const addResolved = (mention, canonical, alias = false) => {
    const k = fold(canonical);
    if (seen.has(k)) return;
    seen.add(k);
    resolved.push({ mention, canonical, alias });
  };

  // 1. Curated unambiguous aliases (longest phrase first; preserve original casing when present)
  const keys = Object.keys(PLAYER_ALIASES).sort((a, b) => b.length - a.length);
  for (const k of keys) {
    const escaped = k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(`(?<![a-z0-9])${escaped}(?:'s)?(?![a-z0-9])`, 'i');
    const fm = rx.exec(folded);
    if (fm) {
      const rm = rx.exec(raw);
      const label = (rm ? rm[0] : k).replace(/'s$/i, '');
      addResolved(label, PLAYER_ALIASES[k], true);
    }
  }

  // 2. Capitalized 2-word (plus optional Jr/Sr/II/III/IV suffix) player-like names
  // Mask full multi-word NBA/BAA/ABA team phrases from lib/franchises.json first so 3-word teams
  // (e.g. "Fort Wayne Pistons", "San Diego Clippers", "New Orleans Hornets", "St. Louis Hawks")
  // never leak their 2-word city prefixes as player mentions.
  const rawWithoutTeams = maskTeamPhrases(raw);
  const STOP_PHRASE = /^(new york|los angeles|san antonio|golden state|oklahoma city|new orleans|salt lake|portland trail|york knicks|angeles lakers|angeles clippers|antonio spurs|state warriors|city thunder|orleans jazz|orleans pelicans|nba finals|nba warehouse|nba history|all star|all nba|career high|box score|playoff game|regular season|game \d|split screen|this day|on this|needs review|to check|player profile|hall of fame|scoring champ|most improved|free throws?|field goals?|party line|wrong number|white pages|yellow pages|collect call|busy signal|long distance|area codes|shoe phone|dress code|hold music|the operator|toll free|google trends|news wire|history archive|february|january|march|april|may|june|july|august|september|october|november|december|monday|tuesday|wednesday|thursday|friday|saturday|sunday|basketball reference|espn|nba)$/i;
  for (const m of rawWithoutTeams.matchAll(/\b([A-Z][a-zA-Z'.-]+\s+[A-Z][a-zA-Z'.-]+(?:\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\b/g)) {
    const phrase = m[1].replace(/'s$/i, '').trim();
    const pf = fold(phrase);
    if (STOP_PHRASE.test(phrase) || isFullTeamPhrase(phrase)) continue;
    if (seen.has(pf) || resolved.some(r => fold(r.mention) === pf || fold(r.canonical) === pf)) continue;
    addResolved(phrase, phrase, false);
  }

  // 3. Detect ambiguous single-word mentions (e.g. "Hardaway", "Payton", "Magic", "AI") if not already covered by a full name
  const ambiguous = [];
  for (const m of folded.matchAll(/\b([a-z]{2,14})(?:'s)?\b/g)) {
    const w = m[1];
    if (!AMBIGUOUS_MENTIONS.has(w)) continue;
    if (resolved.some(r => fold(r.canonical).includes(w) || fold(r.mention).includes(w))) continue;
    if (!ambiguous.includes(w)) ambiguous.push(w);
  }

  return { resolved: resolved.slice(0, 6), ambiguous: ambiguous.slice(0, 4) };
}

/** Extracts ISO dates (YYYY-MM-DD) or natural dates ("February 25, 1977", "Mar 10, 2004") from text. */
export function extractDates(text) {
  const out = new Set();
  const s = String(text || '');
  for (const m of s.matchAll(/\b(\d{4}-\d{2}-\d{2})\b/g)) out.add(m[1]);
  const MONTHS = { jan: '01', january: '01', feb: '02', february: '02', mar: '03', march: '03', apr: '04', april: '04', may: '05', jun: '06', june: '06', jul: '07', july: '07', aug: '08', august: '08', sep: '09', sept: '09', september: '09', oct: '10', october: '10', nov: '11', november: '11', dec: '12', december: '12' };
  for (const m of s.matchAll(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/gi)) {
    const mm = MONTHS[m[1].toLowerCase()];
    const dd = String(+m[2]).padStart(2, '0');
    if (mm && +m[2] >= 1 && +m[2] <= 31) out.add(`${m[3]}-${mm}-${dd}`);
  }
  return [...out];
}

/** Extracts NBA/BAA/ABA team mentions in free text (backed by lib/franchises.json), excluding curated/verified player spans. */
export function extractTeamMentions(text, { exclude = [] } = {}) {
  const { resolved } = extractPlayerMentions(text);
  const aliasExcludes = resolved.filter(r => r.alias).flatMap(r => [r.mention, r.canonical]);
  return extractRegistryTeams(text, { exclude: [...aliasExcludes, ...exclude] });
}

/** Extracts explicit Basketball-Reference boxscore and player URLs pasted into free text. */
export function extractBrefUrls(text) {
  const out = [], seen = new Set();
  const s = String(text || '');
  for (const m of s.matchAll(/https?:\/\/(?:www\.|m\.)?basketball-reference\.com(\/(?:boxscores\/\d{8}[0-9A-Z][A-Z]{2,4}\.html|players\/[a-z]\/[a-z0-9']+\.html))/gi)) {
    const url = 'https://www.basketball-reference.com' + m[1];
    if (seen.has(url)) continue;
    seen.add(url);
    const bm = /^\/boxscores\/(\d{4})(\d{2})(\d{2})[0-9A-Z]([A-Z]{2,4})\.html$/i.exec(m[1]);
    if (bm) {
      out.push({ url, type: 'box', date: `${bm[1]}-${bm[2]}-${bm[3]}`, homeCode: bm[4].toUpperCase() });
    } else {
      out.push({ url, type: 'player' });
    }
  }
  return out;
}

export const playerDirectory = () =>
  cachedQuery('player-directory', () => callWorker('player_directory'));

export const resolvePlayers = (names, limit = 8) => {
  const mapped = names.map(canonicalPlayerName).filter(Boolean);
  return cachedQuery(`res:${mapped.join('|')}:${limit}`, () => callWorker('resolve_players', { names: mapped, limit }));
};

export const playerLedger = (personId, opts = {}) =>
  cachedQuery(`ledger:${personId}`, () => callWorker('player_ledger', { personId }), opts);

export const playerDossier = (idOrName, opts = {}) => {
  const params = typeof idOrName === 'number' ? { personId: idOrName } : { name: canonicalPlayerName(idOrName) };
  return cachedQuery(`dos:${JSON.stringify(params)}`, () => callWorker('player_dossier', params), opts);
};

export const comparePlayers = (a, b) => {
  const params = {
    ...(typeof a === 'number' ? { personA: a } : { nameA: canonicalPlayerName(a) }),
    ...(typeof b === 'number' ? { personB: b } : { nameB: canonicalPlayerName(b) }),
  };
  return cachedQuery(`cmp:${JSON.stringify(params)}`, () => callWorker('compare_players', params));
};

export const gameBoxscore = (params = {}) => {
  const norm = params.player ? { ...params, player: canonicalPlayerName(params.player) } : params;
  return cachedQuery(`game:${JSON.stringify(norm)}`, () => callWorker('game_boxscore', norm));
};

export const warehouseOnThisDay = (mmdd) =>
  cachedQuery(`otd:${mmdd}`, () => callWorker('on_this_day', { day: mmdd }), { ttlMs: 6 * 3600e3 });

export const warehouseRecords = (kind, limit = 12, offset = 0) =>
  cachedQuery(offset ? `rec:${kind}:${limit}:${offset}` : `rec:${kind}:${limit}`, () => callWorker('records', offset ? { kind, limit, offset } : { kind, limit }), { ttlMs: 6 * 3600e3 });

export const warehouseAlchemistMine = (params = {}) => {
  const norm = params.player ? { ...params, player: canonicalPlayerName(params.player) } : params;
  return cachedQuery(`alc:${JSON.stringify(norm)}`, () => callWorker('alchemist_mine', norm, { timeout: 25000 }), { ttlMs: 10 * 60e3 });
};

export const WAREHOUSE_ARCHETYPES = Object.freeze([
  'role_player_eruptions',
  'wrong_number_shame',
  'kryptonite_matchups',
  'combine_freaks',
  'long_buzzer_beaters',
  'blown_leads',
  'fired_winning_coaches',
  'boomerang_stints',
  'crowded_jerseys',
  'ghost_arenas',
  'bargain_stars',
  'draft_steals',
  'playoff_risers',
  'triple_double_monsters',
  'five_by_five',
  'suitcase_journeymen',
  'ot_marathons',
  'franchise_lifers',
]);

export const warehouseArchetypes = (archetype, limit = 8, offset = 0) =>
  cachedQuery(`arch:${archetype}:${limit}:${offset}`, () => callWorker('story_archetypes', { archetype, limit, offset }), { ttlMs: 6 * 3600e3 });

/**
 * Loads all Stats Vault records and story archetypes in a single DuckDB connection (~2s once
 * instead of 22 separate catalog opens) and warms per-category caches for instant switching.
 */
export async function warehouseRecordsBundle(limit = 15) {
  const fp = customRunner ? 'mock' : warehouseFingerprint();
  if (!fp) return null;
  const bundleKey = `${fp}:bundle:${limit}`;
  const hit = cache.get(bundleKey);
  if (hit && Date.now() - hit.at < 6 * 3600e3) return { ...hit.value, cached: true };
  const t0 = Date.now();
  const res = await callWorker('records_bundle', { limit }, { timeout: 25000 });
  const totalMs = Date.now() - t0;
  const value = { ...res, totalMs, cached: false };
  const now = Date.now();
  cache.set(bundleKey, { at: now, value });
  for (const [kind, rows] of Object.entries(res?.records || {})) {
    cache.set(`${fp}:rec:${kind}:${limit}`, { at: now, value: { kind, rows } });
  }
  for (const [kind, rows] of Object.entries(res?.archetypes || {})) {
    cache.set(`${fp}:arch:${kind}:${limit}:0`, { at: now, value: { archetype: kind, rows } });
  }
  return value;
}

export const warehousePlayerCollisions = (names = [], limit = 8) => {
  const mapped = names.map(canonicalPlayerName).filter(Boolean).slice(0, limit);
  if (!mapped.length) return Promise.resolve({ collisions: [] });
  return cachedQuery(`col:${mapped.join('|')}`, () => callWorker('player_collisions', { names: mapped }), { ttlMs: 3600e3 });
};

export const warehouseAssetForensics = (queries = []) => {
  const list = queries.filter(q => q?.player).map(q => ({ ...q, player: canonicalPlayerName(q.player) })).slice(0, 12);
  if (!list.length) return Promise.resolve({ forensics: [] });
  return cachedQuery(`for:${list.map(x => `${x.file}:${x.player}:${x.date || ''}`).join('|')}`, () => callWorker('asset_forensics', { queries: list }), { ttlMs: 6 * 3600e3 });
};

export const warehouseFuelContext = (items) =>
  cachedQuery(`fuel:${items.map(x => x.player).join('|')}`, () => callWorker('fuel_context', { items }), { ttlMs: 3600e3 });

/** Format a compact, self-contained single-record career-high & peak summary (<= 440 chars) for Jev grounding. */
export function formatDossierFact(dossier, aliasNote = '') {
  if (!dossier?.found) return null;
  const p = dossier.player;
  const reg = dossier.career?.Regular;
  const top = dossier.regularHighs?.[0];
  if (!top) return null;
  const ties = dossier.regularHighs.filter(g => g.pts === top.pts);
  const tag = aliasNote && fold(aliasNote) !== fold(p.name) ? `${p.name} ("${aliasNote}")` : p.name;
  const shoot = [
    top.fgm != null && top.fga != null ? `${top.fgm}-${top.fga} FG` : '',
    top.fg3m != null && top.fg3a ? `${top.fg3m}-${top.fg3a} 3P` : '',
    top.ftm != null && top.fta != null ? `${top.ftm}-${top.fta} FT` : '',
  ].filter(Boolean).join(', ');
  const finalScore = top.awayScore != null && top.homeScore != null
    ? `${top.awayTeam} ${top.awayScore} at ${top.homeTeam} ${top.homeScore}` : '';
  const tieNote = ties.length > 1 ? ` (tied ${ties.length}x)` : '';
  const scope = reg ? `NBA Warehouse (${reg.games} regular-season games, ${p.fromYear || ''}-${p.toYear || ''}, through ${dossier.coverageThrough})` : 'NBA Warehouse';
  return {
    text: `${scope}: ${tag} regular-season career high is ${top.pts} PTS${tieNote} on ${top.date} for ${top.team} vs ${top.opponent} (${top.reb ?? 0} REB, ${top.ast ?? 0} AST${shoot ? ', ' + shoot : ''}${finalScore ? '; Final: ' + finalScore : ''}). Career avg: ${reg?.ppg ?? '?'} PPG, ${dossier.allStars}x All-Star.`,
    url: top.brefUrl || p.brefUrl,
    brefBoxUrl: top.brefUrl,
    brefPlayerUrl: p.brefUrl,
    topGame: top,
  };
}

/** Synthesize a single self-contained paired comparison fact (<450 chars) so refine.mjs single-record Jev verification clears cleanly. */
export function formatComparisonFact(a, b, aliasA = '', aliasB = '') {
  const ta = a?.regularHighs?.[0], tb = b?.regularHighs?.[0];
  if (!ta || !tb) return null;
  const na = aliasA && fold(aliasA) !== fold(a.player.name) ? `${a.player.name} (${aliasA})` : a.player.name;
  const nb = aliasB && fold(aliasB) !== fold(b.player.name) ? `${b.player.name} (${aliasB})` : b.player.name;
  const sa = ta.awayScore != null ? `${ta.awayAbbr} ${ta.awayScore}-${ta.homeAbbr} ${ta.homeScore}` : '';
  const sb = tb.awayScore != null ? `${tb.awayAbbr} ${tb.awayScore}-${tb.homeAbbr} ${tb.homeScore}` : '';
  return {
    text: `NBA Warehouse regular-season career highs (through ${a.coverageThrough}): ${na} scored ${ta.pts} PTS on ${ta.date} (${ta.team} vs ${ta.opponent}${sa ? ', ' + sa : ''}; ${a.career?.Regular?.ppg ?? '?'} career PPG); ${nb} scored ${tb.pts} PTS on ${tb.date} (${tb.team} vs ${tb.opponent}${sb ? ', ' + sb : ''}; ${b.career?.Regular?.ppg ?? '?'} career PPG).`,
    url: tb.brefUrl || ta.brefUrl || b.player.brefUrl,
  };
}
