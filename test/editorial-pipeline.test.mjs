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

const { archive, resolve, scoringEvidence, checkEvidence } = await import('../lib/editorial-evidence.mjs');
const { commission, fields, missingComparison } = await import('../lib/editorial-brief.mjs');
test('comparison survives storage, holds on conflict and rejects an unrelated replacement', async () => {
  const players = [1,2].map(pid => ({pid,stints:[{player:'Player '+pid,g:1,pts:20+pid,mp:36,pace:100}],logs:{games:1,points:20+pid}}));
  const stat = scoringEvidence(players);
  const evidenceId = archive('lead',{comparison:[1,2],stat});
  const idea = {title:'Two scorers', treatment:'ragebait',evidenceId};
  const lead = await checkEvidence(idea,async () => players);
  const brief = commission(idea,{direction:'Pick one',slides:['Show the rates']},fields,lead);
  assert.equal(resolve(brief.id,'brief').evidenceId,evidenceId);
  assert.ok(db.exportDatabase().kv['editorial:'+brief.id]);
  assert.equal(missingComparison(brief,[{headline:'Estimated per 75 possessions',body:'21 vs 22'}]),false);
  assert.equal(missingComparison(brief,[{headline:'Sixth man',body:'22.6 points in 2018'}]),true);
  players[0].logs.points--;
  await assert.rejects(checkEvidence(idea,async () => players), /Research hold/);
  players[1].stints[0].pace = null;
  assert.equal(scoringEvidence(players).estimates[1].rate,null);
});
test('original manual evidence survives a changed angle and restart', async () => {
  const saved = await store.addIdea({title:'Opening',body:'Check https://example.org/source'});
  await store.updateIdea(saved.id,{title:'New angle'});
  const reopened = (await store.listIdeas()).find(i => i.id === saved.id);
  const evidence = await checkEvidence(reopened);
  assert.equal(evidence.title,'Opening');
  assert.deepEqual(evidence.urls,['https://example.org/source']);
});
