// Native, editable alternative covers made from the draft's credited photo.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { access, copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { ROOT, postDir } from './store.mjs';
import { seriesOf } from '../studio/templates.mjs';

const run = promisify(execFile);
const checkout = fileURLToPath(new URL('../', import.meta.url));
const version = 6;
const inFlight = new Map();
const hash = input => createHash('sha256').update(input).digest('hex').slice(0, 24);
const fontDir = path.join(checkout, 'brand', 'fonts');
const bundled = ['Anton-Regular.ttf', 'DMSerifDisplay-Regular.ttf', 'SpaceMono-Bold.ttf'];
const licenses = ['OFL-anton.txt', 'OFL-dmserifdisplay.txt', 'OFL-spacemono.txt'];
const inside = (base, child) => child.startsWith(base + path.sep);
const clean = value => typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '';
const supported = new Set(['cover', 'posterCover', 'printCover', 'featureCover']);
const debug = error => { if (process.env.STORYTOLD_COVER_DEBUG === '1') console.error(`Native cover: ${error.message}`); };

async function executable(tool, override) {
  if (override === 'off') return null;
  for (const file of override ? [override] : (process.env.PATH || '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir, tool))) {
    if (await access(file, constants.X_OK).then(() => true, () => false)) return file;
  }
  return null;
}

function coverText(post, slide) {
  const headline = clean(slide.headline), credit = clean(slide.credit);
  if (!headline || headline.length > 115 || !credit || credit.length > 116) return null;
  const big = clean(slide.big), tag = clean(slide.tag), source = clean(slide.source), series = clean(slide.series) || clean(seriesOf(post));
  if (big.length > 30 || tag.length > 72 || source.length > 105 || series.length > 80) return null;
  // Select slides only when we can reproduce every visible editorial field.
  if ([slide.body, slide.line, slide.lines, slide.note, slide.caption, slide.left, slide.right, slide.art, slide.cutout].some(Boolean)) return null;
  if ([slide.big, slide.tag, slide.source, slide.series].some(value => value != null && typeof value !== 'string')) return null;
  return { headline, credit, big, tag, source, series };
}

function artDirection(post, cover, words, aspect, reduction) {
  const archive = ['history', 'culture', 'story', 'style'].includes(post.pillar) &&
    !['dispatch', 'matchup', 'reaction'].includes(post.look);
  const classic = archive && !words.big;
  const style = !!words.big;
  const current = !classic && !style;
  const portrait = current && aspect < 0.76;
  const skin = classic ? '#eee9da' : '#101211';
  const ink = classic ? '#131410' : '#f8f5e8';
  const accent = classic ? '#344d39' : style ? '#f6c650' : '#dcfb40';
  const layout = classic ? 'archive' : style ? 'feature' : portrait ? 'portrait' : 'front-page';
  const preserve = aspect < 0.76 || aspect > 2.05;
  const photoFrame = classic ? [46, 101, 1034, 835] : style ? [0, 0, 1080, 936] : portrait ? [0, 0, 608, 1081] : [0, 0, 1080, preserve ? 894 : 1160];
  const text = [], shapes = [];
  const box = (value, rect, size, options = {}) => {
    if (value) text.push({ value, rect, size, font: options.font ?? 'Space Mono', style: options.style ?? 'Bold',
      color: options.color ?? ink, align: options.align ?? 'left', tracking: options.tracking, leading: options.leading });
  };
  const shape = (rect, color, opacity) => shapes.push({ rect, color, ...(opacity !== undefined && { opacity }) });

  if (classic) {
    shape([46, 77, 1034, 85], accent);
    shape([46, 855, 1034, 860], accent);
    box('BUCKETS', [46, 23, 360, 72], 28, { color: accent });
    const label = words.tag || words.series;
    box(label, [360, 26, 1034, 74], Math.min(26, 1060 / label.length), { color: accent, align: 'right' });
  } else if (style) {
    shape([0, 867, 1080, 1350], skin);
    shape([0, 861, 1080, 867], accent);
    shape([41, 42, 276, 100], skin, 0.9);
    box('BUCKETS', [55, 52, 266, 96], 25, { color: accent });
    box(words.tag, [45, 883, 1035, 928], Math.min(26, 1500 / words.tag.length), { color: accent, align: 'right' });
    const displaySize = Math.floor(Math.min(150, 1510 / words.big.length) * reduction);
    box(words.big, [43, 891, 1036, 1091], displaySize, { font: 'Anton', style: 'Regular', color: accent, tracking: -22, leading: displaySize });
  } else if (portrait) {
    shape([607, 0, 619, 1081], accent);
    shape([620, 56, 1037, 111], accent);
    box('BUCKETS', [636, 62, 1024, 107], 28, { color: skin });
    const label = words.tag || words.series;
    box(label, [640, 126, 1037, 216], Math.min(24, 1020 / label.length), { color: accent });
    shape([43, 1110, 1037, 1115], accent);
  } else {
    shape([0, 894, 1023, 1350], skin);
    shape([1023, 894, 1041, 1350], accent);
    shape([0, 1160, 1080, 1350], skin);
    shape([0, 894, 1023, 952], accent);
    box('BUCKETS', [44, 899, 341, 947], 29, { color: skin });
    const label = words.tag || words.series;
    box(label, [365, 899, 992, 951], Math.min(26, 960 / label.length), { color: skin, align: 'right' });
  }

  const starts = classic ? 881 : style ? 1080 : 962;
  const headRoom = 1199 - starts;
  const measureText = value => Array.from(value).reduce((sum, letter) =>
    sum + (/[MW@%]/u.test(letter) ? 0.85 : /[Iil1. ,!'’]/u.test(letter) ? 0.25 : 0.54), 0);
  const measure = measureText(words.headline);
  const widest = Math.max(...words.headline.split(' ').map(measureText));
  const oneLine = measure * (classic ? 112 : 135) < 970;
  const size = Math.floor((portrait ? Math.min(108, 2250 / measure, 380 / widest) :
    Math.min(oneLine ? 980 / measure : 1730 / measure, classic ? 126 : current ? 146 : 75,
      926 / widest, oneLine ? headRoom * 0.75 : headRoom * (style ? 0.49 : 0.45))) * reduction);
  if (size < 38) return null;
  box(words.headline, portrait ? [642, 254, 1037, 1054] : [43, starts, current ? 982 : 1037, 1206], size,
    { font: classic ? 'DM Serif Display' : 'Anton', style: 'Regular', leading: Math.round(size * 1.02), tracking: -19 });

  if (style && words.series && words.series !== words.tag) {
    box(words.series, [44, 1292, 1036, 1328], Math.min(23, 1440 / words.series.length), { color: accent, align: 'right' });
  }
  const secondLabel = !style && words.tag && words.series && words.tag !== words.series ? words.series : '';
  const footer = [secondLabel, words.source ? `Source: ${words.source}` : '', `Photo: ${words.credit}`].filter(Boolean);
  shape([44, 1208, current ? 985 : 1036, 1211], accent);
  footer.forEach((value, index) => box(value, [44, 1220 + index * 36, current ? 985 : 1036, 1253 + index * 36], Math.min(23, 1430 / value.length)));
  const focus = /^\s*(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%\s*$/.exec(cover.focus || '');
  const anchor = n => n < 33 ? 0 : n > 66 ? 2 : 1;
  return { layout, photoFrame, background: skin, photoFit: preserve ? 'contain' : 'cover', photoAlign: preserve ? 4 : focus ? 3 * anchor(+focus[2]) + anchor(+focus[1]) : 1, text, shapes };
}

async function photoAspect(source) {
  try {
    const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries',
      'stream=width,height', '-of', 'json', source], { timeout: 4_000 });
    const { width, height } = JSON.parse(stdout).streams[0];
    return width / height || 1;
  } catch { return 1; }
}

async function accepted(directory, key, layout) {
  try {
    const [png, jpg] = await Promise.all(['plate.png', 'plate.jpg'].map(file => readFile(path.join(directory, file))));
    const manifest = JSON.parse(await readFile(path.join(directory, 'manifest.json'), 'utf8'));
    if (manifest.key !== key || manifest.layout !== layout || manifest.sha !== hash(png) || manifest.jpgSha !== hash(jpg) ||
        png.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || png.readUInt32BE(16) !== 1080 || png.readUInt32BE(20) !== 1350 ||
        jpg.subarray(0, 3).toString('hex') !== 'ffd8ff') return null;
    const names = ['plate.designcraft', 'plate.pdf'];
    await Promise.all(names.map(file => access(path.join(directory, file))));
    const rel = file => `craft/${key}/${file}`;
    return { key, layout, file: rel('plate.png'), sha: manifest.sha, jpg: rel('plate.jpg'), jpgSha: manifest.jpgSha,
      project: rel('plate.designcraft'), proof: rel('plate.pdf'), manifest: rel('manifest.json') };
  } catch { return null; }
}

async function render(tools, directory, key, post, slide, words, bytes, aspect, layout) {
  const outer = path.dirname(directory);
  await mkdir(outer, { recursive: true });
  if ((await lstat(outer)).isSymbolicLink()) return null;
  const existing = await accepted(directory, key, layout);
  if (existing) return existing;
  const work = await mkdtemp(path.join(outer, '.native-'));
  const invoke = (tool, args, env = process.env) => run(tool, args, { timeout: 18_000, maxBuffer: 2 ** 25, env });
  try {
    let image = path.join(work, `source${path.extname(slide.photo).toLowerCase()}`);
    await writeFile(image, bytes);
    const preparation = [];
    if (tools.light) {
      const corrected = path.join(work, 'developed.png');
      try {
        await invoke(tools.light, ['render', image, '-o', corrected, '--size', '2000', '--opt', 'metadata=none']);
        image = corrected; preparation.push('LightCraft');
      } catch (error) { debug(error); }
    }
    if (tools.photo) {
      const pressed = path.join(work, 'prepared.png');
      try {
        await invoke(tools.photo, ['convert', image, pressed, '--metadata', 'none', '--no-gpu']);
        image = pressed; preparation.push('PhotoCraft');
      } catch (error) { debug(error); }
    }
    const output = path.join(work, 'result');
    for (const reduction of [1, 0.86]) {
      const art = artDirection(post, slide, words, aspect, reduction);
      if (!art) return null;
      const plan = { ...art, photo: image, credit: words.credit, jpeg: true, fonts: bundled.map(file => path.join(fontDir, file)) };
      const recipe = path.join(work, 'plan.json');
      await writeFile(recipe, JSON.stringify(plan));
      try {
        await invoke(process.execPath, [path.join(checkout, 'tools/storytold/edit.mjs'), 'plate', recipe, output],
          { ...process.env, STORYTOLD_DESIGNCRAFT_CLI: tools.design });
        break;
      } catch (error) {
        if (reduction !== 1 || !error.stderr?.includes('Some text does not fit')) throw error;
      }
    }
    const verification = [];
    if (tools.pdf) {
      const { stdout } = await invoke(tools.pdf, ['text', path.join(output, 'plate.pdf')]);
      const extracted = stdout.replace(/\s+/gu, '');
      for (const value of [words.headline, words.big, words.credit, words.tag, words.source, words.series].filter(Boolean)) {
        if (!extracted.includes(value.replace(/\s+/gu, ''))) throw new Error('PDF proof is missing cover wording or credits.');
      }
      verification.push('PDFCraft');
    }
    if (tools.audit) {
      try {
        const { stdout } = await invoke(tools.audit, ['--deep', '--project', path.join(work, 'audit'), 'core-archive-show', '--path', output],
          { ...process.env, CRAFT_ANYTHING_CONFIG_DIR: path.join(work, 'audit-config') });
        const audit = JSON.parse(stdout);
        if (!audit.result?.entries?.some(file => file.path.startsWith('plate.designcraft!/assets/'))) throw new Error('Incomplete package inventory.');
        verification.push('Craft Anything');
      } catch (error) { debug(error); }
    }
    const [png, jpg] = await Promise.all(['plate.png', 'plate.jpg'].map(file => readFile(path.join(output, file))));
    const manifest = { key, layout, photo: slide.photo, ...words, design: 'DesignCraft', preparation, verification, sha: hash(png), jpgSha: hash(jpg) };
    await writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    await Promise.all(licenses.map(file => copyFile(path.join(fontDir, file), path.join(output, 'Document Fonts', file))));
    if (!await accepted(output, key, layout)) return null;
    try { await rename(output, directory); } catch (error) { if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error; }
    return accepted(directory, key, layout);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Returns verified, local paths relative to the draft's directory, before or after the ordinary export. */
export async function craftCover(post) {
  if (process.env.STORYTOLD_COVER === 'off' || post?.status !== 'draft' || post.attempt) return null;
  const slide = post.slides?.[0];
  if (!slide || slide.archivePhoto || !supported.has(slide.type) || typeof slide.photo !== 'string' || !slide.photo.startsWith('photos/')) return null;
  const words = coverText(post, slide);
  if (!words) return null;
  try {
    const design = await executable('designcraft-cli', process.env.STORYTOLD_DESIGNCRAFT_CLI);
    if (!design) return null;
    const [postPath, photoRoot, source] = await Promise.all([
      realpath(postDir(post.id)), realpath(path.join(ROOT, 'photos')), realpath(path.resolve(ROOT, slide.photo))
    ]);
    if (!inside(await realpath(path.join(ROOT, 'posts')), postPath) || !inside(photoRoot, source)) return null;
    const info = await lstat(source);
    if (!info.isFile() || info.size === 0 || info.size > 35 * 2 ** 20 || !/\.(png|jpe?g|webp|avif|tiff?)$/i.test(source)) return null;
    const [aspect, bytes] = await Promise.all([photoAspect(source), readFile(source)]);
    const art = artDirection(post, slide, words, aspect, 1);
    if (!art) return null;
    const key = hash(JSON.stringify([version, slide.photo, hash(bytes), art, words]));
    const directory = path.join(postPath, 'craft', key);
    if (!inFlight.has(directory)) {
      const tools = async () => ({ design,
        light: await executable('lightcraft-cli', process.env.STORYTOLD_LIGHTCRAFT_CLI),
        photo: await executable('photocraft-cli', process.env.PHOTOCRAFT_CLI),
        pdf: await executable('pdfcraft-cli', process.env.STORYTOLD_PDFCRAFT_CLI),
        audit: await executable('craft-anything-cli', process.env.STORYTOLD_CRAFT_ANYTHING_CLI ||
          (process.platform === 'darwin' ? path.join('/Applications', 'Craft Anything.app', 'Contents', 'MacOS', 'craft-anything-cli') : undefined))
      });
      const pending = tools().then(found => render(found, directory, key, post, slide, words, bytes, aspect, art.layout)).finally(() => inFlight.delete(directory));
      inFlight.set(directory, pending);
    }
    return await inFlight.get(directory);
  } catch (error) {
    debug(error);
    return null;
  }
}
