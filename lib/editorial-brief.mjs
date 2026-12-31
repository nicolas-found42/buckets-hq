import { archive } from './editorial-evidence.mjs';
import { copyFields } from '../studio/copy.mjs';

export const fields = {
  discovery: 'What makes this story worth telling?',
  reaction: 'What should the fan feel or reconsider?',
  objection: 'Strongest fair objection or misleading interpretation to avoid',
  promise: 'The concrete question or claim on the cover',
  reveal: 'What the reader must see without opening the caption',
  proof: 'Essential records or reporting and their narrative job',
  visual: 'Who or what must appear, including the decisive action',
  ending: 'The final line or action that pays off the opening',
  mechanism: 'How the reveal works, such as a reversal, witness or physical detail',
  failure: 'What would make this execution misleading or impossible?',
};

export function commission(idea, board, brief, lead) {
  const intent = idea.seed || lead?.title || idea.title;
  const details = {};
  for (const key of Object.keys(fields)) {
    const value = brief?.[key];
    if (idea.treatment && (typeof value !== 'string' || !value.trim())) throw Error('Complete the editorial brief. ' + fields[key]);
    if (typeof value === 'string') details[key] = value.trim().slice(0,700);
  }
  const value = { intent, genre: idea.treatment, evidenceId: idea.evidenceId,
    promise: board.direction, ending: board.slides.at(-1), ...details,
    simplify: 'Cut secondary examples and extra numbers. Preserve the comparison, qualifications and payoff.',
    ...(lead?.stat && { comparison:lead.stat.estimates, method:lead.stat.method }) };
  return { ...value, id:archive('brief',value) };
}

export function missingComparison(brief, slides) {
  if (!brief?.comparison) return false;
  const text = slides.filter(s => s.type !== 'clip' || s.file).flatMap(s => copyFields(s).map(([,v]) => v)).join(' ');
  const numbers = text.match(/\d+(?:\.\d+)?/g)?.map(Number) || [];
  return !/\b75\b/.test(text) || !/est(?:imated|imate|\.)|approx|roughly/i.test(text) ||
    brief.comparison.some(e => !numbers.includes(e.rate));
}

function unresolved(items) {
  return items.flatMap(item => (item.claims || [item])
    .filter(c => !['supported','opinion'].includes(c.result))
    .map(c => ({ where:item.where, text:c.text, kind:c.kind, result:c.result })));
}

// Keep duplicate claims and their locations. Sorting ignores the order returned
// by the verifier, while a narrower claim or changed verdict earns another save.
export function sameOpenClaims(before, after) {
  const keys = items => unresolved(items).map(c => JSON.stringify(c)).sort();
  const prior = keys(before), next = keys(after);
  return prior.length === next.length && prior.every((key, i) => key === next[i]);
}

export function diagnosis(items) {
  const open = unresolved(items);
  if (!open.length) return '';
  if (open.some(c => c.result === 'conflict')) return 'Resolve conflicting records before rewriting.';
  if (open.some(c => ['statistic','calculation'].includes(c.kind))) return 'Recover the missing inputs and check the denominator.';
  if (open.some(c => c.result === 'unchecked')) return 'Verification incomplete. Recheck the sources.';
  return 'Find support or narrow the wording.';
}
