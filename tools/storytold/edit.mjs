#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, renameSync, rmSync, mkdtempSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const width = 1080;
const height = 1350;
const fps = 30;

function run(tool, args) {
  try {
    return execFileSync(tool, args, {
      encoding: 'utf8', timeout: 180_000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error(`Install ${tool} and make it available on PATH.`);
    throw new Error(`${tool} failed. ${error.stderr?.trim() || error.message}`, { cause: error });
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function sourcePath(directory, file) {
  assert(typeof file === 'string' && file.trim(), 'Supply a local source path.');
  const source = path.resolve(directory, file);
  assert(statSync(source).isFile(), 'The media source must be a file.');
  return source;
}

function rectWithin(rect) {
  return Array.isArray(rect) && rect.length === 4 && rect.every(Number.isFinite) &&
    rect[0] >= 0 && rect[1] >= 0 && rect[2] > rect[0] && rect[3] > rect[1] &&
    rect[2] <= width && rect[3] <= height;
}

function color(value) {
  assert(typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value), 'Use #rrggbb colors.');
  return value;
}

function renderPlate(plan, directory, out) {
  let photo = sourcePath(directory, plan.photo);
  assert(rectWithin(plan.photoFrame), 'Set photoFrame to [left, top, right, bottom] inside the 1080×1350 page.');
  assert(!plan.photoFit || ['cover', 'contain'].includes(plan.photoFit), 'Choose cover or contain for the photo fit.');
  assert(Number.isInteger(plan.photoAlign ?? 4) && (plan.photoAlign ?? 4) >= 0 && (plan.photoAlign ?? 4) <= 8,
    'Set photoAlign to a number from 0 to 8, counting anchors row by row from the top left.');
  assert(typeof plan.credit === 'string' && plan.credit.trim(), 'Include the photo credit.');
  assert(Array.isArray(plan.text) && plan.text.length >= 1 && plan.text.length <= 12,
    'Include between one and twelve text frames.');

  if (plan.exposure !== undefined) {
    assert(Number.isFinite(plan.exposure) && Math.abs(plan.exposure) <= 1, 'Exposure adjustment must be between -1 and 1 EV.');
    const developed = path.join(out, 'developed.jpg');
    run('lightcraft-cli', ['render', photo, '-o', developed, '--set', `light.exposure=${plan.exposure}`, '--opt', 'metadata=none', '--size', '2160']);
    photo = developed;
  }

  const args = [];
  let step = 0;
  const cmd = (id, params) => {
    args.push('--cmd', `${id}=${JSON.stringify(params)}`);
    return `$${step++}`;
  };

  cmd('file.new', { intent: 'web', width, height, pages: 1, facingPages: false, margins: 0 });
  const fontFiles = [];
  if (plan.fonts !== undefined) {
    assert(Array.isArray(plan.fonts) && plan.fonts.length > 0 && plan.fonts.length <= 8, 'Supply up to eight local font file paths.');
    for (const file of plan.fonts) {
      const source = sourcePath(directory, file);
      const name = path.basename(source);
      assert(/\.(otf|ttf)$/i.test(name) && !fontFiles.some(font => font.path === name), 'Supply unique .otf or .ttf files.');
      const bytes = readFileSync(source);
      assert(bytes.length <= 2 * 1024 * 1024, 'Each font must be at most 2 MiB.');
      fontFiles.push({ path: name, bytes });
    }
    // The run CLI passes parameters through argv. Use a local document-fonts folder for binaries.
    const fontsDir = path.join(out, 'Document Fonts');
    mkdirSync(fontsDir);
    for (const { path: name, bytes } of fontFiles) writeFileSync(path.join(fontsDir, name), bytes);
    const blank = path.join(out, 'fonts.designcraft');
    run(process.env.STORYTOLD_DESIGNCRAFT_CLI || 'designcraft-cli', ['run', ...args, '--export', blank]);
    args.splice(0, args.length, '--in', blank);
    step = 0;
  }
  cmd('swatch.create', { name: 'Background', color: color(plan.background) });
  const background = cmd('frame.create', { rect: [0, 0, width, height] });
  cmd('object.fill', { ids: [`${background}.id`], swatch: 'Background' });
  const frame = cmd('frame.create', { rect: plan.photoFrame, content: 'graphic' });
  cmd('object.rename', { id: `${frame}.id`, name: 'Source photograph' });
  cmd('file.place', { path: photo, frame: `${frame}.id`, embed: true });
  cmd('object.fittingOptions', { ids: [`${frame}.id`], align: plan.photoAlign ?? 4 });
  cmd('object.fit', { ids: [`${frame}.id`], mode: plan.photoFit === 'contain' ? 'fitProportionally' : 'fillProportionally' });

  for (const [index, shape] of (plan.shapes ?? []).entries()) {
    assert(rectWithin(shape.rect), `Shape ${index + 1} must fit on the page.`);
    const swatch = `Shape ${index + 1}`;
    cmd('swatch.create', { name: swatch, color: color(shape.color) });
    const item = cmd('frame.create', { rect: shape.rect, shape: shape.kind ?? 'rectangle' });
    cmd('object.fill', { ids: [`${item}.id`], swatch });
    if (shape.opacity !== undefined) cmd('object.opacity', { ids: [`${item}.id`], opacity: shape.opacity });
  }

  for (const [index, item] of plan.text.entries()) {
    assert(rectWithin(item.rect), `Text frame ${index + 1} is outside the page or empty.`);
    assert(typeof item.value === 'string' && item.value.trim() && Buffer.byteLength(item.value) <= 1000,
      `Text frame ${index + 1} needs 1–1000 UTF-8 bytes of wording.`);
    assert(Number.isFinite(item.size) && item.size >= 14 && item.size <= 240,
      `Text frame ${index + 1} needs a font size between 14 and 240.`);
    const swatch = `Text ${index + 1}`;
    cmd('swatch.create', { name: swatch, color: color(item.color) });
    const text = cmd('frame.create', { rect: item.rect, content: 'text', text: item.value, caret: true });
    cmd('object.rename', { id: `${text}.id`, name: item.value.slice(0, 70) });
    cmd('text.select', { story: `${text}.story`, anchor: 0, focus: Buffer.byteLength(item.value) });
    cmd('type.char', { attrs: { fontFamily: item.font ?? 'Helvetica Neue', fontStyle: item.style ?? 'Regular', size: item.size, tracking: item.tracking, leading: item.leading && { kind: 'points', value: item.leading }, fill: swatch } });
    cmd('type.para', { attrs: { hyphenate: false, align: item.align } });
  }

  cmd('document.inspect', {});
  const project = path.join(out, 'plate.designcraft');
  const proof = run(process.env.STORYTOLD_DESIGNCRAFT_CLI || 'designcraft-cli', ['run', ...args, '--export', project]).trim().split('\n').map(line => JSON.parse(line));
  assert(!proof.some(result => result.warnings?.length), 'DesignCraft reported a font or document warning. Check the requested fonts.');
  const document = proof.findLast(result => Array.isArray(result.stories));
  assert(document?.stories.length === plan.text.length, 'DesignCraft did not produce all text frames.');
  assert(document.stories.every(story => !story.overset), 'Some text does not fit. Adjust the wording, frame or type size.');
  const exports = run(process.env.STORYTOLD_DESIGNCRAFT_CLI || 'designcraft-cli', ['run', '--in', project, '--export', path.join(out, 'plate.png'), '--export', path.join(out, 'plate.pdf'),
    ...(plan.jpeg ? ['--export', path.join(out, 'plate.jpg')] : [])]).trim().split('\n').map(line => JSON.parse(line));
  for (const ext of plan.jpeg ? ['png', 'jpg'] : ['png']) {
    assert(exports.some(result => result.wrote?.endsWith(`.${ext}`) && result.width === width && result.height === height),
      `DesignCraft did not export a 1080×1350 ${ext.toUpperCase()}.`);
  }
  assert(!exports.some(result => result.warnings?.length), 'DesignCraft reported a PDF export warning.');
  return { photo: sourcePath(directory, plan.photo), credit: plan.credit, width, height, project: 'plate.designcraft', preview: 'plate.png', proof: 'plate.pdf', ...(plan.jpeg && { jpeg: 'plate.jpg' }) };
}

function renderClip(plan, directory, out) {
  const source = sourcePath(directory, plan.source);
  const fit = plan.fit ?? 'cover';
  assert(fit === 'cover' || fit === 'contain', 'Choose cover or contain for clip fit.');
  assert(typeof plan.credit === 'string' && plan.credit.trim(), 'Include the clip credit.');
  assert(Number.isInteger(plan.startFrame) && Number.isInteger(plan.frames) && plan.startFrame >= 0 && plan.frames >= 1 && plan.frames <= 30 * fps,
    'Supply startFrame ≥ 0 and 1–900 frames at 30 fps.');
  const project = path.join(out, 'clip.fcproj');
  const dataDir = path.join(out, 'filmcraft-data');
  mkdirSync(dataDir);
  const command = (id, params) => ['exec', id, JSON.stringify(params)];
  const flags = ['--data-dir', dataDir];
  const edit = (id, params) => JSON.parse(run('filmcraft-cli', [...flags, '--project', project, '--save', ...command(id, params)]));
  const imported = JSON.parse(run('filmcraft-cli', [...flags, '--save-as', project, ...command('file.import', { paths: [source] })]));
  assert(imported.items?.length === 1, 'FilmCraft did not import the clip.');
  edit('file.newSequence', { name: 'Clip select', width, height, fps, video: 1, audio: 1, fromItem: imported.items[0] });
  const inspect = JSON.parse(run('filmcraft-cli', [...flags, '--project', project, 'inspect', 'sequence']));
  const clip = inspect.video?.[0]?.items?.[0]?.clip;
  assert(clip != null, 'FilmCraft did not add a video clip to the timeline.');
  assert(plan.startFrame + plan.frames <= inspect.durationFrames, 'The requested range extends beyond the source clip.');
  edit(fit === 'cover' ? 'clip.fillFrame' : 'clip.fitToFrame', { clips: [clip] });

  if (plan.position !== undefined) {
    assert(Array.isArray(plan.position) && plan.position.length === 2 && plan.position.every(Number.isFinite),
      'Supply the center of the image in sequence pixels as position: [x, y].');
    edit('effects.setParam', { clip, effect: 'motion', param: 'position', value: plan.position });
  }

  // FilmCraft floors both endpoints to inclusive frame indices. Pass seconds inside each endpoint frame.
  const start = ((plan.startFrame + 0.25) / fps).toFixed(8);
  const end = ((plan.startFrame + plan.frames - 0.25) / fps).toFixed(8);
  const exported = JSON.parse(run('filmcraft-cli', [...flags, '--project', project, 'export', path.join(out, 'clip.mp4'),
    '--format', 'h264', '--start', start, '--end', end, '--no-audio', '--gpu-rendering', 'off']));
  assert(exported.result?.frames === plan.frames, `FilmCraft exported ${exported.result?.frames ?? '?'} of ${plan.frames} requested frames.`);
  assert(!exported.warnings?.length && !exported.offlineMedia?.length, 'FilmCraft reported an export warning or offline media.');

  const probe = JSON.parse(run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height', '-of', 'json', path.join(out, 'clip.mp4')]));
  assert(probe.streams.length === 1 && probe.streams[0].codec_name === 'h264' &&
    probe.streams[0].width === width && probe.streams[0].height === height, 'FilmCraft did not export a silent 1080×1350 H.264 clip.');
  rmSync(dataDir, { recursive: true });
  return { source, credit: plan.credit, startFrame: plan.startFrame, frames: plan.frames, fit, fps, width, height, audio: false, project: 'clip.fcproj', preview: 'clip.mp4' };
}

export function renderEdit(kind, planFile, destination) {
  const render = { plate: renderPlate, clip: renderClip }[kind];
  assert(typeof render === 'function' && ['plate', 'clip'].includes(kind), 'Choose plate or clip.');
  const plan = JSON.parse(readFileSync(planFile, 'utf8'));
  const out = path.resolve(destination);
  mkdirSync(out);
  let staging;
  try {
    staging = mkdtempSync(path.join(out, '.render-'));
    const deliverables = render(plan, path.dirname(path.resolve(planFile)), staging);
    writeFileSync(path.join(staging, 'manifest.json'), JSON.stringify(deliverables, null, 2) + '\n');
    const files = [deliverables.project, deliverables.preview, deliverables.proof, deliverables.jpeg].filter(Boolean);
    if (kind === 'plate' && Array.isArray(plan.fonts)) cpSync(path.join(staging, 'Document Fonts'), path.join(out, 'Document Fonts'), { recursive: true });
    for (const file of [...files, 'manifest.json']) renameSync(path.join(staging, file), path.join(out, file));
    rmSync(staging, { recursive: true });
    return deliverables;
  } catch (error) {
    rmSync(out, { recursive: true, force: true });
    throw error;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [kind, plan, out] = process.argv.slice(2);
  try {
    assert(process.argv.length === 5, 'Usage: node tools/storytold/edit.mjs plate|clip plan.json new-output-directory');
    console.log(JSON.stringify(renderEdit(kind, plan, out), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
