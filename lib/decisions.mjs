// A record of every judgement call: what was asked, what the options were, what Jev said, what we did.
import { appendDecision, getDecisions } from './db.mjs';
export async function logDecision(d) {
  for (const k of ['question', 'picked', 'tool']) if (!d[k]) throw new Error(`A decision needs "${k}".`);
  const row = { at: new Date().toISOString(), ...d };
  appendDecision(row); return row;
}
export const listDecisions = async () => getDecisions({ reverse: true });
