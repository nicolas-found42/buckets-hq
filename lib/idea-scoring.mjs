// Pure mathematical scoring, calibration, controversy detection, clustering, media readiness,
// and Sliding-Window Cholesky DPP slate selection for the Buckets HQ Idea Generation Engine.
// References:
// - Empirical Viral DNA log-lift: research/meme-pages/lessons.json (74,057 Jev-scored posts)
// - Expected-F1 dynamic cutoff: Zhuang et al. (arXiv:2611.11480)
// - Bounded-variance bimodality & entropy: Rodriguez (arXiv:2506.20622) & docs.typesafe.ai/confidence.md
// - Fast Greedy Sliding-Window Cholesky DPP: Chen et al. (arXiv:1709.05135)
// - Amortized Exposure Fairness: Biega et al. (arXiv:1805.01788)
import { draftClipAllowed } from './media-selection.mjs';
import { newsLeads, sourceLabel } from '../dashboard/leads.js';
import { reportingSource, written } from './attribution.mjs';
import { JEV_THRESHOLDS } from './jev-prompts.mjs';
import { PILLARS } from '../studio/templates.mjs';
import { aliasesForPlayer } from './player-profile.mjs';
import { extractDates } from './warehouse.mjs';
import { expandTeamMediaTerms, extractTeamMentions } from './franchises.mjs';

const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const tokenize = s => [...new Set((fold(s).match(/[a-z0-9]{3,}/g) || []).filter(w => !STOP.has(w)))];
const STOP = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'his', 'her', 'are', 'was', 'were',
  'have', 'has', 'had', 'not', 'but', 'nba', 'game', 'games', 'season', 'team', 'player',
  'after', 'over', 'into', 'about', 'against', 'their', 'what', 'when', 'who', 'why', 'how',
]);

// Empirically validated lift ratios from research/meme-pages/lessons.json (74,057 graded posts).
// Keys align with Jev Viral DNA questions in lib/jev-prompts.mjs.
export const DEFAULT_VIRAL_DNA_RATIOS = Object.freeze({
  reaction: 1.3886,    // feel_reaction (+39%)
  share: 1.3366,       // act_share (+34%)
  culture: 1.2792,     // fit_culture (+28%)
  fanFeeling: 1.2276,  // nba_fan_feeling (+23%)
  wit: 1.1949,         // feel_wit (+19%)
  coverAnchor: 1.1877, // cover_specific (+19%)
  insider: 1.1661,     // nba_insider (+17%)
  lasting: 1.0800,     // idea_lasting (+8% in culture carousels)
});

const RUBRIC_TO_DNA = {
  feel_reaction: 'reaction',
  act_share: 'share',
  fit_culture: 'culture',
  nba_fan_feeling: 'fanFeeling',
  feel_wit: 'wit',
  cover_specific: 'coverAnchor',
  nba_insider: 'insider',
};

/** Reads live empirical lift ratios from lessons.json when available, falling back to verified defaults. */
export function viralDnaRatios(lessonsReport) {
  const ratios = { ...DEFAULT_VIRAL_DNA_RATIOS };
  const rubric = lessonsReport?.engagement?.rubric;
  if (Array.isArray(rubric)) {
    for (const c of rubric) {
      const k = RUBRIC_TO_DNA[c?.id];
      if (k && Number.isFinite(c.ratio) && c.ratio > 1.01 && c.weight > 0) {
        ratios[k] = c.ratio;
      }
    }
  }
  return ratios;
}

/**
 * Computes continuous expected engagement multiplier from atomic Viral DNA probabilities.
 * Enforces Playbook brand-safety veto and dry-homework guard.
 */
export function scoreViralDna(dna, { ratios = DEFAULT_VIRAL_DNA_RATIOS } = {}) {
  const unsafe = Number(dna?.safetyVeto ?? 0);
  if (unsafe >= JEV_THRESHOLDS.safetyVeto) {
    return { pass: false, reason: 'safety_veto', expectedMultiplier: 0, logLift: -Infinity, dna };
  }
  const pulse = Math.max(Number(dna?.reaction ?? 0), Number(dna?.share ?? 0));
  if (pulse < JEV_THRESHOLDS.dryHomeworkFloor) {
    return { pass: false, reason: 'dry_homework', expectedMultiplier: 0, logLift: 0, dna };
  }
  let logLift = 0;
  let maxLogLift = 0;
  for (const [k, ratio] of Object.entries(ratios)) {
    const w = Math.log(ratio);
    maxLogLift += w;
    logLift += Math.max(0, Math.min(1, Number(dna?.[k] ?? 0))) * w;
  }
  const normalized = maxLogLift > 0 ? Number((logLift / maxLogLift).toFixed(3)) : 0;
  return {
    pass: true,
    reason: null,
    expectedMultiplier: Number(Math.exp(logLift).toFixed(2)),
    logLift: Number(logLift.toFixed(4)),
    normalized,
    dna,
  };
}

