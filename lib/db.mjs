// SQLite storage layer for all runtime state under data/ (data/hq.sqlite).
// Uses Node's built-in node:sqlite in WAL mode for ACID multi-process access across
// server.mjs, hq.mjs, and writer-tools.mjs.
import { archiveResearch, researchSchema, researchRows, reconstruct } from './player-research.mjs';
import { DatabaseSync } from 'node:sqlite';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { p, ROOT } from './store.mjs';

const DEFAULT_RETIRED_POOL_PATH = fileURLToPath(new URL('./retired-pool.json', import.meta.url));
const PHOTO_CACHE_LIMIT = 1500;
const DATE_JSON_RX = /^(\d{4}-\d{2}-\d{2})\.json$/;
const MMDD_JSON_RX = /^(\d{2}-\d{2})\.json$/;
const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

export const dbFile = () => p('data', 'hq.sqlite');

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS kv_store (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_snapshots (
  kind TEXT NOT NULL,
  date TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (kind, date)
);
CREATE INDEX IF NOT EXISTS idx_daily_snapshots_kind_date
  ON daily_snapshots (kind, date DESC);

CREATE TABLE IF NOT EXISTS history_custom (
  day TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS assets (
  file TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  rights TEXT NOT NULL DEFAULT 'unknown',
  credit TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  added_at TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_assets_added_at ON assets (added_at DESC);

CREATE TABLE IF NOT EXISTS photo_search_cache (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS analytics_posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  post_id TEXT,
  media_id TEXT,
  permalink TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analytics_posts_at ON analytics_posts (at);
CREATE INDEX IF NOT EXISTS idx_analytics_posts_post_id ON analytics_posts (post_id);
CREATE INDEX IF NOT EXISTS idx_analytics_posts_media_id ON analytics_posts (media_id);

CREATE TABLE IF NOT EXISTS analytics_account (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT '',
  followers INTEGER,
  following INTEGER,
  posts INTEGER,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analytics_account_at ON analytics_account (at);

CREATE TABLE IF NOT EXISTS analytics_reach (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  days INTEGER,
  reach INTEGER,
  followers INTEGER,
  others INTEGER,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_analytics_reach_at ON analytics_reach (at);

CREATE TABLE IF NOT EXISTS comments (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  comment_id TEXT UNIQUE,
  post_id TEXT,
  username TEXT,
  text TEXT,
  timestamp TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_post_id ON comments (post_id);

CREATE TABLE IF NOT EXISTS decisions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  tool TEXT NOT NULL DEFAULT '',
  question TEXT NOT NULL DEFAULT '',
  picked TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_decisions_at ON decisions (at);

CREATE TABLE IF NOT EXISTS creation_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT,
  writer TEXT,
  post_id TEXT,
  ended_at TEXT,
  data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_creation_history_ended ON creation_history (ended_at);

CREATE TABLE IF NOT EXISTS preferences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  chosen_id TEXT,
  other_id TEXT,
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS swipe_file (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  account TEXT NOT NULL DEFAULT '',
  format TEXT NOT NULL DEFAULT '',
  data TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS vault_cache (
  namespace TEXT NOT NULL,
  key TEXT NOT NULL,
  payload TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (namespace, key)
);

CREATE TABLE IF NOT EXISTS player_profiles (
  profile_key TEXT PRIMARY KEY,
  person_id INTEGER,
  player_name TEXT NOT NULL,
  bref_id TEXT NOT NULL DEFAULT '',
  state TEXT NOT NULL DEFAULT '',
  schema_version INTEGER NOT NULL DEFAULT 2,
  stats_fingerprint TEXT NOT NULL DEFAULT '',
  news_fingerprint TEXT NOT NULL DEFAULT '',
  profile_json TEXT NOT NULL,
  sections_status TEXT NOT NULL DEFAULT '{}',
  last_game_date TEXT NOT NULL DEFAULT '',
  last_news_date TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_player_profiles_person_id ON player_profiles (person_id);
CREATE INDEX IF NOT EXISTS idx_player_profiles_name ON player_profiles (player_name COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_player_profiles_updated ON player_profiles (updated_at DESC);
${researchSchema}
`;

let instance = null;
let instancePath = null;
let defaultRetiredCache = null;
let txDepth = 0;

function nowIso() {
  return new Date().toISOString();
}

function busyWait(ms) {
  Atomics.wait(SLEEP_BUF, 0, 0, ms);
}

function isBusy(err) {
  return /locked|busy/i.test(String(err?.message || ''));
}

function runWithBusyRetry(fn) {
  const deadline = Date.now() + 10000;
  for (;;) {
    try {
      return fn();
    } catch (e) {
      if (!isBusy(e) || Date.now() > deadline) throw e;
      busyWait(10 + Math.floor(Math.random() * 25));
    }
  }
}

export function closeDb() {
  if (instance) {
    try { instance.close(); } catch { /* ignore */ }
    instance = null;
    instancePath = null;
    txDepth = 0;
  }
}

process.once('exit', closeDb);

export function getDb() {
  const file = dbFile();
  if (instance && instancePath === file) return instance;
  closeDb();
  mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  runWithBusyRetry(() => {
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA busy_timeout = 10000;');
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec('PRAGMA temp_store = MEMORY;');
    db.exec(SCHEMA_SQL);
  });
  instance = db;
  instancePath = file;
  // Auto-import any legacy data/ JSON/JSONL files on first open (non-destructive, idempotent).
  const migrated = db.prepare('SELECT value FROM meta WHERE key = ?').get('legacy_migrated_v1');
  if (!migrated) {
    migrateLegacyData({ fromDir: p('data'), force: false, markDone: true, skipIfMigrated: true });
  }
  const pending = 'SELECT p.* FROM player_profiles p WHERE NOT EXISTS (SELECT 1 FROM player_revisions r WHERE r.profile_key=p.profile_key)';
  if (db.prepare(pending+' LIMIT 1').get()) withTx(() => {
    for (const row of db.prepare(pending).all()) {
      const rec = parseSavedProfileRow(row);
      if (rec?.profile?.found) archiveResearch(db, rec, {migration:true});
    }
  });
  return db;
}

/** Runs `fn(db)` inside an atomic BEGIN IMMEDIATE transaction (or SAVEPOINT if nested) with busy retry. */
export function withTx(fn) {
  const db = getDb();
  if (txDepth > 0) {
    const sp = `sp_${txDepth}`;
    txDepth++;
    db.exec(`SAVEPOINT ${sp}`);
    try {
      const out = fn(db);
      db.exec(`RELEASE SAVEPOINT ${sp}`);
      return out;
    } catch (e) {
      try { db.exec(`ROLLBACK TO SAVEPOINT ${sp}`); db.exec(`RELEASE SAVEPOINT ${sp}`); } catch { /* ignore */ }
      throw e;
    } finally {
      txDepth--;
    }
  }
  runWithBusyRetry(() => db.exec('BEGIN IMMEDIATE'));
  txDepth = 1;
  try {
    const out = fn(db);
    db.exec('COMMIT');
    return out;
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw e;
  } finally {
    txDepth = 0;
  }
}

/* ---------- kv_store ---------- */

export function getKv(key, fallback) {
  const row = getDb().prepare('SELECT value FROM kv_store WHERE key = ?').get(key);
  if (!row) return fallback;
  return JSON.parse(row.value);
}

export function setKv(key, value) {
  const db = getDb();
  runWithBusyRetry(() => {
    db.prepare(
      'INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    ).run(key, JSON.stringify(value), nowIso());
  });
  return value;
}

export function deleteKv(key) {
  runWithBusyRetry(() => getDb().prepare('DELETE FROM kv_store WHERE key = ?').run(key));
}

/**
 * Atomic read-modify-write for a kv_store entry inside a BEGIN IMMEDIATE transaction.
 * `fn(current)` may mutate `current` in place or return a new object; returning `false` skips writing.
 */
export function updateKv(key, fallback, fn) {
  return withTx(db => {
    const row = db.prepare('SELECT value FROM kv_store WHERE key = ?').get(key);
    const current = row ? JSON.parse(row.value) : (typeof fallback === 'function' ? fallback() : structuredClone(fallback));
    const result = fn(current);
    if (result === false) return current;
    const next = result !== undefined ? result : current;
    db.prepare(
      'INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
    ).run(key, JSON.stringify(next), nowIso());
    return next;
  });
}

/* ---------- daily_snapshots (news, games, league, trends, daily) ---------- */

export function getSnapshot(kind, date, fallback = null) {
  const row = getDb().prepare('SELECT payload FROM daily_snapshots WHERE kind = ? AND date = ?').get(kind, date);
  if (!row) return fallback;
  return JSON.parse(row.payload);
}

export function setSnapshot(kind, date, payload) {
  const db = getDb();
  runWithBusyRetry(() => {
    db.prepare(
      'INSERT INTO daily_snapshots (kind, date, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(kind, date) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
    ).run(kind, date, JSON.stringify(payload), nowIso());
  });
  return payload;
}

export function deleteSnapshot(kind, date) {
  runWithBusyRetry(() => getDb().prepare('DELETE FROM daily_snapshots WHERE kind = ? AND date = ?').run(kind, date));
}

export function listSnapshotDates(kind) {
  return getDb()
    .prepare('SELECT date FROM daily_snapshots WHERE kind = ? ORDER BY date ASC')
    .all(kind)
    .map(r => r.date);
}

export function getLatestSnapshot(kind, fallback = null) {
  const row = getDb()
    .prepare('SELECT payload FROM daily_snapshots WHERE kind = ? ORDER BY date DESC LIMIT 1')
    .get(kind);
  return row ? JSON.parse(row.payload) : fallback;
}

export function getRecentSnapshots(kind, count = 2) {
  return getDb()
    .prepare('SELECT payload FROM daily_snapshots WHERE kind = ? ORDER BY date DESC LIMIT ?')
    .all(kind, count)
    .map(r => JSON.parse(r.payload));
}

/* ---------- history_custom & retired_pool ---------- */

export function getHistoryCustom(day, fallback = { events: [] }) {
  const row = getDb().prepare('SELECT payload FROM history_custom WHERE day = ?').get(day);
  return row ? JSON.parse(row.payload) : fallback;
}

export function setHistoryCustom(day, payload) {
  const db = getDb();
  runWithBusyRetry(() => {
    db.prepare(
      'INSERT INTO history_custom (day, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
    ).run(day, JSON.stringify(payload), nowIso());
  });
  return payload;
}

export function defaultRetiredPool() {
  if (!defaultRetiredCache) {
    defaultRetiredCache = JSON.parse(readFileSync(DEFAULT_RETIRED_POOL_PATH, 'utf8'));
  }
  return structuredClone(defaultRetiredCache);
}

export function getRetiredPool() {
  const stored = getKv('retired_pool', null);
  return stored || defaultRetiredPool();
}

export function setRetiredPool(pool) {
  return setKv('retired_pool', pool);
}

/* ---------- assets ---------- */

export function getAssetsMap() {
  const rows = getDb().prepare('SELECT file, data FROM assets').all();
  const out = {};
  for (const r of rows) out[r.file] = JSON.parse(r.data);
  return out;
}

export function getAsset(file) {
  const row = getDb().prepare('SELECT data FROM assets WHERE file = ?').get(file);
  return row ? JSON.parse(row.data) : null;
}

export function upsertAsset(asset) {
  const db = getDb();
  runWithBusyRetry(() => {
    db.prepare(
      `INSERT INTO assets (file, kind, title, rights, credit, source, added_at, data, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(file) DO UPDATE SET
         kind = excluded.kind,
         title = excluded.title,
         rights = excluded.rights,
         credit = excluded.credit,
         source = excluded.source,
         added_at = excluded.added_at,
         data = excluded.data,
         updated_at = excluded.updated_at`,
    ).run(
      asset.file,
      asset.kind || 'photo',
      asset.title || '',
      asset.rights || 'unknown',
      asset.credit || '',
      asset.source || '',
      asset.addedAt || '',
      JSON.stringify(asset),
      nowIso(),
    );
  });
  return asset;
}

export function upsertAssets(list) {
  if (!list.length) return;
  const ts = nowIso();
  withTx(db => {
    const stmt = db.prepare(
      `INSERT INTO assets (file, kind, title, rights, credit, source, added_at, data, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(file) DO UPDATE SET
         kind = excluded.kind,
         title = excluded.title,
         rights = excluded.rights,
         credit = excluded.credit,
         source = excluded.source,
         added_at = excluded.added_at,
         data = excluded.data,
         updated_at = excluded.updated_at`,
    );
    for (const asset of list) {
      stmt.run(
        asset.file,
        asset.kind || 'photo',
        asset.title || '',
        asset.rights || 'unknown',
        asset.credit || '',
        asset.source || '',
        asset.addedAt || '',
        JSON.stringify(asset),
        ts,
      );
    }
  });
}

/* ---------- photo_search_cache ---------- */

export function savePhotoSearchResults(results) {
  if (!results?.length) return;
  withTx(db => {
    const del = db.prepare('DELETE FROM photo_search_cache WHERE id = ?');
    const ins = db.prepare('INSERT INTO photo_search_cache (id, data) VALUES (?, ?)');
    for (const item of results) {
      if (!item?.id) continue;
      del.run(item.id);
      ins.run(item.id, JSON.stringify(item));
    }
    db.prepare(
      `DELETE FROM photo_search_cache
       WHERE seq NOT IN (SELECT seq FROM photo_search_cache ORDER BY seq DESC LIMIT ?)`,
    ).run(PHOTO_CACHE_LIMIT);
  });
}

export function setPhotoSearchMap(map) {
  const entries = Object.entries(map || {}).map(([id, item]) => ({ id, ...item }));
  savePhotoSearchResults(entries);
}

export function getPhotoSearchItem(id) {
  const row = getDb().prepare('SELECT data FROM photo_search_cache WHERE id = ?').get(id);
  return row ? JSON.parse(row.data) : undefined;
}

export function getPhotoSearchMap() {
  const rows = getDb().prepare('SELECT id, data FROM photo_search_cache ORDER BY seq ASC').all();
  const out = {};
  for (const r of rows) out[r.id] = JSON.parse(r.data);
  return out;
}

/* ---------- analytics (posts, account, reach) ---------- */

export function appendAnalyticsPost(row) {
  runWithBusyRetry(() => {
    getDb().prepare(
      'INSERT INTO analytics_posts (at, source, post_id, media_id, permalink, data) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(row.at || nowIso(), row.source || '', row.postId ?? null, row.mediaId ?? null, row.permalink ?? null, JSON.stringify(row));
  });
  return row;
}

export function getAnalyticsPosts() {
  return getDb().prepare('SELECT data FROM analytics_posts ORDER BY id ASC').all().map(r => JSON.parse(r.data));
}

export function appendAnalyticsAccount(row) {
  runWithBusyRetry(() => {
    getDb().prepare(
      'INSERT INTO analytics_account (at, source, followers, following, posts, data) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(row.at || nowIso(), row.source || '', row.followers ?? null, row.following ?? null, row.posts ?? null, JSON.stringify(row));
  });
  return row;
}

export function getAnalyticsAccount() {
  return getDb().prepare('SELECT data FROM analytics_account ORDER BY id ASC').all().map(r => JSON.parse(r.data));
}

export function appendAnalyticsReach(row) {
  runWithBusyRetry(() => {
    getDb().prepare(
      'INSERT INTO analytics_reach (at, days, reach, followers, others, data) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(row.at || nowIso(), row.days ?? null, row.reach ?? null, row.followers ?? null, row.others ?? null, JSON.stringify(row));
  });
  return row;
}

export function getAnalyticsReach() {
  return getDb().prepare('SELECT data FROM analytics_reach ORDER BY id ASC').all().map(r => JSON.parse(r.data));
}

/* ---------- engagement comments ---------- */

export function insertComment(row) {
  const res = runWithBusyRetry(() =>
    getDb().prepare(
      'INSERT OR IGNORE INTO comments (comment_id, post_id, username, text, timestamp, data) VALUES (?, ?, ?, ?, ?, ?)',
    ).run(row.id ?? null, row.postId ?? null, row.username ?? null, row.text ?? null, row.timestamp ?? row.at ?? null, JSON.stringify(row)),
  );
  return res.changes > 0;
}

export function getCommentIds() {
  return new Set(
    getDb().prepare('SELECT comment_id FROM comments WHERE comment_id IS NOT NULL').all().map(r => r.comment_id),
  );
}

export function getComments({ limit, reverse = false } = {}) {
  const db = getDb();
  if (typeof limit === 'number' && limit >= 0) {
    const rows = db
      .prepare(`SELECT data FROM comments ORDER BY seq ${reverse ? 'DESC' : 'ASC'} LIMIT ?`)
      .all(limit);
    return rows.map(r => JSON.parse(r.data));
  }
  const rows = db.prepare(`SELECT data FROM comments ORDER BY seq ${reverse ? 'DESC' : 'ASC'}`).all();
  return rows.map(r => JSON.parse(r.data));
}

export function deleteComment(commentId) {
  const res = runWithBusyRetry(() => getDb().prepare('DELETE FROM comments WHERE comment_id = ?').run(commentId));
  return res.changes > 0;
}

/* ---------- decisions ---------- */

export function appendDecision(row) {
  runWithBusyRetry(() => {
    getDb().prepare(
      'INSERT INTO decisions (at, tool, question, picked, data) VALUES (?, ?, ?, ?, ?)',
    ).run(row.at || nowIso(), row.tool || '', row.question || '', row.picked || '', JSON.stringify(row));
  });
  return row;
}

export function getDecisions({ reverse = true } = {}) {
  return getDb()
    .prepare(`SELECT data FROM decisions ORDER BY id ${reverse ? 'DESC' : 'ASC'}`)
    .all()
    .map(r => JSON.parse(r.data));
}

/* ---------- creation_history ---------- */

export function appendCreationHistory(row) {
  runWithBusyRetry(() => {
    getDb().prepare(
      'INSERT INTO creation_history (key, writer, post_id, ended_at, data) VALUES (?, ?, ?, ?, ?)',
    ).run(row.key ?? null, row.writer ?? null, row.post ?? null, row.endedAt ?? null, JSON.stringify(row));
  });
  return row;
}

export function getCreationHistory() {
  return getDb().prepare('SELECT data FROM creation_history ORDER BY id ASC').all().map(r => JSON.parse(r.data));
}

/* ---------- preferences ---------- */

export function appendPreference(row) {
  runWithBusyRetry(() => {
    getDb().prepare(
      'INSERT INTO preferences (at, chosen_id, other_id, data) VALUES (?, ?, ?, ?)',
    ).run(row.at || nowIso(), row.id ?? null, row.other ?? null, JSON.stringify(row));
  });
  return row;
}

export function getPreferences() {
  return getDb().prepare('SELECT data FROM preferences ORDER BY id ASC').all().map(r => JSON.parse(r.data));
}

/* ---------- swipe_file ---------- */

export function appendSwipeFile(row) {
  runWithBusyRetry(() => {
    getDb().prepare(
      'INSERT INTO swipe_file (at, url, account, format, data) VALUES (?, ?, ?, ?, ?)',
    ).run(row.at || nowIso(), row.url || '', row.account || '', row.format || '', JSON.stringify(row));
  });
  return row;
}

export function getSwipeFile({ reverse = false } = {}) {
  return getDb()
    .prepare(`SELECT data FROM swipe_file ORDER BY id ${reverse ? 'DESC' : 'ASC'}`)
    .all()
    .map(r => JSON.parse(r.data));
}

/* ---------- vault_cache ---------- */

export function getVaultCache(namespace, key, fallback = null) {
  const row = getDb()
    .prepare('SELECT payload FROM vault_cache WHERE namespace = ? AND key = ?')
    .get(namespace, key);
  return row ? JSON.parse(row.payload) : fallback;
}

export function setVaultCache(namespace, key, payload) {
  runWithBusyRetry(() => {
    getDb().prepare(
      'INSERT INTO vault_cache (namespace, key, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(namespace, key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
    ).run(namespace, key, JSON.stringify(payload), nowIso());
  });
  return payload;
}

export function deleteVaultCache(namespace, key) {
  runWithBusyRetry(() => getDb().prepare('DELETE FROM vault_cache WHERE namespace = ? AND key = ?').run(namespace, key));
}

/* ---------- player_profiles (durable saved player dossiers) ---------- */

function parseSavedProfileRow(row) {
  if (!row) return null;
  let profile = null;
  let sectionsStatus = {};
  try { profile = JSON.parse(row.profile_json); } catch { return null; }
  try { sectionsStatus = JSON.parse(row.sections_status || '{}'); } catch { sectionsStatus = {}; }
  return {
    profileKey: row.profile_key,
    personId: row.person_id ?? null,
    playerName: row.player_name,
    brefId: row.bref_id || '',
    state: row.state || '',
    schemaVersion: row.schema_version ?? 2,
    statsFingerprint: row.stats_fingerprint || '',
    newsFingerprint: row.news_fingerprint || '',
    sectionsStatus,
    lastGameDate: row.last_game_date || '',
    lastNewsDate: row.last_news_date || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    profile,
  };
}

export function getSavedPlayerProfile(lookup) {
  if (lookup == null || lookup === '') return null;
  const db = getDb();
  let row = null;
  if (typeof lookup === 'number' && Number.isSafeInteger(lookup)) {
    row = db.prepare('SELECT * FROM player_profiles WHERE person_id = ? OR profile_key = ? LIMIT 1').get(lookup, `person:${lookup}`);
  } else {
    const key = String(lookup).trim();
    if (/^\d+$/.test(key)) {
      const pid = Number(key);
      row = db.prepare('SELECT * FROM player_profiles WHERE person_id = ? OR profile_key = ? LIMIT 1').get(pid, `person:${pid}`);
    } else {
      row = db.prepare('SELECT * FROM player_profiles WHERE profile_key = ? LIMIT 1').get(key)
        || db.prepare('SELECT * FROM player_profiles WHERE player_name = ? COLLATE NOCASE ORDER BY updated_at DESC LIMIT 1').get(key);
    }
  }
  return readProfile(db,row);
}

function readProfile(db,row) {
  const saved = parseSavedProfileRow(row);
  if (row && !saved?.profile?.terminal) return reconstruct(db,row.profile_key) || saved;
  return saved;
}

export function getPlayerResearch(key, options) {
  return researchRows(getDb(),key,options);
}

export function listPlayerRevisions(key) {
  return getDb().prepare('SELECT id, saved_at AS savedAt FROM player_revisions WHERE profile_key=? ORDER BY rowid DESC').all(key);
}

export function reconstructPlayerProfile(key, revisionId) {
  return reconstruct(getDb(),key,revisionId);
}

export function savePlayerProfile(record, research) {
  if (!record?.profileKey || !record?.playerName || !record?.profile) {
    throw new Error('savePlayerProfile requires profileKey, playerName, and profile.');
  }
  const ts = record.updatedAt || nowIso();
  const created = record.createdAt || ts;
  return withTx(db => {
    db.prepare(
      `INSERT INTO player_profiles (
        profile_key, person_id, player_name, bref_id, state, schema_version,
        stats_fingerprint, news_fingerprint, profile_json, sections_status,
        last_game_date, last_news_date, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(profile_key) DO UPDATE SET
        person_id = excluded.person_id,
        player_name = excluded.player_name,
        bref_id = excluded.bref_id,
        state = excluded.state,
        schema_version = excluded.schema_version,
        stats_fingerprint = excluded.stats_fingerprint,
        news_fingerprint = excluded.news_fingerprint,
        profile_json = excluded.profile_json,
        sections_status = excluded.sections_status,
        last_game_date = excluded.last_game_date,
        last_news_date = excluded.last_news_date,
        updated_at = excluded.updated_at`,
    ).run(
      String(record.profileKey),
      Number.isSafeInteger(record.personId) ? record.personId : null,
      String(record.playerName),
      String(record.brefId || ''),
      String(record.state || ''),
      Number.isSafeInteger(record.schemaVersion) ? record.schemaVersion : 2,
      String(record.statsFingerprint || ''),
      String(record.newsFingerprint || ''),
      JSON.stringify(record.profile),
      JSON.stringify(record.sectionsStatus || {}),
      String(record.lastGameDate || ''),
      String(record.lastNewsDate || ''),
      created,
      ts,
    );
    const saved = parseSavedProfileRow(db.prepare('SELECT * FROM player_profiles WHERE profile_key=?').get(record.profileKey));
    archiveResearch(db,saved,research);
    return saved;
  });
}

export function listSavedPlayerProfiles({ limit = 50 } = {}) {
  const n = Math.max(1, Math.min(200, Number(limit) || 50));
  return getDb()
    .prepare(
      `SELECT profile_key, person_id, player_name, bref_id, state, schema_version,
              sections_status, last_game_date, last_news_date, created_at, updated_at
       FROM player_profiles ORDER BY updated_at DESC LIMIT ?`,
    )
    .all(n)
    .map(row => {
      let sectionsStatus = {};
      try { sectionsStatus = JSON.parse(row.sections_status || '{}'); } catch { sectionsStatus = {}; }
      return {
        profileKey: row.profile_key,
        personId: row.person_id ?? null,
        playerName: row.player_name,
        brefId: row.bref_id || '',
        state: row.state || '',
        schemaVersion: row.schema_version ?? 2,
        sectionsStatus,
        lastGameDate: row.last_game_date || '',
        lastNewsDate: row.last_news_date || '',
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    });
}

export function deleteSavedPlayerProfile(profileKey) {
  runWithBusyRetry(() => getDb().prepare('DELETE FROM player_profiles WHERE profile_key = ?').run(String(profileKey)));
}

/* ---------- legacy file & git-history migration ---------- */

function diskSource(fromDir) {
  return {
    isDisk: true,
    label: rel => path.join(fromDir, rel),
    readText: rel => {
      const file = path.join(fromDir, rel);
      return existsSync(file) ? readFileSync(file, 'utf8') : null;
    },
    listDir: relDir => {
      const dir = path.join(fromDir, relDir);
      return existsSync(dir) ? readdirSync(dir).sort() : [];
    },
  };
}

function gitExec(repoRoot, args) {
  return execFileSync('git', ['--no-optional-locks', '-C', repoRoot, ...args], {
    encoding: 'utf8',
    maxBuffer: 25e6,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

/**
 * Finds the pre-deletion Git commit that last held tracked `data/` files, so an existing
 * checkout upgraded via `git pull` (which removes tracked `data/*`) still migrates cleanly
 * on first open without losing asset credits, analytics, queue, or decisions.
 */
export function resolveLegacyGitRef(repoRoot = ROOT) {
  if (!existsSync(path.join(repoRoot, '.git'))) return null;
  try {
    // Prefer the first parent of the commit that deleted tracked data/ files
    // (works for both squash merges and regular merge commits on main).
    const parents = gitExec(repoRoot, [
      'log', '-n', '1', '--first-parent', '-m', '--diff-filter=D', '--format=%P', '--',
      'data/assets.json', 'data/queue.json', 'data/analytics/posts.jsonl', 'data/decisions.jsonl',
    ]).trim();
    if (parents) {
      const firstParent = parents.split(/\s+/)[0];
      if (/^[0-9a-f]{7,40}$/i.test(firstParent)) return firstParent;
    }
  } catch { /* no git or no legacy commits */ }
  return null;
}

function gitSource(repoRoot, ref) {
  let paths = [];
  try {
    paths = gitExec(repoRoot, ['ls-tree', '-r', '--name-only', ref, '--', 'data'])
      .split('\n')
      .map(s => s.trim())
      .filter(s => s.startsWith('data/'))
      .map(s => s.slice(5));
  } catch {
    paths = [];
  }
  const set = new Set(paths);
  return {
    isDisk: false,
    label: rel => `${ref}:data/${rel}`,
    readText: rel => {
      if (!set.has(rel)) return null;
      return gitExec(repoRoot, ['show', `${ref}:data/${rel}`]);
    },
    listDir: relDir => {
      const prefix = relDir ? `${relDir}/` : '';
      const out = [];
      for (const item of set) {
        if (!item.startsWith(prefix)) continue;
        const rest = item.slice(prefix.length);
        if (rest && !rest.includes('/')) out.push(rest);
      }
      return out.sort();
    },
  };
}

function readJsonFromSource(src, rel, errors) {
  let raw;
  try { raw = src.readText(rel); } catch (e) { errors.push(`${src.label(rel)}: ${e.message}`); return { missing: true }; }
  if (raw === null) return { missing: true };
  try {
    return { missing: false, value: JSON.parse(raw) };
  } catch (e) {
    errors.push(`${src.label(rel)}: ${e.message}`);
    return { missing: true };
  }
}

function readJsonlFromSource(src, rel, errors) {
  let raw;
  try { raw = src.readText(rel); } catch (e) { errors.push(`${src.label(rel)}: ${e.message}`); return { missing: true, rows: [] }; }
  if (raw === null) return { missing: true, rows: [] };
  const rows = [];
  let bad = 0;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { rows.push(JSON.parse(line)); } catch { bad++; }
  }
  if (bad) errors.push(`${src.label(rel)}: skipped ${bad} malformed line${bad > 1 ? 's' : ''}`);
  return { missing: false, rows };
}

function importFromSource(db, src, { force, ts, imported, errors, importedFiles }) {
  const count = (k, n = 1) => { if (n > 0) imported[k] = (imported[k] || 0) + n; };
  const recordFile = rel => { if (src.isDisk) importedFiles.push(src.label(rel)); };

  // 1. Singleton KV JSON files
  const kvFiles = [
    ['queue', 'queue.json'],
    ['creation_settings', 'creation-settings.json'],
    ['analytics_sync', 'analytics/sync.json'],
    ['league_rosters', 'league/rosters.json'],
    ['history_nba', 'history/nba.json'],
    ['retired_pool', 'history/retired-pool.json'],
    ['generation_queue', 'generation.json'],
    ['writing_progress', 'writing.json'],
  ];
  const getKvRow = db.prepare('SELECT value FROM kv_store WHERE key = ?');
  const insKv = db.prepare(
    'INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
  );
  for (const [key, rel] of kvFiles) {
    const { missing, value } = readJsonFromSource(src, rel, errors);
    if (missing) continue;
    const serialized = JSON.stringify(value);
    const existing = getKvRow.get(key);
    if (force || !existing) {
      insKv.run(key, serialized, ts);
      count(`kv.${key}`);
      recordFile(rel);
    } else if (existing.value === serialized) {
      recordFile(rel);
    }
  }

  // 2. Daily dated snapshots
  const getSnapRow = db.prepare('SELECT payload FROM daily_snapshots WHERE kind = ? AND date = ?');
  const insSnap = db.prepare(
    'INSERT INTO daily_snapshots (kind, date, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(kind, date) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
  );
  for (const kind of ['news', 'games', 'league', 'trends', 'daily']) {
    for (const name of src.listDir(kind)) {
      const m = DATE_JSON_RX.exec(name);
      if (!m) continue;
      const rel = `${kind}/${name}`;
      const { missing, value } = readJsonFromSource(src, rel, errors);
      if (missing) continue;
      const serialized = JSON.stringify(value);
      const existing = getSnapRow.get(kind, m[1]);
      if (force || !existing) {
        insSnap.run(kind, m[1], serialized, ts);
        count(`snapshots.${kind}`);
        recordFile(rel);
      } else if (existing.payload === serialized) {
        recordFile(rel);
      }
    }
  }

  // 3. Custom On-This-Day files (history/MM-DD.json)
  {
    const getHistRow = db.prepare('SELECT payload FROM history_custom WHERE day = ?');
    const insHist = db.prepare(
      'INSERT INTO history_custom (day, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
    );
    for (const name of src.listDir('history')) {
      const m = MMDD_JSON_RX.exec(name);
      if (!m) continue;
      const rel = `history/${name}`;
      const { missing, value } = readJsonFromSource(src, rel, errors);
      if (missing) continue;
      const serialized = JSON.stringify(value);
      const existing = getHistRow.get(m[1]);
      if (force || !existing) {
        insHist.run(m[1], serialized, ts);
        count('history_custom');
        recordFile(rel);
      } else if (existing.payload === serialized) {
        recordFile(rel);
      }
    }
  }

  // 4. Assets index
  {
    const rel = 'assets.json';
    const { missing, value } = readJsonFromSource(src, rel, errors);
    if (!missing && value && typeof value === 'object') {
      const getAssetRow = db.prepare('SELECT data FROM assets WHERE file = ?');
      const insAsset = db.prepare(
        `INSERT INTO assets (file, kind, title, rights, credit, source, added_at, data, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file) DO UPDATE SET
           kind = excluded.kind, title = excluded.title, rights = excluded.rights,
           credit = excluded.credit, source = excluded.source, added_at = excluded.added_at,
           data = excluded.data, updated_at = excluded.updated_at`,
      );
      let allAccounted = true;
      for (const [assetFile, raw] of Object.entries(value)) {
        if (!raw || typeof raw !== 'object') continue;
        const a = { file: assetFile, ...raw };
        const serialized = JSON.stringify(a);
        const existing = getAssetRow.get(a.file);
        if (force || !existing) {
          insAsset.run(a.file, a.kind || 'photo', a.title || '', a.rights || 'unknown', a.credit || '', a.source || '', a.addedAt || '', serialized, ts);
          count('assets');
        } else if (existing.data !== serialized) {
          allAccounted = false;
        }
      }
      if (allAccounted) recordFile(rel);
    }
  }

  // 5. Photo search cache
  {
    const rel = 'photo-search.json';
    const { missing, value } = readJsonFromSource(src, rel, errors);
    if (!missing && value && typeof value === 'object') {
      const entries = Object.entries(value)
        .slice(-PHOTO_CACHE_LIMIT)
        .filter(([, item]) => item && typeof item === 'object')
        .map(([id, item]) => ({ id, ...item }));
      const existing = db.prepare('SELECT COUNT(*) AS n FROM photo_search_cache').get().n;
      if (force || existing === 0) {
        if (force) db.exec('DELETE FROM photo_search_cache');
        const del = db.prepare('DELETE FROM photo_search_cache WHERE id = ?');
        const ins = db.prepare('INSERT INTO photo_search_cache (id, data) VALUES (?, ?)');
        for (const entry of entries) {
          del.run(entry.id);
          ins.run(entry.id, JSON.stringify(entry));
          count('photo_search_cache');
        }
        recordFile(rel);
      } else {
        const getPhoto = db.prepare('SELECT data FROM photo_search_cache WHERE id = ?');
        if (entries.every(entry => getPhoto.get(entry.id)?.data === JSON.stringify(entry))) {
          recordFile(rel);
        }
      }
    }
  }

  // 6. Append-only JSONL tables
  const jsonlSpecs = [
    {
      name: 'analytics_posts',
      rel: 'analytics/posts.jsonl',
      insert: db.prepare('INSERT INTO analytics_posts (at, source, post_id, media_id, permalink, data) VALUES (?, ?, ?, ?, ?, ?)'),
      params: r => [r.at || ts, r.source || '', r.postId ?? null, r.mediaId ?? null, r.permalink ?? null, JSON.stringify(r)],
    },
    {
      name: 'analytics_account',
      rel: 'analytics/account.jsonl',
      insert: db.prepare('INSERT INTO analytics_account (at, source, followers, following, posts, data) VALUES (?, ?, ?, ?, ?, ?)'),
      params: r => [r.at || ts, r.source || '', r.followers ?? null, r.following ?? null, r.posts ?? null, JSON.stringify(r)],
    },
    {
      name: 'analytics_reach',
      rel: 'analytics/reach.jsonl',
      insert: db.prepare('INSERT INTO analytics_reach (at, days, reach, followers, others, data) VALUES (?, ?, ?, ?, ?, ?)'),
      params: r => [r.at || ts, r.days ?? null, r.reach ?? null, r.followers ?? null, r.others ?? null, JSON.stringify(r)],
    },
    {
      name: 'decisions',
      rel: 'decisions.jsonl',
      insert: db.prepare('INSERT INTO decisions (at, tool, question, picked, data) VALUES (?, ?, ?, ?, ?)'),
      params: r => [r.at || ts, r.tool || '', r.question || '', r.picked || '', JSON.stringify(r)],
    },
    {
      name: 'creation_history',
      rel: 'creation-history.jsonl',
      insert: db.prepare('INSERT INTO creation_history (key, writer, post_id, ended_at, data) VALUES (?, ?, ?, ?, ?)'),
      params: r => [r.key ?? null, r.writer ?? null, r.post ?? null, r.endedAt ?? null, JSON.stringify(r)],
    },
    {
      name: 'preferences',
      rel: 'preferences.jsonl',
      insert: db.prepare('INSERT INTO preferences (at, chosen_id, other_id, data) VALUES (?, ?, ?, ?)'),
      params: r => [r.at || ts, r.id ?? null, r.other ?? null, JSON.stringify(r)],
    },
    {
      name: 'swipe_file',
      rel: 'research/swipe.jsonl',
      insert: db.prepare('INSERT INTO swipe_file (at, url, account, format, data) VALUES (?, ?, ?, ?, ?)'),
      params: r => [r.at || ts, r.url || '', r.account || '', r.format || '', JSON.stringify(r)],
    },
  ];
  for (const spec of jsonlSpecs) {
    const { missing, rows } = readJsonlFromSource(src, spec.rel, errors);
    if (missing) continue;
    const validRows = rows.filter(r => r && typeof r === 'object');
    const existing = db.prepare(`SELECT COUNT(*) AS n FROM ${spec.name}`).get().n;
    if (force || existing === 0) {
      if (force) db.exec(`DELETE FROM ${spec.name}`);
      for (const r of validRows) {
        spec.insert.run(...spec.params(r));
        count(spec.name);
      }
      recordFile(spec.rel);
    } else {
      const present = new Set(db.prepare(`SELECT data FROM ${spec.name}`).all().map(x => x.data));
      if (validRows.every(r => present.has(JSON.stringify(r)))) {
        recordFile(spec.rel);
      }
    }
  }

  // 7. Engagement comments (deduplicated by comment_id)
  {
    const rel = 'engagement/comments.jsonl';
    const { missing, rows } = readJsonlFromSource(src, rel, errors);
    if (!missing) {
      if (force) db.exec('DELETE FROM comments');
      const getComment = db.prepare('SELECT data FROM comments WHERE comment_id = ?');
      const ins = db.prepare(
        'INSERT OR IGNORE INTO comments (comment_id, post_id, username, text, timestamp, data) VALUES (?, ?, ?, ?, ?, ?)',
      );
      let allAccounted = true;
      for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        const serialized = JSON.stringify(r);
        const res = ins.run(r.id ?? null, r.postId ?? null, r.username ?? null, r.text ?? null, r.timestamp ?? r.at ?? null, serialized);
        if (res.changes > 0) {
          count('comments');
        } else if (r.id != null && getComment.get(r.id)?.data !== serialized) {
          allAccounted = false;
        }
      }
      if (allAccounted) recordFile(rel);
    }
  }

  // 8. Vault caches (comment-mined, ideas, pitches, profiles)
  const getVcRow = db.prepare('SELECT payload FROM vault_cache WHERE namespace = ? AND key = ?');
  const insVc = db.prepare(
    'INSERT INTO vault_cache (namespace, key, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(namespace, key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
  );
  const importCache = (namespace, key, rel) => {
    const { missing, value } = readJsonFromSource(src, rel, errors);
    if (missing) return;
    const serialized = JSON.stringify(value);
    const existing = getVcRow.get(namespace, key);
    if (force || !existing) {
      insVc.run(namespace, key, serialized, ts);
      count(`vault_cache.${namespace}`);
      recordFile(rel);
    } else if (existing.payload === serialized) {
      recordFile(rel);
    }
  };
  importCache('comment_mined', 'latest', 'engagement/comment-mined.json');
  for (const name of src.listDir('vault-cache')) {
    const mIdeas = /^ideas-(\d{4}-\d{2}-\d{2})\.json$/.exec(name);
    if (mIdeas) importCache('ideas', mIdeas[1], `vault-cache/${name}`);
    const mPitches = /^pitches-(\d{2}-\d{2})\.json$/.exec(name);
    if (mPitches) importCache('pitches', mPitches[1], `vault-cache/${name}`);
  }
  for (const name of src.listDir('vault-cache/profiles')) {
    if (!name.endsWith('.json')) continue;
    importCache('profile', name.slice(0, -5), `vault-cache/profiles/${name}`);
  }
}

/**
 * Imports legacy JSON/JSONL files from `fromDir` (defaults to `data/`) into data/hq.sqlite.
 * On upgraded Git checkouts where `git pull` already removed tracked `data/*` files, automatically
 * recovers missing legacy data from the pre-deletion Git commit (`gitRef`, or auto-detected via git log)
 * while letting any surviving on-disk files take precedence.
 * Non-destructive by default; pass `cleanup: true` to delete imported on-disk legacy files afterward.
 */
export function migrateLegacyData({ fromDir = p('data'), gitRef, force = false, cleanup = false, markDone = true, skipIfMigrated = false } = {}) {
  const db = instance && instancePath === dbFile() ? instance : getDb();
  const imported = {};
  const errors = [];
  const importedFiles = [];
  const ts = nowIso();
  const defaultDir = path.resolve(fromDir) === path.resolve(p('data'));
  let recoveredFromGit = null;

  runWithBusyRetry(() => db.exec('BEGIN IMMEDIATE'));
  try {
    if (skipIfMigrated && db.prepare('SELECT 1 FROM meta WHERE key = ?').get('legacy_migrated_v1')) {
      db.exec('COMMIT');
      return { imported, errors, cleaned: 0, filesSeen: 0, recoveredFromGit: null };
    }

    // First import any files present on disk (so local edits and gitignored files always win).
    if (!gitRef) {
      importFromSource(db, diskSource(fromDir), { force, ts, imported, errors, importedFiles });
    }

    // Fallback to the pre-deletion Git commit (or an explicitly requested --git-ref) for tracked files
    // that `git pull` removed before first launch.
    if (gitRef !== false) {
      const ref = typeof gitRef === 'string' && gitRef.trim()
        ? gitRef.trim()
        : (defaultDir ? resolveLegacyGitRef(ROOT) : null);
      if (ref) {
        const beforeKeys = JSON.stringify(imported);
        importFromSource(db, gitSource(ROOT, ref), { force: !!gitRef && force, ts, imported, errors, importedFiles });
        if (JSON.stringify(imported) !== beforeKeys || gitRef) recoveredFromGit = ref;
      }
    }

    if (markDone) {
      db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run('legacy_migrated_v1', ts);
    }
    db.exec('COMMIT');
  } catch (e) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw e;
  }

  let cleaned = 0;
  if (cleanup && errors.length === 0) {
    for (const file of importedFiles) {
      try { rmSync(file, { force: true }); cleaned++; } catch { /* ignore */ }
    }
  }
  return { imported, errors, cleaned, filesSeen: importedFiles.length, recoveredFromGit };
}

/* ---------- status, export & import ---------- */

const ALL_TABLES = [
  'kv_store',
  'daily_snapshots',
  'history_custom',
  'assets',
  'photo_search_cache',
  'analytics_posts',
  'analytics_account',
  'analytics_reach',
  'comments',
  'decisions',
  'creation_history',
  'preferences',
  'swipe_file',
  'vault_cache',
  'player_profiles', 'player_research', 'player_revisions',
];

export function dbStatus() {
  const db = getDb();
  const file = dbFile();
  const mode = db.prepare('PRAGMA journal_mode').get()?.journal_mode || 'unknown';
  const tables = {};
  for (const t of ALL_TABLES) {
    tables[t] = db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n;
  }
  const kvKeys = db.prepare('SELECT key FROM kv_store ORDER BY key ASC').all().map(r => r.key);
  const snapshotsByKind = Object.fromEntries(
    db.prepare('SELECT kind, COUNT(*) AS n FROM daily_snapshots GROUP BY kind ORDER BY kind ASC')
      .all()
      .map(r => [r.kind, r.n]),
  );
  const sizeBytes = existsSync(file) ? statSync(file).size : 0;
  const walFile = `${file}-wal`;
  const walBytes = existsSync(walFile) ? statSync(walFile).size : 0;
  return { file, sizeBytes, walBytes, journalMode: mode, tables, kvKeys, snapshotsByKind };
}

const PORTABLE_KV_KEYS = ['queue', 'creation_settings', 'analytics_sync', 'retired_pool'];

/**
 * Exports database contents to a portable JSON object.
 * By default exports durable, non-regenerable state; pass `{ includeAll: true }` to include
 * daily feeds, caches, comments, and live writer queue state.
 */
export function exportDatabase({ includeAll = false } = {}) {
  const db = getDb();
  const kvRows = db.prepare('SELECT key, value FROM kv_store ORDER BY key ASC').all();
  const kv = {};
  for (const r of kvRows) {
    if (includeAll || r.key.startsWith('editorial:') || PORTABLE_KV_KEYS.includes(r.key)) kv[r.key] = JSON.parse(r.value);
  }
  const out = {
    version: 1,
    exportedAt: nowIso(),
    includeAll: !!includeAll,
    kv,
    history_custom: Object.fromEntries(
      db.prepare('SELECT day, payload FROM history_custom ORDER BY day ASC').all().map(r => [r.day, JSON.parse(r.payload)]),
    ),
    assets: getAssetsMap(),
    analytics_posts: getAnalyticsPosts(),
    analytics_account: getAnalyticsAccount(),
    analytics_reach: getAnalyticsReach(),
    decisions: getDecisions({ reverse: false }),
    creation_history: getCreationHistory(),
    preferences: getPreferences(),
    swipe_file: getSwipeFile({ reverse: false }),
    player_research: db.prepare('SELECT * FROM player_research ORDER BY rowid').all(),
    player_revisions: db.prepare('SELECT * FROM player_revisions ORDER BY rowid').all(),
    player_profiles: db
      .prepare('SELECT * FROM player_profiles ORDER BY profile_key ASC')
      .all()
      .map(row=>readProfile(db,row))
      .filter(Boolean),
  };
  if (includeAll) {
    out.daily_snapshots = db
      .prepare('SELECT kind, date, payload FROM daily_snapshots ORDER BY kind ASC, date ASC')
      .all()
      .map(r => ({ kind: r.kind, date: r.date, payload: JSON.parse(r.payload) }));
    out.photo_search_cache = getPhotoSearchMap();
    out.comments = getComments({ reverse: false });
    out.vault_cache = db
      .prepare('SELECT namespace, key, payload FROM vault_cache ORDER BY namespace ASC, key ASC')
      .all()
      .map(r => ({ namespace: r.namespace, key: r.key, payload: JSON.parse(r.payload) }));
  }
  return out;
}

/** Imports a backup created by `exportDatabase`. Pass `{ replace: true }` to clear tables first. */
export function importDatabase(snapshot, { replace = false } = {}) {
  if (!snapshot || typeof snapshot !== 'object' || snapshot.version !== 1) {
    throw new Error('Unsupported database backup format (expected version 1).');
  }
  const ts = nowIso();
  const counts = {};
  const add = (k, n = 1) => { if (n > 0) counts[k] = (counts[k] || 0) + n; };

  withTx(db => {
    if (snapshot.kv && typeof snapshot.kv === 'object') {
      if (replace) {
        if (snapshot.includeAll) {
          db.exec('DELETE FROM kv_store');
        } else {
          const del = db.prepare('DELETE FROM kv_store WHERE key = ?');
          for (const key of PORTABLE_KV_KEYS) del.run(key);
        }
      }
      const ins = db.prepare(
        'INSERT INTO kv_store (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      );
      for (const [k, v] of Object.entries(snapshot.kv)) {
        ins.run(k, JSON.stringify(v), ts);
        add('kv');
      }
    }
    if (snapshot.history_custom && typeof snapshot.history_custom === 'object') {
      if (replace) db.exec('DELETE FROM history_custom');
      const ins = db.prepare(
        'INSERT INTO history_custom (day, payload, updated_at) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
      );
      for (const [day, payload] of Object.entries(snapshot.history_custom)) {
        ins.run(day, JSON.stringify(payload), ts);
        add('history_custom');
      }
    }
    if (snapshot.assets && typeof snapshot.assets === 'object') {
      if (replace) db.exec('DELETE FROM assets');
      const ins = db.prepare(
        `INSERT INTO assets (file, kind, title, rights, credit, source, added_at, data, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(file) DO UPDATE SET
           kind = excluded.kind, title = excluded.title, rights = excluded.rights,
           credit = excluded.credit, source = excluded.source, added_at = excluded.added_at,
           data = excluded.data, updated_at = excluded.updated_at`,
      );
      for (const [rel, raw] of Object.entries(snapshot.assets)) {
        if (!raw || typeof raw !== 'object') continue;
        const a = { file: rel, ...raw };
        ins.run(a.file, a.kind || 'photo', a.title || '', a.rights || 'unknown', a.credit || '', a.source || '', a.addedAt || '', JSON.stringify(a), ts);
        add('assets');
      }
    }
    const loadAppend = (name, rows, sql, mapParams) => {
      if (!Array.isArray(rows)) return;
      if (replace) db.exec(`DELETE FROM ${name}`);
      const ins = db.prepare(sql);
      for (const r of rows) {
        if (!r || typeof r !== 'object') continue;
        ins.run(...mapParams(r));
        add(name);
      }
    };
    loadAppend('analytics_posts', snapshot.analytics_posts,
      'INSERT INTO analytics_posts (at, source, post_id, media_id, permalink, data) VALUES (?, ?, ?, ?, ?, ?)',
      r => [r.at || ts, r.source || '', r.postId ?? null, r.mediaId ?? null, r.permalink ?? null, JSON.stringify(r)]);
    loadAppend('analytics_account', snapshot.analytics_account,
      'INSERT INTO analytics_account (at, source, followers, following, posts, data) VALUES (?, ?, ?, ?, ?, ?)',
      r => [r.at || ts, r.source || '', r.followers ?? null, r.following ?? null, r.posts ?? null, JSON.stringify(r)]);
    loadAppend('analytics_reach', snapshot.analytics_reach,
      'INSERT INTO analytics_reach (at, days, reach, followers, others, data) VALUES (?, ?, ?, ?, ?, ?)',
      r => [r.at || ts, r.days ?? null, r.reach ?? null, r.followers ?? null, r.others ?? null, JSON.stringify(r)]);
    loadAppend('decisions', snapshot.decisions,
      'INSERT INTO decisions (at, tool, question, picked, data) VALUES (?, ?, ?, ?, ?)',
      r => [r.at || ts, r.tool || '', r.question || '', r.picked || '', JSON.stringify(r)]);
    loadAppend('creation_history', snapshot.creation_history,
      'INSERT INTO creation_history (key, writer, post_id, ended_at, data) VALUES (?, ?, ?, ?, ?)',
      r => [r.key ?? null, r.writer ?? null, r.post ?? null, r.endedAt ?? null, JSON.stringify(r)]);
    loadAppend('preferences', snapshot.preferences,
      'INSERT INTO preferences (at, chosen_id, other_id, data) VALUES (?, ?, ?, ?)',
      r => [r.at || ts, r.id ?? null, r.other ?? null, JSON.stringify(r)]);
    loadAppend('swipe_file', snapshot.swipe_file,
      'INSERT INTO swipe_file (at, url, account, format, data) VALUES (?, ?, ?, ?, ?)',
      r => [r.at || ts, r.url || '', r.account || '', r.format || '', JSON.stringify(r)]);

    if (Array.isArray(snapshot.daily_snapshots)) {
      if (replace) db.exec('DELETE FROM daily_snapshots');
      const ins = db.prepare(
        'INSERT INTO daily_snapshots (kind, date, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(kind, date) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
      );
      for (const s of snapshot.daily_snapshots) {
        if (!s?.kind || !s?.date) continue;
        ins.run(s.kind, s.date, JSON.stringify(s.payload), ts);
        add('daily_snapshots');
      }
    }
    if (snapshot.photo_search_cache && typeof snapshot.photo_search_cache === 'object') {
      if (replace) db.exec('DELETE FROM photo_search_cache');
      const del = db.prepare('DELETE FROM photo_search_cache WHERE id = ?');
      const ins = db.prepare('INSERT INTO photo_search_cache (id, data) VALUES (?, ?)');
      for (const [id, item] of Object.entries(snapshot.photo_search_cache).slice(-PHOTO_CACHE_LIMIT)) {
        if (!item || typeof item !== 'object') continue;
        const entry = { id, ...item };
        del.run(entry.id);
        ins.run(entry.id, JSON.stringify(entry));
        add('photo_search_cache');
      }
    }
    if (Array.isArray(snapshot.comments)) {
      if (replace) db.exec('DELETE FROM comments');
      const ins = db.prepare(
        'INSERT OR IGNORE INTO comments (comment_id, post_id, username, text, timestamp, data) VALUES (?, ?, ?, ?, ?, ?)',
      );
      for (const r of snapshot.comments) {
        if (!r || typeof r !== 'object') continue;
        const res = ins.run(r.id ?? null, r.postId ?? null, r.username ?? null, r.text ?? null, r.timestamp ?? r.at ?? null, JSON.stringify(r));
        if (res.changes > 0) add('comments');
      }
    }
    if (Array.isArray(snapshot.vault_cache)) {
      if (replace) db.exec('DELETE FROM vault_cache');
      const ins = db.prepare(
        'INSERT INTO vault_cache (namespace, key, payload, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(namespace, key) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at',
      );
      for (const v of snapshot.vault_cache) {
        if (!v?.namespace || !v?.key) continue;
        ins.run(v.namespace, v.key, JSON.stringify(v.payload), ts);
        add('vault_cache');
      }
    }
    // Merge immutable evidence even when restoring an older display copy.
    for (const [table,columns] of [
      ['player_research',['profile_key','id','kind','subject','payload','added_at']],
      ['player_revisions',['profile_key','id','saved_at','fingerprint','metadata','parts','active']],
    ]) {
      if (!Array.isArray(snapshot[table])) continue;
      const insert = db.prepare(`INSERT INTO ${table} (${columns}) VALUES (${columns.map(()=>'?')}) ON CONFLICT(profile_key,id) DO NOTHING`);
      for (const row of snapshot[table]) add(table,insert.run(...columns.map(k=>row[k])).changes);
    }
    if (Array.isArray(snapshot.player_profiles)) {
      if (replace) db.exec('DELETE FROM player_profiles');
      const ins = db.prepare(
        `INSERT INTO player_profiles (
          profile_key, person_id, player_name, bref_id, state, schema_version,
          stats_fingerprint, news_fingerprint, profile_json, sections_status,
          last_game_date, last_news_date, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(profile_key) DO UPDATE SET
          person_id = excluded.person_id, player_name = excluded.player_name,
          bref_id = excluded.bref_id, state = excluded.state,
          schema_version = excluded.schema_version,
          stats_fingerprint = excluded.stats_fingerprint,
          news_fingerprint = excluded.news_fingerprint,
          profile_json = excluded.profile_json,
          sections_status = excluded.sections_status,
          last_game_date = excluded.last_game_date,
          last_news_date = excluded.last_news_date,
          updated_at = excluded.updated_at`,
      );
      for (const p of snapshot.player_profiles) {
        if (!p?.profileKey || !p?.playerName || !p?.profile) continue;
        ins.run(
          p.profileKey,
          Number.isSafeInteger(p.personId) ? p.personId : null,
          p.playerName,
          p.brefId || '',
          p.state || '',
          Number.isSafeInteger(p.schemaVersion) ? p.schemaVersion : 2,
          p.statsFingerprint || '',
          p.newsFingerprint || '',
          JSON.stringify(p.profile),
          JSON.stringify(p.sectionsStatus || {}),
          p.lastGameDate || '',
          p.lastNewsDate || '',
          p.createdAt || ts,
          p.updatedAt || ts,
        );
        const saved = parseSavedProfileRow(db.prepare('SELECT * FROM player_profiles WHERE profile_key=?').get(p.profileKey));
        archiveResearch(db,saved,{migration:true});
        add('player_profiles');
      }
    }
  });
  return { ok: true, counts };
}
