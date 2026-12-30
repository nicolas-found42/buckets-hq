import assert from 'node:assert/strict';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

const root = await mkdtemp(path.join(tmpdir(), 'buckets-native-cover-test-'));
process.env.HQ_ROOT = root;
const { craftCover } = await import('../lib/storytold.mjs');
const { shaOf } = await import('../lib/render.mjs');
const source = fileURLToPath(new URL('../brand/props/ball.solid.webp', import.meta.url));
const directory = path.join(root, 'posts', '2026-12-30', 'test');
await mkdir(directory, { recursive: true });
await mkdir(path.join(root, 'photos'));
await copyFile(source, path.join(root, 'photos', 'test.webp'));
await symlink(source, path.join(root, 'photos', 'outside.webp'));
after(() => rm(root, { recursive: true, force: true }));

const slide = { type: 'cover', credit: 'Test basketball', photo: 'photos/test.webp',
  headline: 'No hat allowed.', tag: 'FEB. 1991', source: 'Sports Illustrated' };
const draft = overrides => ({ id: '2026-12-30_test', status: 'draft', pillar: 'history', format: 'White Pages', no: 6, slides: [{ ...slide }], ...overrides });
const withSlide = overrides => draft({ slides: [{ ...slide, ...overrides }] });

test('native cover leaves unsupported, unsourced and protected inputs alone', async () => {
  const realOverride = process.env.STORYTOLD_DESIGNCRAFT_CLI;
  process.env.STORYTOLD_DESIGNCRAFT_CLI = process.execPath;
  try {
    const rejected = [
      draft({ status: 'approved' }), draft({ status: 'queued' }), draft({ attempt: {} }),
      withSlide({ credit: '' }), withSlide({ headline: 'a'.repeat(116) }), withSlide({ type: 'clip' }),
      withSlide({ body: 'This information would go missing from a replacement cover.' }),
      withSlide({ source: { label: 'Unsupported source shape' } }),
      withSlide({ photo: 'photos/../../escape.webp' }), withSlide({ photo: 'photos/outside.webp' }),
      withSlide({ photo: 'photos/not-saved.webp' })
    ];
    assert.deepEqual(await Promise.all(rejected.map(craftCover)), rejected.map(() => null));
    process.env.STORYTOLD_DESIGNCRAFT_CLI = 'off';
    assert.equal(await craftCover(draft()), null);
    assert.deepEqual(await readdir(directory), []);
  } finally {
    if (realOverride === undefined) delete process.env.STORYTOLD_DESIGNCRAFT_CLI;
    else process.env.STORYTOLD_DESIGNCRAFT_CLI = realOverride;
  }
});

test('installed native tools render exact bytes, share simultaneous requests and retain earlier proofs', { skip: !process.env.STORYTOLD_TEST_NATIVE }, async () => {
  const original = await readFile(path.join(root, slide.photo));
  const [first, same] = await Promise.all([craftCover(draft({ verification: { owner: true } })), craftCover(draft())]);
  assert(first?.project, 'Expected a native DesignCraft proof. Run with STORYTOLD_COVER_DEBUG=1 to see editor errors.');
  assert.deepEqual(first, same);
  assert.equal(shaOf(await readFile(path.join(directory, first.file))), first.sha);
  assert.equal(shaOf(await readFile(path.join(directory, first.jpg))), first.jpgSha);
  assert(await readFile(path.join(directory, first.project)));
  assert(await readFile(path.join(directory, first.proof)));
  assert.deepEqual(await readFile(path.join(root, slide.photo)), original);
  assert.deepEqual(await readdir(path.join(directory, 'craft')), [first.key]);
  const metadata = JSON.parse(await readFile(path.join(directory, first.manifest), 'utf8'));
  assert.equal(metadata.photo, slide.photo);
  assert.equal(metadata.series, 'White Pages No. 6');
  assert.equal(metadata.tag, slide.tag);
  assert.equal(metadata.credit, slide.credit);
  assert.equal(metadata.source, slide.source);

  const changed = await craftCover(withSlide({ headline: 'The rules took away his prop.' }));
  assert(changed);
  assert.notEqual(changed.key, first.key);
  assert.equal(shaOf(await readFile(path.join(directory, first.jpg))), first.jpgSha);
  await appendFile(path.join(root, slide.photo), 'independent source version');
  const replaced = await craftCover(draft());
  assert(replaced);
  assert.notEqual(replaced.key, first.key);
  assert.equal(shaOf(await readFile(path.join(directory, first.file))), first.sha);
});
