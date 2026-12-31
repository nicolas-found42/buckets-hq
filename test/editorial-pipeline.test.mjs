import test from 'node:test';
import assert from 'node:assert/strict';
import { draft, store, db } from './helper.mjs';
import { cases, evaluate, compareRuns } from '../tools/editorial-replay.mjs';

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

const { snapshot, recoverExecution, bestRevision } = await import('../lib/draft-revisions.mjs');
test('best export survives a failed rewrite and recovery creates an unverified sibling', async () => {
  const post = await draft({idea:'original',production:{revisions:[]}});
  const saved = await snapshot(post);
  const first = { snapshot:saved,problems:[] };
  post.production.revisions.push(first,{snapshot:{ref:'other'},problems:['Lost evidence']});
  assert.equal(bestRevision(post.production.revisions),first);
  const copy = await recoverExecution(post,saved.ref);
  assert.notEqual(copy.id,post.id);
  assert.equal(copy.status,'draft');
  assert.deepEqual(copy.slides,post.slides);
  assert.equal(copy.verification,undefined);
  assert.equal(readiness(copy).ready,false);
  await assert.rejects(recoverExecution({...post,attempt:{}},saved.ref));
});

const {mediaReadinessFor} = await import('../lib/idea-scoring.mjs');
test('a partial matchup and an uncleared clip cannot count as local coverage', () => {
  const idea = {players:['LeBron James','Tracy McGrady']};
  const assets = [{file:'lebron-james.mp4',kind:'video',title:'LeBron James',rights:'unlicensed'}];
  const a = mediaReadinessFor(idea,{assets});
  assert.equal(a.localClips.length,0);
  assets[0].rights = 'mine';
  const b = mediaReadinessFor(idea,{assets});
  assert.equal(b.level,'partial');
  assert.deepEqual(b.coverage.missing,['Tracy McGrady']);
});

const { compare, feedback, observations, material } = await import('../lib/editorial-feedback.mjs');
const { versionOf } = await import('../lib/render.mjs');
test('same writer choices are version guarded, deduplicated and independent of owner approval', async () => {
  const idea = await store.addIdea({title:'Matched executions'});
  const [a,b] = await Promise.all(['A','B'].map(caption => draft({idea:idea.id,writer:'codex',caption})));
  assert.notEqual(material(a),material(b));
  const versions = {[a.id]:versionOf(a),[b.id]:versionOf(b)};
  await assert.rejects(compare({id:a.id,other:b.id,versions,facets:{cover:'unknown'}}),/changed/);
  await compare({id:a.id,other:b.id,versions,outcome:'neither',facets:{cover:a.id,sequence:'tie'}});
  await compare({id:b.id,other:a.id,versions,outcome:'tie'});
  assert.deepEqual(observations().outcomes,[['tie',1]]);
  await feedback({id:a.id,version:versionOf(a),keep:true});
  assert.equal((await store.readPost(a.id)).status,'draft');
  assert.equal((await store.listIdeas()).find(i => i.id === idea.id).status,'used');
  await store.editPost(b.id,p => {p.caption = 'Changed';});
  await assert.rejects(compare({id:b.id,other:a.id,versions}),/changed/);
});

const { investigate } = await import('../lib/story-discovery.mjs');
const { storySources } = await import('../lib/idea-sources.mjs');
const { reviewInputs, signature, markOf } = await import('../lib/review.mjs');
const { slideHtml } = await import('../studio/templates.mjs');
test('a first-person lead survives a score-led headline, and repeated wire copy counts once', () => {
  const row = {context:true,title:'73 points',url:'https://first.org/report',text:'Despite 73 points the team still lost. A teammate recalled a superstition on the bench.',byline:'AP'};
  const records = storySources([row,{...row,title:'Another headline',url:'https://second.org/report'}]);
  assert.equal(records.length,1);
  const story = investigate({title:'73 points in 1978'},records);
  assert.equal(story.mechanism,'witness');
  assert.equal(story.era,'1970s');
  assert.ok(story.leads.some(t => t.kind === 'reversal'));
  assert.equal(story.leads[0].url,row.url);
});
test('rechecked reporting invalidates the prior judgment even when the exported bytes are unchanged', async () => {
  const post = await draft({production:{revisions:[]}});
  post.verification = {signature:signature(post),evidence:{report:'old'},items:[{result:'supported'}]};
  post.production.revisions.push({inputs:reviewInputs(post),mark:markOf(post),version:versionOf(post),art:{grade:'yes'}});
  assert.ok(readiness(post).current);
  post.verification.evidence.report = 'correction';
  assert.equal(readiness(post).current,false);
});
test('an archive marker is opt-in for a substitute, including older layouts', async () => {
  const post = await draft();
  const ctx = {handle:'test',asset:()=>'',fonts:'',tone:'dark',index:0,total:1};
  assert.doesNotMatch(slideHtml(post.slides[0],ctx),/>ARCHIVE</);
  assert.match(slideHtml({...post.slides[0],archivePhoto:true},ctx),/>ARCHIVE</);
});

test('paired replay rejects changes to inputs, reports abstentions and includes every failed assignment', () => {
  const rows = cases.map(c => ({id:c.id,outcome:c.expected,requests:1,dollars:0,seconds:1,editing:0,
    writer:'codex',model:'test',assets:'123',evidence:'234',limits:'345',date:'2026-12-30',
    supported:true,retained:true,reveal:true,media:true,wouldUse:true}));
  const after = structuredClone(rows);
  after[0].preference = 'after';
  after[1].preference = 'tie';
  after[2].outcome = 'error';
  const r = compareRuns([rows,after]);
  assert.equal(r.decisive,1);
  assert.equal(r.wins.unrated,22);
  assert.equal(r.candidate.usable,17);
  after[1].assets = 'better';
  assert.throws(() => compareRuns([rows,after]),/Mismatched/);
});

test('a repeated repair requires the same open claims, locations and verdicts', async () => {
  const { sameOpenClaims } = await import('../lib/editorial-brief.mjs');
  const first = {text:'He led the team.',kind:'fact',result:'insufficient'};
  const second = {...first,text:'He led the league.'};
  const slide = (...claims) => [{where:'Slide 1',claims}];
  const before = slide(first,second);
  assert.ok(sameOpenClaims(before,slide(second,first,{...first,result:'supported'})));
  assert.equal(sameOpenClaims(before,slide(second)),false);
  assert.equal(sameOpenClaims(before,slide(first,{...second,result:'conflict'})),false);
  assert.equal(sameOpenClaims(before,slide(first,first)),false);
  assert.equal(sameOpenClaims(before,[{...before[0],where:'Caption'}]),false);
  assert.equal(sameOpenClaims(before,slide({...first,result:'supported'},{...second,result:'supported'})),false);
  assert.ok(sameOpenClaims([],[]));
});
