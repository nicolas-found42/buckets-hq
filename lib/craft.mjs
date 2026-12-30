// Prints photos with PhotoCraft, a free local image editor (https://github.com/storytold/photocraft).
// Everything here is optional. Without the tool, or when a print fails, the studio draws its own version of the same treatment.
import { execFile } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import { mkdir, readdir, rename, rm } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { FINISH_NAMES, plateFile } from '../studio/draw.mjs';
import { ROOT } from './store.mjs';
const run = promisify(execFile);

const TOOL_DIR = path.join(homedir(), 'Library', 'Application Support', 'Buckets HQ', 'tools');
/** Where PhotoCraft's command line tool is installed, or null. PHOTOCRAFT_CLI wins; set it to `off` to do without. */
export function craftTool() {
  const set = process.env.PHOTOCRAFT_CLI, file = 'photocraft-cli';
  if (set) return set !== 'off' && existsSync(set) ? set : null;
  return [path.join(TOOL_DIR, file), ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir, file))].find(f => existsSync(f)) || null;
}

const ink = { foreground: [0, 0, 0], background: [1, 1, 1] };
// Shadows are opened first. Without this the hard ink filters turn dark skin into a solid shape with no face.
const open = ['image.adjustments.shadowsHighlights', { shadowAmount: 62, shadowTone: 60, shadowRadius: 40, highlightAmount: 18, color: 0, midtone: 12 }], grey = ['image.adjustments.desaturate', {}];
const INK = {
  solid: [],
  pen: [['filter.gallery.graphicPen', { strokeLength: 11, lightDarkBalance: 40, ...ink }]],
  conte: [['filter.gallery.conteCrayon', { foregroundLevel: 11, backgroundLevel: 9, texture: 'canvas', ...ink }]],
  dots: [['filter.gallery.halftonePattern', { size: 4, contrast: 22, patternType: 'dot', ...ink }]],
  etch: [['filter.gallery.photocopy', { detail: 6, darkness: 18, ...ink }]],
  relief: [['filter.gallery.basRelief', { detail: 13, smoothness: 4, ...ink }]],
  cut: [['image.adjustments.equalize', {}], ['image.adjustments.posterize', { levels: 4 }]],
};
/** The PhotoCraft commands behind one finish. A prop is lit for print already, so its shadows stay as they are. */
export const inkSteps = (finish, { prop = false } = {}) => finish === 'oil' ? [open, ['filter.stylize.oilPaint', { stylization: 8, cleanliness: 8, scale: 2.5, bristleDetail: 6, shine: 2 }]]
  : [...(prop ? [] : [open]), ...(finish === 'cut' ? [['filter.gallery.cutout', { numberOfLevels: 6, edgeSimplicity: 4, edgeFidelity: 3 }]] : []), grey, ...INK[finish]];

// The file on disk, or '' for anything outside photos/. Those slides are drawn without a print.
const inside = rel => { const full = path.resolve(ROOT, rel); return full.startsWith(path.join(ROOT, 'photos') + path.sep) ? full : ''; };
const busy = new Map();
// A photo that was replaced needs a new print.
const fresh = (rel, photo) => { const at = f => statSync(path.join(ROOT, f), { throwIfNoEntry: false })?.mtimeMs, made = at(rel); return !!made && made >= (at(photo) || 0); };
/** Makes one print and returns its file, or '' when it can't be made. Prints are a cache: they are never committed and can be made again. */
export function press(photo, finish) {
  if (!FINISH_NAMES.includes(finish)) throw new Error(`There is no "${finish}" finish.`);
  const rel = plateFile(photo, finish), out = inside(rel), from = inside(photo), tool = craftTool();
  if (from && fresh(rel, photo)) return Promise.resolve(rel);
  if (!tool || !from || !existsSync(from)) return Promise.resolve('');
  if (!busy.has(out)) busy.set(out, (async () => {
    const half = out.replace(/\.webp$/, `.${process.pid}.webp`);
    try {
      await mkdir(path.dirname(out), { recursive: true });
      const steps = [['image.imageSize', { width: 1200 }], ...inkSteps(finish)].flatMap(([id, params]) => ['--cmd', id, '--params', JSON.stringify(params)]);
      await run(tool, ['run', from, '--no-gpu', '--metadata', 'none', ...steps, '--out', half], { timeout: 30000, maxBuffer: 1e7 });
      await rename(half, out); return rel;
    } catch { await rm(half, { force: true }); return ''; }
  })().finally(() => busy.delete(out)));
  return busy.get(out);
}
/** Every print on disk, so the dashboard can show the same picture the export will. */
export const allPlates = () => readdir(path.join(ROOT, 'photos', 'plates')).then(files => files.filter(f => /^[a-z0-9-]+\.[a-z]+\.webp$/i.test(f)).map(f => `photos/plates/${f}`), () => []);
/** Looks up prints that exist. Pass it to the studio as `plate`. */
export const plateReady = (photo, finish) => { const rel = plateFile(photo, finish); return fresh(rel, photo) ? rel : ''; };
