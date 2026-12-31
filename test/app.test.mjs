// What the Mac app counts on: how the dashboard starts, what it answers and that it stops with the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { root } from './helper.mjs';

const code = path.dirname(import.meta.dirname); for (const x of ['server.mjs', 'lib', 'studio', 'dashboard']) symlinkSync(path.join(code, x), path.join(root, x));
const file = path.join(code, 'server.mjs'), port = 20000 + process.pid % 20000, base = `http://localhost:${port}`, env = { ...process.env, PORT: port };
async function start() {
  const p = spawn('node', [file, '--app'], { env, stdio: ['pipe', 'ignore', 'inherit'] });
  for (let n = 0; n < 100; n++) { const r = await fetch(`${base}/api/app`).catch(() => null); if (r) return { p, r }; await new Promise(ok => setTimeout(ok, 50)); }
  p.kill(); throw new Error('The dashboard did not start');
}

test('it answers the app, and stops when the app is gone', async t => {
  const { p, r } = await start();
  t.after(async () => { if (p.exitCode === null) { p.stdin.end(); await once(p, 'exit'); } });
  const d = await r.json();
  assert.deepEqual(Object.keys(d).sort(), ['busy', 'drafts', 'every', 'line', 'outdated', 'page', 'paused', 'problems', 'sending', 'timezone', 'writing']);
  assert.equal(d.busy, false);
  assert.equal(d.outdated, false); assert.equal(typeof d.page, 'number'); assert.deepEqual(d.line, []);
  p.stdin.end(); assert.deepEqual(await once(p, 'exit'), [0, null]);
});

test('another copy can ask it to stop, a web page cannot', async () => {
  const { p } = await start(), stop = origin => fetch(`${base}/api/stop`, { method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: '{}' });
  assert.equal((await stop('https://example.com')).ok, false); assert.equal(p.exitCode, null);
  assert.equal((await stop(base)).ok, true); assert.deepEqual(await once(p, 'exit'), [0, null]);
});

test('--check starts nothing and says whether the code works', () => {
  assert.equal(spawnSync('node', [file, '--check'], { env, timeout: 10000 }).status, 0);
});

