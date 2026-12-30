import { leadCandidate, titleKey } from '../dashboard/leads.js';
// Each question sees one public headline and excerpt. The shared state contains only the topic definitions.
import { pool } from './feeds.mjs';
import { ask, choice, noul } from './jev.mjs';

const categories = {
  trades: 'Player trades, roster moves, signings and contracts, including proposals and reactions',
  injuries: 'Health, rehab, rest, availability or return to play',
  results: 'Game outcome, recap, postgame grades, highlights or a specific play',
  milestones: 'Awards, records, career firsts, historic feats and anniversaries',
  drama: 'Conflict, criticism of conduct, controversy, investigations, punishment, suspensions or fines',
  business: 'League rules, money, ownership, expansion, broadcasting, sponsors or endorsements',
  previews: 'Upcoming game, viewing guide, game thread, schedule or matchup prediction',
  analysis: 'Basketball opinion, player comparisons, form, development, tactics or season outlook',
  culture: 'Personal stories, fans, memes, humor, fashion, shoes, entertainment, gaming or off-court life',
  staff: 'Coaching or front-office hires, firings and personnel changes',
  draft: 'NBA draft prospects, scouting, lottery, selections or mock drafts',
  fantasy: 'Fantasy basketball, betting advice, odds picks or props',
};
export const TOPICS = [...Object.keys(categories), 'other'];
const version = 3, size = 48;
const minFit = 0.7, minTopic = 0.65, minMargin = 0.35, minRumor = 0.8;

function questionsFor(batch) {
  const questions = {};
  batch.forEach(({ title, summary }, i) => {
    const article = { headline: title.slice(0, 400).toWellFormed(), excerpt: summary?.slice(0, 180).toWellFormed() || undefined };
    questions['topic' + i] = choice({ ...article, question: 'Which desk covers the main event in the headline? Use the excerpt only to clarify.' }, categories);
    questions['fit' + i] = noul({ ...article, question: 'Does this have a concrete subject, even as a short clip or opinion?' },
      'Identifiable subject in basketball or fan culture, including shoes, humor and player comparisons.', 'Vague teaser without identifiable subject, unrelated story or advertising.');
    questions['lead' + i] = noul({ ...article, question: 'Does this report a specific new NBA development that has happened or been announced?' },
      'Concrete NBA news with an identifiable subject, action and outcome, such as an official move, injury update, result, record or league decision.',
      'Prediction, proposed move, fan reaction, commentary, hypothetical, vague teaser, preview, promotion, betting, fantasy advice or unrelated event.');
    questions['rumor' + i] = noul({ ...article, question: 'Does this report a specific player could change teams?' },
      'An individual player is a possible trade target, discussed in talks or a proposal, or linked to a future signing or buyout.', 'Agreed, completed or past transaction, denial, refusal, extension, mock draft, staff move, general commentary or no specific player.');
  });
  return questions;
}

const probability = n => Number.isFinite(n) && n >= 0 && n <= 1;
function decision(answers, i) {
  const topic = answers['topic' + i], fit = answers['fit' + i], rumor = answers['rumor' + i];
  const lead = answers['lead' + i];
  const p = topic.probabilities, keys = Object.keys(categories);
  if (lead?.type !== 'noul' || !probability(lead.noul) || topic.type !== 'choice' || !keys.includes(topic.choice) || !keys.every(k => probability(p?.[k])) ||
      fit.type !== 'noul' || !probability(fit.noul) || rumor.type !== 'noul' || !probability(rumor.noul)) {
    throw new Error('Invalid Jev topic response');
  }
  const top = p[topic.choice], runnerUp = Math.max(...keys.filter(k => k !== topic.choice).map(k => p[k]));
  // Allow rounding to two decimals per option, but reject contradictory distributions.
  const mass = keys.reduce((sum, key) => sum + p[key], 0);
  if (Object.keys(p).length !== keys.length || Math.abs(mass - 1) > keys.length * 0.005 + 1e-9 || top < runnerUp) {
    throw new Error('Inconsistent Jev topic probabilities');
  }
  const accepted = fit.noul >= minFit && top >= minTopic && top - runnerUp >= minMargin;
  const review = { version, lead: lead.noul, fit: fit.noul, score: top, margin: Number((top - runnerUp).toFixed(3)), rumor: rumor.noul };
  return { review, ...(accepted && { topic: topic.choice, topicBy: 'jev' }), speculative: accepted && topic.choice === 'trades' && rumor.noul >= minRumor };
}

// Legacy and explicitly assigned topics have no automatic review. Never replace them on a refresh.
export function reuseTopic(item, old) {
  if (old?.title !== item.title) return;
  if (old.topicBy === 'jev' && !old.review) Object.assign(item, { topicBy: 'jev', topic: old.topic });
  else if (old.review?.version === version && item.summary === old.summary) {
    Object.assign(item, { review: old.review, speculative: old.speculative, topicBy: old.topicBy, topic: old.topic });
  }
}

