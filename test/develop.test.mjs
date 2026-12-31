import { writeFile } from 'node:fs/promises';
import test from 'node:test';
import assert from 'node:assert/strict';
import { store, db, ig } from './helper.mjs';
import { GENRES, choicesFor, directionFor } from '../studio/genres.mjs';
import { PILLARS } from '../studio/templates.mjs';
import { LOOKS } from '../studio/looks.mjs';
import { CRITERIA } from '../studio/rubric.mjs';
import { editorialNotes } from '../studio/editorial.mjs';
const { developIdea } = await import('../lib/develop.mjs');
const { deskGrade } = await import('../lib/desk-grade.mjs');
const { production } = await import('../lib/production.mjs');
const request = idea => ({ id: idea.id, updated: idea.updated, writer: 'codex', genre: 'comparison', date: '2099-01-01' });
const pitch = {
  safeToApply: true, title: 'Who gets the last stop?', angle: 'Compare one switch each.',
  body: 'Compare one switch each.\n\n[1] Report', details: 'Compare one switch each.',
  warnings: [], reviewed: 4, sources: [], sourceCoverage: [{ name: 'News', hits: 1 }, { name: 'Games', hits: 0 }],
};

test('format survives development, targeted edits, and queue admission without a live send', async () => {
  const seed = await store.addIdea({ title: 'Pick one defender', body: 'Fourth quarter only.\nDo not use a career average.', starred: 'yes' });
  const first = await developIdea(request(seed), { refine: async input => {
    assert.equal(input.pillar, 'talk');
    assert.equal(input.title, seed.title);
    return pitch;
  } });
  assert.equal(first.applied, true);
  assert.equal(first.idea.starred, 'yes');
  assert.equal(first.idea.seed, seed.title);
  assert.equal(JSON.parse(first.idea.seedNotes), seed.body);
  assert.deepEqual(first.suggestion.coverage, [{ name: 'News', hits: 1 }]);
  const calls = [];
  const edit = await developIdea({ ...request(first.idea), draft: true, ask: 'Show both screens' }, {
    refine: async input => {
      assert.equal(input.revision, 'Show both screens');
      assert.equal(input.previous, pitch.title);
      assert.ok(input.body.includes(seed.body));
      return { ...pitch, title: 'Both screens' };
    },
    enqueue: async job => { calls.push(job); return { key: 'new-job' }; },
  });
  assert.deepEqual(calls, [{ id: seed.id, date: '2099-01-01', writer: 'codex', expectedUpdate: edit.idea.updated }]);
  const saved = (await store.listIdeas()).find(i => i.id === seed.id);
  assert.equal(saved.title, 'Both screens');
  assert.equal(store.editorialIntent(saved).treatment, 'comparison');
  assert.equal(edit.job.key, 'new-job');
  assert.deepEqual(ig.sent, []);
  assert.deepEqual(ig.published, []);
});

test('developIdea forwards antigravity, opencode-go and explicit model to refine and enqueue', async () => {
  const seed = await store.addIdea({ title: 'Watch the weak-side tag' });
  const seenRefine = [], seenEnqueue = [];
  const res = await developIdea({ id: seed.id, updated: seed.updated, writer: 'opencode-go', model: 'glm-5.4', genre: 'comparison', date: '2099-01-01', draft: true }, {
    refine: async input => { seenRefine.push(input); return pitch; },
    enqueue: async job => { seenEnqueue.push(job); return { key: 'go-job' }; },
  });
  assert.equal(res.applied, true);
  assert.equal(seenRefine[0].writer, 'opencode-go');
  assert.equal(seenRefine[0].model, 'opencode-go/glm-5.4');
  assert.equal(seenEnqueue[0].writer, 'opencode-go');
  assert.equal(seenEnqueue[0].model, 'opencode-go/glm-5.4');
  await assert.rejects(developIdea({ id: res.idea.id, updated: res.idea.updated, writer: 'opencode-go', model: 'anthropic/claude-opus-5-5', genre: 'comparison', date: '2099-01-01' }, { refine: assert.fail }), /OpenCode Go/);
});

test('unverified suggestions, intervening edits and in-flight jobs cannot replace an idea', async () => {
  const seed = await store.addIdea({ title: 'Who can switch?' });
  const draft = { ...request(seed), draft: true };
  const result = await developIdea(draft, { refine: async () => ({ ...pitch, safeToApply: false }), enqueue: assert.fail });
  assert.equal(result.applied, false);
  assert.equal(result.idea.title, seed.title);
  await assert.rejects(developIdea(draft, { refine: async () => {
    await store.updateIdea(seed.id, { title: 'Owner edit' });
    return pitch;
  } }), /changed during research/);
  const now = (await store.listIdeas()).find(i => i.id === seed.id);
  assert.equal(now.title, 'Owner edit');
  await assert.rejects(developIdea(request(now), { refine: async () => {
    db.setKv('generation_queue', { waiting: [{ idea: now }], recent: [], paused: true });
    return pitch;
  } }), /already in Generation/);
  await assert.rejects(developIdea(request(now), { refine: assert.fail }), /already in Generation/);
  db.setKv('generation_queue', { waiting: [], recent: [], paused: true });
  await store.updateIdea(seed.id, { status: 'shelved' });
  await assert.rejects(developIdea(request(now), { refine: assert.fail }), /reopen/i);
});

