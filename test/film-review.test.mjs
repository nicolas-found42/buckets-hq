import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

const root = await mkdtemp(path.join(tmpdir(), 'hq-film-test-'));
after(() => rm(root, { recursive: true, force: true }));
process.env.HQ_ROOT = root;
const { filmReview } = await import('../lib/film-review.mjs');

const file = 'footage/clips/colored-edges.mp4';
const timing = { start: 0.7, duration: 1 };
const asset = { kind: 'video', file };
const ready = [
  [process.env.FILMCRAFT_CLI || 'filmcraft-cli', '--version'],
  [process.env.EFFECTCRAFT_CLI || 'effectcraft-cli', '--version'],
  ['ffmpeg', '-version'],
  ['ffprobe', '-version'],
].every(([tool, flags]) => spawnSync(tool, [flags], { timeout: 3000 }).status === 0);

test('invalid inputs and an unavailable optional review fall back cleanly', async () => {
  const library = path.join(root, 'footage', 'clips');
  await mkdir(library, { recursive: true });
  const fake = path.join(library, 'broken.mp4');
  await writeFile(fake, 'not a video');
  const outside = path.join(root, 'outside.mp4');
  await writeFile(outside, 'not a clip in the library');
  await symlink(outside, path.join(library, 'outside.mp4'));
  assert.equal(await filmReview({ kind: 'photo', file }, timing), null);
  assert.equal(await filmReview(asset, { start: -1, duration: 1 }), null);
  assert.equal(await filmReview(asset, { start: 0, duration: Infinity }), null);
  assert.equal(await filmReview({ kind: 'video', file: 'footage/clips/../../../outside.mp4' }, timing), null);
  assert.equal(await filmReview({ kind: 'video', file: 'footage/clips/outside.mp4' }, timing), null);
  const env = process.env.FILMCRAFT_CLI;
  process.env.FILMCRAFT_CLI = 'off';
  try {
    assert.equal(await filmReview({ kind: 'video', file: 'footage/clips/broken.mp4' }, timing), null);
  } finally {
    if (env === undefined) delete process.env.FILMCRAFT_CLI;
    else process.env.FILMCRAFT_CLI = env;
  }
});

test('FilmCraft and EffectCraft show the first, middle and last selected frames in both views', {
  skip: ready ? false : 'Optional FilmCraft, EffectCraft and FFmpeg CLIs are needed for this test.',
}, async () => {
  const run = args => execFileSync('ffmpeg', ['-nostdin', '-v', 'error', ...args], { timeout: 10_000, maxBuffer: 4 * 1024 * 1024 });
  const source = path.join(root, file);
  const colors = "color=c=green:size=400x240:rate=30:d=3,drawbox=x=0:y=0:w=400:h=240:color=blue:t=fill:enable='gte(t,1.2)',drawbox=x=0:y=0:w=400:h=240:color=yellow:t=fill:enable='gte(t,1.66)',drawbox=x=0:y=0:w=80:h=240:color=red:t=fill,drawbox=x=320:y=0:w=80:h=240:color=red:t=fill";
  await mkdir(path.dirname(source), { recursive: true });
  run(['-f', 'lavfi', '-i', colors, '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=mono',
    '-shortest', '-c:v', 'libx264', '-c:a', 'aac', source]);
  const original = await readFile(source);
  const jpeg = await filmReview(asset, timing);
  assert(Buffer.isBuffer(jpeg));
  const review = path.join(root, 'review.jpg');
  await writeFile(review, jpeg);
  const rgb = run(['-i', review, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  assert.equal(rgb.length, 666 * 898 * 3);
  const pixel = (x, y) => [...rgb.subarray((y * 666 + x) * 3, (y * 666 + x) * 3 + 3)];
  const cases = [[210, [0, 128, 0]], [478, [0, 0, 255]], [746, [255, 255, 0]]];
  const matches = (x, y, expected) => {
    const result = pixel(x, y);
    assert(result.every((value, index) => Math.abs(value - expected[index]) <= 18), `Pixel ${x}, ${y} was ${result}`);
  };
  for (const [y, expected] of cases) {
    matches(40, y, [255, 0, 0]); // Red outer edge still exists in the source view.
    matches(220, y, expected);
    matches(470, y, expected); // The cropped view leaves out that outer edge.
  }
  const labelPixels = [];
  for (let y = 334; y < 358; y++) for (let x = 100; x < 566; x++) labelPixels.push(pixel(x, y));
  assert(labelPixels.some(([r, g, b]) => r > 140 && g > 140 && b > 140), 'EffectCraft rendered the start label');
  assert.deepEqual(await readFile(source), original);
  assert.equal(await filmReview(asset, { start: 2.5, duration: 1 }), null);
});