const shannon2 = p => (p <= 1e-9 || p >= 1 - 1e-9) ? 0 : -(p * Math.log2(p) + (1 - p) * Math.log2(1 - p));

/**
 * Extracts normalized mean, variance, bounded-variance bimodality B(p) in [0,1],
 * normalized Shannon entropy, and edge polarization from a Jev `score` distribution.
 */
export function analyzeScoreDist(probsInput) {
  const probs = Array.isArray(probsInput)
    ? probsInput.map(Number)
    : Object.keys(probsInput || {}).sort((a, b) => Number(a) - Number(b)).map(k => Number(probsInput[k]));
  const K = probs.length;
  if (K < 2) return { mean: 0, variance: 0, bimodality: 0, entropy: 0, edgePolarization: 0 };
  const mean = probs.reduce((s, p, i) => s + i * p, 0);
  const variance = probs.reduce((s, p, i) => s + p * (i - mean) ** 2, 0);
  const maxVar = ((K - 1) ** 2) / 4;
  const bimodality = maxVar > 0 ? Math.min(1, variance / maxVar) : 0;
  const entropy = -probs.reduce((s, p) => s + (p > 1e-9 ? p * Math.log(p) : 0), 0) / Math.log(K);
  const middle = K >= 3 ? probs.slice(1, -1).reduce((a, b) => a + b, 0) : 0;
  const edgePolarization = K >= 3 ? Math.max(0, Math.min(1, 4 * probs[0] * probs[K - 1] * (1 - middle))) : 0;
  return {
    mean: Number((mean / (K - 1)).toFixed(3)),
    variance: Number(variance.toFixed(3)),
    bimodality: Number(bimodality.toFixed(3)),
    entropy: Number(entropy.toFixed(3)),
    edgePolarization: Number(edgePolarization.toFixed(3)),
  };
}

/**
 * Deterministic Controversy Truth Table: separates genuine NBA fan debates (Party Line)
 * from objective records needing fact-checks and low-tension consensus trivia.
 */
export function classifyControversy({ stanceProbs, sideAProb, settledByRecord }) {
  const dist = analyzeScoreDist(stanceProbs);
  const splitEntropy = Number(shannon2(Number(sideAProb ?? 0.5)).toFixed(3));
  const obj = Number(settledByRecord ?? 0.5);
  if (obj >= 0.70 && splitEntropy >= 0.85) {
    return { kind: 'FACT_CHECK_NEEDED', label: 'Verify record first', splitEntropy, ...dist, debateBonus: 0 };
  }
  if ((dist.edgePolarization >= 0.25 || dist.bimodality >= 0.55) && obj <= 0.40) {
    return { kind: 'PARTY_LINE_BIPOLAR', label: 'Polarized fan debate', splitEntropy, ...dist, debateBonus: 0.22 };
  }
  if (splitEntropy >= 0.85 && obj <= 0.45) {
    return { kind: 'PARTY_LINE_TOSSUP', label: '50/50 fan split', splitEntropy, ...dist, debateBonus: 0.18 };
  }
  if (obj >= 0.65 && splitEntropy <= 0.50) {
    return { kind: 'VERIFIABLE_HOOK', label: 'Record-backed hook', splitEntropy, ...dist, debateBonus: 0.04 };
  }
  if (splitEntropy <= 0.45 && dist.bimodality <= 0.25) {
    return { kind: 'CONSENSUS', label: 'Low-tension consensus', splitEntropy, ...dist, debateBonus: 0 };
  }
  return { kind: 'DEVELOP_ANGLE', label: 'Sharpen both sides', splitEntropy, ...dist, debateBonus: 0.06 };
}

/**
 * Parameter-free Expected-F1 dynamic cascade truncation (Zhuang et al., arXiv:2611.11480).
 * Input: descending probabilities in [0, 1]. Returns optimal cut count k*.
 */
export function expectedF1Cutoff(sortedProbs, { minK = 1, maxK = sortedProbs.length } = {}) {
  if (!sortedProbs.length) return 0;
  const totalP = sortedProbs.reduce((s, p) => s + Math.max(0, Math.min(1, p)), 0);
  if (totalP <= 0) return Math.min(minK, sortedProbs.length);
  let cumP = 0, bestK = Math.min(minK, sortedProbs.length), bestF1 = -1;
  const cap = Math.min(maxK, sortedProbs.length);
  for (let i = 0; i < cap; i++) {
    cumP += Math.max(0, Math.min(1, sortedProbs[i]));
    const k = i + 1;
    const f1 = (2 * cumP) / (k + totalP);
    if (k >= minK && f1 >= bestF1) {
      bestF1 = f1;
      bestK = k;
    }
  }
  return bestK;
}

