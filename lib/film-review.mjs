// Optional local preview for judging a selected clip against a centered 4:5 crop.
import { execFile } from 'node:child_process';
import { access, mkdir, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { constants } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { p } from './store.mjs';

const exec = promisify(execFile);
const fps = 30;
const sheetWidth = 666, sheetHeight = 898;
const frameHeight = 240, sourceWidth = 410, cropWidth = 192;
const sourceX = 16, cropX = 458;
const rowY = index => 94 + index * 268;

async function tool(name, override) {
  const choices = override ? [override] : [
    path.join(homedir(), 'Library', 'Application Support', 'Buckets HQ', 'tools', name),
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir, name)),
  ];
  for (const file of choices) {
    if (file === 'off') continue;
    if (await access(file, constants.X_OK).then(() => true, () => false)) return path.resolve(file);
  }
  return null;
}

const run = (file, args, cwd, timeout = 7000) => exec(file, args, { cwd, timeout, maxBuffer: 2 * 1024 * 1024, killSignal: 'SIGKILL' });
const seconds = frame => (frame / fps).toFixed(8);
const step = (id, params) => [id, JSON.stringify(params)];

async function filmSelect(film, source, scratch, first, end) {
  const data = path.join(scratch, 'data');
  const project = path.join(scratch, 'preview.fcproj');
  const cropped = path.join(scratch, 'crop.mp4');
  await mkdir(data);
  const call = async (...args) => JSON.parse((await run(film, ['--data-dir', data, ...args], scratch)).stdout);
  const edit = (id, params) => call('--project', project, '--save', 'exec', ...step(id, params));
  const imported = await call('--save-as', project, 'exec', ...step('file.import', { paths: [source] }));
  if (imported.items?.length !== 1) return null;
  await edit('file.newSequence', { name: 'Crop review', width: 480, height: 600, fps, video: 1, audio: 1, fromItem: imported.items[0] });
  const sequence = await call('--project', project, 'inspect', 'sequence');
  const clip = sequence.video?.[0]?.items?.[0]?.clip;
  if (clip == null || end > sequence.durationFrames) return null;
  await edit('clip.fillFrame', { clips: [clip] });
  // FilmCraft includes the last endpoint frame. Keep both timestamps inside their respective frames.
  const result = JSON.parse((await run(film, [
    '--data-dir', data, '--project', project, 'export', cropped, '--format', 'h264',
    '--start', seconds(first + .25), '--end', seconds(end - .25), '--no-audio', '--gpu-rendering', 'off',
  ], scratch, 30_000)).stdout);
  if (result.result?.frames !== end - first || result.warnings?.length || result.offlineMedia?.length) return null;
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries',
    'stream=codec_type,codec_name,width,height,nb_frames', '-of', 'json', cropped], scratch);
  const { streams } = JSON.parse(stdout);
  const [stream] = streams;
  if (streams.length !== 1 || stream.codec_type !== 'video' || stream.codec_name !== 'h264' ||
      stream.width !== 480 || stream.height !== 600 || Number(stream.nb_frames) !== end - first) return null;
  return cropped;
}

async function overlay(effect, directory, first, end, samples) {
  const file = path.join(directory, 'labels.png');
  const args = ['run', ...step('comp.new', { name: 'Clip review labels', width: sheetWidth, height: sheetHeight, frameRate: fps, duration: 1 })];
  const label = (text, x, y, size, fill = '#ffffff') => args.push(...step('layer.newText', {
    text, position: [x, y], font: 'Helvetica Neue', style: 'Bold', size, fill,
  }));
  label('CLIP REVIEW   /   SILENT', 333, 28, 24);
  label(`Selected source range  ${(first / fps).toFixed(2)}–${(end / fps).toFixed(2)} s`, 333, 53, 14, '#b4c2ce');
  label('SOURCE FRAME', sourceX + sourceWidth / 2, 80, 16);
  label('CENTER CROP  4:5', cropX + cropWidth / 2, 80, 16, '#ffcf73');
  for (const [index, sample] of samples.entries()) {
    label(`${['START', 'MIDPOINT', 'END'][index]}   /   SOURCE ${(sample / fps).toFixed(2)} s`, 333, rowY(index) + 256, 15, '#b4c2ce');
  }
  args.push(...step('comp.saveFrameAs', { path: file, time: 0, transparent: true }));
  await run(effect, args, directory);
  return file;
}

async function sheet(source, cropped, labels, directory, first, samples) {
  const inputs = samples.flatMap(sample => [
    '-ss', seconds(Math.max(0, sample - .001)), '-i', source,
    '-ss', seconds(Math.max(0, sample - first - .001)), '-i', cropped,
  ]);
  const tiles = samples.flatMap((_, index) => {
    const fit = `scale=${sourceWidth}:${frameHeight}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,pad=${sourceWidth}:${frameHeight}:(ow-iw)/2:(oh-ih)/2:0x202833`;
    return [`[${2 * index}:v]${fit},setpts=PTS-STARTPTS[s${index}]`,
      `[${2 * index + 1}:v]scale=${cropWidth}:${frameHeight},setsar=1,setpts=PTS-STARTPTS[c${index}]`];
  });
  const slots = samples.flatMap((_, index) => [`${sourceX}_${rowY(index)}`, `${cropX}_${rowY(index)}`]).join('|');
  const layers = samples.map((_, index) => `[s${index}][c${index}]`).join('');
  const filter = [...tiles, `${layers}xstack=inputs=6:layout=${slots}:fill=0x151b22[frames]`,
    `[frames]pad=${sheetWidth}:${sheetHeight}:0:0:0x151b22[board];[board][6:v]overlay=0:0[out]`].join(';');
  const jpeg = path.join(directory, 'review.jpg');
  await run('ffmpeg', ['-nostdin', '-v', 'error', '-filter_complex_threads', '1', ...inputs, '-i', labels,
    '-filter_complex', filter, '-map', '[out]', '-frames:v', '1', '-an', '-q:v', '3', jpeg], directory);
  const data = await readFile(jpeg);
  return data[0] === 0xff && data[1] === 0xd8 ? data : null;
}

/** Builds a temporary, silent FilmCraft range and a labeled crop comparison. Unavailable previews return null. */
export async function filmReview(asset, { start, duration } = {}) {
  if (asset?.kind !== 'video' || !/^footage\/clips\/[^/\\]+\.(mp4|mov|m4v|webm|mkv)$/i.test(asset.file || '')) return null;
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration < 1 || duration > 60) return null;
  const first = Math.ceil(start * fps - 1e-8);
  const end = Math.ceil((start + duration) * fps - 1e-8);
  if (!Number.isSafeInteger(end)) return null;
  let directory;
  try {
    const [film, effect, source, library] = await Promise.all([
      tool('filmcraft-cli', process.env.FILMCRAFT_CLI), tool('effectcraft-cli', process.env.EFFECTCRAFT_CLI),
      realpath(p(asset.file)), realpath(p('footage', 'clips')),
    ]);
    if (!film || !effect || path.dirname(source) !== library || !(await stat(source)).isFile()) return null;
    directory = await mkdtemp(path.join(tmpdir(), 'hq-film-review-'));
    const samples = [first, first + Math.floor((end - first) / 2), end - 1];
    const cropped = await filmSelect(film, source, directory, first, end);
    if (!cropped) return null;
    const labels = await overlay(effect, directory, first, end, samples);
    return await sheet(source, cropped, labels, directory, first, samples);
  } catch {
    return null;
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}
