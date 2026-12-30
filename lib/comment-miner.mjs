// Chain 7: Instagram Comment Idea Miner (2-Stage Chained Jev + NBA Warehouse).
// Stage 1: Screens saved Instagram comments in data/hq.sqlite (comments table) with
//          commentSubstantive (noul) + commentKind (choice) in a single batched call.
// Stage 2: For sequel_idea / stat_challenge / correction winners, looks up mentioned NBA players
//          in NBA Warehouse and runs commentCarouselWorthy (noul) + commentAccuracy (choice).
import { ask, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q } from './jev-prompts.mjs';
import { listPosts } from './store.mjs';
import { getComments, getVaultCache, setVaultCache } from './db.mjs';
import { extractPlayerMentions, formatDossierFact, playerDossier, warehouseStatus } from './warehouse.mjs';
import { logDecision } from './decisions.mjs';

export async function cachedMinedComments() {
  return getVaultCache('comment_mined', 'latest', null);
}

/**
 * Mines substantive Instagram fan comments into verified follow-up ideas & corrections.
 */
export async function mineComments({ limit = 30, jevAsk } = {}) {
  const [rawComments, posts] = await Promise.all([
    Promise.resolve().then(() => getComments()).catch(() => []),
    listPosts().catch(() => []),
  ]);
  const postTitles = new Map(posts.map(x => [x.id, x.title]));
  const comments = rawComments
    .filter(c => c && typeof c.text === 'string' && c.text.trim().length >= 8)
    .slice(-limit)
    .reverse();

  if (!comments.length) {
    return { jevChecked: true, screened: 0, leads: [], message: 'No Instagram comments synced yet.' };
  }

  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? ask : null);
  if (!fn) throw Object.assign(new Error('OPENROUTER_API_KEY is not set.'), { code: 409 });

  // Stage 1: Batched Jev screen for substantive basketball comments & intent kind
  const q1 = {};
  comments.forEach((c, i) => {
    const parent = postTitles.get(c.postId) || c.postTitle || 'Buckets HQ post';
    q1[`sub_${i}`] = Q.commentSubstantive(parent, c.text.slice(0, 320));
    q1[`kind_${i}`] = Q.commentKind(parent, c.text.slice(0, 320));
  });
  const r1 = await fn({ domain: 'Buckets HQ Instagram fan comment mining.' }, q1, { signal: AbortSignal.timeout(22000) });
  validateAnswers(q1, r1.answers);

  let totalCost = r1.cost || 0;
  const kept = comments.map((c, i) => ({
    id: c.id || `c_${i}`,
    postId: c.postId || '',
    parentTitle: postTitles.get(c.postId) || c.postTitle || '',
    user: c.username || c.user || 'fan',
    text: c.text.trim(),
    at: c.at || c.timestamp || '',
    substantive: Number(r1.answers[`sub_${i}`].noul.toFixed(2)),
    kind: r1.answers[`kind_${i}`].choice,
  })).filter(x => x.substantive >= JEV_THRESHOLDS.commentSubstantive && x.kind !== 'banter')
    .sort((a, b) => b.substantive - a.substantive)
    .slice(0, 8);

  if (!kept.length) {
    const out = { jevChecked: true, model: r1.model, cost: Number(totalCost.toFixed(6)), screened: comments.length, leads: [], minedAt: new Date().toISOString() };
    try { setVaultCache('comment_mined', 'latest', out); } catch { /* ignore */ }
    return out;
  }

  // Code middle step: enrich with NBA Warehouse career facts when a player is named
  const st = await warehouseStatus().catch(() => ({ available: false }));
  for (const item of kept) {
    if (!st?.available) continue;
    const { resolved } = extractPlayerMentions(item.text);
    if (!resolved.length) continue;
    const d = await playerDossier(resolved[0].canonical).catch(() => null);
    const fact = d?.found ? formatDossierFact(d, resolved[0].mention) : null;
    if (fact) {
      item.warehouseFact = fact.text;
      item.brefUrl = fact.url;
    }
  }

  // Stage 2: Second Jev call -> carousel worthiness + accuracy check against Warehouse fact
  const q2 = {};
  kept.forEach((item, i) => {
    q2[`worth_${i}`] = Q.commentCarouselWorthy(item.text, item.parentTitle, item.warehouseFact || 'No specific stat retrieved.');
    q2[`acc_${i}`] = Q.commentAccuracy(item.text, item.warehouseFact || 'No specific stat retrieved.');
  });
  const r2 = await fn({ domain: 'Evaluate fan comment follow-up ideas and accuracy against NBA records.' }, q2, { signal: AbortSignal.timeout(22000) });
  validateAnswers(q2, r2.answers);
  totalCost += r2.cost || 0;

  const leads = kept.map((item, i) => {
    const worthy = Number(r2.answers[`worth_${i}`].noul.toFixed(2));
    const accuracy = r2.answers[`acc_${i}`].choice;
    return {
      ...item,
      worthy,
      accuracy,
      suggestedTitle: item.kind === 'correction'
        ? `Fact check from fan comment on "${item.parentTitle}"`
        : `Fan prompt: ${item.text.slice(0, 80)}`,
      suggestedBody: [
        `Comment by @${item.user} on "${item.parentTitle}": "${item.text}"`,
        item.warehouseFact ? `NBA Warehouse context: ${item.warehouseFact}` : '',
        item.brefUrl ? `Source: ${item.brefUrl}` : '',
      ].filter(Boolean).join('\n\n'),
    };
  }).filter(x => x.worthy >= JEV_THRESHOLDS.commentWorthy || x.kind === 'correction')
    .sort((a, b) => b.worthy - a.worthy);

  const out = {
    jevChecked: true,
    model: r1.model,
    cost: Number(totalCost.toFixed(6)),
    screened: comments.length,
    leads,
    minedAt: new Date().toISOString(),
  };
  try { setVaultCache('comment_mined', 'latest', out); } catch { /* ignore */ }
  await logDecision({
    question: `Comment Miner screened ${comments.length} Instagram comments`,
    picked: `${leads.length} leads (${leads.filter(x => x.kind === 'correction').length} corrections)`,
    tool: 'jev-comment-miner',
  }).catch(() => {});
  return out;
}