/**
 * Zermelo/MM Bradley-Terry solver for position-debiased pairwise tournament win probabilities.
 * `pairs`: array of `{ a, b, pA }` where `pA = 0.5 * (P_ab(first) + P_ba(second))` in (0, 1).
 * Returns `{ [id]: normalizedScore in [0, 1] }`.
 */
export function bradleyTerryRanks(ids, pairs, iterations = 30) {
  if (!ids.length) return {};
  if (ids.length === 1) return { [ids[0]]: 1 };
  const s = Object.fromEntries(ids.map(id => [id, 1]));
  const wins = Object.fromEntries(ids.map(id => [id, 0]));
  const adj = Object.fromEntries(ids.map(id => [id, []]));
  for (const { a, b, pA } of pairs) {
    if (!(a in s) || !(b in s) || a === b) continue;
    const p = Math.max(0.01, Math.min(0.99, Number(pA)));
    wins[a] += p;
    wins[b] += 1 - p;
    adj[a].push(b);
    adj[b].push(a);
  }
  for (let it = 0; it < iterations; it++) {
    const next = {};
    let sum = 0;
    for (const id of ids) {
      let denom = 0;
      for (const opp of adj[id]) denom += 1 / (s[id] + s[opp]);
      next[id] = denom > 0 ? Math.max(1e-4, wins[id] / denom) : 1;
      sum += next[id];
    }
    const scale = ids.length / (sum || 1);
    for (const id of ids) s[id] = next[id] * scale;
  }
  const vals = Object.values(s);
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo;
  return Object.fromEntries(ids.map(id => [id, Number((span > 1e-6 ? (s[id] - lo) / span : 0.5).toFixed(3))]));
}

// Maps every Buckets HQ phone-booth series + pillar to PLAYBOOK.md's 4 daily mix slots.
const SLOT_BY_SERIES = {
  'While You Were Out': 'meme',
  'Wrong Number': 'meme',
  'The 411': 'news',
  'White Pages': 'third_post',
  'Yellow Pages': 'third_post',
  'Busy Signal': 'third_post',
  'Party Line': 'third_post',
  'Caller ID': 'third_post',
  'Toll Free': 'third_post',
  Unlisted: 'culture_feature',
  'Area Codes': 'culture_feature',
  'Shoe Phone': 'culture_feature',
  'Dress Code': 'culture_feature',
  'Collect Call': 'culture_feature',
  'Hold Music': 'culture_feature',
  'Long Distance': 'culture_feature',
  'Lost and Found': 'culture_feature',
  'The Operator': 'culture_feature',
};

const SLOT_BY_PILLAR = {
  meme: 'meme',
  news: 'news',
  history: 'third_post',
  spotlight: 'third_post',
  talk: 'third_post',
  retired: 'culture_feature',
  city: 'culture_feature',
  style: 'culture_feature',
  music: 'culture_feature',
  story: 'culture_feature',
};

export const DAILY_SLOTS = ['meme', 'news', 'third_post', 'culture_feature'];
export const DAILY_SLOT_LABELS = {
  meme: 'Meme',
  news: 'News',
  third_post: 'History / Player / Debate',
  culture_feature: 'Culture feature',
};

export function dailySlotFor(series, pillar) {
  return SLOT_BY_SERIES[series] || SLOT_BY_PILLAR[pillar] || 'culture_feature';
}

/**
 * Computes amortized rest/exposure bonus per series based on past non-skipped posts.
 * Longest-rested series receive the highest bonus (up to +0.18), matching PLAYBOOK.md's rotation rule.
 */
export function seriesExposureBonus(posts = []) {
  const allSeries = [...new Set([...Object.keys(SLOT_BY_SERIES), ...Object.values(PILLARS).flatMap(p => p.formats)])];
  const live = posts.filter(x => x && x.status !== 'skipped');
  const lastDate = new Map();
  const counts = new Map();
  for (const p of live) {
    if (!p.format) continue;
    counts.set(p.format, (counts.get(p.format) || 0) + 1);
    const prev = lastDate.get(p.format) || '';
    if ((p.date || '') > prev) lastDate.set(p.format, p.date || '');
  }
  const ranked = [...allSeries].sort((a, b) => (lastDate.get(a) || '').localeCompare(lastDate.get(b) || '') || (counts.get(a) || 0) - (counts.get(b) || 0));
  const out = {};
  const denom = Math.max(1, ranked.length - 1);
  ranked.forEach((series, idx) => {
    // Longest rested (idx = 0) gets +0.18; most recently posted gets 0.0
    out[series] = Number((0.18 * (1 - idx / denom)).toFixed(3));
  });
  return out;
}

