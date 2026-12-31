// Thorough coverage for the Full SQLite storage layer (lib/db.mjs), legacy migration,
// multi-process WAL concurrency, export/import, HTTP API routes, and hq.mjs CLI commands.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { db, draft, ig, reset, root, store } from './helper.mjs';

const run = promisify(execFile);
const code = path.dirname(import.meta.dirname);

test('SQLite WAL schema, KV transactions, savepoints, snapshots, photo cache cap, and retired pool defaults', async () => {
  const status = db.dbStatus();
  assert.equal(status.journalMode, 'wal');
  assert.ok(existsSync(db.dbFile()));
  for (const table of [
    'kv_store', 'daily_snapshots', 'history_custom', 'assets', 'photo_search_cache',
    'analytics_posts', 'analytics_account', 'analytics_reach', 'comments', 'decisions',
    'creation_history', 'preferences', 'swipe_file', 'vault_cache', 'player_profiles',
  ]) {
    assert.equal(typeof status.tables[table], 'number', `table ${table} exists`);
  }

  // Durable saved player profiles CRUD + export/import round-trip
  db.savePlayerProfile({
    profileKey: 'person:1630530',
    personId: 1630530,
    playerName: 'Trey Murphy III',
    brefId: 'murphtr02',
    state: 'ACTIVE',
    schemaVersion: 2,
    statsFingerprint: 'stats-fp-1',
    newsFingerprint: 'news-fp-1',
    sectionsStatus: { impact_craft: { status: 'ok' } },
    lastGameDate: '2026-12-28',
    lastNewsDate: '2026-12-29',
    profile: { found: true, name: 'Trey Murphy III', terminal: { state: 'ACTIVE' } },
  });
  assert.equal(db.getSavedPlayerProfile(1630530)?.playerName, 'Trey Murphy III');
  assert.equal(db.getSavedPlayerProfile('trey murphy iii')?.profileKey, 'person:1630530');
  assert.equal(db.listSavedPlayerProfiles().length, 1);
  const durableExport = db.exportDatabase();
  assert.equal(durableExport.player_profiles.length, 1);
  db.deleteSavedPlayerProfile('person:1630530');
  assert.equal(db.getSavedPlayerProfile(1630530), null);
  db.importDatabase(durableExport, { replace: true });
  assert.equal(db.getSavedPlayerProfile(1630530)?.brefId, 'murphtr02');
  db.deleteSavedPlayerProfile('person:1630530');

  // Default retired pool has 64 curated players without any file under data/
  const defaultPool = db.getRetiredPool();
  assert.equal(defaultPool.players.length, 64);
  assert.ok(defaultPool.players.includes('Allen Iverson'));

  // KV updateKv: normal mutation, skip-write on false, rollback on throw
  db.setKv('test_counter', { n: 1 });
  assert.deepEqual(db.getKv('test_counter'), { n: 1 });
  const skipped = db.updateKv('test_counter', { n: 0 }, cur => { cur.n = 999; return false; });
  assert.equal(skipped.n, 999);
  assert.deepEqual(db.getKv('test_counter'), { n: 1 }, 'returning false skips write');

  assert.throws(() => db.updateKv('test_counter', { n: 0 }, cur => {
    cur.n = 42;
    throw new Error('boom');
  }), /boom/);
  assert.deepEqual(db.getKv('test_counter'), { n: 1 }, 'throwing rolls back transaction');

  // Nested withTx uses SAVEPOINT so inner failure rolls back inner work while outer commits
  db.withTx(() => {
    db.setKv('outer_key', { ok: true });
    assert.throws(() => db.withTx(() => {
      db.setKv('inner_key', { ok: true });
      throw new Error('inner fail');
    }), /inner fail/);
  });
  assert.deepEqual(db.getKv('outer_key'), { ok: true });
  assert.equal(db.getKv('inner_key', null), null);

  // Snapshots ordering, recent slicing, upsert, and delete
  db.setSnapshot('games', '2026-12-20', { date: '2026-12-20', games: [{ id: 'g1' }] });
  db.setSnapshot('games', '2026-12-22', { date: '2026-12-22', games: [{ id: 'g3' }] });
  db.setSnapshot('games', '2026-12-21', { date: '2026-12-21', games: [{ id: 'g2' }] });
  assert.deepEqual(db.listSnapshotDates('games'), ['2026-12-20', '2026-12-21', '2026-12-22']);
  assert.equal(db.getLatestSnapshot('games').date, '2026-12-22');
  assert.deepEqual(db.getRecentSnapshots('games', 2).map(x => x.date), ['2026-12-22', '2026-12-21']);
  db.deleteSnapshot('games', '2026-12-21');
  assert.deepEqual(db.listSnapshotDates('games'), ['2026-12-20', '2026-12-22']);

  // Photo search cache caps at 1500 entries and preserves newest insertion order
  const batch = Array.from({ length: 1510 }, (_, i) => ({ id: `ph-${i}`, name: `Photo ${i}` }));
  db.savePhotoSearchResults(batch);
  const map = db.getPhotoSearchMap();
  assert.equal(Object.keys(map).length, 1500);
  assert.equal(db.getPhotoSearchItem('ph-0'), undefined, 'oldest 10 evicted');
  assert.equal(db.getPhotoSearchItem('ph-9'), undefined, '10th oldest evicted');
  assert.equal(db.getPhotoSearchItem('ph-10').name, 'Photo 10');
  assert.equal(db.getPhotoSearchItem('ph-1509').name, 'Photo 1509');

  // Re-inserting an older ID moves it to the newest slot so it survives subsequent eviction
  db.savePhotoSearchResults([{ id: 'ph-10', name: 'Photo 10 refreshed' }]);
  db.savePhotoSearchResults([{ id: 'ph-1510', name: 'Photo 1510' }]);
  assert.equal(db.getPhotoSearchItem('ph-11'), undefined);
  assert.equal(db.getPhotoSearchItem('ph-10').name, 'Photo 10 refreshed');
});

