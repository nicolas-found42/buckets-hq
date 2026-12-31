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

const { production } = await import('../lib/production.mjs');
const { dailyPlan } = await import('../lib/daily-plan.mjs');
const { readiness } = await import('../lib/readiness.mjs');
const { verify } = await import('../lib/review.mjs');

test('either zero stops all genres before the provider including resumed jobs', async () => {
  for (const treatment of new Set(cases.map(c => c.genre))) {
    for (const [jevRequests, jevDollars] of [[0,1],[1,0]]) {
      const session = await production({ idea:{ title:'Test', treatment }, limits:{jevRequests,jevDollars} });
      await assert.rejects(session.run({}, {}), /budget/);
      assert.equal(session.data.usage.requests, 0);
    }
  }
  const session = await production({idea:{title:'Test'},limits:{jevRequests:2,jevDollars:1}, usage:{requests:2,cost:0}});
  await assert.rejects(session.run({}, {}), /budget/);
});

test('receipts count actual slots and collapse sibling executions', async () => {
  const posts = await Promise.all(['a','a','b'].map(idea => draft({idea,production:{}})));
  const result = dailyPlan({meme:1,news:1,'third post':1},posts,posts[0].date);
  assert.equal(result.short,2);
  assert.equal(result.assignments,2);
  assert.equal(result.coverage[0].ready,0);
  assert.equal(result.coverage[2].key,'third_post');
  assert.equal(readiness(posts[0]).ready,false);
});

test('same URL with a corrected article invalidates the old factual verdict', async () => {
  let verdict = 'supported';
  const judge = async (_, questions) => ({ answers: Object.fromEntries(Object.keys(questions).map(k => {
    const choice = k.startsWith('kind') ? 'fact' : verdict;
    return [k,k.startsWith('scope') ? {type:'noul',noul:.99} : {type:'choice',choice,probabilities:{[choice]:.99}}];
  })) });
  const post = {caption:'He won.',slides:[],sources:[{url:'https://test.example/article'}]};
  const open = async () => ({text:verdict === 'supported' ? 'He won.' : 'Correction. He lost.'});
  post.verification = await verify(post,judge,open);
  assert.equal(post.verification.items[0].result,'supported');
  verdict = 'conflict';
  assert.equal((await verify(post,judge,open)).items[0].result,'conflict');
});