/** Builds an L2-normalized multi-facet feature vector for Sliding-Window Cholesky DPP diversity. */
export function buildFeatureVector(item, weights = { pillar: 1.3, series: 1.4, player: 2.1, team: 1.1, sourceKind: 0.8, userNeed: 0.7, angle: 0.7 }) {
  const vec = new Map();
  const add = (ns, val, w) => {
    const k = fold(val).trim();
    if (!k) return;
    const key = `${ns}:${k}`;
    vec.set(key, (vec.get(key) || 0) + w);
  };
  add('pillar', item.pillar, weights.pillar);
  add('series', item.series || item.format, weights.series);
  add('src', item.sourceKind, weights.sourceKind);
  add('need', item.userNeed, weights.userNeed);
  add('angle', item.hookArchetype, weights.angle);
  add('mechanism', item.story?.mechanism, 1.1);
  add('reaction', item.story?.reaction, .8);
  add('composition', item.story?.look, .65);
  add('shape', item.story?.shape, .6);
  add('era', item.story?.era, .5);
  for (const pl of item.players || []) add('player', pl, weights.player);
  for (const tm of item.teams || []) add('team', tm, weights.team);
  if (!vec.size) add('id', item.id || item.title, 1);
  const norm = Math.hypot(...vec.values()) || 1;
  for (const [k, v] of vec) vec.set(k, v / norm);
  return vec;
}

const dot = (a, b) => {
  let s = 0;
  const [small, big] = a.size <= b.size ? [a, b] : [b, a];
  for (const [k, v] of small) if (big.has(k)) s += v * big.get(k);
  return s;
};

/**
 * Fast Greedy Sliding-Window Cholesky DPP selector (Chen et al., arXiv:1709.05135)
 * pre-conditioned on `recentHistory` (recent posts & open ideas) with amortized series-rest exposure.
 */
export function selectDiverseSlate(candidates, {
  limit = 10,
  alpha = 1.6,
  recentHistory = [],
  seriesBonus = {},
  eps = 1e-9,
} = {}) {
  if (!candidates.length) return [];
  const prefix = recentHistory.slice(0, 12);
  const pool = [...prefix.map(x => ({ ...x, _fixed: true })), ...candidates.map(x => ({ ...x, _fixed: false }))];
  const n = pool.length;
  const phi = pool.map(it => buildFeatureVector(it));
  const q = pool.map(it => {
    if (it._fixed) return 1;
    const u = Number(it.utility || 0) + Number(seriesBonus[it.series || it.format] || 0);
    return Math.exp(alpha * u);
  });
  const L = (i, j) => q[i] * dot(phi[i], phi[j]) * q[j];

  const c = Array.from({ length: n }, () => []);
  const d2 = Array.from({ length: n }, (_, i) => q[i] ** 2);
  const chosen = new Set();

  const applyStep = j => {
    chosen.add(j);
    const dj = Math.sqrt(Math.max(d2[j], eps));
    for (let i = 0; i < n; i++) {
      if (chosen.has(i)) continue;
      let cjci = 0;
      for (let t = 0; t < c[j].length; t++) cjci += c[j][t] * c[i][t];
      const ei = (L(j, i) - cjci) / dj;
      c[i].push(ei);
      d2[i] = Math.max(0, d2[i] - ei * ei);
    }
  };

  for (let idx = 0; idx < prefix.length; idx++) {
    if (d2[idx] > eps) applyStep(idx);
    else chosen.add(idx);
  }

  const picked = [];
  const cap = Math.min(limit, candidates.length);
  for (let step = 0; step < cap; step++) {
    let best = -1, bestVal = -Infinity;
    for (let i = prefix.length; i < n; i++) {
      if (chosen.has(i)) continue;
      // Fallback to raw utility if near-collinear so we still return requested diversity-ranked list
      const val = d2[i] > eps ? Math.log(d2[i]) : -100 + Number(pool[i].utility || 0);
      if (val > bestVal) { bestVal = val; best = i; }
    }
    if (best === -1) break;
    const item = pool[best];
    picked.push(item);
    if (d2[best] > eps) applyStep(best);
    else chosen.add(best);
  }
  return picked.map(({ _fixed, ...rest }) => rest);
}

/**
 * Selects the recommended 4-slot daily mix (Meme, News, Third Post, Culture Feature)
 * using DPP diversity across slots so no player/team/angle repeats within today's drop.
 */
