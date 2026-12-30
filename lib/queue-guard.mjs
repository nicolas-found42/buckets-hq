import { socialLead } from '../dashboard/leads.js';
// Chain 4: Queue Sensitivity, Freshness & Repetition Guard (2-Stage Chained Jev).
// Stage 1: Screens queued/approved posts against recent NBA news, injuries & transactions via
//          speculative fan-out (toneClash + premiseStale + triggerNews in one call per post).
// Stage 2: Screens adjacent posts in queue order for subject/joke repetition (queueOverlap).
import { ask, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q } from './jev-prompts.mjs';
import { listPosts } from './store.mjs';
import { getLatestSnapshot } from './db.mjs';
import { queue } from './queue.mjs';
import { upcoming } from '../studio/when.mjs';
import { logDecision } from './decisions.mjs';

const clean = s => String(s || '').replace(/\s+/g, ' ').trim();

async function recentSignals() {
  const [news, league] = [getLatestSnapshot('news', {}), getLatestSnapshot('league', {})];
  const out = [];
  for (const i of (league.injuries || []).slice(0, 12)) {
    if (!i.player) continue;
    out.push({ id: `inj_${out.length}`, kind: 'Injury', text: `${i.team} ${i.player} (${i.status}): ${clean(i.note)}` });
  }
  for (const m of (league.moves || []).slice(0, 10)) {
    out.push({ id: `mov_${out.length}`, kind: 'Transaction', text: `${m.date || ''} ${m.team}: ${clean(m.what)}` });
  }
  for (const n of (news.items || []).filter(i => !socialLead(i)).slice(0, 18)) {
    if (!n.title) continue;
    out.push({ id: `nws_${out.length}`, kind: n.topic || 'News', text: `${n.source}: ${clean(n.title)}` });
  }
  return out.slice(0, 24);
}

function summarizePost(post) {
  const slideBits = (post.slides || []).slice(0, 5).map(s => clean([s.headline, s.body, s.player, s.name, s.quote].filter(Boolean).join(' '))).filter(Boolean).join(' | ');
  return {
    id: post.id,
    title: post.title,
    pillar: post.pillar,
    format: post.format,
    subject: post.subject || '',
    summary: `${post.title} (${post.format}) — ${slideBits.slice(0, 260)} — Caption: ${clean(post.caption).slice(0, 200)}`,
  };
}

/**
 * Checks upcoming queued/approved posts (or a single postId) for breaking-news tone clashes,
 * stale premises, and adjacent queue repetition.
 */
export async function checkQueue({ postId, jevAsk } = {}) {
  const [posts, line, signals] = await Promise.all([listPosts(), queue(), recentSignals()]);
  const planned = upcoming(posts, line).map(u => u.post);
  const targets = postId
    ? posts.filter(x => x.id === postId)
    : planned.slice(0, 8);

  if (!targets.length) return { checked: 0, signalsChecked: signals.length, items: [], overlaps: [], jevChecked: true };

  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? ask : null);
  if (!fn) {
    return { checked: targets.length, jevChecked: false, items: [], overlaps: [], error: 'OPENROUTER_API_KEY is not set.' };
  }

  let totalCost = 0, model = 'jev-1.16';
  const items = [];

  // Stage 1: Speculative fan-out per post against recent_news (only if signals exist)
  if (signals.length) {
    const newsMap = Object.fromEntries(signals.map(s => [s.id, `${s.kind}: ${s.text}`]));
    const newsCriteria = Object.fromEntries(signals.map(s => [s.id, s.text.slice(0, 140)]));

    for (const post of targets) {
      const pSum = summarizePost(post);
      const q = {
        tone: Q.toneClash(),
        stale: Q.premiseStale(),
        trigger: Q.triggerNews(newsCriteria),
      };
      const r = await fn({ post: pSum, recent_news: newsMap }, q, { signal: AbortSignal.timeout(18000) });
      validateAnswers(q, r.answers);
      totalCost += r.cost || 0;
      model = r.model;

      const tone = Number(r.answers.tone.noul.toFixed(2));
      const stale = Number(r.answers.stale.noul.toFixed(2));
      const trigId = r.answers.trigger.choice;

      // Code truth table (TypeSafe: only inspect speculative trigger when tone or stale fires)
      let status = 'clear';
      let note = 'Clear against recent NBA news & injuries.';
      let trigger = null;
      if (tone >= JEV_THRESHOLDS.toneHold) {
        status = 'hold';
        trigger = signals.find(s => s.id === trigId) || null;
        note = `Hold for review: potential tone clash with ${trigger ? trigger.text : 'recent news'}.`;
      } else if (stale >= JEV_THRESHOLDS.staleWarn) {
        status = 'stale';
        trigger = signals.find(s => s.id === trigId) || null;
        note = `Check freshness: premise may be outdated after ${trigger ? trigger.text : 'recent news'}.`;
      } else if (tone >= JEV_THRESHOLDS.toneWarn) {
        status = 'caution';
        trigger = signals.find(s => s.id === trigId) || null;
        note = `Review tone before posting: ${trigger ? trigger.text : 'recent news'}.`;
      }
      items.push({ postId: post.id, title: post.title, postStatus: post.status, status, tone, stale, trigger, note });
    }
  } else {
    for (const post of targets) {
      items.push({ postId: post.id, title: post.title, postStatus: post.status, status: 'unchecked', tone: null, stale: null, trigger: null, note: 'No recent NBA news or injury signals saved yet — pull fresh data first.' });
    }
  }

  // Stage 2: Adjacent queue repetition check in a single batched Jev call
  const overlaps = [];
  if (!postId && targets.length >= 2) {
    const q2 = {};
    const pairs = [];
    for (let i = 0; i < targets.length - 1; i++) {
      const a = summarizePost(targets[i]), b = summarizePost(targets[i + 1]);
      pairs.push({ i, a, b });
      q2[`ov_${i}`] = Q.queueOverlap(a.summary, b.summary);
    }
    const r2 = await fn({ domain: 'Check back-to-back Instagram posts for subject or joke repetition.' }, q2, { signal: AbortSignal.timeout(18000) });
    validateAnswers(q2, r2.answers);
    totalCost += r2.cost || 0;
    for (const { i, a, b } of pairs) {
      const score = Number(r2.answers[`ov_${i}`].noul.toFixed(2));
      if (score >= JEV_THRESHOLDS.queueOverlap) {
        overlaps.push({
          aId: a.id, aTitle: a.title,
          bId: b.id, bTitle: b.title, bQueued: targets[i + 1].status === 'queued',
          score,
          suggestion: `Move "${b.title}" further down the queue to avoid back-to-back overlap with "${a.title}".`,
        });
      }
    }
  }

  const flagged = items.filter(x => x.status !== 'clear').length + overlaps.length;
  await logDecision({
    question: `Queue Guard checked ${targets.length} upcoming posts`,
    picked: flagged ? `${flagged} warnings (${items.filter(x => x.status === 'hold').length} hold, ${overlaps.length} overlaps)` : 'All clear',
    tool: 'jev-queue-guard',
  }).catch(() => {});

  return {
    jevChecked: true,
    model,
    cost: Number(totalCost.toFixed(6)),
    checked: targets.length,
    signalsChecked: signals.length,
    items,
    overlaps,
  };
}
