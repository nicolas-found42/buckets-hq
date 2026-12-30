// Chain 3: Idea Triage, Semantic Duplicate Radar, Editorial Intelligence & Auto-Stat-Check.
// Stage 1: Single batched Shared-State Jev 1.16 call checking structured 10-pillar/17-series taxonomy,
//          User Need, Shelf-Life, Hook Archetype, empirical Viral DNA log-lift (lessons.json),
//          Controversy distribution shape, hasStatClaim, and semantic overlap against open ideas & recent posts.
// Stage 2: If hasStatClaim >= 0.65, queries NBA Warehouse (players, team+date box scores, closing betting odds)
//          + cache-first Basketball-Reference (including explicit pasted BRef URLs), then asks Jev premiseCheck.
// Media:   Hydrates Media Readiness (local saved photos/clips, cached photo hits, ingested YouTube clips).
import { ask, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q, editorialQuestions } from './jev-prompts.mjs';
import { listIdeas, listPosts } from './store.mjs';
import { storySources } from './idea-sources.mjs';
import { gatherIdeaContext, gatherIdeaMedia, researchOnly } from './idea-evidence.mjs';
import { loadLocalCorpora } from './player-profile.mjs';
import { resolveFranchisesInText } from './franchises.mjs';
import { extractPlayerMentions } from './warehouse.mjs';
import { report as lessonsReport } from './engagement.mjs';
import { parseEditorialAnswers, viralDnaRatios } from './idea-scoring.mjs';
import { logDecision } from './decisions.mjs';

const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
const AUTH_STAT_KINDS = new Set(['NBA Warehouse', 'Basketball-Reference', 'Uniforms', 'Franchise Lineage', 'Games', 'Box scores']);
const foldWords = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\d]+/gu) || [];

/**
 * Selects claim-relevant evidence for Quick Check premise verification:
 * reserves authoritative statistical records (Warehouse/BRef/Uniforms/Franchise) ranked by claim-term overlap,
 * then fills remaining slots with top relevant records from other consulted sources.
 */
function selectPremiseEvidence(evidence, draftText, limit = 10) {
  if (!Array.isArray(evidence) || !evidence.length) return [];
  const claimTerms = new Set(foldWords(draftText).filter(w => w.length >= 2));
  const scored = evidence.filter(rec => !researchOnly(rec)).map((rec, idx) => {
    const recWords = new Set(foldWords(rec.text));
    let overlap = 0;
    for (const w of claimTerms) if (recWords.has(w)) overlap++;
    const auth = AUTH_STAT_KINDS.has(rec.kind);
    return { rec, idx, overlap, auth };
  });
  const sortByClaim = (a, b) => b.overlap - a.overlap || a.idx - b.idx;
  const priority = r => r.kind === 'NBA Warehouse' ? 2 : r.kind === 'Basketball-Reference' ? 1 : 0;
  const authRecords = scored.filter(x => x.auth).sort((a, b) => priority(b.rec) - priority(a.rec) || sortByClaim(a, b));
  const otherRecords = scored.filter(x => !x.auth).sort(sortByClaim);
  const ranked = [...authRecords, ...otherRecords].map(x => x.rec);
  // Keep primary numbers and two outside publishers visible in the six-record preview.
  return [...new Set([...authRecords.slice(0, 4).map(x => x.rec), ...storySources(ranked), ...ranked])].slice(0, limit);
}

/**
 * Triages a rough idea before saving or generating:
 * suggests pillar/series/taxonomy, computes empirical Viral DNA lift & controversy coaching,
 * checks local/YouTube media readiness, flags semantic duplicates, and auto-checks statistical premises.
 */