export function selectDailyMix(rankedCandidates, { recentHistory = [], seriesBonus = {}, slots = DAILY_SLOTS } = {}) {
  const mix = {};
  const chosenSoFar = [...recentHistory.slice(0, 8)];
  const usedIds = new Set();

  for (const slot of slots) {
    let key = slot, nth = 1;
    while (Object.hasOwn(mix, key)) key = slot + '-' + (++nth);
    const eligible = rankedCandidates.filter(c => !usedIds.has(c.id) && (c.dailySlot || dailySlotFor(c.series, c.pillar)) === slot);
    if (!eligible.length) {
      mix[key] = null;
      continue;
    }
    const [winner] = selectDiverseSlate(eligible, { limit: 1, recentHistory: chosenSoFar, seriesBonus });
    if (winner) {
      mix[key] = winner;
      usedIds.add(winner.id);
      chosenSoFar.push(winner);
    } else {
      mix[key] = null;
    }
  }
  return mix;
}

const NBA_TEAM_ALIASES = [
  ['hawks', /\b(?:atlanta|hawks)\b/i],
  ['celtics', /\b(?:boston|celtics)\b/i],
  ['nets', /\b(?:brooklyn|nets)\b/i],
  ['hornets', /\b(?:charlotte|hornets)\b/i],
  ['bulls', /\b(?:chicago|bulls)\b/i],
  ['cavaliers', /\b(?:cleveland|cavaliers|cavs)\b/i],
  ['mavericks', /\b(?:dallas|mavericks|mavs)\b/i],
  ['nuggets', /\b(?:denver|nuggets)\b/i],
  ['pistons', /\b(?:detroit|pistons)\b/i],
  ['warriors', /\b(?:golden state|warriors|dubs)\b/i],
  ['rockets', /\b(?:houston|rockets)\b/i],
  ['pacers', /\b(?:indiana|pacers)\b/i],
  ['clippers', /\b(?:clippers|lac)\b/i],
  ['lakers', /\b(?:lakers|lal)\b/i],
  ['grizzlies', /\b(?:memphis|grizzlies|grizz)\b/i],
  ['heat', /\b(?:miami|heat)\b/i],
  ['bucks', /\b(?:milwaukee|bucks)\b/i],
  ['timberwolves', /\b(?:minnesota|timberwolves|wolves)\b/i],
  ['pelicans', /\b(?:new orleans|pelicans|pels)\b/i],
  ['knicks', /\b(?:new york knicks|knicks)\b/i],
  ['thunder', /\b(?:oklahoma city|thunder|okc)\b/i],
  ['magic', /\b(?:orlando|magic)\b/i],
  ['sixers', /\b(?:philadelphia|76ers|sixers)\b/i],
  ['suns', /\b(?:phoenix|suns)\b/i],
  ['blazers', /\b(?:portland|trail blazers|blazers)\b/i],
  ['kings', /\b(?:sacramento|kings)\b/i],
  ['spurs', /\b(?:san antonio|spurs)\b/i],
  ['raptors', /\b(?:toronto|raptors)\b/i],
  ['jazz', /\b(?:utah|jazz)\b/i],
  ['wizards', /\b(?:washington|wizards)\b/i],
];

const HEADLINE_NON_PERSON = new Set([
  'nba', 'espn', 'cbs', 'yahoo', 'bleacher', 'report', 'athletic', 'hoops', 'rumors',
  'major', 'injury', 'news', 'update', 'updates', 'status', 'report', 'ahead', 'rematch',
  'preview', 'recap', 'takeaways', 'winners', 'losers', 'power', 'rankings', 'trade',
  'deadline', 'free', 'agency', 'draft', 'lottery', 'mock', 'all', 'star', 'head', 'coach',
  'front', 'office', 'general', 'manager', 'eastern', 'western', 'conference', 'finals',
  'playoffs', 'regular', 'season', 'game', 'night', 'tonight', 'today', 'latest', 'breaking',
  'sources', 'official', 'rumor', 'get', 'gets', 'make', 'makes', 'win', 'wins', 'loss',
  'blowout', 'upset', 'comeback', 'buzzer', 'beater', 'triple', 'double', 'career', 'high',
]);

function extractHeadlineEntities(item) {
  const teams = new Set();
  const teamText = `${item.title || ''} ${item.team || ''}`;
  for (const [canon, rx] of NBA_TEAM_ALIASES) {
    if (rx.test(teamText)) teams.add(`team:${canon}`);
  }
  const persons = new Set();
  const title = String(item.title || '');
  const rx = /\b([A-Z][a-z'’]+(?:-[A-Z][a-z'’]+)?)\s+([A-Z][a-z'’]+(?:-[A-Z][a-z'’]+)?(?:\s+(?:Jr\.?|Sr\.?|II|III|IV))?)\b/g;
  let m;
  while ((m = rx.exec(title))) {
    const first = fold(m[1]).replace(/[^a-z-]/g, '');
    const last = fold(m[2]).replace(/[^a-z-]/g, '');
    if (first.length < 2 || last.length < 2) continue;
    if (HEADLINE_NON_PERSON.has(first) || HEADLINE_NON_PERSON.has(last)) continue;
    const full = `${first} ${last}`;
    if (NBA_TEAM_ALIASES.some(([, trx]) => trx.test(m[0]))) continue;
    persons.add(`person:${full}`);
  }
  return { teams, persons, all: new Set([...teams, ...persons]) };
}