test('assets, Instagram sync, comment deduplication/deletion, history custom events, and comment miner use SQLite exclusively', async () => {
  await reset();
  const { listAssets, describeAsset } = await import('../lib/assets.mjs');
  const { sync } = await import('../lib/instagram.mjs');
  const { onThisDay } = await import('../lib/history.mjs');
  const { cachedMinedComments, mineComments } = await import('../lib/comment-miner.mjs');

  // Assets scan + describe persists in SQLite without creating data/assets.json
  writeFileSync(path.join(root, 'photos', 'sqlite-test.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  const scanned = await listAssets();
  assert.ok(scanned.some(a => a.file === 'photos/sqlite-test.jpg'));
  const updated = await describeAsset('photos/sqlite-test.jpg', { title: 'Test Dunk', rights: 'free', credit: 'Public' });
  assert.equal(updated.title, 'Test Dunk');
  assert.equal(db.getAsset('photos/sqlite-test.jpg').rights, 'free');
  assert.equal(existsSync(path.join(root, 'data', 'assets.json')), false);

  // Custom history events merge with NBA history archive from SQLite
  db.setKv('history_nba', { days: { '12-22': [{ year: 1990, text: 'A memorable December 22 game happened in 1990.' }] } });
  db.setHistoryCustom('12-22', {
    date: '12-22',
    events: [{ year: 1949, title: 'Tony Lavelli accordion halftime', detail: 'Boston beat Minneapolis 87-69.', source: 'https://nba.com', used: true }],
  });
  const otd = await onThisDay('12-22');
  assert.equal(otd.events.length, 2);
  assert.equal(otd.events[0].year, 1949);
  assert.equal(otd.events[0].used, true);

  // Instagram sync stores account, posts, sync state & deduplicated comments in SQLite
  const p1 = await draft({ title: 'Synced Draft' });
  ig.media.push({
    id: 'media_sync_1',
    caption: p1.caption,
    media_type: 'CAROUSEL_ALBUM',
    permalink: 'https://www.instagram.com/p/sync1/',
    timestamp: new Date().toISOString(),
  });
  await sync();
  await sync();
  assert.ok(db.getAnalyticsAccount().length >= 2);
  assert.equal(db.getKv('analytics_sync').username, 'test.page');
  assert.equal(existsSync(path.join(root, 'data', 'analytics', 'sync.json')), false);
  assert.equal(existsSync(path.join(root, 'data', 'analytics', 'account.jsonl')), false);

  // Comments deduplicate by comment_id and support permanent deletion
  assert.equal(db.insertComment({ id: 'c-1', postId: p1.id, username: 'hoopfan', text: 'Did T-Mac really score 62 against Washington?' }), true);
  assert.equal(db.insertComment({ id: 'c-1', postId: p1.id, username: 'hoopfan', text: 'Duplicate ignored' }), false);
  assert.equal(db.insertComment({ id: 'c-2', postId: p1.id, username: 'fan2', text: 'Delete me on request please' }), true);
  assert.equal(db.getComments().length, 2);
  assert.equal(db.deleteComment('c-2'), true);
  assert.equal(db.getComments().length, 1);

  // Comment Miner reads SQLite comments and persists cache to vault_cache (no comment-mined.json)
  const mined = await mineComments({
    jevAsk: async (_state, qs) => ({
      model: 'jev-1.16',
      cost: 0.001,
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
        if (q.type === 'noul') return [k, { type: 'noul', noul: 0.92 }];
        const first = Object.keys(q.criteria)[0];
        const pick = Object.hasOwn(q.criteria, 'sequel_idea') ? 'sequel_idea' : first;
        return [k, { type: 'choice', choice: pick, probabilities: Object.fromEntries(Object.keys(q.criteria).map(c => [c, c === pick ? 0.92 : 0.02])) }];
      })),
    }),
  });
  assert.equal(mined.screened, 1);
  assert.equal(mined.leads.length, 1);
  assert.equal((await cachedMinedComments()).leads.length, 1);
  assert.equal(existsSync(path.join(root, 'data', 'engagement', 'comment-mined.json')), false);
});