test('Studio keeps edits, rejects stale actions and restores shelved posts only as drafts', async t => {
  const { draft, render, store } = await import('./helper.mjs');
  const { p } = await start();
  t.after(async () => { p.stdin.end(); await once(p, 'exit'); });
  const call = (route, body) => fetch(base + '/api/' + route, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const move = (post, shelf, edits) => call('shelf', { id: post.id, revision: render.shaOf(JSON.stringify(post)), shelf, ...edits });
  const x = await draft({ status: 'approved', approved: { version: 'original' }, publishAt: '2099-01-01T18:00:00Z' });
  const slides = [{ ...x.slides[0], headline: 'Unfinished' }, x.slides[1]];
  assert.equal((await move(x, 'later', { caption: 'Keep it', slides, hashtags: ['#keep'] })).status, 200);
  const saved = await store.readPost(x.id);
  assert.equal(saved.shelf, 'later');
  assert.equal(saved.caption, 'Keep it');
  assert.deepEqual(saved.slides, slides);
  assert.deepEqual(saved.hashtags, ['keep']);
  assert.equal(saved.approved, undefined);
  assert.equal(saved.publishAt, undefined);
  assert.equal((await move(x, 'trash')).status, 409);
  assert.equal((await move(saved, 'trash')).status, 200);
  const deleted = await store.readPost(x.id);
  assert.equal(deleted.status, 'skipped');
  assert.equal(deleted.shelf, 'trash');
  assert.equal((await call('post', { id: x.id, status: 'draft' })).status, 409);
  assert.equal((await move(deleted, 'restore')).status, 200);
  const back = await store.readPost(x.id);
  assert.equal(back.status, 'draft');
  assert.equal(back.shelf, undefined);
  assert.deepEqual(back.slides, slides);
  for (const patch of [{ status: 'posted' }, { attempt: { by: 'dashboard' } }]) {
    const protectedPost = await draft(patch);
    assert.equal((await move(protectedPost, 'trash')).status, 409);
    assert.deepEqual(await store.readPost(protectedPost.id), protectedPost);
  }
});

test('a shelved draft cannot be queued from an old window or matched to a new Instagram post', async () => {
  const { draft, render, store } = await import('./helper.mjs');
  const { enqueue } = await import('../lib/queue.mjs');
  const { matchPosted } = await import('../lib/instagram.mjs');
  const post = await draft({ status: 'skipped', shelf: 'trash', caption: 'Deleted testing phrase unique to these four quarters' });
  await assert.rejects(enqueue({ id: post.id, version: render.versionOf(post) }), /Restore/);
  const match = await matchPosted([{ id: 'fake', timestamp: new Date().toISOString(), caption: post.caption }]);
  assert.deepEqual(match, []);
  assert.deepEqual(await store.readPost(post.id), post);
});

test('POST /api/idea shelves open ideas and rejects edits or shelving on used ideas', async t => {
  const { draft, store } = await import('./helper.mjs');
  const { p } = await start();
  t.after(async () => { p.stdin.end(); await once(p, 'exit'); });
  const call = (route, body) => fetch(base + '/api/' + route, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  const open = await store.addIdea({ title: 'Move me to shelved', body: 'Open details' });
  await store.updateIdea(open.id, { starred: 'yes' });
  const resShelve = await call('idea', { id: open.id, status: 'shelved', starred: '' });
  assert.equal(resShelve.status, 200);
  const afterShelve = (await store.listIdeas()).find(i => i.id === open.id);
  assert.equal(afterShelve.status, 'shelved');
  assert.equal(afterShelve.starred, undefined);

  const used = await store.addIdea({ title: 'Already used idea', body: 'Used details' });
  const post = await draft({ title: 'Linked post', idea: used.id });
  await store.updateIdea(used.id, { status: 'used', post: post.id });
  assert.equal((await call('idea', { id: used.id, status: 'shelved' })).status, 409);
  assert.equal((await call('idea', { id: used.id, title: 'Changed title' })).status, 409);
  const afterAttempt = (await store.listIdeas()).find(i => i.id === used.id);
  assert.equal(afterAttempt.status, 'used');
  assert.equal(afterAttempt.title, 'Already used idea');
  assert.equal(afterAttempt.post, post.id);
});

test('POST /api/idea/delete and /api/ideas/delete-shelved only delete shelved ideas', async t => {
  const { store } = await import('./helper.mjs');
  const { p } = await start();
  t.after(async () => { p.stdin.end(); await once(p, 'exit'); });
  const call = (route, body) => fetch(base + '/api/' + route, { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });

  const open = await store.addIdea({ title: 'Open stays' });
  const used = await store.addIdea({ title: 'Used stays' });
  await store.updateIdea(used.id, { status: 'used' });
  const shelvedA = await store.addIdea({ title: 'Shelved A' });
  const shelvedB = await store.addIdea({ title: 'Shelved B' });
  await store.updateIdea(shelvedA.id, { status: 'shelved' });
  await store.updateIdea(shelvedB.id, { status: 'shelved' });

  assert.equal((await call('idea/delete', { id: open.id })).status, 409);
  assert.equal((await call('idea/delete', { id: used.id })).status, 409);
  assert.equal((await call('idea/delete', { id: shelvedA.id })).status, 200);
  assert.equal((await call('idea/delete', { id: shelvedA.id })).status, 404);

  const bulkRes = await call('ideas/delete-shelved', {});
  assert.equal(bulkRes.status, 200);
  assert.ok((await bulkRes.json()).deleted >= 1);
  const remaining = await store.listIdeas();
  assert.ok(remaining.some(i => i.id === open.id));
  assert.ok(remaining.some(i => i.id === used.id));
  assert.ok(!remaining.some(i => i.status === 'shelved'));
});

test('activity tracker tracks concurrent background work and coalesces idea generation', async () => {
  const {
    activeWorkCount, alchemistMineStatus, ideaGenerationStatus,
    runAlchemistMine, runIdeaGeneration, trackWork,
  } = await import('../lib/activity.mjs');

  assert.equal(activeWorkCount(), 0);
  assert.deepEqual(ideaGenerationStatus(), { generating: false, focus: '', day: '' });
  assert.deepEqual(alchemistMineStatus(), { mining: false });

  let finishGen, finishMine;
  let genCalls = 0;
  const p1 = runIdeaGeneration({ day: '2099-01-01', focus: 'all' }, () => {
    genCalls++;
    return new Promise(resolve => { finishGen = resolve; });
  });
  // Second request for the same day/focus coalesces onto the active run.
  const p2 = runIdeaGeneration({ day: '2099-01-01', focus: 'all' }, () => {
    genCalls++;
    return Promise.resolve({ duplicate: true });
  });
  assert.equal(genCalls, 1);
  assert.equal(activeWorkCount(), 1);
  assert.deepEqual(ideaGenerationStatus(), { generating: true, focus: 'all', day: '2099-01-01' });

  const pm = runAlchemistMine(() => new Promise(resolve => { finishMine = resolve; }));
  assert.equal(activeWorkCount(), 2);
  assert.deepEqual(alchemistMineStatus(), { mining: true });

  await assert.rejects(trackWork('boom', async () => { throw new Error('expected'); }), /expected/);
  assert.equal(activeWorkCount(), 2); // failed tracked work always decrements cleanly

  finishGen({ ok: true, pitches: [] });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { ok: true, pitches: [] });
  assert.deepEqual(r2, { ok: true, pitches: [] });
  assert.equal(ideaGenerationStatus().generating, false);
  assert.equal(activeWorkCount(), 1);

  finishMine({ pitches: [] });
  await pm;
  assert.equal(alchemistMineStatus().mining, false);
  assert.equal(activeWorkCount(), 0);
});

test('GET /api/app reports busy=true and POST /api/stop refuses to kill in-flight idea refinement', async t => {
  const fakeHome = mkdtempSync(path.join(tmpdir(), 'hq-busy-home-'));
  const markerDir = mkdtempSync(path.join(tmpdir(), 'hq-busy-mark-'));
  const startedFile = path.join(markerDir, 'started');
  const releaseFile = path.join(markerDir, 'release');
  mkdirSync(path.join(fakeHome, '.local/bin'), { recursive: true });
  writeFileSync(path.join(fakeHome, '.local/bin/codex'), `#!/bin/sh
OUT=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-o" ]; then shift; OUT="$1"; fi
  shift
done
cat >/dev/null
touch "${startedFile}"
while [ ! -f "${releaseFile}" ]; do sleep 0.05; done
printf '{"title":"Refined title","angle":"Sharp angle.","facts":[],"check":""}' > "$OUT"
exit 0
`, { mode: 0o755 });

  const busyPort = port + 1;
  const busyBase = `http://localhost:${busyPort}`;
  const busyEnv = {
    ...env,
    PORT: String(busyPort),
    HOME: fakeHome,
    OPENROUTER_API_KEY: '',
    OPENCODE_API_KEY: '',
    OPENCODE_GO_API_KEY: '',
    HQ_DISABLE_CLI_MODEL_PROBE: '1',
  };
  const proc = spawn('node', [file, '--app'], { env: busyEnv, stdio: ['pipe', 'ignore', 'inherit'] });
  t.after(async () => {
    writeFileSync(releaseFile, 'go');
    if (proc.exitCode === null) {
      proc.stdin.end();
      await once(proc, 'exit');
    }
    rmSync(fakeHome, { recursive: true, force: true });
    rmSync(markerDir, { recursive: true, force: true });
  });
  for (let n = 0; n < 100; n++) {
    const r = await fetch(`${busyBase}/api/app`).catch(() => null);
    if (r?.ok) break;
    await new Promise(ok => setTimeout(ok, 50));
  }

  const refinePromise = fetch(`${busyBase}/api/ideas/refine`, {
    method: 'POST',
    headers: { origin: busyBase, 'content-type': 'application/json' },
    body: JSON.stringify({ title: 'Test background work protection', body: 'Should stay alive', writer: 'codex' }),
  });

  // Wait deterministically until our fake codex process is actively running inside POST /api/ideas/refine.
  for (let i = 0; i < 200 && !existsSync(startedFile); i++) {
    await new Promise(ok => setTimeout(ok, 25));
  }
  assert.equal(existsSync(startedFile), true, 'fake codex should have started');

  const whileBusy = await (await fetch(`${busyBase}/api/app`)).json();
  assert.equal(whileBusy.busy, true);

  // Another app / update attempt calling POST /api/stop MUST be rejected with 409 while work is active.
  const stopBlocked = await fetch(`${busyBase}/api/stop`, {
    method: 'POST',
    headers: { origin: busyBase, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(stopBlocked.status, 409);
  assert.equal(proc.exitCode, null);

  // Let refine finish, confirm busy clears and /api/stop works again.
  writeFileSync(releaseFile, 'go');
  const refineRes = await refinePromise;
  assert.equal(refineRes.status, 200);

  const afterBusy = await (await fetch(`${busyBase}/api/app`)).json();
  assert.equal(afterBusy.busy, false);

  const stopAllowed = await fetch(`${busyBase}/api/stop`, {
    method: 'POST',
    headers: { origin: busyBase, 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(stopAllowed.status, 200);
  assert.deepEqual(await once(proc, 'exit'), [0, null]);
});