/**
 * Entity-gated news story clustering (`ai-news-radar` + `news-intelligence-digest` pattern).
 * Groups same-event headlines across outlets and computes consensus bonus `ln(distinctSources) * 0.25`.
 */
export function clusterNewsItems(items = [], { windowHours = 36, jaccardThreshold = 0.42 } = {}) {
  const windowMs = windowHours * 3600e3;
  const sorted = [...items]
    .filter(i => i && typeof i.title === 'string' && i.title.trim() && written(i))
    .sort((a, b) => (Date.parse(b.published) || 0) - (Date.parse(a.published) || 0));

  const leads = new Set(newsLeads(sorted));
  const priority = i => [!i.speculative, i.section === 'Official', leads.has(i), i.review?.lead || 0, Date.parse(i.published) || 0].map(Number);
  const compare = (a, b) => {
    const x = priority(a), y = priority(b);
    for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return y[i] - x[i];
    return 0;
  };
  const clusters = [];
  for (const item of sorted) {
    const tokens = tokenize(item.title);
    if (tokens.length < 2) continue;
    const tSet = new Set(tokens);
    const ent = extractHeadlineEntities(item);
    const ts = Date.parse(item.published) || 0;

    let match = null;
    for (const c of clusters) {
      if (Math.abs(ts - c.latestTs) > windowMs) continue;
      // Entity gate: require compatible team/person overlap so similar headline templates
      // (e.g. "Lakers Get Major Injury News..." vs "Celtics Get Major Injury News...") never merge.
      const hasAnyEntity = ent.all.size > 0 || c.entities.all.size > 0;
      let sharedEntities = 0;
      for (const e of ent.all) if (c.entities.all.has(e)) sharedEntities++;
      if (hasAnyEntity && sharedEntities === 0) continue;
      if (ent.persons.size > 0 && c.entities.persons.size > 0) {
        let sharedPersons = 0;
        for (const p of ent.persons) if (c.entities.persons.has(p)) sharedPersons++;
        if (sharedPersons === 0) continue;
      }

      let shared = 0;
      for (const t of tSet) if (c.tokens.has(t)) shared++;
      const union = tSet.size + c.tokens.size - shared;
      const jac = union > 0 ? shared / union : 0;
      const lexMatch = hasAnyEntity
        ? ((shared >= 3 && jac >= jaccardThreshold) || (shared >= 4 && jac >= 0.30))
        : (shared >= 4 && jac >= 0.55);
      if (lexMatch) {
        match = c;
        break;
      }
    }

    if (match) {
      match.items.push(item);
      for (const t of tSet) match.tokens.add(t);
      if (ts > match.latestTs) match.latestTs = ts;

    } else {
      clusters.push({
        items: [item],
        tokens: tSet,
        entities: ent,
        latestTs: ts,
      });
    }
  }

  return clusters.map(c => {
    const ranked = c.items.sort(compare);
    // A syndicated copy cannot add corroboration. Prefer the direct report and retain up to two other origins.
    const lead = ranked[0];
    const reports = [], sources = new Set(), pages = new Set();
    for (const item of ranked) {
      if (item.speculative || (item.url && pages.has(item.url))) continue;
      const origin = reportingSource(item) || 'Unknown';
      if (item.url) pages.add(item.url);
      sources.add(origin);
      if (item.url && reports.length < 3 && !reports.some(r => r.origin === origin)) {
        reports.push({ origin, label: sourceLabel(item) || 'News', url: item.url });
      }
    }
    const distinctSources = sources.size;
    const consensusBoost = Number((Math.log(Math.max(1, distinctSources)) * 0.25).toFixed(3));
    return {
      lead,
      topLead: ranked.some(item => leads.has(item)),
      reports: reports.map(({ label, url }) => ({ label, url })),
      count: c.items.length,
      distinctSources,
      sources: [...sources],
      consensusBoost,
      topic: lead.topic || 'other',
      speculative: !!lead.speculative,
      latestPublished: c.items.find(i => Date.parse(i.published) === c.latestTs)?.published || lead.published || '',
    };
  }).sort((a, b) => (b.distinctSources - a.distinctSources) || ((b.lead.review?.lead || 0) - (a.lead.review?.lead || 0)));
}

const mediaWords = s => ' ' + fold(s).replace(/['’]s\b/g, '').replace(/[.'’]/g, '').replace(/[^\p{L}\d]+/gu, ' ').trim() + ' ';