test('multi-process WAL concurrency keeps all concurrent SQLite writes intact without busy failures', async () => {
  db.setKv('mp_counter', { n: 0 });
  const workerScript = `
    import * as db from ${JSON.stringify(path.join(code, 'lib', 'db.mjs'))};
    const who = process.argv[1];
    for (let i = 0; i < 20; i++) {
      db.updateKv('mp_counter', { n: 0 }, cur => { cur.n += 1; });
      db.appendDecision({ at: new Date().toISOString(), tool: who, question: 'q' + i, picked: 'a' });
    }
    db.closeDb();
  `;
  await Promise.all([
    run(process.execPath, ['--input-type=module', '-e', workerScript, 'w1'], { env: process.env }),
    run(process.execPath, ['--input-type=module', '-e', workerScript, 'w2'], { env: process.env }),
    run(process.execPath, ['--input-type=module', '-e', workerScript, 'w3'], { env: process.env }),
    (async () => {
      for (let i = 0; i < 20; i++) {
        db.updateKv('mp_counter', { n: 0 }, cur => { cur.n += 1; });
        db.appendDecision({ at: new Date().toISOString(), tool: 'main', question: 'q' + i, picked: 'a' });
      }
    })(),
  ]);
  assert.equal(db.getKv('mp_counter').n, 80);
  const ours = db.getDecisions().filter(d => ['w1', 'w2', 'w3', 'main'].includes(d.tool));
  assert.equal(ours.length, 80);
});

