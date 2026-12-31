// Turns post.json into files you can upload: 01.jpg, 02.mp4, ...
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rm, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { requireLocal, ROOT, p, postDir, readPost, editPost, unapprove, withLock, config } from './store.mjs';
import { chooseCover } from './cover-choice.mjs';
import { openChrome } from './chrome.mjs';
import { press, plateReady } from './craft.mjs';
import { lookOf } from '../studio/looks.mjs';
import { slideHtml, slidePosition, TEMPLATES, W, H, clipArea, toneFor, seriesOf } from '../studio/templates.mjs';
const run = promisify(execFile), hash = x => createHash('sha256').update(x).digest('hex').slice(0, 24);

/** What the pictures were made from. When it no longer matches `export.of`, the pictures are out of date. */
export const sourceOf = post => { const { look, ink } = lookOf(post); return hash(JSON.stringify([post.slides.map(({ wanted, find, ...shown }) => shown), toneFor(post), seriesOf(post), ...(look ? [look, ink] : [])])); };
/** One exact version of a post: its slides, its words and its picture files. The owner approves or publishes this, and nothing else goes out. */
export const versionOf = post => hash(JSON.stringify([post.slides, captionText(post), post.export?.at, post.export?.of, (post.export?.files || []).map(f => [f.file, f.sha])]));
export const shaOf = hash;