test('a legacy note has a stable revision and retains its starting text', async () => {
  const file = store.p('ideas', 'old-note.md');
  await writeFile(file, '# Under the basket\nShow the help defender.');
  const read = async () => (await store.listIdeas()).find(i => i.id === 'old-note');
  const original = await read();
  assert.ok(original.updated);
  assert.equal((await read()).updated, original.updated);
  await writeFile(file, '# Under the basket\nShow both defenders.');
  await assert.rejects(developIdea(request(original), { refine: assert.fail }), /changed/);
  const edited = await read();
  const result = await developIdea(request(edited), { refine: async () => pitch });
  assert.equal(JSON.parse(result.idea.seedNotes), edited.body);
  assert.ok(Number.isFinite(Date.parse(result.idea.updated)));
});

test('a queue failure keeps a refined idea and retryable reason', async () => {
  const seed = await store.addIdea({ title: 'A pass' });
  const result = await developIdea({ ...request(seed), draft: true }, {
    refine: async () => pitch, enqueue: async () => { throw Error('Unavailable'); },
  });
  assert.equal(result.problem, 'Unavailable');
  assert.equal(result.idea.status, 'developing');
  assert.equal(result.job, undefined);
});

test('each genre suggests an existing series family and an eligible look', async () => {
  delete process.env.OPENROUTER_API_KEY;
  for (const [treatment, f] of Object.entries(GENRES)) {
    assert.ok(PILLARS[f.pillar] && LOOKS[f.look], treatment);
    const { tools } = await production({ idea: { title: 'Pickup basketball', pillar: f.pillar, treatment } });
    const brief = JSON.parse((await tools.research_brief.run())[0].text);
    assert.equal(brief.intent.treatment, treatment);
    const {fields} = await import('../lib/editorial-brief.mjs');
    await assert.rejects(tools.directions.run({options:[fields,fields,fields]}),/same mechanism/);
    await assert.rejects(tools.directions.run({options:[fields,{...fields,mechanism:'A witness'},{...fields,mechanism:'Numerical reversal'}]}),/same mechanism/);
    await tools.directions.run({ options: [fields,
      {...fields,mechanism:'A witness',discovery:'The referee saw the timeout signal',visual:'The hand signal'},
      {...fields,mechanism:'Numerical reversal',discovery:'The losing bench scored more',visual:'Two score columns'}] });
    await assert.rejects(tools.storyboard.run({direction:'A', slides:['cover','story']}),/editorial brief/);
    const plan = JSON.parse((await tools.storyboard.run({ brief:fields, direction: 'A', slides: ['cover', 'story'] }))[0].text);
    assert.ok(plan.looks.some(x => x.look === f.look), treatment);
  }
});

test('the editorial estimate rounds once, handles negative questions and refuses missing answers', () => {
  const p = Object.fromEntries(CRITERIA.map(c => [c.id, c.bad ? 0 : 1]));
  assert.equal(deskGrade(p).total, 100);
  p.write_stock = .99;
  p.look_signature = .1;
  assert.equal(deskGrade(p).total, 93);
  delete p.car_short;
  assert.equal(deskGrade(p), null);
  const notes = caption => editorialNotes({ caption, hashtags: ['Curry'] }).join(' ');
  assert.equal(notes('Curry left his defender at the scorer’s table.'), '');
  assert.match(notes('Curry. Built different.'), /template/);
  assert.match(notes('Curry.\n\nThoughts?'), /question/);
});

test('preliminary checks batch per publisher page, preserve order and charge no retries for cached results', async () => {
  const { checkClaims } = await import('../lib/review.mjs');
  const claims = ['a', 'b', 'a', 'gone'].map((url, i) => ({ url, claim: 'Fact ' + i }));
  const checked = [], calls = [];
  const read = async url => {
    if (url === 'gone') throw Error('Missing page');
    return { text: url };
  };
  const run = async ({ page }, questions) => {
    calls.push(page.text);
    const answers = {};
    for (const [key, q] of Object.entries(questions)) {
      const fact = claims.find(x => x.claim === q.instructions.claim);
      assert.equal(fact.url, page.text);
      const choice = fact === claims[2] ? 'contradicts' : 'supports';
      answers[key] = { choice, probabilities: { [choice]: .92 } };
    }
    return { answers };
  };
  const rows = await checkClaims(claims, checked, read, run);
  assert.deepEqual(calls.sort(), ['a', 'b']);
  assert.deepEqual(rows.map(x => x.result), ['supports', 'supports', 'contradicts', 'not checked: source unavailable.']);
  assert.deepEqual(await checkClaims(claims.slice(0, 3), checked, assert.fail, assert.fail), rows.slice(0, 3));
  assert.equal(checked.length, 3);
});

