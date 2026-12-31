// Chain 6: Studio Editorial & Multimodal Slide Coherence Gate (2-Call Jev Chain).
// Call 1 (copy): Evaluates cover hook, voice fit, closing question, payoff, and overall quality score (0..3).
// Call 2 (multimodal): Evaluates rendered slide images against each slide's copy & alt text
//                      (photoMatchesCopy, textLegible, altMissesVisual).
// Posts with a look also get the strict art review from look-review.mjs, the one the writer has to pass.
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { settings } from './creation-settings.mjs';
import { sequence, reviewCreative } from './creative-review.mjs';
import { meter, markOf, reviewInputs } from './review.mjs';
import { image, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q } from './jev-prompts.mjs';
import { postDir, readPost, editPost } from './store.mjs';
import { listAssets } from './assets.mjs';
import { readiness } from './readiness.mjs';
import { mediaProblem } from './check.mjs';
import { sourceOf, versionOf } from './render.mjs';
import { altOf } from './alt.mjs';
import { logDecision } from './decisions.mjs';
import { reviewLook } from './look-review.mjs';
import { lookOf } from '../studio/looks.mjs';
import { copyFields } from '../studio/copy.mjs';

const run = promisify(execFile);

async function slideJpeg(file, { width = 540, crop = '' } = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), 'hq-gate-'));
  try {
    const out = path.join(dir, 'slide.jpg');
    await run('ffmpeg', ['-y', '-v', 'error', '-i', file, '-frames:v', '1', '-vf', `${crop}scale='min(${width},iw)':-2`, '-q:v', '4', out], { timeout: 25000 });
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function slideCopySummary(s) {
  return copyFields(s)
    .filter(([k]) => k !== 'alt')
    .map(([, v]) => [v].flat(3).filter(Boolean).join(' '))
    .filter(Boolean)
    .join(' · ')
    .slice(0, 320);
}

/**
 * Runs the 2-call Studio Editorial & Visual Coherence Gate on a saved post.
 */
export async function checkStudioPost(id, { jevAsk, renderImage = slideJpeg } = {}) {
  const post = await readPost(id);
  const original = JSON.stringify(post);
  const budget = meter(await settings());
  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? budget.run : null);
  if (!fn) throw Object.assign(new Error('OPENROUTER_API_KEY is not set.'), { code: 409 });

  const slidesSummary = (post.slides || []).map((s, i) => ({
    slide: i + 1,
    type: s.type,
    copy: slideCopySummary(s),
    alt: altOf(s),
    hasPhoto: !!(s.photo || s.file),
  }));

  // Call 1: Copy & editorial flow
  const q1 = {
    coverHook: Q.studioCoverHook(),
    voiceFit: Q.studioVoiceFit(),
    closingQuestion: Q.studioClosingQuestion(),
    payoff: Q.studioPayoff(),
    quality: Q.studioQualityScore(),
  };
  const r1 = await fn({
    domain: 'Buckets HQ NBA Instagram carousel editorial review.',
    title: post.title,
    pillar: post.pillar,
    format: post.format,
    slides: slidesSummary,
    caption: post.caption || '',
    hashtags: post.hashtags || [],
  }, q1, { signal: AbortSignal.timeout(20000) });
  validateAnswers(q1, r1.answers);

  let totalCost = r1.cost || 0;
  const copy = {
    coverHook: Number(r1.answers.coverHook.noul.toFixed(2)),
    voiceFit: Number(r1.answers.voiceFit.noul.toFixed(2)),
    closingQuestion: Number(r1.answers.closingQuestion.noul.toFixed(2)),
    payoff: Number(r1.answers.payoff.noul.toFixed(2)),
    qualityScore: Number(r1.answers.quality.score.toFixed(2)),
    qualityLevels: r1.answers.quality.probabilities,
  };

  // Call 2: Multimodal visual coherence across ALL exported slide renders (batched in groups of 6)
  const slideChecks = [], notes = [];
  const staleExport = !post.export?.files?.length || post.export.of !== sourceOf(post);
  const exported = staleExport ? [] : post.export.files;
  let loadedCount = 0;
  const pictures = [];

  for (let start = 0; start < exported.length; start += 6) {
    const batch = exported.slice(start, start + 6);
    const visualState = { domain: 'Buckets HQ rendered Instagram slide visual & alt-text inspection.', title: post.title };
    const q2 = {};
    const loadedBatch = [];
    for (let j = 0; j < batch.length; j++) {
      const f = batch[j];
      const rel = f.poster || f.file;
      if (!rel) continue;
      const full = path.join(postDir(id), 'export', rel);
      if (!existsSync(full)) continue;
      try {
        const buf = await renderImage(full);
        if (f.poster) {
          const clip = await sequence(path.join(postDir(id),'export',f.file),post.slides[f.slide]?.moment);
          visualState['sequence_' + (f.slide+1)] = clip.frames;
          if (clip.audio) notes.push('Check the audio on slide ' + (f.slide+1) + '.');
        }
        pictures.push(buf);
        const slideIdx = Number.isInteger(f.slide) ? f.slide : start + j;
        const meta = slidesSummary[slideIdx] || { slide: slideIdx + 1, copy: '', alt: '', hasPhoto: false };
        visualState[`slide_${meta.slide}`] = image(buf);
        q2[`leg_${meta.slide}`] = Q.studioTextLegible(meta.slide);
        q2[`alt_${meta.slide}`] = Q.studioAltMissesVisual(meta.slide, meta.alt);
        if (meta.hasPhoto) {
          q2[`match_${meta.slide}`] = Q.studioPhotoMatchesCopy(meta.slide, meta.copy);
        }
        loadedBatch.push(meta);
      } catch {
        // Skip unreadable slide export; reflected in visualChecked < visualExpected below
      }
    }
    if (loadedBatch.length) {
      const r2 = await fn(visualState, q2, { signal: AbortSignal.timeout(30000) });
      validateAnswers(q2, r2.answers);
      totalCost += r2.cost || 0;
      loadedCount += loadedBatch.length;
      for (const meta of loadedBatch) {
        const legible = Number(r2.answers[`leg_${meta.slide}`].noul.toFixed(2));
        const altGap = Number(r2.answers[`alt_${meta.slide}`].noul.toFixed(2));
        const photoMatch = q2[`match_${meta.slide}`] ? Number(r2.answers[`match_${meta.slide}`].noul.toFixed(2)) : null;
        const notes = [];
        if (legible < JEV_THRESHOLDS.studioPass) notes.push('Text may be clipped, low contrast, or covering a face.');
        if (photoMatch !== null && photoMatch < JEV_THRESHOLDS.studioPass) notes.push('Photo may not match the slide copy or era.');
        if (altGap >= 0.70) notes.push('Alt text misses an important visual detail — consider adding custom alt text.');
        slideChecks.push({ slide: meta.slide, legible, photoMatch, altGap, notes });
      }
    }
  }

  if (copy.qualityScore < 1.8) notes.push(`Overall editorial readiness (${copy.qualityScore}/3) is below publish threshold — tighten hook, pacing, or payoff.`);
  if (copy.coverHook < JEV_THRESHOLDS.studioPass) notes.push('Cover hook could be sharper: name a concrete number or tension without spoiling slide 2.');
  if (copy.voiceFit < JEV_THRESHOLDS.studioPass) notes.push('Copy sounds slightly stiff or generic — tighten into plain fan voice.');
  if (copy.closingQuestion < 0.65) notes.push('Finish on the detail that matters. Cut generic prompts for replies.');
  if (copy.payoff < JEV_THRESHOLDS.studioPass) notes.push('Check slide pacing: make sure each swipe adds a new beat and the ending lands.');
  if (staleExport) notes.push('Export is missing or out of date — save and export slides first so Jev can inspect the rendered images.');
  else if (loadedCount < exported.length) notes.push(`Only inspected ${loadedCount} of ${exported.length} exported slide images.`);
  for (const sc of slideChecks) {
    for (const n of sc.notes) notes.push(`Slide ${sc.slide}: ${n}`);
  }

  const visualComplete = !staleExport && exported.length > 0 && loadedCount === exported.length;
  let art = null;
  if (visualComplete && lookOf(post).look) {
    const lead = path.join(postDir(id), 'export', exported[0].poster || exported[0].file);
    art = await renderImage(lead, { width: 384, crop: 'crop=ih*3/4:ih,' })
      .then(cover => reviewLook({ post, cover, slides: pictures }, (state, qs) => fn(state, qs, { signal: AbortSignal.timeout(30000) }))).catch(() => null);
    totalCost += art?.cost || 0;
    if (!art) notes.push('The art review is unavailable. Look over the slides yourself.');
    else if (art.grade === 'no') notes.push(...art.feedback.map(fix => `Art: ${fix}`));
  }
  const missing = mediaProblem(post.slides, post.originalIdea);
  if (missing) notes.push(missing);
  const passed = copy.payoff >= JEV_THRESHOLDS.studioPass && !missing && visualComplete &&
    (!lookOf(post).look || art?.grade === 'yes') && copy.qualityScore >= 1.8 && copy.coverHook >= .60 && copy.voiceFit >= .60 &&
    slideChecks.every(sc => sc.legible >= .60 && (sc.photoMatch === null || sc.photoMatch >= .60));
  let reviewed = post;
  if (post.production && visualComplete && post.status === 'draft' && !post.hosted && !post.attempt && !post.shelf) {
    const creative = await reviewCreative(post,{request:fn}).catch(() => null);
    totalCost += creative?.cost || 0;
    reviewed = await editPost(id, current => {
      if (JSON.stringify(current) !== original) throw Object.assign(Error('Draft changed during review. Reopen it.'),{code:409});
      current.production.studioReview = {
        at:new Date().toISOString(), inputs:reviewInputs(post), version:versionOf(post), mark:markOf(post),
        art, creative, promise:creative?.promise, passed, usage:budget.usage,
      };
    });
  }
  const summary = readiness(reviewed, await listAssets());
  notes.push(...summary.issues);
  const ready = summary.ready && passed;

  await logDecision({
    question: `Studio Gate checked "${post.title}" (${loadedCount}/${exported.length} rendered slides)`,
    picked: `${ready ? 'Ready' : staleExport ? 'Needs export' : 'Needs polish'} · quality ${copy.qualityScore}/3 · ${notes.length} notes`,
    tool: 'jev-studio-gate',
  }).catch(() => {});

  return {
    postId: id, saved:reviewed !== post,
    title: post.title,
    ready,
    staleExport,
    visualChecked: loadedCount,
    visualExpected: exported.length,
    model: r1.model,
    cost: Number(totalCost.toFixed(6)),
    copy,
    slides: slideChecks,
    art,
    notes,
  };
}
