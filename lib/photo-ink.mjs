// Finds the strongest colour in a photo and the shoe box that shows it off.
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { inside } from './render.mjs';
import { LOOKS, SAME, distance } from '../studio/looks.mjs';

const run = promisify(execFile), SIZE = 48, PAPERS = Object.entries(LOOKS.shoebox.inks).map(([name, [paper]]) => [name, paper]);
const hsv = ([r, g, b]) => { const max = Math.max(r, g, b), d = max - Math.min(r, g, b); return [(!d ? 0 : max === r ? (g - b) / d + 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6 % 1, max ? d / max : 0, max]; };
const hues = PAPERS.map(([name, paper]) => [name, ...hsv(paper.match(/\w\w/g).map(x => parseInt(x, 16) / 255))]).filter(([, , strong]) => strong > .3);
const hex = rgb => '#' + rgb.map(v => v.toString(16).padStart(2, '0')).join('');
async function pixels(file) {
  const { stdout } = await run('ffmpeg', ['-v', 'error', '-i', inside(file), '-frames:v', '1', '-vf', `scale=${SIZE}:${SIZE}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], { encoding: 'buffer', timeout: 20000 });
  return Array.from({ length: stdout.length / 4 | 0 }, (_, i) => [...stdout.subarray(i * 4, i * 4 + 4)]);
}
/** How much of the worst cutout would vanish on each paper, from 0 to 1. */
async function hidden(cutouts) {
  const each = await Promise.all(cutouts.map(vanished));
  return Object.fromEntries(PAPERS.map(([name]) => [name, Math.max(...each.map(lost => lost[name]))]));
}
async function vanished(cutout) {
  const solid = (await pixels(cutout)).filter(p => p[3] > 200).map(p => hex(p.slice(0, 3)));
  return Object.fromEntries(PAPERS.map(([name, paper]) => [name, solid.filter(c => distance(c, paper) < SAME).length / (solid.length || 1)]));
}
/**
 * The name of a shoe box ink. It follows the photo's strongest colour, or stays plain for black and white.
 * One box holds the whole post, so `cutouts` is every cutout in it and none may vanish into the paper.
 * `keep` is an ink to leave alone unless a cutout vanishes on it, and `next` lists the inks to try when the photo has
 * no colour of its own and the plain box would hide a cutout.
 */
export async function inkFor(photo, cutouts = [], { keep = '', next = [] } = {}) {
  if (!Array.isArray(cutouts) || ![photo, ...cutouts].every(f => path.posix.normalize(String(f)).startsWith('photos/'))) throw new Error('Not a photo.');
  const found = {};
  for (const [r, g, b] of await pixels(photo)) {
    const [h, s, v] = hsv([r / 255, g / 255, b / 255]);
    // Skin and hardwood are orange too, only paler. They are never the colour of the story.
    if (s < .5 || v < .35 || h > .02 && h < .11 && s < .72) continue;
    const near = hues.reduce((best, x) => { const far = Math.min(Math.abs(x[1] - h), 1 - Math.abs(x[1] - h)); return far < best[1] ? [x[0], far] : best; }, ['', 1])[0];
    found[near] = (found[near] || 0) + s * v;
  }
  const strong = Object.entries(found).filter(([, n]) => n / (SIZE * SIZE) > .01).sort((a, b) => b[1] - a[1]).map(([name]) => name);
  const wanted = [keep, ...strong, 'bone', ...[next].flat()].filter(name => PAPERS.some(([n]) => n === name));
  if (!cutouts.length) return wanted[0];
  const lost = await hidden(cutouts), rest = PAPERS.map(([name]) => name).sort((a, b) => lost[a] - lost[b]);
  return [...wanted, ...rest].find(name => lost[name] < .2) || rest[0];
}