test('a checked export needs room for another full review before a discretionary redesign', async () => {
  const { data, canReviewAgain, canCompare } = await production({ idea: { title: 'One more dunk' } });
  data.usage.requests=14;
  assert.equal(canCompare(),false);
  assert.equal(canReviewAgain(),true);
  data.usage.limited=true;
  assert.equal(canReviewAgain(),false);
  data.usage.limited=false;
  data.usage.requests=24;
  assert.equal(canReviewAgain(),false);
  data.revisions.push({ reviewRequests: 7 });
  data.usage.requests = 17;
  assert.ok(canReviewAgain());
  data.usage.requests++;
  assert.equal(canReviewAgain(), false);
  data.usage.requests = 0;
  data.usage.cost = .25;
  assert.equal(canReviewAgain(), false);
});

test('one sneaker theme works across all six genres without changing series or media', async () => {
  const genres = ['meme', 'news', 'drama', 'ragebait', 'comparison', 'history'];
  assert.deepEqual(Object.keys(GENRES).sort(), genres.sort());
  let idea = await store.addIdea({ title: 'Reebok Pump', series: 'Shoe Phone', theme: 'Sneakers', mediaMode: 'mixed', pillar: 'style' });
  for (const genre of genres) {
    const result = await developIdea({ ...request(idea), genre }, { refine: async input => {
      const message = directionFor(input);
      assert.ok(message.includes(GENRES[genre].brief));
      assert.match(message, /Theme: Sneakers\nPreferred series: Shoe Phone\nMedia: Photos and clips/);
      return pitch;
    } });
    idea = result.idea;
    assert.equal(idea.pillar, 'style');
    assert.deepEqual(choicesFor(store.editorialIntent(idea)), { genre, theme: 'Sneakers', series: 'Shoe Phone', mediaMode: 'mixed' });
  }
  for (const genre of ['editorial', 'style', 'clips', 'toString']) {
    await assert.rejects(developIdea({ ...request(idea), genre }, { refine: assert.fail }), /genre/);
  }
  await assert.rejects(developIdea({ ...request(idea), mediaMode: 'news' }, { refine: assert.fail }), /media/);
  const cleared = await developIdea({ ...request(idea), theme: '', series: '', mediaMode: 'auto' }, { refine: async () => pitch });
  assert.equal(cleared.idea.pillar, 'talk');
  assert.deepEqual(choicesFor(cleared.idea), { genre: 'comparison', theme: '', series: '', mediaMode: 'auto' });
});

test('legacy topics and clip requests keep their meaning without inventing a genre', async () => {
  const idea = await store.addIdea({ title: 'Pump', treatment: 'style', pillar: 'style' });
  assert.equal(choicesFor(idea).genre, '');
  assert.equal(choicesFor({ treatment: 'editorial' }).genre, '');
  assert.equal(choicesFor({ treatment: 'clips' }).mediaMode, 'include');
  const revised = await developIdea({ ...request(idea), genre: 'news' }, { refine: async () => pitch });
  assert.equal(revised.idea.theme, 'Sneakers and style');
  assert.equal(revised.idea.pillar, 'news');
  assert.equal(revised.idea.treatment, 'news');
});

test('every genre accepts real photo or clip slides and rejects a text-only or placeholder-only export', async () => {
  const { mediaProblem } = await import('../lib/check.mjs');
  const photo = { type: 'cover', photo: 'photos/portrait.jpg' };
  const clip = { type: 'clip', file: 'footage/clips/slow.mp4' };
  const wanted = { type: 'clip', wanted: 'Dunk' };
  const graphic = { type: 'outro', headline: 'The end', photo: photo.photo };
  for (const treatment of Object.keys(GENRES)) {
    for (const [mediaMode, slides] of [['photos', [photo]], ['clips', [clip]], ['mixed', [photo, clip]]]) {
      assert.equal(mediaProblem(slides, { treatment, mediaMode }), '');
      assert.equal(mediaProblem(slides, { treatment }), '');
    }
    assert.match(mediaProblem([wanted, graphic], { treatment }), /Add a photo/);
  }
  assert.match(mediaProblem([{ ...photo, photo: 'notes.txt' }]), /Add a photo/);
  assert.match(mediaProblem([{ ...clip, file: 'cover.jpg' }]), /Add a photo/);
  assert.match(mediaProblem([wanted, photo], { treatment: 'clips' }), /attached clip/);
  assert.match(mediaProblem([{ ...photo, photo: 'notes.txt' }]), /Add a photo/);
  assert.match(mediaProblem([{ ...clip, file: 'cover.jpg' }]), /Add a photo/);
  assert.match(mediaProblem([wanted, photo], { mediaMode: 'mixed' }), /both/);
  assert.match(mediaProblem([photo, clip], { mediaMode: 'photos' }), /photos only/);
  assert.match(mediaProblem([photo, clip], { mediaMode: 'clips' }), /clips only/);
});
