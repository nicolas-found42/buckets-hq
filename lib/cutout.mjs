// Photos without their background, made on this Mac with Apple's Vision framework. No upload and no download.
// Without a Mac or its developer tools the slide simply uses the whole photo.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { p, withLock } from './store.mjs';
import { inside } from './render.mjs';

const run = promisify(execFile), SCRIPT = fileURLToPath(new URL('./cutout.swift', import.meta.url));
/** Where the cutout of a photo lives. The rights and the credit are the photo's own. */
export const cutoutOf = photo => `photos/cut/${path.posix.basename(photo)}.png`;
export const cutoutReady = photo => !!photo && existsSync(p(cutoutOf(photo)));
let tools;
// Running swift without the developer tools opens an install window, so ask first.
const canCutOut = () => tools ??= process.platform !== 'darwin' ? Promise.resolve(false) : run('/usr/bin/xcode-select', ['-p']).then(() => true, () => false);

export async function cutOut(photo) {
  if (!/^photos\/[^/]+$/.test(photo || '') || !existsSync(inside(photo))) throw new Error('Pick a saved photo first.');
  const file = cutoutOf(photo);
  return withLock(`cut+${path.basename(photo)}`, async () => {
    if (!await canCutOut()) throw new Error('Cutouts need a Mac with Apple\'s developer tools. Use the whole photo.');
    await mkdir(p('photos', 'cut'), { recursive: true });
    const temp = p('photos', 'cut', `.${process.pid}-${Date.now()}.png`);
    try {
      const { stdout } = await run('/usr/bin/swift', [SCRIPT, p(photo), temp], { timeout: 90000 }).catch(e => { throw new Error(String(e.stderr || '').trim().split('\n').filter(l => !/warning|note:/.test(l)).at(-1)?.slice(0, 160) || 'The photo could not be cut out.'); });
      const made = JSON.parse(stdout.trim().split('\n').at(-1)), concerns = [];
      if (made.clipped) concerns.push('The subject runs off the edge of the photo, so the cutout has a straight cut side. Use the whole photo.');
      if (made.subjects > 2) concerns.push(`It holds ${made.subjects} subjects. Check that all of them belong.`);
      if (Math.max(made.width, made.height) < 500) concerns.push('It is small and may look soft. Use the whole photo or a larger one.');
      await rename(temp, p(file));
      return { file, ...made, concerns };
    } finally { await rm(temp, { force: true }); }
  });
}