test('automatic and explicit legacy migration imports every data/ file type, skips corrupt lines, and stays idempotent', async () => {
  const isoRoot = mkdtempSync(path.join(tmpdir(), 'hq-migrate-'));
  try {
    for (const d of [
      'data/analytics', 'data/engagement', 'data/games', 'data/history',
      'data/league', 'data/news', 'data/trends', 'data/daily',
      'data/research', 'data/vault-cache/profiles', 'posts', 'ideas', 'photos', 'footage/clips',
    ]) mkdirSync(path.join(isoRoot, d), { recursive: true });

    writeFileSync(path.join(isoRoot, 'config.json'), JSON.stringify({ handle: 'test', timezone: 'America/New_York', dailyMix: { meme: 1 }, postTimes: ['12:00'] }));
    writeFileSync(path.join(isoRoot, 'data/queue.json'), JSON.stringify({ paused: false, every: 3, next: '2026-12-24T12:00:00.000Z', order: ['p1', 'p2'] }));
    writeFileSync(path.join(isoRoot, 'data/creation-settings.json'), JSON.stringify({ dailyWriter: 'codex', jevRequests: 50, jevDollars: 0.5 }));
    writeFileSync(path.join(isoRoot, 'data/analytics/sync.json'), JSON.stringify({ lastSync: '2026-12-23T12:00:00Z', username: 'buckets' }));
    writeFileSync(path.join(isoRoot, 'data/league/rosters.json'), JSON.stringify({ at: '2026-12-23', players: [{ name: 'LeBron James', team: 'Lakers', jersey: '23' }] }));
    writeFileSync(path.join(isoRoot, 'data/history/nba.json'), JSON.stringify({ fetchedAt: '2026-12-22', days: { '03-10': [{ year: 2004, text: 'T-Mac 62' }] } }));
    writeFileSync(path.join(isoRoot, 'data/history/retired-pool.json'), JSON.stringify({ players: ['Tracy McGrady', 'Gary Payton'] }));
    writeFileSync(path.join(isoRoot, 'data/history/12-22.json'), JSON.stringify({ date: '12-22', events: [{ year: 1949, title: 'Lavelli' }] }));
    writeFileSync(path.join(isoRoot, 'data/generation.json'), JSON.stringify({ waiting: [], recent: [{ key: 'k1' }], paused: true }));
    writeFileSync(path.join(isoRoot, 'data/writing.json'), JSON.stringify({ key: 'k1', running: false }));
    writeFileSync(path.join(isoRoot, 'data/assets.json'), JSON.stringify({
      'photos/a.jpg': { file: 'photos/a.jpg', kind: 'photo', title: 'Photo A', rights: 'free', addedAt: '2026-12-22T00:00:00Z' },
    }));
    writeFileSync(path.join(isoRoot, 'data/photo-search.json'), JSON.stringify({
      id1: { name: 'Kobe', image: 'https://example.org/kobe.jpg' },
    }));
    writeFileSync(path.join(isoRoot, 'data/news/2026-12-22.json'), JSON.stringify({ date: '2026-12-22', items: [{ title: 'Trade news', url: 'https://example.org/1' }] }));
    writeFileSync(path.join(isoRoot, 'data/games/2026-12-21.json'), JSON.stringify({ date: '2026-12-21', games: [{ id: '1' }], fuel: [] }));
    writeFileSync(path.join(isoRoot, 'data/league/2026-12-22.json'), JSON.stringify({ date: '2026-12-22', injuries: [{ player: 'A' }], moves: [] }));
    writeFileSync(path.join(isoRoot, 'data/trends/2026-12-22.json'), JSON.stringify({ date: '2026-12-22', topics: [{ name: 'Lakers', stories: 5 }] }));
    writeFileSync(path.join(isoRoot, 'data/daily/2026-12-22.json'), JSON.stringify({ date: '2026-12-22', startedAt: '2026-12-22T10:00:00Z' }));
    writeFileSync(path.join(isoRoot, 'data/analytics/posts.jsonl'), '{"at":"2026-12-22","postId":"p1","views":100}\n{"broken\n{"at":"2026-12-23","postId":"p2","views":200}\n');
    writeFileSync(path.join(isoRoot, 'data/analytics/account.jsonl'), '{"at":"2026-12-22","followers":50}\n');
    writeFileSync(path.join(isoRoot, 'data/analytics/reach.jsonl'), '{"at":"2026-12-22","days":7,"reach":400}\n');
    writeFileSync(path.join(isoRoot, 'data/engagement/comments.jsonl'), '{"id":"c1","text":"Nice post"}\n{"id":"c1","text":"Dup"}\n{"id":"c2","text":"Second"}\n');
    writeFileSync(path.join(isoRoot, 'data/engagement/comment-mined.json'), JSON.stringify({ screened: 2, leads: [] }));
    writeFileSync(path.join(isoRoot, 'data/decisions.jsonl'), '{"at":"2026-12-22","tool":"jev","question":"Q","picked":"A"}\n');
    writeFileSync(path.join(isoRoot, 'data/creation-history.jsonl'), '{"key":"k1","writer":"codex","endedAt":"2026-12-22"}\n');
    writeFileSync(path.join(isoRoot, 'data/preferences.jsonl'), '{"at":"2026-12-22","id":"a","other":"b"}\n');
    writeFileSync(path.join(isoRoot, 'data/research/swipe.jsonl'), '{"at":"2026-12-22","url":"https://example.org/s","why":"great"}\n');
    writeFileSync(path.join(isoRoot, 'data/vault-cache/ideas-2026-12-23.json'), JSON.stringify({ day: '2026-12-23', pitches: [{ id: 'i1' }] }));
    writeFileSync(path.join(isoRoot, 'data/vault-cache/pitches-12-23.json'), JSON.stringify({ day: '12-23', pitches: [{ id: 'v1' }] }));
    writeFileSync(path.join(isoRoot, 'data/vault-cache/profiles/tracy-mcgrady.json'), JSON.stringify({ name: 'Tracy McGrady' }));

    // Run in isolated child process so HQ_ROOT binds to isoRoot
    const checkScript = `
      import assert from 'node:assert/strict';
      import * as db from ${JSON.stringify(path.join(code, 'lib', 'db.mjs'))};
      // First read triggers automatic one-time migration
      assert.equal(db.getKv('queue').every, 3);
      assert.equal(db.getKv('creation_settings').dailyWriter, 'codex');
      assert.equal(db.getKv('analytics_sync').username, 'buckets');
      assert.equal(db.getKv('league_rosters').players[0].name, 'LeBron James');
      assert.equal(db.getKv('history_nba').days['03-10'][0].year, 2004);
      assert.deepEqual(db.getRetiredPool().players, ['Tracy McGrady', 'Gary Payton']);
      assert.equal(db.getHistoryCustom('12-22').events[0].title, 'Lavelli');
      assert.equal(db.getKv('generation_queue').paused, true);
      assert.equal(db.getKv('writing_progress').key, 'k1');
      assert.equal(db.getAsset('photos/a.jpg').title, 'Photo A');
      assert.equal(db.getPhotoSearchItem('id1').name, 'Kobe');
      assert.equal(db.getSnapshot('news', '2026-12-22').items[0].title, 'Trade news');
      assert.equal(db.getSnapshot('games', '2026-12-21').games.length, 1);
      assert.equal(db.getSnapshot('league', '2026-12-22').injuries[0].player, 'A');
      assert.equal(db.getSnapshot('trends', '2026-12-22').topics[0].name, 'Lakers');
      assert.equal(db.getSnapshot('daily', '2026-12-22').date, '2026-12-22');
      assert.equal(db.getAnalyticsPosts().length, 2, 'skipped 1 broken jsonl line and kept 2 valid');
      assert.equal(db.getAnalyticsAccount().length, 1);
      assert.equal(db.getAnalyticsReach().length, 1);
      assert.equal(db.getComments().length, 2, 'deduplicated duplicate comment_id');
      assert.equal(db.getDecisions().length, 1);
      assert.equal(db.getCreationHistory().length, 1);
      assert.equal(db.getPreferences().length, 1);
      assert.equal(db.getSwipeFile().length, 1);
      assert.equal(db.getVaultCache('comment_mined', 'latest').screened, 2);
      assert.equal(db.getVaultCache('ideas', '2026-12-23').pitches[0].id, 'i1');
      assert.equal(db.getVaultCache('pitches', '12-23').pitches[0].id, 'v1');
      assert.equal(db.getVaultCache('profile', 'tracy-mcgrady').name, 'Tracy McGrady');

      // Re-running migrateLegacyData without force is strictly idempotent
      const second = db.migrateLegacyData({ force: false });
      assert.deepEqual(second.imported, {});
      assert.equal(db.getAnalyticsPosts().length, 2);
      assert.equal(db.getDecisions().length, 1);

      // Export durable vs full backup, then re-import with replace into a fresh DB
      const durable = db.exportDatabase({ includeAll: false });
      assert.equal(durable.daily_snapshots, undefined);
      assert.equal(durable.comments, undefined);
      assert.equal(durable.kv.queue.every, 3);
      assert.equal(durable.analytics_posts.length, 2);

      const full = db.exportDatabase({ includeAll: true });
      assert.equal(full.daily_snapshots.length, 5);
      assert.equal(full.comments.length, 2);
      assert.equal(full.vault_cache.length, 4);

      assert.throws(() => db.importDatabase({ version: 99 }), /Unsupported/);
      db.importDatabase(full, { replace: true });
      assert.equal(db.getAnalyticsPosts().length, 2);
      assert.equal(db.getComments().length, 2);
      assert.equal(db.getSnapshot('news', '2026-12-22').items[0].title, 'Trade news');

      // Cleanup refuses to delete files when errors occurred (corrupt jsonl line above),
      // and deletes cleanly when all files parse without errors.
      const withErrs = db.migrateLegacyData({ force: true, cleanup: true });
      assert.ok(withErrs.errors.length > 0);
      assert.equal(withErrs.cleaned, 0);
      db.closeDb();
    `;
    await run(process.execPath, ['--input-type=module', '-e', checkScript], {
      env: { ...process.env, HQ_ROOT: isoRoot },
    });
    // Automatic migration and errored cleanup are non-destructive
    assert.equal(existsSync(path.join(isoRoot, 'data/queue.json')), true);

    // Fix the corrupt line and verify --cleanup deletes cleanly migrated files
    writeFileSync(path.join(isoRoot, 'data/analytics/posts.jsonl'), '{"at":"2026-12-22","postId":"p1","views":100}\n');
    const cleanScript = `
      import assert from 'node:assert/strict';
      import * as db from ${JSON.stringify(path.join(code, 'lib', 'db.mjs'))};
      const res = db.migrateLegacyData({ force: true, cleanup: true });
      assert.deepEqual(res.errors, []);
      assert.ok(res.cleaned >= 20);
      db.closeDb();
    `;
    await run(process.execPath, ['--input-type=module', '-e', cleanScript], {
      env: { ...process.env, HQ_ROOT: isoRoot },
    });
    assert.equal(existsSync(path.join(isoRoot, 'data/queue.json')), false);
    assert.equal(existsSync(path.join(isoRoot, 'data/hq.sqlite')), true);
  } finally {
    rmSync(isoRoot, { recursive: true, force: true });
  }
});

