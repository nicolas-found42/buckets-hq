// Chain 5: Multimodal Photo & Clip Scout + Jev `box()` Auto-Focus Cropper.
// Stage 0: Anchor query against NBA Warehouse (player era & teams) so Jev knows e.g. T-Mac's Magic era.
// Stage 1: Batched text Jev screen (mediaAuthentic + mediaEraMatch) over search results.
// Stage 2: For top photo finalists, downloads thumbnails via SSRF-safe photos.mjs download(),
//          normalizes to >=384px JPEG, and runs multimodal Jev (visualWatermark + visualSubjectMatch +
//          visualVerticalCrop + visualFocusBox) to compute exact CSS `object-position` ("X% Y%") focus!
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ask, image, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q } from './jev-prompts.mjs';
import { extractPlayerMentions, playerDossier, warehouseStatus } from './warehouse.mjs';
import { download, recentPhoto } from './photos.mjs';
import { inside } from './render.mjs';

const run = promisify(execFile);

async function normalizeJpeg(source, minSide = 420) {
  const dir = await mkdtemp(path.join(tmpdir(), 'hq-scout-'));
  try {
    let from = source;
    if (Buffer.isBuffer(source)) {
      from = path.join(dir, 'in');
      await writeFile(from, source);
    }
    const out = path.join(dir, 'out.jpg');
    // Ensure >=384px on both sides so Jev never rejects narrow/tiny thumbnails, while preserving aspect ratio.
    const vf = `scale='if(lt(iw,ih),max(${minSide},min(640,iw)),-2)':'if(lt(iw,ih),-2,max(${minSide},min(640,ih)))',pad='max(iw,384)':'max(ih,384)':'(ow-iw)/2':'(oh-ih)/2':black`;
    await run('ffmpeg', ['-y', '-v', 'error', '-i', from, '-frames:v', '1', '-vf', vf, '-q:v', '4', out], { timeout: 25000 });
    return await readFile(out);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Converts a normalized TypeSafe box ({ left, right, top, bottom } in [0,1]) to CSS object-position ("X% Y%"). */
export function boxToFocus(b) {
  if (!b) return '50% 25%';
  const cx = Math.max(5, Math.min(95, Math.round(((b.left + b.right) / 2) * 100)));
  // Bias slightly toward the top of the face/upper-torso box so heads stay above cover headlines.
  const cy = Math.max(5, Math.min(95, Math.round((b.top + (b.bottom - b.top) * 0.35) * 100)));
  return `${cx}% ${cy}%`;
}

async function eraContextFor(query) {
  const st = await warehouseStatus().catch(() => ({ available: false }));
  if (!st?.available) return '';
  const { resolved } = extractPlayerMentions(query);
  if (!resolved.length) return '';
  const d = await playerDossier(resolved[0].canonical).catch(() => null);
  if (!d?.found) return '';
  const p = d.player;
  return `${p.name} played NBA seasons ${p.fromYear || '?'}-${p.toYear || '?'}${d.regularHighs?.[0] ? ` (peak game with ${d.regularHighs[0].team} in ${d.regularHighs[0].date})` : ''}.`;
}

/**
 * Scouts photo or clip search results with a 2-stage Jev chain.
 * For photos, also runs multimodal visual screening + Jev box() auto-focus on the top 4 candidates.
 */
export async function scoutMedia({ kind = 'photo', query = '', items = [], jevAsk, downloadFn = download, imageNorm = normalizeJpeg } = {}) {
  const list = Array.isArray(items) ? items.slice(0, 12) : [];
  if (!list.length) return { kind, query, jevChecked: true, picks: [] };

  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? ask : null);
  if (!fn) {
    return { kind, query, jevChecked: false, picks: [], error: 'OPENROUTER_API_KEY is not set.' };
  }

  // Stage 0: Warehouse era anchor
  const eraContext = await eraContextFor(query);

  // Stage 1: Batched text metadata screen
  const q1 = {};
  list.forEach((it, i) => {
    const meta = [it.name || it.title, it.by || it.from, it.about, it.date, it.licence].filter(Boolean).join(' · ').slice(0, 260);
    q1[`auth_${i}`] = Q.mediaAuthentic(meta, query, eraContext || 'unspecified');
    q1[`era_${i}`] = Q.mediaEraMatch(meta, query, eraContext || 'unspecified');
  });
  const r1 = await fn({ domain: `Buckets HQ ${kind} candidate screening.` }, q1, { signal: AbortSignal.timeout(20000) });
  validateAnswers(q1, r1.answers);

  let totalCost = r1.cost || 0;
  const screened = list.map((it, i) => {
    const authentic = Number(r1.answers[`auth_${i}`].noul.toFixed(2));
    const eraMatch = Number(r1.answers[`era_${i}`].noul.toFixed(2));
    return {
      id: it.id,
      name: it.name || it.title || '',
      from: it.from || it.by || '',
      authentic,
      eraMatch,
      textScore: Number((authentic * 0.55 + eraMatch * 0.45).toFixed(3)),
      item: it,
    };
  }).sort((a, b) => b.textScore - a.textScore);

  if (kind !== 'photo') {
    return {
      kind, query, eraContext, jevChecked: true, model: r1.model, cost: Number(totalCost.toFixed(6)),
      picks: screened.filter(x => x.authentic >= JEV_THRESHOLDS.mediaReal && x.eraMatch >= JEV_THRESHOLDS.mediaEra).slice(0, 5)
        .map(({ item, ...rest }) => rest),
      screened: screened.map(({ item, ...rest }) => rest),
    };
  }

  // Stage 2: Multimodal visual screen + box() auto-focus on top 4 text finalists
  const finalists = screened.filter(x => x.authentic >= 0.45).slice(0, 4);
  const state = { domain: 'Visual inspection of NBA cover photo candidates.', subject: query, ...(eraContext && { era_context: eraContext }) };
  const q2 = {};
  const loaded = [];

  for (const cand of finalists) {
    try {
      const rec = cand.item.image ? cand.item : await recentPhoto(cand.id);
      if (!rec?.image && !rec?.thumb) continue;
      const dl = await downloadFn(rec.thumb || rec.image);
      const buf = await imageNorm(dl.data, 420);
      const key = `img_${loaded.length}`;
      state[key] = image(buf);
      q2[`wm_${loaded.length}`] = Q.visualWatermark(key);
      q2[`sub_${loaded.length}`] = Q.visualSubjectMatch(key, query);
      q2[`crop_${loaded.length}`] = Q.visualVerticalCrop(key);
      q2[`box_${loaded.length}`] = Q.visualFocusBox(key);
      loaded.push(cand);
    } catch {
      // Skip unreachable thumbnails cleanly
    }
  }

  const visualMap = new Map();
  if (loaded.length) {
    const r2 = await fn(state, q2, { signal: AbortSignal.timeout(30000) });
    validateAnswers(q2, r2.answers);
    totalCost += r2.cost || 0;
    loaded.forEach((cand, i) => {
      const watermark = Number(r2.answers[`wm_${i}`].noul.toFixed(2));
      const subjectMatch = Number(r2.answers[`sub_${i}`].noul.toFixed(2));
      const cropReady = Number(r2.answers[`crop_${i}`].noul.toFixed(2));
      const focusBox = subjectMatch >= JEV_THRESHOLDS.subjectClean ? r2.answers[`box_${i}`].box : null;
      const focus = focusBox ? boxToFocus(focusBox) : '50% 25%';
      const rejected = watermark >= JEV_THRESHOLDS.watermarkReject || subjectMatch < JEV_THRESHOLDS.subjectClean;
      const score = rejected ? 0 : Number(((1 - watermark) * 0.35 + subjectMatch * 0.40 + cropReady * 0.25).toFixed(3));
      visualMap.set(cand.id, { watermark, subjectMatch, cropReady, focus, box: focusBox, rejected, visualScore: score });
    });
  }

  const picks = screened
    .map(({ item, ...rest }) => {
      const vis = visualMap.get(rest.id);
      return vis ? { ...rest, ...vis } : rest;
    })
    .filter(x => x.visualScore > 0 || (!visualMap.size && x.authentic >= JEV_THRESHOLDS.mediaReal))
    .sort((a, b) => (b.visualScore ?? b.textScore) - (a.visualScore ?? a.textScore))
    .slice(0, 4);

  return {
    kind, query, eraContext, jevChecked: true, model: r1.model, cost: Number(totalCost.toFixed(6)),
    picks,
    screened: screened.map(({ item, ...rest }) => ({ ...rest, ...(visualMap.get(rest.id) || {}) })),
  };
}

/**
 * 1-click Studio Auto-Focus: runs Jev companion noul + box() on a saved local photo file
 * and returns the optimal CSS `object-position` focus string (e.g. "48% 19%").
 */
export async function autoFocusPhoto(relFile, { subject = 'NBA player', jevAsk, imageNorm = normalizeJpeg } = {}) {
  const fullPath = inside(relFile);
  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? ask : null);
  if (!fn) throw Object.assign(new Error('OPENROUTER_API_KEY is not set.'), { code: 409 });

  const buf = await imageNorm(fullPath, 480);
  const q = {
    present: Q.visualSubjectMatch('photo', subject),
    box: Q.visualFocusBox('photo'),
  };
  const r = await fn({ photo: image(buf), subject }, q, { signal: AbortSignal.timeout(25000) });
  validateAnswers(q, r.answers);
  const present = Number(r.answers.present.noul.toFixed(2));
  const found = present >= 0.45;
  const b = found ? r.answers.box.box : null;
  return {
    file: relFile,
    found,
    confidence: present,
    box: b,
    focus: found ? boxToFocus(b) : '50% 25%',
    model: r.model,
    cost: Number((r.cost || 0).toFixed(6)),
  };
}
