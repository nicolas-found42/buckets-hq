// The files behind a look: ink prints, cutouts and what the dashboard saves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { draft, render, root, store } from './helper.mjs';
const { allPlates, craftTool, plateReady, press } = await import('../lib/craft.mjs');
const { cutoutOf } = await import('../lib/cutout.mjs');
const { inkFor } = await import('../lib/photo-ink.mjs');
const { slideHtml } = await import('../studio/templates.mjs');
const { checkPost } = await import('../lib/check.mjs');

const tool = path.join(root, 'photocraft-cli'), log = path.join(root, 'calls'), use = (body, t) => { writeFileSync(tool, `#!/bin/sh\necho run >> "${log}"\n${body}\n`); chmodSync(tool, 0o755); process.env.PHOTOCRAFT_CLI = tool; t.after(() => { delete process.env.PHOTOCRAFT_CLI; }); };
const last = 'for a; do out="$a"; done; echo print > "$out"', calls = () => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').length : 0;

test('a print is made once, shared by simultaneous requests and made again when the photo changes', async t => {
  use(last, t); writeFileSync(path.join(root, 'photos/one.jpg'), 'photo'); utimesSync(path.join(root, 'photos/one.jpg'), 1, 1);
  const [a, b] = await Promise.all([press('photos/one.jpg', 'dots'), press('photos/one.jpg', 'dots')]);
  assert.equal(a, b); assert.match(a, /^photos\/plates\/one.*dots.*\.webp$/); assert.equal(calls(), 1);
  assert.equal(await press('photos/one.jpg', 'dots'), a); assert.equal(calls(), 1); assert.equal(plateReady('photos/one.jpg', 'dots'), a); assert.deepEqual(await allPlates(), [a]);
  const later = Date.now() / 1000 + 60; utimesSync(path.join(root, 'photos/one.jpg'), later, later); assert.equal(plateReady('photos/one.jpg', 'dots'), '');
  await press('photos/one.jpg', 'dots'); assert.equal(calls(), 2);
});
test('a missing or failing tool leaves no print behind and stops nothing', async t => {
  writeFileSync(path.join(root, 'photos/two.jpg'), 'photo'); process.env.PHOTOCRAFT_CLI = 'off'; assert.equal(craftTool(), null); assert.equal(await press('photos/two.jpg', 'pen'), '');
  use(`${last}; exit 3`, t); assert.equal(await press('photos/two.jpg', 'pen'), ''); assert.equal(plateReady('photos/two.jpg', 'pen'), ''); assert.ok((await allPlates()).every(f => !f.includes('two')));
  assert.equal(await press('../secret.jpg', 'pen'), ''); assert.equal(await press('brand/logo.png', 'pen'), ''); await assert.rejects(async () => press('photos/two.jpg', 'gold'), /finish/);
});
test('a post without a look keeps its design and its export stays current', async () => {
  const x = await draft(), of = render.sourceOf(x); assert.doesNotMatch(slideHtml(x.slides[0], { tone: 'yellow', handle: 'page', series: 's', asset: f => f, fonts: '/f', page: 1, total: 2 }), /look-/);
  assert.equal(render.sourceOf({ ...x, look: 'not-a-look' }), of); const red = render.sourceOf({ ...x, look: 'bout', ink: 'red' }); assert.notEqual(red, of); assert.notEqual(render.sourceOf({ ...x, look: 'bout', ink: 'blue' }), red);
});
test('draft check catches a data photo that the chosen look would hide', async () => {
  const slides = [
    { type: 'cover', headline: 'The result' },
    { type: 'number', number: '43', label: 'Points', photo: 'photos/one.jpg' },
  ];
  const x = await draft({ look: 'card', slides });
  const hiding = post => checkPost(post).problems.some(problem => /can't show photos on data slides/.test(problem));
  assert.equal(hiding(x), true);
  assert.equal(hiding({ ...x, look: 'matchup' }), false);
  for (const status of ['approved', 'queued', 'posted']) assert.equal(hiding({ ...x, status }), false);
});
test('the checks stop a cutout that is missing or came from another photo', async () => {
  const slide = { type: 'cover', headline: 'Hi', photo: 'photos/one.jpg', cutout: cutoutOf('photos/one.jpg') }, x = await draft({ look: 'card', slides: [slide, { type: 'finale', headline: 'Bye' }] });
  const errors = JSON.stringify(await checkPost(x)); assert.match(errors, /photos\/cut\/one\.jpg\.png is missing/);
});
test('the shoe box takes the strongest color in the photo', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 && 'needs ffmpeg' }, async () => {
  const paint = (name, ...rgbs) => writeFileSync(path.join(root, 'photos', name), Buffer.concat([Buffer.from('P6 64 64 255\n'), ...Array.from({ length: 4096 }, (_, i) => Buffer.from(rgbs[i % rgbs.length]))]));
  paint('shoe.ppm', [255, 110, 20], [255, 110, 20], [20, 20, 20], [240, 240, 240]); paint('grey.ppm', [90, 90, 90], [200, 200, 200]); paint('court.ppm', [200, 150, 110], [180, 130, 95]); paint('blue.ppm', [20, 60, 200]);
  assert.deepEqual(await Promise.all(['shoe', 'grey', 'court', 'blue'].map(n => inkFor(`photos/${n}.ppm`))), ['orange', 'bone', 'bone', 'blue']);
  await assert.rejects(inkFor('photos/none.jpg')); await assert.rejects(async () => inkFor('../.env'));
});
test('the shoe box never matches the thing cut out on it', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 && 'needs ffmpeg' }, async () => {
  mkdirSync(path.join(root, 'photos/cut'), { recursive: true });
  const { LOOKS, distance } = await import('../studio/looks.mjs');
  for (const color of ['f27a20', 'd81f26', '14784a', '1f56e0', 'ffc81e', 'f4f1ea', '15130f']) {
    // An object of one colour on a grey wall, and the same object with the wall gone.
    const make = (file, wall) => assert.equal(spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=${wall}:s=64x64,format=rgba,drawbox=16:16:32:32:0x${color}@1:fill:replace=1`, '-frames:v', '1', path.join(root, file)]).status, 0);
    make(`photos/${color}.png`, 'gray'); make(`photos/cut/${color}.png.png`, 'black@0');
    const ink = await inkFor(`photos/${color}.png`, [`photos/cut/${color}.png.png`]), far = distance('#' + color, LOOKS.shoebox.inks[ink][0]);
    assert.ok(far >= 25, `${color} on ${ink} is only ${far.toFixed(0)} apart`);
    // A named ink is left alone while the object shows on it, and dropped when it would vanish.
    const kept = async keep => distance('#' + color, LOOKS.shoebox.inks[await inkFor(`photos/${color}.png`, [`photos/cut/${color}.png.png`], { keep })][0]);
    for (const keep of Object.keys(LOOKS.shoebox.inks)) assert.ok(await kept(keep) >= 25, `${color} kept on ${keep}`);
  }
});
test('a white object with no colour in its photo takes the ink the feed prefers', { skip: spawnSync('ffmpeg', ['-version']).status !== 0 && 'needs ffmpeg' }, async () => {
  const { LOOKS, distance } = await import('../studio/looks.mjs');
  const at = ['photos/f4f1ea.png', ['photos/cut/f4f1ea.png.png']];
  for (const next of ['green', 'blue', 'purple']) assert.equal(await inkFor(...at, { next: ['bone', next] }), next);
  // A later slide counts too: a white cover and an orange shoe further on rule out bone and orange together.
  const both = LOOKS.shoebox.inks[await inkFor('photos/f4f1ea.png', ['f4f1ea', 'f27a20'].map(c => `photos/cut/${c}.png.png`), { next: ['orange', 'green'] })][0];
  for (const c of ['#f4f1ea', '#f27a20']) assert.ok(distance(c, both) >= 25, c);
  assert.equal(await inkFor('photos/grey.ppm', [], { next: ['green'] }), 'bone'); assert.equal(await inkFor('photos/shoe.ppm', [], { keep: 'blue' }), 'blue');
});
test('Studio saves a look with the slides, refuses unknown ones and takes approval away', async t => {
  for (const x of ['server.mjs', 'lib', 'studio', 'dashboard']) if (!existsSync(path.join(root, x))) symlinkSync(path.join(import.meta.dirname, '..', x), path.join(root, x));
  mkdirSync(path.join(root, 'brand'), { recursive: true }); if (!existsSync(path.join(root, 'brand/textures'))) symlinkSync(path.join(import.meta.dirname, '../brand/textures'), path.join(root, 'brand/textures'));
  mkdirSync(path.join(root, 'photos/cut'), { recursive: true }); writeFileSync(path.join(root, 'photos/cut/one.jpg.png'), 'cut');
  const port = 21000 + process.pid % 19000, base = `http://localhost:${port}`, p = spawn('node', [path.join(import.meta.dirname, '../server.mjs'), '--app'], { env: { ...process.env, PORT: port, PHOTOCRAFT_CLI: 'off' }, stdio: ['pipe', 'ignore', 'inherit'] });
  t.after(async () => { if (p.exitCode === null) { p.stdin.end(); await once(p, 'exit'); } });
  for (let n = 0; n < 100 && p.exitCode === null && !await fetch(base + '/api/app').catch(() => null); n++) await new Promise(ok => setTimeout(ok, 50));
  const save = body => fetch(base + '/api/slides', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (existsSync(path.join(root, 'photos/f27a20.png'))) {
    const ask = body => fetch(base + '/api/photos/ink', { method: 'POST', headers: { origin: base, 'content-type': 'application/json' }, body: JSON.stringify(body) }), ink = async body => (await (await ask(body)).json()).ink;
    copyFileSync(path.join(root, 'photos/f27a20.png'), path.join(root, 'outside.png'));
    assert.equal(await ink({ file: 'photos/f27a20.png' }), 'orange'); assert.notEqual(await ink({ file: 'photos/f27a20.png', cutouts: ['photos/cut/f27a20.png.png'], keep: 'orange', next: ['orange', 'green'] }), 'orange');
    for (const bad of [{}, { file: 'outside.png' }, { file: 'photos/../outside.png' }, { file: 'photos/none.png' }, { file: 'photos/f27a20.png', cutouts: {} }, { file: 'photos/f27a20.png', cutouts: ['photos/../outside.png'] }]) assert.equal((await ask(bad)).status, 400, JSON.stringify(bad));
  }
  const ok = async body => { const r = await save(body); assert.equal(r.status, 200, r.ok ? '' : await r.text()); };
  const x = await draft({ status: 'approved', approved: { version: 'x' }, publishAt: '2099-01-01T18:00:00Z' }), slides = [{ type: 'cover', headline: 'Hi', photo: 'photos/one.jpg', cutout: 'photos/cut/one.jpg.png' }, { type: 'finale', headline: 'Bye' }];
  await ok({ id: x.id, slides, look: 'card', ink: 'teal' }); let now = await store.readPost(x.id); assert.equal(now.look, 'card'); assert.equal(now.ink, 'teal'); assert.notEqual(now.status, 'approved'); assert.equal(now.approved, undefined);
  await ok({ id: x.id, slides, look: 'card', ink: 'beige' }); now = await store.readPost(x.id); assert.equal(now.ink, 'grape', 'an unknown colour falls back to the first');
  const data = [slides[0], { type: 'number', number: '12', label: 'Rebounds', photo: 'photos/one.jpg' }];
  assert.equal((await save({ id: x.id, slides: data, look: 'card' })).status, 400);
  assert.deepEqual((await store.readPost(x.id)).slides, slides);
  await ok({ id: x.id, slides: data, look: 'matchup' });
  assert.equal((await save({ id: x.id, slides, look: 'constructor' })).status, 400); assert.equal((await save({ id: x.id, slides, look: '' })).status, 400);
  assert.equal((await save({ id: x.id, slides: [{ ...slides[0], cutout: 'photos/cut/other.jpg.png' }], look: 'card' })).status, 400);
  assert.equal((await save({ id: x.id, slides: [{ ...slides[0], cutout: '../../.env' }], look: 'card' })).status, 400);
});
