import { createHash } from 'node:crypto';
import { getKv, setKv } from './db.mjs';
import { callWorker, extractPlayerMentions, resolvePlayers } from './warehouse.mjs';

export const fingerprint = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export function archive(kind, value) {
  const id = fingerprint([kind, value]);
  setKv('editorial:' + id, { kind, value });
  return id;
}

export function resolve(id, kind) {
  const row = getKv('editorial:' + id);
  if (!row || row.kind !== kind || fingerprint([kind,row.value]) !== id)
    throw Object.assign(Error('Missing or changed ' + kind + '. Reopen the original research.'), { code:409 });
  return row.value;
}

export function scoringEvidence(players) {
  const problems = [];
  const estimates = players.map(({pid, stints, logs}) => {
    const name = stints[0]?.player || String(pid);
    const sum = key => stints.reduce((n,s) => n + Number(s[key]),0);
    const points = sum('pts'), games = sum('g');
    const complete = stints.length && stints.every(s => s.mp > 0 && s.pace > 0 && s.pts != null);
    const possessions = complete ? stints.reduce((n,s) => n + s.mp * s.pace, 0) / 48 : null;
    if (!complete) problems.push(name + ' needs complete minutes, points and team pace.');
    if (games !== logs.games || points !== logs.points)
      problems.push(name + ' season totals (' + games + ' games, ' + points + ' points) differ from game logs (' + logs.games + ' games, ' + logs.points + ' points).');
    return { pid, name, points, games, possessions, rate: possessions ? +(75 * points / possessions).toFixed(1) : null };
  });
  const method = 'Career regular season. Estimated PTS per 75 = 75 × total points / Σ(stint minutes × team pace / 48). Rounded to one decimal. Roles and eras differ.';
  return { method, estimates, problems, inputs: players, text: method + ' ' + estimates.map(e => e.name + ' ' + (e.rate ?? 'unknown')).join(' vs ') };
}

// A career rate cannot be rescued by picking two convenient single seasons.
// Link only two unambiguous names in an explicit career scoring assignment.
const careerScoring = title => /\bcareer\b/i.test(title) && /\b(?:points|pts|scoring)\b/i.test(title) &&
  /\bper[ -]?75\b/i.test(title) && !/\b(?:playoffs?|postseason|peak|rookie|single[ -]season)\b/i.test(title);
export async function careerPair(title,resolveNames=resolvePlayers) {
  if (!careerScoring(title)) return null;
  const clean=title.replace(/^(?:Can|Do|Did|Compare|Does|Would|Could|Is|Are)\s+/i,'');
  const names=extractPlayerMentions(clean).resolved.map(r=>r.canonical);
  if (names.length!==2) return null;
  const {matches}=await resolveNames(names);
  const ids=names.map(name=>{
    const exact=(matches[name]||[]).filter(r=>r.name.toLowerCase()===name.toLowerCase());
    return exact.length===1 ? exact[0].personId : null;
  });
  return ids.every(id=>Number.isSafeInteger(id) && id>0) && ids[0]!==ids[1] ? ids : null;
}

export async function captureLead({ title, body, treatment, sourceKind, storyId, profileKey, comparison, suggestion, research }) {
  const lead = { title, body, origin: sourceKind || (storyId ? 'profile' : suggestion ? 'discover' : 'manual'), storyId, profileKey, suggestion,
    urls: [...new Set(String(body).match(/https?:\/\/[^\s]+/g) || [])], research };
  if (!comparison && treatment==='comparison' && careerScoring(title)) {
    comparison=await careerPair(title).catch(()=>null);
    if (!comparison) lead.unresolvedCareerPair=true;
  }
  if (comparison) {
    if (!Array.isArray(comparison) || comparison.length !== 2 || new Set(comparison).size !== 2 || !comparison.every(i => Number.isSafeInteger(i) && i > 0))
      throw Object.assign(Error('Choose two player IDs.'),{code:400});
    lead.comparison = comparison;
    try { lead.stat = scoringEvidence(await callWorker('scoring_evidence',{ids:comparison})); }
    catch { lead.problem = 'Recheck both players in NBA Warehouse.'; }
  }
  return archive('lead',lead);
}

// Retry only a missing match or snapshot. Keep the original research and never
// replace an existing statistical baseline just because the title was edited.
export async function retryCareerLead(idea, title) {
  if (!idea.evidenceId || !careerScoring(title)) return;
  const lead = resolve(idea.evidenceId, 'lead');
  if (lead.stat || (!lead.unresolvedCareerPair && !lead.comparison)) return;
  const comparison = lead.comparison && lead.title === title
    ? lead.comparison : await careerPair(title).catch(() => null);
  // Return the old ID on failure so the save still checks for concurrent edits.
  if (!comparison) return idea.evidenceId;
  const players = await callWorker('scoring_evidence', {ids:comparison}).catch(() => null);
  if (!players) return idea.evidenceId;
  const { unresolvedCareerPair, problem, ...original } = lead;
  return archive('lead', { ...original, title, comparison, stat:scoringEvidence(players) });
}

export async function checkEvidence(idea, query = callWorker) {
  if (!idea.evidenceId) return;
  const lead = resolve(idea.evidenceId,'lead');
  if (lead.unresolvedCareerPair)
    throw Object.assign(Error('Research hold. Save the career comparison with two unambiguous full names and NBA Warehouse available.'),{code:409});
  if (!lead.comparison) return lead;
  const stat = scoringEvidence(await query('scoring_evidence',{ids:lead.comparison}));
  if (!lead.stat || stat.estimates.length !== 2 || !lead.comparison.every(id => stat.estimates.some(e => e.pid === id)))
    throw Object.assign(Error('Research hold. Reopen and save the original comparison with both players.'), {code:409});
  if (stat.problems.length || fingerprint(lead.stat) !== fingerprint(stat))
    throw Object.assign(Error('Research hold. ' + (stat.problems.join(' ') || 'The comparison changed. Save the revised finding.')), {code:409});
  return { ...lead, stat };
}
