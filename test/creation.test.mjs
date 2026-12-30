import test from 'node:test';
import assert from 'node:assert/strict';
import { store, draft, render } from './helper.mjs';
const { ask, noul } = await import('../lib/jev.mjs');
const { balances } = await import('../lib/usage.mjs');
const { meter, reviewDraft, verify, reviewIssue } = await import('../lib/review.mjs');
const { production } = await import('../lib/production.mjs');
const { checkPost } = await import('../lib/check.mjs');
const { startDaily, finishDaily } = await import('../lib/daily.mjs');
const { editorialNotes } = await import('../studio/editorial.mjs');

process.env.OPENROUTER_API_KEY = 'test-primary';
process.env.OPENCODE_GO_API_KEY = 'test-secondary';
const answer = (opts, go = false) => {
  const { questions } = JSON.parse(opts.body);
  const answers = Object.fromEntries(Object.entries(questions).map(([k, q]) => [k, q.type === 'noul' ?
    { type: 'noul', noul: 0.9 } : { type: 'choice', choice: k.startsWith('kind') ? 'fact' : 'supported', probabilities: { fact: .99, supported: .99 } }]));
  return Response.json({ model: go ? 'jev-1.16' : 'typesafe/jev-1.16', answers, usage: { cost: .01 } });
};
test('only exhausted credit routes the same Jev request to Go, then primary is tried again', async t => {
  let status = 402;
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const go = url.startsWith('https://opencode.ai/');
    calls.push({ go, key: opts.headers.Authorization, ...JSON.parse(opts.body) });
    if (go || !status) return answer(opts, go);
    return Response.json({ error: { message: 'test' } }, { status });
  });
  const run = () => ask({ x: 1 }, { ok: noul('Works?') }, { signal: AbortSignal.timeout(1000) });
  assert.equal((await run()).provider, 'go');
  assert.deepEqual(calls.map(x => [x.model,x.key]), [['typesafe/jev-1.16','Bearer test-primary'],['jev-1.16','Bearer test-secondary']]);
  assert.deepEqual(calls[0].questions, calls[1].questions);
  for (status of [401,429,500]) await assert.rejects(run, new RegExp(String(status)));
  status = 0;
  assert.equal((await run()).provider, 'router');
  assert.equal(calls.filter(x => x.go).length, 1);
});
test('show the tighter account or key balance and Go windows, preserve unknown values', async t => {
  const f = t.mock.method(globalThis, 'fetch', async url => Response.json(url.includes('opencode.ai') ?
    { usage: { rolling: { percent: 28 }, weekly: { status: 'rate-limited' }, monthly: {} } } :
    { data: url.endsWith('credits') ? { total_credits: 20, total_usage: 7 } : { limit_remaining: 8, usage: 2 } }));
  const x = await balances();
  assert.equal(x.router.remaining, 8);
  assert.deepEqual(x.go.map(w => w.left), [72,0]);
  assert.doesNotMatch(JSON.stringify(x), /test-primary|test-secondary/);
  f.mock.mockImplementation(async () => Response.error());
  assert.equal((await balances()).router.remaining, null);
});
test('budget serializes concurrent Jev requests and stops after the dollar threshold', async t => {
  const f = t.mock.method(globalThis, 'fetch', async (_, opts) => answer(opts));
  const budget = meter({ jevDollars: .01 });
  const results = await Promise.allSettled([1,2].map(() => budget.run({}, { a: noul('ok?') })));
  assert.equal(results[1].status, 'rejected');
  assert.equal(f.mock.callCount(), 1);
  assert.equal(budget.usage.limited, true);
});
test('changed copy invalidates approval, reuses unchanged evidence, and cannot inherit a manual review', async t => {
  const f = t.mock.method(globalThis, 'fetch', async (_, opts) => answer(opts));
  const p = await draft({ production: {}, sources: [{ url: 'https://example.org' }] });
  const open = async () => ({ text: 'The source' });
  const b = meter();
  p.verification = await verify(p,b.run,open);
  assert.equal(reviewIssue(p), '');
  assert.equal(p.verification.items[0].evidence[0].excerpt,'The source');
  const before = f.mock.callCount();
  p.verification = await verify(p,b.run,open);
  assert.equal(f.mock.callCount(), before);
  p.caption = 'Revised';
  assert.match(checkPost(p).problems.join(' '), /fact check/);
  p.verification = await verify(p,b.run,open);
  // A new caption can change whether the same play describes a real game.
  assert.equal(Object.keys(JSON.parse(f.mock.calls.at(-1).arguments[1].body).questions).length, 3);
  p.caption = 'Something else';
  p.verification = await verify(p,meter({ jevRequests: 0 }).run,open);
  assert.match(reviewIssue(p), /incomplete/);
  await store.writePost(p);
  const request = { id: p.id, version: render.shaOf(JSON.stringify(p)), confirm: true };
  const ok = await reviewDraft(request);
  assert.equal(reviewIssue(ok),'');
  await assert.rejects(reviewDraft(request), /changed/);
  ok.slides[1].headline = 'Edited';
  assert.match(reviewIssue(ok),/fact check/);
});
test('both providers require the same ordered creative procedure and daily receipt excludes manual work', async t => {
  t.mock.method(globalThis,'fetch',async (_,opts) => answer(opts));
  const daily = await startDaily();
  const results = [];
  for (const writer of ['claude','codex']) {
    const {tools,data} = await production({ writer, idea: { title: 'A rim tells a joke' } }, async () => {});
    const copy = {options:['first','second'],hashtags:['Hoops','Rim']};
    await assert.rejects(tools.captions.run(copy), /Plan/);
    await tools.research_brief.run();
    await tools.directions.run({options:['A','B','C']});
    await tools.storyboard.run({direction:'A',slides:['setup','ending']});
    await tools.captions.run(copy);
    results.push(data.copy);
  }
  assert.deepEqual(results[0],results[1]);
  await draft({createdAt:new Date().toISOString()},daily.date);
  const planned = await draft({production:{daily:daily.startedAt}},daily.date);
  assert.deepEqual((await finishDaily()).made,[planned.id]);
});
test('mixed text layouts trigger a pacing note while purposeful comparison slides remain allowed', () => {
  const notes = types => editorialNotes({slides:types.map(type => ({type}))}).join(' ');
  assert.match(notes(['stat','page','quote','stat']), /Three text/);
  assert.doesNotMatch(notes(['lcdCover','matchup','matchup']), /Three text/);
});