// Use event dates in the description, never the upload date of an archival clip.
function mediaDates(text) {
  const dates = new Set(extractDates(text));
  for (const [, m, d, y] of text.matchAll(/\b(0?[1-9]|1[012])[/-](0?[1-9]|[12]\d|3[01])[/-](\d{4}|\d{2})\b/g)) {
    const year = y.length === 4 ? y : (+y >= 46 ? '19' : '20') + y;
    dates.add(`${year}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`);
  }
  return [...dates];
}

export function mediaReadinessFor(candidate, { assets = [], youtubeVideos = [], photoCache = {} } = {}) {
  const players = (candidate.players || []).filter(Boolean);
  const playerGroups = players.map(p => aliasesForPlayer(p).map(mediaWords));
  const teams = [...new Set([...(candidate.teams || []), candidate.rawFields?.opponent].filter(Boolean))];
  const teamGroups = teams.map(team => expandTeamMediaTerms([team]).map(mediaWords));
  const opponent = expandTeamMediaTerms([candidate.rawFields?.opponent]).map(mediaWords);
  const topic = candidate.headline || candidate.title || '';
  const fallback = tokenize(topic).filter(t => !/^\d+$/.test(t)).slice(0, 4).map(mediaWords);
  const context = [candidate.gameDate || candidate.rawFields?.date, topic, candidate.summary].filter(Boolean).join(' ');
  const dates = mediaDates(context);
  const years = new Set([...dates.map(d => d.slice(0, 4)), ...(context.match(/\b(?:19|20)\d\d\b/g) || [])]);

  // A channel/team alone cannot identify a player. An explicit selection takes precedence.
  function relevance(text, explicit = false) {
    if (explicit) return 1000;
    const words = mediaWords(text);
    const matches = group => group.some(term => words.includes(term));
    const playersHit = playerGroups.filter(matches).length;
    const teamsHit = teamGroups.filter(matches).length;
    if (playerGroups.length && !playersHit) return 0;
    if (!playerGroups.length && (teamGroups.length ? teamsHit < teamGroups.length : !matches(fallback))) return 0;
    let points = 1 + playersHit * 10 + teamsHit * 4;
    if (playerGroups.some(group => words.includes(group[0]))) points += 3;
    if (years.size) {
      // Reject a named different matchup or team era, even on a clip with no date.
      if (playersHit && teams.length && !teamsHit && extractTeamMentions(text, { exclude: players }).length) return 0;
      if (opponent.length && /\b(?:vs\.?|versus|against|at)\s/i.test(text) && !matches(opponent)) return 0;
      const mentioned = mediaDates(text);
      if (dates.length && mentioned.length) {
        if (!mentioned.some(d => dates.includes(d))) return 0;
        points += 50;
      }
      const mediaYears = [...mentioned.map(d => d.slice(0, 4)), ...(text.match(/\b(?:19|20)\d\d\b/g) || [])];
      if (mediaYears.length && !mediaYears.some(y => years.has(y))) return 0;
      if (mediaYears.length) points += 8;
    }
    return points;
  }
  const best = (list, count) => list.sort((a, b) => b.points - a.points).slice(0, count).map(x => x.item);
  const photos = [], clips = [], videos = [];
  for (const a of assets) {
    if (!a?.file) continue;
    const points = relevance([a.file, a.title, a.people, a.gameDate].filter(Boolean).join(' '), candidate.assetFile === a.file);
    if (points) (a.kind === 'video' ? clips : photos).push({ points, item: { file: a.file, title: a.title, rights: a.rights } });
  }
  for (const v of youtubeVideos) {
    if (!v?.title) continue;
    const points = relevance([v.title, v.team, v.gameDate].filter(Boolean).join(' '), !!candidate.videoUrl && candidate.videoUrl === v.url);
    if (points) videos.push({ points, item: { title: v.title, source: v.source, url: v.url, views: v.views ?? null } });
  }
  const localPhotos = best(photos, 3), localClips = best(clips.filter(c => draftClipAllowed(c.item)), 2), youtubeClips = best(videos, 3);
  let cachedPhotos = 0;
  for (const p of Object.values(photoCache || {})) {
    if (!p || !relevance([p.name, p.about].filter(Boolean).join(' '))) continue;
    cachedPhotos++;
    if (cachedPhotos >= 5) break;
  }

  const usable = [...localPhotos,...localClips].filter(draftClipAllowed);
  const missing = players.filter((_,i) => !usable.some(a =>
    playerGroups[i].some(term => mediaWords([a.title,a.file].join(' ')).includes(term))));
  const coverage = { missing, photos:localPhotos.length, clearedClips:localClips.length,
    rightsReview: localPhotos.filter(a => !draftClipAllowed(a)).map(a => a.file),
    externalLeads:youtubeClips.length, crop:'unchecked', event:dates.length ? 'unconfirmed' : 'unspecified' };
  const matched = usable.length && !missing.length;
  const score = matched ? 0.85 : usable.length ? 0.35 : 0.15;
  const level = matched ? 'local_ready' : localPhotos.length || localClips.length ? 'partial' :
    youtubeClips.length ? 'video_lead' : cachedPhotos >= 2 ? 'cached_ready' : 'needs_sourcing';

  return {
    level, coverage,
    score,
    localPhotos,
    localClips,
    youtubeClips,
    cachedPhotos,
  };
}