test('HTTP server routes and hq.mjs CLI commands (db, brief, draw, topics) work end-to-end against SQLite', async t => {
  const isoRoot = mkdtempSync(path.join(tmpdir(), 'hq-e2e-'));
  t.after(() => rmSync(isoRoot, { recursive: true, force: true }));
  for (const d of ['posts', 'ideas', 'photos', 'footage/clips', 'research', 'data']) mkdirSync(path.join(isoRoot, d), { recursive: true });
  for (const x of ['server.mjs', 'lib', 'studio', 'dashboard']) symlinkSync(path.join(code, x), path.join(isoRoot, x));
  writeFileSync(path.join(isoRoot, 'config.json'), JSON.stringify({
    handle: 'test.page', timezone: 'America/New_York', metaAppLive: true, slidesUrl: 'http://127.0.0.1:1',
    dailyMix: { meme: 1, news: 1 }, postTimes: ['11:30', '15:30'],
  }));
  const env = { ...process.env, HQ_ROOT: isoRoot, PORT: '0' };
  delete env.IG_TOKEN;

  // Start server
  const srv = spawn(process.execPath, [path.join(code, 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(async () => { srv.kill(); await once(srv, 'exit'); });
  const base = 'http://127.0.0.1:' + String((await once(srv.stdout, 'data'))[0]).match(/localhost:(\d+)/)[1];
  const postJson = (p, body) => fetch(base + p, {
    method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body),
  });

  // POST /api/stats (account), /api/swipe, /api/creation-settings -> all persisted in SQLite
  assert.equal((await postJson('/api/stats', { followers: 1234 })).status, 200);
  assert.equal((await postJson('/api/swipe', { url: 'https://example.org/reel', account: 'hoops', why: 'Sharp hook', format: 'reel' })).status, 200);
  assert.equal((await postJson('/api/creation-settings', { dailyWriter: 'codex', jevRequests: 30, jevDollars: 0.4 })).status, 200);

  const st = await (await fetch(base + '/api/state')).json();
  assert.equal(st.account.length, 1);
  assert.equal(st.account[0].followers, 1234);
  assert.equal(st.swipe.length, 1);
  assert.equal(st.swipe[0].why, 'Sharp hook');
  assert.deepEqual(st.damaged, []);

  // CLI: hq.mjs db status, export, import, draw, brief, topics
  const hq = (...args) => run(process.execPath, [path.join(code, 'hq.mjs'), ...args], { env });
  const statusOut = JSON.parse((await hq('db', 'status')).stdout);
  assert.equal(statusOut.journalMode, 'wal');
  assert.equal(statusOut.tables.analytics_account, 1);
  assert.equal(statusOut.tables.swipe_file, 1);

  const drawOut = JSON.parse((await hq('draw')).stdout);
  assert.equal(drawOut.length, 6);

  const briefOut = JSON.parse((await hq('brief')).stdout);
  assert.equal(briefOut.dailyWriter, 'codex');

  // Seed a news snapshot, update its topic via `hq.mjs topics`, verify persisted in SQLite
  const seedNews = `
    import * as db from ${JSON.stringify(path.join(code, 'lib', 'db.mjs'))};
    db.setSnapshot('news', '2026-12-23', { date: '2026-12-23', items: [{ title: 'Big deal', url: 'https://example.org/deal', topic: 'other', topicBy: 'rule' }] });
    db.closeDb();
  `;
  await run(process.execPath, ['--input-type=module', '-e', seedNews], { env });
  const topicsFile = path.join(isoRoot, 'topics.json');
  writeFileSync(topicsFile, JSON.stringify({ 'https://example.org/deal': 'trades' }));
  const topicsRes = (await hq('topics', topicsFile)).stdout.trim();
  assert.equal(topicsRes, '1 stories sorted');

  // Export backup to file and re-import cleanly
  const backupFile = path.join(isoRoot, 'backup.json');
  await hq('db', 'export', '--all', backupFile);
  assert.ok(existsSync(backupFile));
  const importRes = JSON.parse((await hq('db', 'import', '--replace', backupFile)).stdout);
  assert.equal(importRes.ok, true);
  assert.equal(importRes.counts.analytics_account, 1);
  assert.equal(importRes.counts.daily_snapshots, 1);

  // Confirm no legacy flat files were created under data/
  assert.equal(existsSync(path.join(isoRoot, 'data', 'queue.json')), false);
  assert.equal(existsSync(path.join(isoRoot, 'data', 'analytics', 'account.jsonl')), false);
  assert.equal(existsSync(path.join(isoRoot, 'data', 'research', 'swipe.jsonl')), false);
});

test('upgraded Git checkout automatically recovers deleted tracked data/ files from pre-deletion commit while preserving disk files', async () => {
  const repo = mkdtempSync(path.join(tmpdir(), 'hq-git-upgrade-'));
  const git = (...args) => run('git', ['-C', repo, ...args], {
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'Test', GIT_AUTHOR_EMAIL: 'test@example.com',
      GIT_COMMITTER_NAME: 'Test', GIT_COMMITTER_EMAIL: 'test@example.com',
    },
  });
  try {
    await git('init', '-b', 'main');
    for (const d of ['data/analytics', 'data/engagement', 'data/history', 'photos']) {
      mkdirSync(path.join(repo, d), { recursive: true });
    }
    writeFileSync(path.join(repo, 'config.json'), JSON.stringify({ handle: 'test', timezone: 'America/New_York' }));
    writeFileSync(path.join(repo, 'photos/boris.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
    writeFileSync(path.join(repo, 'data/assets.json'), JSON.stringify({
      'photos/boris.jpg': {
        file: 'photos/boris.jpg', kind: 'photo', title: 'Boris Diaw 2007',
        rights: 'free', licence: 'CC BY-SA 2.0', credit: 'Keith Allison, CC BY-SA 2.0',
        source: 'https://commons.wikimedia.org/wiki/File:Boris.jpg', addedAt: '2026-12-22T00:00:00Z',
      },
    }));
    writeFileSync(path.join(repo, 'data/queue.json'), JSON.stringify({ paused: false, every: 4, next: null, order: ['p-old'] }));
    writeFileSync(path.join(repo, 'data/creation-settings.json'), JSON.stringify({ dailyWriter: 'codex', jevRequests: 40, jevDollars: 0.5 }));
    writeFileSync(path.join(repo, 'data/analytics/posts.jsonl'), '{"at":"2026-12-22","postId":"p1","views":900}\n');
    writeFileSync(path.join(repo, 'data/decisions.jsonl'), '{"at":"2026-12-22","tool":"jev","question":"Q","picked":"A"}\n');
    await git('add', '-A');
    await git('commit', '-m', 'Pre-migration state');

    // Commit 2 mirrors pulling this PR: tracked data/* files are removed and data/ is gitignored
    await git('rm', '-r', 'data/');
    writeFileSync(path.join(repo, '.gitignore'), 'data/\n');
    await git('add', '.gitignore');
    await git('commit', '-m', 'Migrate data/ to SQLite');

    // Simulate surviving gitignored comments and a locally preserved queue.json on disk
    mkdirSync(path.join(repo, 'data/engagement'), { recursive: true });
    writeFileSync(path.join(repo, 'data/engagement/comments.jsonl'), '{"id":"c-local","text":"Great carousel!"}\n');
    writeFileSync(path.join(repo, 'data/queue.json'), JSON.stringify({ paused: true, every: 6, next: null, order: ['p-local'] }));

    // Opening SQLite for the first time automatically recovers deleted tracked files from Git
    // while giving surviving on-disk files precedence!
    const verifyScript = `
      import assert from 'node:assert/strict';
      import * as db from ${JSON.stringify(path.join(code, 'lib', 'db.mjs'))};
      import { listAssets } from ${JSON.stringify(path.join(code, 'lib', 'assets.mjs'))};
      const assets = await listAssets();
      const boris = assets.find(a => a.file === 'photos/boris.jpg');
      assert.ok(boris, 'recovered asset entry');
      assert.equal(boris.rights, 'free', 'preserved rights instead of overwriting with unknown');
      assert.equal(boris.credit, 'Keith Allison, CC BY-SA 2.0', 'preserved credit');
      assert.equal(boris.licence, 'CC BY-SA 2.0', 'preserved licence');
      assert.equal(db.getKv('creation_settings').dailyWriter, 'codex');
      assert.equal(db.getAnalyticsPosts().length, 1);
      assert.equal(db.getAnalyticsPosts()[0].views, 900);
      assert.equal(db.getDecisions().length, 1);
      // Surviving on-disk files take precedence over older Git commit
      assert.equal(db.getKv('queue').every, 6);
      assert.deepEqual(db.getKv('queue').order, ['p-local']);
      assert.equal(db.getComments().length, 1);
      assert.equal(db.getComments()[0].id, 'c-local');
      db.closeDb();
    `;
    await run(process.execPath, ['--input-type=module', '-e', verifyScript], {
      env: { ...process.env, HQ_ROOT: repo },
    });
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test('importDatabase with replace:true clears absent KV keys in full backups and only durable KV keys in partial backups', async () => {
  const isoRoot = mkdtempSync(path.join(tmpdir(), 'hq-replace-kv-'));
  try {
    mkdirSync(path.join(isoRoot, 'data'), { recursive: true });
    const script = `
      import assert from 'node:assert/strict';
      import * as db from ${JSON.stringify(path.join(code, 'lib', 'db.mjs'))};
      // Take backups of an empty database
      const emptyFull = db.exportDatabase({ includeAll: true });
      const emptyDurable = db.exportDatabase({ includeAll: false });

      // Populate both durable and local-runtime KV entries
      db.setKv('creation_settings', { dailyWriter: 'codex', jevRequests: 50, jevDollars: 0.5 });
      db.setKv('generation_queue', { waiting: [{ key: 'k1' }], recent: [], paused: false });

      // Partial durable restore with replace:true clears durable keys (creation_settings)
      // while preserving non-durable local runtime keys (generation_queue)
      db.importDatabase(emptyDurable, { replace: true });
      assert.equal(db.getKv('creation_settings', null), null);
      assert.equal(db.getKv('generation_queue').waiting.length, 1);

      // Re-add durable key, then restore empty full backup with replace:true -> clears ALL KV keys
      db.setKv('creation_settings', { dailyWriter: 'claude', jevRequests: 24, jevDollars: 0.25 });
      db.importDatabase(emptyFull, { replace: true });
      assert.equal(db.getKv('creation_settings', null), null);
      assert.equal(db.getKv('generation_queue', null), null);
      db.closeDb();
    `;
    await run(process.execPath, ['--input-type=module', '-e', script], {
      env: { ...process.env, HQ_ROOT: isoRoot },
    });
  } finally {
    rmSync(isoRoot, { recursive: true, force: true });
  }
});

test('migrateLegacyData cleanup preserves skipped files with unimported data and deletes only verified/imported files', async () => {
  const isoRoot = mkdtempSync(path.join(tmpdir(), 'hq-cleanup-guard-'));
  const extraDir = path.join(isoRoot, 'other-backup');
  try {
    mkdirSync(path.join(isoRoot, 'data'), { recursive: true });
    mkdirSync(path.join(extraDir, 'analytics'), { recursive: true });
    mkdirSync(path.join(extraDir, 'news'), { recursive: true });

    // Seed DB first, then attempt cleanup migration from extraDir with a mix of conflicting/unimported
    // files vs already-identical files (force: false).
    const setupScript = `
      import * as db from ${JSON.stringify(path.join(code, 'lib', 'db.mjs'))};
      db.appendAnalyticsPost({ at: '2026-12-22', postId: 'p1', views: 100 });
      db.setKv('queue', { paused: false, every: 2, next: null, order: ['p1'] });
      db.setSnapshot('news', '2026-12-22', { date: '2026-12-22', items: [{ title: 'Same' }] });
      db.closeDb();
    `;
    await run(process.execPath, ['--input-type=module', '-e', setupScript], {
      env: { ...process.env, HQ_ROOT: isoRoot },
    });

    // Different unimported analytics post & different queue -> MUST NOT be deleted
    writeFileSync(path.join(extraDir, 'analytics', 'posts.jsonl'), '{"at":"2026-12-23","postId":"p2","views":500}\n');
    writeFileSync(path.join(extraDir, 'queue.json'), JSON.stringify({ paused: true, every: 6, next: null, order: ['p2'] }));
    // Identical snapshot already in DB -> safe to clean up
    writeFileSync(path.join(extraDir, 'news', '2026-12-22.json'), JSON.stringify({ date: '2026-12-22', items: [{ title: 'Same' }] }));

    const runScript = `
      import assert from 'node:assert/strict';
      import * as db from ${JSON.stringify(path.join(code, 'lib', 'db.mjs'))};
      const res = db.migrateLegacyData({ fromDir: ${JSON.stringify(extraDir)}, force: false, cleanup: true });
      assert.deepEqual(res.imported, {});
      assert.deepEqual(res.errors, []);
      assert.equal(res.cleaned, 1, 'only the already-identical snapshot is cleaned');
      db.closeDb();
    `;
    await run(process.execPath, ['--input-type=module', '-e', runScript], {
      env: { ...process.env, HQ_ROOT: isoRoot },
    });

    assert.equal(existsSync(path.join(extraDir, 'analytics', 'posts.jsonl')), true, 'unimported analytics file preserved');
    assert.equal(existsSync(path.join(extraDir, 'queue.json')), true, 'differing queue.json preserved');
    assert.equal(existsSync(path.join(extraDir, 'news', '2026-12-22.json')), false, 'identical snapshot file cleaned');
  } finally {
    rmSync(isoRoot, { recursive: true, force: true });
  }
});