test('final copy can combine evidence across sources, but a missing claim still blocks approval', async t => {
  const sources = [{ url: 'https://example.org/game' }, { url: 'https://example.org/history' }];
  const post = { production: {}, sources, slides: [], caption: 'The Owls won 98-92. Their first title came in 1984.' };
  const reports = ['The Owls won 98-92.', 'Their first title came in 1984.'];
  const open = async url => ({ text: reports[sources.findIndex(s => s.url === url)] });
  t.mock.method(globalThis, 'fetch', async (_, opts) => {
    const { state, questions } = JSON.parse(opts.body);
    const answers = Object.fromEntries(Object.entries(questions).map(([k, q]) => {
      if (q.type === 'noul') return [k, { type: 'noul', noul: .99 }];
      const { wording, section } = q.instructions;
      const choice = k.startsWith('kind') ? 'fact' :
        state.evidence[section].some(source => source.excerpt.includes(wording)) ? 'supported' : 'insufficient';
      return [k, {type:'choice',choice,probabilities:{[choice]:.98}}];
    }));
    return Response.json({model:'typesafe/jev-1.16', answers});
  });
  const { run } = meter();
  post.verification = await verify(post, run, open);
  assert.equal(reviewIssue(post), '');
  assert.deepEqual(post.verification.items[0].evidence.map(x => x.excerpt), reports);
  post.sources = [sources[0]];
  const longPage = async () => ({ text: reports.join(' Unrelated background. '.repeat(220)) });
  post.verification = await verify(post, run, longPage);
  assert.equal(reviewIssue(post), '');
  const [{ excerpt }] = post.verification.items[0].evidence;
  assert.ok(excerpt.includes(reports[0]) && excerpt.includes(reports[1]));
  assert.ok(excerpt.length < 2200);
  post.caption += ' Their captain scored 41 points.';
  post.verification = await verify(post, run, longPage);
  assert.match(reviewIssue(post), /stronger evidence/);
});
