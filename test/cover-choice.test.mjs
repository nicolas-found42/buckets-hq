import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { draft, render, store } from './helper.mjs';
const { chooseCover, preferCraft } = await import('../lib/cover-choice.mjs');
const studio = Buffer.from('Studio proof'), native = Buffer.from('DesignCraft proof');

test('cover comparison needs three confident checks and preserves the original on a tie or failed render', async () => {
  const run = score => async () => ({ answers: { intact: { noul: score }, readable: { noul: .95 }, better: { noul: .96 } } });
  assert.equal(await preferCraft(studio, native, run(.88)), true);
  assert.equal(await preferCraft(studio, native, run(.78)), false);
  const post = await draft();
  assert.equal(await chooseCover(post, studio, 'r1', { mode: 'compare', build: async () => null }, render.shaOf), null);
  const jpg = 'craft/sample/plate.jpg';
  const dir = store.postDir(post.id);
  await mkdir(path.join(dir, 'craft/sample'), { recursive: true });
  await writeFile(path.join(dir, jpg), native);
  const build = async () => ({ jpg, jpgSha: render.shaOf(native) });
  const choose = (mode, compare) => chooseCover(post, studio, 'r1', { mode, build, compare }, render.shaOf);
  const failed = await choose('compare', async () => { throw Error('unavailable'); });
  assert.equal(failed.cover.selected, false);
  assert.deepEqual(failed.image, studio);
  const chosen = await choose('compare', async () => true);
  assert.deepEqual(chosen.image, native);
  post.export.cover = chosen.cover;
  assert.equal(await chooseCover(post, studio, 'r2', null, render.shaOf), null);
  assert.deepEqual((await chooseCover(post, studio, 'r1', null, render.shaOf)).image, native);
  assert.deepEqual((await choose('studio')).image, studio);
  await writeFile(path.join(dir, jpg), 'replaced');
  await assert.rejects(choose('craft'), /JPEG changed/);
});

test('native cover switches reject a stale draft before rendering', async () => {
  const post = await draft();
  await assert.rejects(render.renderPost(post.id, null, { mode: 'build', revision: 'stale' }), /draft changed/);
  assert.deepEqual(await store.readPost(post.id), post);
});

test('a checkout without native projects can reuse only the exact selected export', async () => {
  const post = await draft();
  post.export.cover = { selected: true, recipe: 'r1', jpg: 'craft/missing/plate.jpg', jpgSha: render.shaOf(native) };
  const reuse = () => chooseCover(post, studio, 'r1', null, render.shaOf);
  await assert.rejects(reuse(), /JPEG changed/);
  await writeFile(path.join(store.postDir(post.id), 'export/01.jpg'), native);
  assert.deepEqual((await reuse()).image, native);
});