export async function triageIdea({ id = '', title = '', body = '', pillar = '' } = {}, { jevAsk } = {}) {
  const selfId = clean(id), t = clean(title), b = clean(body);
  if (!t && !b) throw Object.assign(new Error('Enter an idea or details first.'), { code: 400 });
  const draftText = [t, b].filter(Boolean).join(' — ').slice(0, 1200);

  const aliasExcludes = extractPlayerMentions(draftText).resolved.filter(r => r.alias).flatMap(r => [r.mention, r.canonical]);
  const corpora = loadLocalCorpora();
  const [ideas, posts, lessons, mediaReadiness, franchiseInfo] = await Promise.all([
    listIdeas().catch(() => []),
    listPosts().catch(() => []),
    lessonsReport().catch(() => null),
    gatherIdeaMedia(draftText, corpora).catch(() => null),
    resolveFranchisesInText(draftText, { exclude: aliasExcludes }).catch(() => ({ resolutions: [], notes: [], warnings: [], contextBlock: '' })),
  ]);
  const franchises = (franchiseInfo.notes.length || franchiseInfo.warnings.length)
    ? { resolutions: franchiseInfo.resolutions, notes: franchiseInfo.notes, warnings: franchiseInfo.warnings }
    : null;
  // Search the full backlog locally, then send at most 16 short comparisons to Jev.
  const titleKey = foldWords(t).join(' ');
  const terms = new Set(foldWords(draftText).filter(w => w.length >= 3 || /^\d+$/.test(w)));
  function relevance(item) {
    if (titleKey && foldWords(item.title).join(' ') === titleKey) return Infinity;
    const tokens = new Set(foldWords(item.title + ' ' + item.detail));
    return [...terms].filter(w => tokens.has(w)).length / Math.sqrt(1 + tokens.size);
  }
  const existing = [
    ...ideas.filter(i => !['used', 'shelved'].includes(i.status) && (!selfId || i.id !== selfId)).map(i => ({ id: i.id, kind: 'idea', title: i.title, detail: clean(i.body).slice(0, 160) })),
    ...posts.filter(p => p.status !== 'skipped' && !p.shelf).map(p => ({ id: p.id, kind: 'post', status: p.status, title: p.title, detail: clean(p.subject || p.caption).slice(0, 160) })),
  ].map(item => ({ item, score: relevance(item) }))
    .sort((a, b) => b.score - a.score).slice(0, 16).map(x => x.item);

  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? ask : null);
  if (!fn) {
    // Graceful offline multi-source lookup + player profiles + media readiness without Jev
    const ctx = await gatherIdeaContext(draftText, { corpora, topic: t }).catch(() => ({ evidence: [], profiles: [], sourceCoverage: [] }));
    const evidence = selectPremiseEvidence(ctx.evidence, draftText, 6);
    return {
      jevChecked: false,
      pillar: pillar || null,
      series: null,
      dailySlot: null,
      userNeed: null,
      shelfLife: null,
      hookArchetype: null,
      viralDna: null,
      viralPass: null,
      viralReason: null,
      expectedLift: null,
      controversy: null,
      coachingGaps: [],
      mediaReadiness,
      franchises,
      profiles: ctx.profiles,
      sourceCoverage: ctx.sourceCoverage,
      research: ctx.research,
      duplicates: [],
      hasStatClaim: null,
      statCheck: evidence.length ? { verdict: 'unchecked', evidence } : null,
      recommendation: evidence.length ? 'Records found. Configure OPENROUTER_API_KEY for Jev verification.' : 'No Jev key configured.',
    };
  }

  // Stage 1: Batched Shared-State Jev 1.16 call (draft & existing sent ONCE in `state` instead of duplicated per question)
  const existingSummaries = existing.map(item => `${item.title}${item.detail ? ' — ' + item.detail : ''}`);
  const q1 = {
    ...editorialQuestions('draft'),
    hasStat: Q.sharedHasStatClaim('draft'),
  };
  existingSummaries.forEach((_, i) => {
    q1[`dup_${i}`] = Q.sharedIdeaOverlap('draft', `existing[${i}]`);
  });
  const r1 = await fn({
    domain: 'Buckets HQ NBA idea triage, Viral DNA scoring, controversy analysis, and duplicate detection.',
    draft: draftText,
    existing: existingSummaries,
    media: mediaReadiness?.level,
  }, q1, { signal: AbortSignal.timeout(25000) });
  validateAnswers(q1, r1.answers);

  const ratios = viralDnaRatios(lessons);
  const editorial = parseEditorialAnswers(r1.answers, { ratios, fallbackPillar: 'other' });
  const hasStatProb = Number(r1.answers.hasStat.noul.toFixed(2));

  const duplicates = existing
    .map((item, i) => ({
      ...item,
      score: Number(r1.answers[`dup_${i}`].noul.toFixed(2)),
      level: r1.answers[`dup_${i}`].noul >= JEV_THRESHOLDS.dupLikely ? 'duplicate' : 'related',
    }))
    .filter(x => x.score >= JEV_THRESHOLDS.dupRelated)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  // Stage 2: Multi-source evidence & Player Profiles consultation + Jev premiseCheck when a stat claim is detected
  let statCheck = null;
  let stage2Cost = 0;
  const ctx = await gatherIdeaContext(draftText, { jevAsk: fn, corpora, topic: t }).catch(() => ({ evidence: [], profiles: [], sourceCoverage: [] }));
  const { profiles, sourceCoverage, research } = ctx;
  if (hasStatProb >= JEV_THRESHOLDS.statClaimRoute) {
    const evidence = selectPremiseEvidence(ctx.evidence, draftText, 10);
    // A warehouse contradiction is conclusive. Only a missing game or field merits fallback.
    statCheck = { verdict: 'unverifiable', confidence: 0, evidence: evidence.slice(0, 6) };
    for (const kind of ['NBA Warehouse', 'Basketball-Reference']) {
      const records = ctx.evidence.filter(r => r.kind === kind && !researchOnly(r));
      if (!records.length) continue;
      const q2 = { premise: Q.premiseCheck(draftText, records.map(e => `[${kind}] ${e.text}`)) };
      const r2 = await fn({ domain: 'Compare only statistics covered by these records. Missing games or fields are unverifiable.' }, q2, { signal: AbortSignal.timeout(15000) });
      validateAnswers(q2, r2.answers);
      stage2Cost += r2.cost || 0;
      const p = r2.answers.premise;
      statCheck = { verdict: p.choice, authority: kind, confidence: Number(p.probabilities[p.choice].toFixed(2)),
        probabilities: p.probabilities, evidence: [...new Set([...records.slice(0, 4), ...storySources(evidence), ...evidence])].slice(0, 6) };
      if (p.choice !== 'unverifiable') break;
    }
  }

  // Truth table recommendation in code
  let recommendation = 'Ready to save.';
  if (editorial.viralReason === 'safety_veto') {
    recommendation = 'Stop: flagged for brand safety (injury/body/family/arrest/ad). Rethink the angle before drafting.';
  } else if (statCheck?.verdict === 'debunked') {
    recommendation = 'Stop: official NBA records contradict a claim in this idea. Check the evidence below.';
  } else if (duplicates.some(d => d.level === 'duplicate')) {
    recommendation = `Heads up: closely overlaps "${duplicates[0].title}". Consider a fresher angle.`;
  } else if (editorial.viralReason === 'dry_homework') {
    recommendation = 'Angle feels dry — sharpen the emotional reaction or share hook before drafting.';
  } else if (statCheck?.verdict === 'nuanced') {
    recommendation = 'Mostly right, with an important caveat — check the evidence before drafting.';
  } else if (statCheck?.verdict === 'confirmed') {
    recommendation = 'Jev found support in the selected records. Check the cited details before drafting.';
  } else if (statCheck?.verdict === 'unverifiable') {
    recommendation = 'The claim still needs evidence. Check the source before drafting.';
  } else if (editorial.controversy && ['PARTY_LINE_BIPOLAR', 'PARTY_LINE_TOSSUP'].includes(editorial.controversy.kind)) {
    recommendation = `Strong fan debate (${editorial.controversy.label}) — ready to save or refine.`;
  }

  if (!recommendation.startsWith('Stop:') && storySources(ctx.evidence).length < 2) {
    recommendation = 'Needs review — Find two non-statistical sources before drafting.';
  }

  await logDecision({
    question: `Triage idea "${t || b.slice(0, 60)}"`,
    picked: `${editorial.pillar.choice} · ${editorial.series.choice} · ${editorial.expectedLift}x DNA · ${statCheck ? statCheck.verdict : 'no-stat'} · ${duplicates.length} overlaps`,
    tool: 'jev-triage',
  }).catch(() => {});

  return {
    jevChecked: true,
    model: r1.model,
    cost: Number(((r1.cost || 0) + stage2Cost + (research?.cost || 0)).toFixed(6)),
    ...editorial,
    mediaReadiness,
    franchises,
    profiles,
    sourceCoverage, research,
    hasStatClaim: hasStatProb,
    duplicates,
    statCheck,
    recommendation,
  };
}
