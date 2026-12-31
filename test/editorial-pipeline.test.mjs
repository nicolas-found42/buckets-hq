import test from 'node:test';
import assert from 'node:assert/strict';
import { draft, store, db } from './helper.mjs';
import { cases, evaluate } from '../tools/editorial-replay.mjs';

test('fixed slate includes holds and charges failed attempts to the usable drafts', () => {
  assert.equal(new Set(cases.map(c => c.id)).size, 24);
  const rows = cases.map(c => ({id:c.id, outcome:c.expected, requests:1, dollars:0, seconds:1, editing:0, supported:true, retained:true, reveal:true, media:true, wouldUse:true}));
  rows[0].retained = false;
  rows[1].outcome = 'error';
  const result = evaluate(rows);
  assert.equal(result.correctHolds, 6);
  assert.equal(result.lostPremise, 1);
  assert.equal(result.perUsable.requests, 1.5);
  assert.throws(() => evaluate(rows.slice(1)));
});
