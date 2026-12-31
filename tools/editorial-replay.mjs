// No dashboard, credentials or provider calls. Private outcomes stay on stdin.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const assignments = {
  meme: ['Rim leaves a voicemail after a dunk', 'Find the reaction in the last frame', 'One image of a broken pump', 'Hold a visual joke with no subject photo'],
  news: ['Trade with two independent accounts', 'A correction arrives during export', 'Release date changes midweek', 'Hold an unconfirmed roster rumor'],
  drama: ['Two interviews disagree', 'Quote clipped before the qualification', 'Separate public action from motive', 'Hold two copies of one allegation'],
  ragebait: ['Scorers per estimated possession', 'Zero points wins a playoff tie', 'Bench the starter on one matchup', 'Hold a claim contradicted by the ledger'],
  comparison: ['Compare minutes across traded stints', 'Small playoff sample against a career', 'Two matched defensive plays', 'Hold a rate with missing pace'],
  history: ['73 points and an empty bench', 'An overlooked detail on a jersey', 'The play following a famous block', 'Hold a misdated archive photograph'],
};

export const cases = Object.entries(assignments).flatMap(([genre, rows]) => rows.map((title, i) => ({
  id: genre + '-' + (i + 1), genre, title, expected: title.startsWith('Hold ') ? 'hold' : 'draft',
})));

export function evaluate(rows, corpus = cases) {
  const byId = new Map(rows.map(r => [r.id, r]));
  if (byId.size !== rows.length || rows.length !== corpus.length) throw Error('Supply one result per assignment.');
  const totals = { usable: 0, correctHolds: 0, failures: 0, unsupported: 0, lostPremise: 0, requests: 0, dollars: 0, seconds: 0, editing: 0 };
  for (const task of corpus) {
    const r = byId.get(task.id);
    if (!r || !['draft','hold','error'].includes(r.outcome)) throw Error('Missing outcome for ' + task.id);
    for (const k of ['requests','dollars','seconds','editing']) {
      if (!Number.isFinite(r[k]) || r[k] < 0) throw Error('Invalid ' + k + ' for ' + task.id);
      totals[k] += r[k];
    }
    if (r.outcome === 'draft') {
      if (['supported','retained','reveal','media','wouldUse'].some(k => typeof r[k] !== 'boolean')) throw Error('Incomplete review for ' + task.id);
      if (!r.supported) totals.unsupported++;
      if (!r.retained) totals.lostPremise++;
      if (task.expected === 'draft' && r.wouldUse && r.retained && r.supported && r.media && r.reveal) totals.usable++;
      else totals.failures++;
    } else if (r.outcome === 'hold' && task.expected === 'hold') totals.correctHolds++;
    else totals.failures++;
  }
  return { ...totals, perUsable: totals.usable ? Object.fromEntries(['requests','dollars','seconds','editing'].map(k => [k, totals[k]/totals.usable])) : null };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const result = process.argv.includes('--compare') ? JSON.parse(readFileSync(0,'utf8')).map(rows => evaluate(rows)) : cases;
  console.log(JSON.stringify(result, null, 2));
}