/** Simple lexical overlap check used for fast deterministic pre-filtering before Jev. */
export function lexicalOverlap(textA, textB) {
  const a = new Set(tokenize(textA));
  const b = new Set(tokenize(textB));
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const w of a) if (b.has(w)) shared++;
  return shared / Math.min(a.size, b.size);
}

const DNA_COACHING_LABELS = [
  ['reaction', 'Sharpen the emotional snap (funny, ironic, petty, or jaw-dropping hook).'],
  ['share', 'Give fans a clearer reason to send this to a group chat or argue in comments.'],
  ['coverAnchor', 'Lead with one concrete slide-1 anchor (a specific player, number, shoe, or moment).'],
  ['wit', 'Highlight the irony, reversal, or unexpected contrast.'],
  ['insider', 'Add a sharper NBA-knower detail beyond the surface scoreline.'],
];

/**
 * Parses the 18-question `editorialQuestions()` Jev 1.16 response into structured taxonomy,
 * continuous empirical Viral DNA log-lift, controversy coaching, daily slot, and weak-trait coaching gaps.
 */
export function parseEditorialAnswers(answers, { ratios = DEFAULT_VIRAL_DNA_RATIOS, fallbackPillar = 'other' } = {}) {
  const dna = {
    reaction: Number(answers.dna_reaction.noul.toFixed(2)),
    share: Number(answers.dna_share.noul.toFixed(2)),
    culture: Number(answers.dna_culture.noul.toFixed(2)),
    fanFeeling: Number(answers.dna_fanFeeling.noul.toFixed(2)),
    wit: Number(answers.dna_wit.noul.toFixed(2)),
    insider: Number(answers.dna_insider.noul.toFixed(2)),
    coverAnchor: Number(answers.dna_coverAnchor.noul.toFixed(2)),
    lasting: Number(answers.dna_lasting.noul.toFixed(2)),
    safetyVeto: Number(answers.dna_safetyVeto.noul.toFixed(2)),
  };
  const viral = scoreViralDna(dna, { ratios });
  const pillarChoice = answers.pillarFit.noul >= JEV_THRESHOLDS.pillarFit ? answers.pillar.choice : fallbackPillar;
  const pillarConf = Number((answers.pillar.probabilities[answers.pillar.choice] || 0).toFixed(2));
  const seriesChoice = answers.series.choice;
  const seriesConf = Number((answers.series.probabilities[seriesChoice] || 0).toFixed(2));
  const userNeedChoice = answers.userNeed.choice;
  const userNeedConf = Number((answers.userNeed.probabilities[userNeedChoice] || 0).toFixed(2));
  const shelfLifeChoice = answers.shelfLife.choice;
  const shelfLifeConf = Number((answers.shelfLife.probabilities[shelfLifeChoice] || 0).toFixed(2));
  const hookArchetypeChoice = answers.hookArchetype.choice;
  const hookArchetypeConf = Number((answers.hookArchetype.probabilities[hookArchetypeChoice] || 0).toFixed(2));
  const controversy = classifyControversy({
    stanceProbs: answers.stance.probabilities,
    sideAProb: answers.split.probabilities.side_a,
    settledByRecord: answers.settled.noul,
  });
  const dailySlot = dailySlotFor(seriesChoice, pillarChoice);
  const coachingGaps = DNA_COACHING_LABELS
    .filter(([k]) => dna[k] < 0.45)
    .slice(0, 3)
    .map(([, tip]) => tip);

  return {
    pillar: { choice: pillarChoice, confidence: pillarConf },
    series: { choice: seriesChoice, confidence: seriesConf },
    dailySlot,
    userNeed: { choice: userNeedChoice, confidence: userNeedConf },
    shelfLife: { choice: shelfLifeChoice, confidence: shelfLifeConf },
    hookArchetype: { choice: hookArchetypeChoice, confidence: hookArchetypeConf },
    viralDna: dna,
    viralPass: viral.pass,
    viralReason: viral.reason,
    expectedLift: viral.pass ? viral.expectedMultiplier : 0,
    controversy,
    coachingGaps,
  };
}