// Cached feeds (304) can still contain automatic decisions from a previous prompt.
export function outdatedReview(item) {
  return item.review && item.review.version !== version;
}

export async function sortHeadlines(items) {
  const pending = items.filter(i => i.topicBy !== 'jev' && i.review?.version !== version);
  const stats = { checked: 0, sorted: 0, tokens: 0, pending: pending.length };
  if (!pending.length) return { ...stats, status: 'current' };
  if (!process.env.OPENROUTER_API_KEY) return { ...stats, status: 'off' };
  // Newest first. A partial pull keeps finished batches and retries unfinished ones next time.
  const large = pending.length > 4 * size;
  const deadline = AbortSignal.timeout(large ? 20000 : 12000);
  const batches = [];
  for (let start = 0; start < pending.length; start += size) batches.push(pending.slice(start, start + size));
  // Keep small refreshes serial. Stop dispatching after an error, but save any in-flight successes.
  let failed = false;
  await pool(batches, large ? 3 : 1, async batch => {
    if (failed) return;
    try {
      deadline.throwIfAborted();
      const { model, answers, tokens } = await ask({ domain: 'NBA newsroom', topics: categories }, questionsFor(batch),
        { signal: AbortSignal.any([deadline, AbortSignal.timeout(5000)]) });
      if (model !== 'jev-1.16') throw new Error('Unexpected model');
      const decisions = batch.map((_, i) => decision(answers, i));
      batch.forEach((item, i) => Object.assign(item, decisions[i]));
      stats.model = model;
      stats.checked += batch.length;
      stats.pending -= batch.length;
      stats.sorted += decisions.filter(d => d.topicBy === 'jev').length;
      stats.tokens += tokens;
    } catch { failed = true; }
  });
  return { ...stats, status: failed ? 'unavailable' : 'ok' };
}

// Compare a candidate with one likely earlier report. Shared words alone never merge stories.
const headlineTerms = title => new Set(titleKey(title).split(' ').filter(w => w.length >= 3 && !['nba', 'the', 'for', 'and', 'with', 'after'].includes(w)));
function previousReport(item, candidates, termsByItem) {
  const keys = termsByItem.get(item);
  let best, similarity = 0;
  for (let index = candidates.indexOf(item) + 1; index < candidates.length; index++) {
    const other = candidates[index];
    if (other.topic !== item.topic) continue;
    const terms = termsByItem.get(other), shared = [...terms].filter(w => keys.has(w)).length;
    const score = shared / (keys.size + terms.size);
    if (shared >= 2 && score >= similarity) { best = other; similarity = score; }
  }
  return best;
}

export async function reviewLeads(items, now = Date.now()) {
  const candidates = items.filter(i => leadCandidate(i, now));
  const pending = candidates.filter(i => !probability(i.review.direct));
  const stats = { pending: pending.length, checked: 0, tokens: 0 };
  if (!pending.length || !process.env.OPENROUTER_API_KEY) return stats;
  const deadline = AbortSignal.timeout(5000);
  const termsByItem = new Map(candidates.map(i => [i, headlineTerms(i.title)]));
  // Limit extra provider work on a cold start. Resume incomplete batches on the next pull.
  for (let start = 0; start < Math.min(pending.length, 240); start += size) {
    const batch = pending.slice(start, start + size);
    const questions = {};
    const comparisons = batch.map((item, i) => {
      questions['direct' + i] = noul({
        headline: item.title,
        question: 'Does this headline itself state a new outcome or specific status, rather than discuss a story or tease an update?',
      }, 'Direct report of a new decision, injury status, roster move, result, award, record or milestone. Identify what changed from the supplied words.',
      'Opinion, implications, reaction, replay, single play, teaser, interview, highlights reel, old event, or no explicit outcome. A news event mentioned as background does not qualify.');
      const other = previousReport(item, candidates, termsByItem);
      if (other) questions['same' + i] = noul({ headline: item.title, earlier: other.title,
        question: 'Would these headlines belong in one newsroom story about the same breaking event?' },
      'Same underlying news event, including different angles, amounts, phrasing or supporting details about that event.',
      'Different event, different player, follow-up decision, change of status, or unclear. Shared names or teams alone are insufficient.');
      return other;
    });
    try {
      deadline.throwIfAborted();
      const { answers, model, tokens } = await ask({ domain: 'NBA assignment desk' }, questions, { signal: deadline });
      if (model !== 'jev-1.16' || Object.keys(questions).some(k => answers[k]?.type !== 'noul' || !probability(answers[k].noul))) break;
      batch.forEach((item, i) => {
        item.review.direct = answers['direct' + i].noul;
        if (comparisons[i] && answers['same' + i].noul >= 0.85) item.review.sameAs = titleKey(comparisons[i].title);
      });
      stats.checked += batch.length;
      stats.pending -= batch.length;
      stats.tokens += tokens;
    } catch { break; }
  }
  return stats;
}
