// Exercise the same admission and review boundaries on a fixed slate. The
// verdicts are fixtures, never measurements of taste or of writer performance.
import test from 'node:test';
import assert from 'node:assert/strict';
import {draft} from './helper.mjs';
import {cases} from '../tools/editorial-replay.mjs';
const {draftSourceUse, requiredSites} = await import('../lib/source-policy.mjs');
const {scoringEvidence} = await import('../lib/editorial-evidence.mjs');
const {readiness} = await import('../lib/readiness.mjs');
const {signature,markOf,reviewInputs} = await import('../lib/review.mjs');
const {versionOf} = await import('../lib/render.mjs');
const {captionMatchesEvent} = await import('../lib/media-selection.mjs');

for (const task of cases) test('replay '+task.id+' · '+task.title, async () => {
  const title = task.title;
  const sources = ['first.org','second.org'].map(host => ({url:'https://'+host+'/report',label:host}));
  const post = await draft({title,sources,originalIdea:{treatment:task.genre},production:{intent:{treatment:task.genre},commission:{promise:title}}});
  const open = async url => ({title, text:url+' witness account',byline:task.id==='drama-4' ? 'AP' : ''});
  const judge = async (_,qs) => ({answers:Object.fromEntries(Object.keys(qs).map(k =>
    [k,{type:'noul',noul:k==='numbers' ? 0 : 1}]))});
  const sourceUse = await draftSourceUse(post,[],open,judge,undefined,{minSites:requiredSites(task.genre,post.slides.length)});
  const stats = scoringEvidence([{pid:1,stints:[{player:'Fixture',g:1,pts:22,mp:36,pace:task.id==='comparison-4' ? null : 100}],
    logs:{games:1,points:task.id==='ragebait-4' ? 20 : 22}}]);
  const item = {where:'Slide 1',result:task.id==='news-4' ? 'unchecked' : stats.problems.length ? 'conflict' : 'supported'};
  post.verification = {sourceUse,items:[item],signature:signature(post)};
  const event = {subject:'John Smith',eventDate:'2019-04-10',teams:['Denver Nuggets','Phoenix Suns']};
  const eventMismatch = task.id==='history-4' && !captionMatchesEvent({title:'John Smith, Denver Nuggets vs. Detroit Pistons 2019-04-10'},event);
  post.production.revisions = [{inputs:reviewInputs(post),mark:markOf(post),version:versionOf(post),
    promise:{checked:true,problems:eventMismatch ? ['Wrong opponent'] : []},
    art:{grade:'yes'},creative:{genre:{grade:'strong',failedMust:[]},phone:{score:90}}}];
  const assets = task.id==='meme-4' ? [] : [{file:'photos/fixture.png',rights:'mine'}];
  const result = readiness(post,assets);
  assert.equal(result.ready ? 'draft' : 'hold',task.expected,result.issues.join(' '));
  if (task.expected === 'hold') return;
  const review = post.production.revisions[0];
  switch (task.id.split('-')[1]) {
    case '1': review.creative.genre.failedMust = ['missing payoff']; review.creative.genre.feedback = ['Redo ending']; break;
    case '2': post.verification.evidence = {first:'corrected article'}; break;
    case '3': post.caption += ' Later edit'; break;
  }
  assert.equal(readiness(post,assets).ready,false);
});