// Asset paths in post.json are relative to the HQ folder and may not leave it.
export function inside(rel) {
  const full = path.resolve(ROOT, rel);
  if (full !== ROOT && !full.startsWith(ROOT + path.sep)) throw new Error(`Path is outside the HQ folder: ${rel}`);
  return full;
}
export async function probe(file) {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,width,height:format=duration', '-of', 'json', file]);
  const d = JSON.parse(stdout), v = d.streams.find(s => s.codec_type === 'video');
  if (!v) throw new Error('That file has no video track.');
  return { width: v.width, height: v.height, duration: +d.format.duration || 0, audio: d.streams.some(s => s.codec_type === 'audio') };
}
export async function cutClip({ src, overlay, out, start = 0, duration = 12, cropX = 0.5, cropY = 0.5, mute = false, area }) {
  const info = await probe(src);
  const { x, y, w, h } = area;
  start = Math.max(0, +start || 0); duration = Math.min(60, Math.max(1, +duration || 12));
  if (info.duration && start >= info.duration) throw new Error(`Start (${start}s) is past the end of the clip (${info.duration.toFixed(1)}s).`);
  if (info.duration) duration = Math.min(duration, info.duration - start);
  const cx = Math.min(1, Math.max(0, +cropX)), cy = Math.min(1, Math.max(0, +cropY)), sound = info.audio && !mute;
  const filter = `[0:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:(iw-${w})*${cx}:(ih-${h})*${cy},setsar=1,fps=30,pad=${W}:${H}:${x}:${y}[v];[v][1:v]overlay=0:0,format=yuv420p[o]`;
  await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(start), '-t', String(duration), '-i', src, '-i', overlay, ...(sound ? [] : ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']),
    '-filter_complex', filter, '-map', '[o]', '-map', sound ? '0:a:0' : '2:a', '-t', String(duration), '-c:v', 'libx264', '-preset', 'medium', '-crf', '19', '-profile:v', 'high',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', out], { maxBuffer: 1e7 });
}

const locks = new Map();
export function renderPost(id, onSlide, coverOptions) { // one render per post at a time
  const next = (locks.get(id) || Promise.resolve()).catch(() => {}).then(() => doRender(id, onSlide, coverOptions));
  locks.set(id, next); return next.finally(() => locks.get(id) === next && locks.delete(id));
}
async function doRender(id, onSlide, coverOptions) {
  const post = await readPost(id), { handle } = await config();
  requireLocal(post);
  const checkDraft = current => {
    if (coverOptions && (current.status !== 'draft' || current.attempt || current.shelf ||
      (coverOptions.revision && hash(JSON.stringify(current)) !== coverOptions.revision) ||
      hash(JSON.stringify(current)) !== hash(JSON.stringify(post))))
      throw Object.assign(Error('The draft changed. Reopen it before changing the cover.'), { code: 409 });
  };
  checkDraft(post);
  let cover;
  const dir = postDir(id), out = path.join(dir, 'export'), tmp = path.join(dir, `.export-${process.pid}`), of = sourceOf(post);
  await rm(tmp, { recursive: true, force: true }); await mkdir(tmp, { recursive: true });
  const chrome = await openChrome();
  const files = [], warnings = [], tone = toneFor(post);
  // A clip slide with no footage yet is left out of the export instead of shipping an empty frame.
  const ready = post.slides.map((s, i) => ({ s, i })).filter(({ s }) => !TEMPLATES[s.type]?.video || s.file);
  try {
    for (const [k, { s, i }] of ready.entries()) {
      const nn = String(k + 1).padStart(2, '0'), video = !!TEMPLATES[s.type]?.video;
      const asset = rel => { const f = inside(rel); if (!existsSync(f)) throw new Error(`Slide ${i + 1}: file not found, ${rel}`); return pathToFileURL(f).href.replaceAll("'", '%27'); };
      const draw = plate => slideHtml(s, { handle, tone, series: seriesOf(post), ...lookOf(post), ...slidePosition(post.slides, i), asset, plate, fonts: pathToFileURL(p('brand', 'fonts')).href, hole: true });
      // Drawing once shows which ink prints the look wants. Make those first, then draw with whatever could be made.
      const wants = []; draw((photo, finish) => { wants.push([photo, finish]); return ''; });
      await Promise.all(wants.map(want => press(...want)));
      const html = draw(plateReady);
      const { image, overflow, unclear, cut } = await chrome.shot(html, { width: W, height: H, transparent: video });
      if (i === 0 && s.type === 'cover' && s.photo && (coverOptions || post.export?.cover)) {
        const recipe = hash(of + hash(await readFile(inside(s.photo))));
        const chosen = await chooseCover(post, image, recipe, coverOptions, hash);
        if (chosen) cover = chosen.cover;
        if (cover?.selected) {
          await writeFile(path.join(tmp, `${nn}.jpg`), chosen.image);
          files.push({ slide: i, file: `${nn}.jpg` });
          await onSlide?.(files.length);
          continue;
        }
      }
      if (overflow.length) warnings.push(`Slide ${i + 1}: text is too long (${overflow.join(' / ')})`);
      if (cut.length) warnings.push(`Slide ${i + 1}: words run off the edge (${cut.join(' / ')})`);
      if (unclear.length) warnings.push(`Slide ${i + 1}: hard to read against what's behind it (${unclear.join(' / ')})`);
      if (video) {
        const src = inside(s.file); if (!existsSync(src)) throw new Error(`Slide ${i + 1}: clip not found, ${s.file}`);
        const png = path.join(tmp, `${nn}.png`); await writeFile(png, image);
        await cutClip({ ...s, area: clipArea(s), src, overlay: png, out: path.join(tmp, `${nn}.mp4`) });
        await rm(png);
        await run('ffmpeg', ['-y', '-v', 'error', '-ss', '0.5', '-i', path.join(tmp, `${nn}.mp4`), '-frames:v', '1', '-q:v', '3', path.join(tmp, `${nn}.poster.jpg`)]);
        files.push({ slide: i, file: `${nn}.mp4`, poster: `${nn}.poster.jpg` });
      } else { await writeFile(path.join(tmp, `${nn}.jpg`), image); files.push({ slide: i, file: `${nn}.jpg` }); }
      await onSlide?.(files.length);
    }
    await writeFile(path.join(tmp, 'caption.txt'), captionText(post));
    for (const f of files) f.sha = hash(await readFile(path.join(tmp, f.file)));
    // Swap the pictures and write down what they show in one go. Edits made while rendering are kept, and `of` tells that the pictures don't have them yet.
    return await withLock(`post+${id}`, async () => {
      const current = await readPost(id);
      requireLocal(current);
      checkDraft(current);
      // Previewing another option on an unchanged draft must leave the
      // reviewed version, its score and the actual upload files untouched.
      if (coverOptions?.mode === 'build' && cover && current.export?.of === of &&
          JSON.stringify(current.export.files) === JSON.stringify(files)) {
        return editPost(id, fresh => { fresh.export.cover = cover; });
      }
      await rm(out, { recursive: true, force: true }); await rename(tmp, out);
      return editPost(id, fresh => {
        fresh.export = { at: new Date().toISOString(), of, files, warnings, ...(cover && { cover }) };
        if (coverOptions?.revision) {
          delete fresh.score;
        }
        unapprove(fresh);
      });
    });
  } finally { await chrome.close(); await rm(tmp, { recursive: true, force: true }); }
}
export const captionText = post => [post.caption?.trim(), (post.hashtags || []).map(h => `#${h.replace(/^#/, '')}`).join(' ')].filter(Boolean).join('\n\n');

// Render disposable cover studies through the production templates. No post, export
// directory or review state is created. Only inspected photos reach this boundary.
export async function renderStudies(story,plans) {
  const {handle}=await config(), chrome=await openChrome();
  const results=[];
  try {
    for (const {look,ink,slide} of plans) {
      const slides=[slide,...story.slides.slice(1)];
      const post={...story,slides,look,ink};
      const html=slideHtml(slide,{handle,tone:toneFor(post),series:seriesOf(post),
        ...lookOf(post),...slidePosition(slides,0),fonts:pathToFileURL(p('brand','fonts')).href,
        asset:rel=>pathToFileURL(inside(rel)).href.replaceAll("'",'%27'),plate:plateReady,hole:true});
      const {image,overflow,unclear,cut}=await chrome.shot(html,{width:W,height:H});
      results.push({image,overflow,unclear,cut});
    }
    return results;
  } finally { await chrome.close(); }
}
