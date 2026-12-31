// A real dashboard and two controlled stand-ins. Neither CLI can reach a real account.
import { LOOKS } from '../studio/looks.mjs';
import { track } from '../lib/generation.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { root, store, draft, db } from './helper.mjs';

const code = import.meta.dirname + '/..';
for (const f of ['server.mjs', 'lib', 'studio', 'dashboard', 'PLAYBOOK.md']) symlinkSync(code + '/' + f, root + '/' + f);
mkdirSync(root + '/.local/bin', { recursive: true });
for (const writer of ['codex', 'claude', 'agy', 'opencode']) writeFileSync(root + '/.local/bin/' + writer, `#!${process.execPath}
const fs = require('node:fs'), { DatabaseSync } = require('node:sqlite'), root = process.env.HQ_ROOT;
if (process.argv[2] === 'models') {
  if (${JSON.stringify(writer)} === 'agy') console.log('gemini-4-neon-xhigh           Gemini Neon (XHigh)');
  if (${JSON.stringify(writer)} === 'opencode') console.log('opencode-go/deepseek-v4.1-flash\\nopencode-go/glm-5.4');
  process.exit(0);
}
const db = new DatabaseSync(root + '/data/hq.sqlite');
db.exec('PRAGMA busy_timeout = 10000;');
const job = JSON.parse(db.prepare("SELECT value FROM kv_store WHERE key = 'writing_progress'").get().value);
const prompt = fs.readFileSync(0, 'utf8');
fs.writeFileSync(root + '/args-' + job.key, JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), model: job.model }));
fs.writeFileSync(root + '/' + job.key, prompt);
const timer = setInterval(() => {
  if (!fs.existsSync(root + '/release-' + job.key)) return;
  clearInterval(timer);
  if (job.idea.title === 'Fail') { db.close(); process.exit(1); }
  const next = JSON.stringify({ ...job, post: '2099-01-01_' + job.key });
  db.prepare("UPDATE kv_store SET value = ?, updated_at = ? WHERE key = 'writing_progress'").run(next, new Date().toISOString());
  db.close();
}, 10);`, { mode: 0o755 });

let server, base;
async function start() {
  server = spawn(process.execPath, [code + '/server.mjs'], { env: { HOME: root, HQ_ROOT: root, PORT: '0', IG_API_BASE: process.env.IG_API_BASE }, stdio: ['ignore', 'pipe', 'inherit'] });
  base = 'http://127.0.0.1:' + String((await once(server.stdout, 'data'))[0]).match(/localhost:(\d+)/)[1];
}
async function quit() { server.kill(); await once(server, 'exit'); }
test.before(start);
test.after(quit);
async function api(body, action = '') {
  const r = await fetch(base + '/api/write' + action, { headers: { origin: base, 'content-type': 'application/json' }, method: body ? 'POST' : 'GET', body: JSON.stringify(body) });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error);
  return data;
}
async function until(fn) {
  for (let n = 0; n < 150; n++) { const result = fn(await api()); if (result) return result; await sleep(20); }
  throw Error('Timed out waiting for writer');
}
const request = async title => ({ id: (await store.addIdea({ title })).id, writer: 'codex', date: '2099-01-01' });
const release = key => writeFileSync(root + '/release-' + key, '');
const prompt = key => until(() => { try { return readFileSync(root + '/' + key, 'utf8'); } catch { return false; } });

test('overlap keeps the first writer and runs the rest in order, even after a failure', async () => {
  const first = await request('First'), second = await request('Fail'), third = await request('Third');
  const a = await api(first);
  const b = await api(second);
  const c = await api({ ...third, writer: 'claude', note: 'Find a clip' });
  const q = await api();
  assert.equal(q.key, a.key);
  assert.deepEqual(q.waiting.map(j => j.key), [b.key, c.key]);
  await assert.rejects(api(second), /already/);
  const activity = key => api(undefined, '?key=' + key).then(q => q.selected);
  assert.equal((await activity(a.key)).running, true);
  assert.equal(await activity('unknown'), null);
  release(a.key);
  await until(j => j.key === b.key);
  const previous = await activity(a.key);
  assert.equal(previous.key, a.key);
  assert.ok(previous.endedAt);
  assert.equal((await activity(b.key)).running, true);
  await assert.rejects(api({ key: a.key }, '/stop'), /finished/);
  release(b.key);
  assert.match(await prompt(c.key), /Find a clip/);
  release(c.key);
  const done = await until(j => !j.running && j);
  assert.deepEqual(done.recent.slice(0, 3).map(x => x.key), [c.key, b.key, a.key]);
  assert.match(done.recent[1].error, /stopped/);
  assert.equal((await store.listIdeas()).find(i => i.id === first.id).status, 'developing');
});

test('profile research reaches a controlled writer and a correction stops reuse', async () => {
  const { profileStories, saveStory } = await import('../lib/player-stories.mjs');
  const profileKey='person:321', playerName='Test Guard';
  const fact={text:'He worked on his weak hand.',autoPopulated:true,url:'https://example.org/interview'};
  fact.jevCheck={verdict:'supports',statement:fact.text,url:fact.url,verbatim:false,excerpt:'He worked on his weak hand before breakfast.'};
  const record={profileKey,playerName,profile:{name:playerName,found:true,terminal:{ref:{facts:{Training:fact}}}}};
  db.savePlayerProfile(record);
  const [card]=await profileStories(profileKey);
  const idea=await saveStory(profileKey,card.id);
  const input={id:idea.id,writer:'codex',date:'2099-01-01'};
  const {key}=await api(input);
  try {
    const brief=await prompt(key);
    assert.match(brief,/before breakfast/);
    assert.match(brief,/example.org\/interview/);
  } finally { release(key); }
  await until(q=>!q.running);
  await store.updateIdea(idea.id,{status:'new'},{allowUsed:true});
  fact.jevCheck.verdict='contradicts';
  db.savePlayerProfile(record);
  await assert.rejects(api(input),/research changed/);
});

test('regeneration uses the original idea, includes the saved draft only with feedback and leaves it intact', async () => {
  const idea = await store.addIdea({ title: 'Original idea', body: 'Initial detail' });
  const post = await draft({ idea: idea.id, caption: 'Specific old caption', title: 'Earlier title' });
  await store.updateIdea(idea.id, { status: 'used', post: post.id });
  const input = { from: post.id, date: '2099-01-01', writer: 'codex' };
  for (const note of ['   ', 'Rewrite slide two']) {
    const { key } = await api({ ...input, note });
    const words = await prompt(key);
    assert.match(words, /Original idea/);
    assert.match(words, /Initial detail/);
    assert.equal(words.includes('Specific old caption'), !!note.trim());
    assert.equal(words.includes('Rewrite slide two'), !!note.trim());
    release(key);
    await until(j => !j.running);
    assert.deepEqual(await store.readPost(post.id), post);
    assert.equal((await store.listIdeas()).find(i => i.id === idea.id).post, post.id);
  }
  await store.updatePost(post.id, { status: 'skipped' });
  await assert.rejects(api(input), /draft/);
});

test('pause, cancel and restart preserve pending requests without repeating the interrupted writer', async () => {
  const a = await api(await request('Interrupted'));
  await prompt(a.key);
  await api({ paused: true }, '/pause');
  const b = await api(await request('Waiting')), c = await api(await request('Cancel'));
  await api({ key: c.key }, '/next');
  assert.deepEqual((await api()).waiting.map(j => j.key), [c.key, b.key]);
  await api({ key: c.key }, '/stop');
  await quit(); await start();
  const q = await until(j => !j.running && j.paused && j);
  assert.deepEqual(q.waiting.map(x => x.key), [b.key]);
  assert.match(q.recent.find(x => x.key === a.key).error, /closed/);
  await api({ paused: false }, '/pause');
  await prompt(b.key);
  await api({ key: b.key }, '/stop');
  await until(j => !j.running);
  assert.equal((await api(undefined, '?key=' + b.key)).selected.stopped, true);
});

test('simultaneous clicks admit one copy and a waiting request survives an unpaused restart', async () => {
  const input = await request('Click twice');
  const result = await Promise.allSettled([api(input), api(input)]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1);
  assert.match(result.find(r => r.status === 'rejected').reason.message, /already/);
  const post = await draft({ originalIdea: { title: 'Saved concept', body: 'Saved description' } });
  const next = await api({ from: post.id, date: input.date, writer: 'codex' });
  await quit(); await start();
  assert.match(await prompt(next.key), /Saved concept[\s\S]+Saved description/);
  release(next.key);
  await until(j => !j.running);
});

test('Codex receives structured guidance without raw reference captions', async () => {
  const dir = root + '/research/meme-pages/';
  await store.writeJson(dir + 'lessons.json', { engagement: { rubric: [{ id: 'x', weight: .2, kind: 'editorial', question: 'Specific detail?' }] } });
  await store.writeJson(dir + 'library.json', [{ code: 'post', type: 'carousel', slides: 6, caption: 'Clippers, print secrets', strengths: ['x'] }]);
  const idea = await store.addIdea({ title: 'Clippers', series: 'The 411', need: 'update', treatment: 'news', theme: 'Sneakers', mediaMode: 'mixed' });
  const job = await api({ id: idea.id, writer: 'codex', date: '2099-01-01' });
  const text = await prompt(job.key);
  release(job.key);
  await until(j => !j.running);
  assert.match(text, /Requested genre: News/);
  assert.match(text, /Theme: Sneakers/);
  assert.match(text, /Media: Photos and clips/);
  assert.match(text, /distinct photo on every still slide, including still covers and finales/);
  assert.match(text, /attached clip is a complete slide and needs no additional photo/);
  assert.match(text, /photo from that exact game/);
  assert.match(text, /Only omit a photo when none exists for the game, player or subject/);
  assert.match(text, /Check every export for visible media and credit/);
  assert.match(text, /Preferred series: The 411/);
  assert.match(text, /Reader need: update/);
  assert.match(text, /Specific detail/);
  assert.match(text, /"slides":6/);
  assert.doesNotMatch(text, /print secrets/);
});

test('the real draft tool rejects missing media, preserves profile evidence and leaves a failed export in draft', async () => {
  // Use a failing renderer and no credentials. Even if the writer exits normally the queue must notice.
  const { localCandidate } = await import('../lib/media-selection.mjs');
  const photoId = localCandidate({ kind: 'photo', file: 'photos/ball.png' }, 'photo').id;
  const renderer = root + '/.local/bin/no-render';
  writeFileSync(renderer, '#!/bin/sh\nexit 1\n', { mode: 0o755 });
  const script = `#!${process.execPath}
const fs = require('node:fs'), { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.env.HQ_ROOT + '/data/hq.sqlite');
db.exec('PRAGMA busy_timeout = 10000;');
const job = JSON.parse(db.prepare("SELECT value FROM kv_store WHERE key = 'writing_progress'").get().value);
db.close();
const brief = fs.readFileSync(0, 'utf8');
if (job.idea.storyId && !brief.includes('before the morning shootaround')) throw Error('Missing research passage');
const child = require('node:child_process').spawn(process.execPath,
  [${JSON.stringify(code + '/lib/writer-tools.mjs')},job.key],
  {env:{...process.env,CHROME_PATH:${JSON.stringify(renderer)}}});
const calls = [
  ['research_brief', {}],
  ['directions', {options:['A','B','C']}],
  ['storyboard', {direction:'A',slides:['Hook','Payoff']}],
  ['captions', {options:['First','Second'],hashtags:['Rim','JumpShot']}],
  ['find_photos', {query:'Ball',localOnly:true}],
  ['look_at_photos', {ids:['${photoId}']}],
  ['save_photo', {id:'${photoId}'}],
  ['find_photos', {query:'Rim on a rainy outdoor court',localOnly:true}],
  ['find_photos', {query:'Basketball hoop on a wet playground',localOnly:true}],
  ['save_draft', {pillar:'news',format:'The 411',title:'Test',caption:'Try again?',hashtags:['Rim','JumpShot'],look:'shoebox',ink:'orange',slides:[{type:'cover',headline:'Call'}, null, {type:'story',headline:'Ball',photo:'photos/ball.png',cutout:'photos/cut/ball.png.png'}]}],
  ['save_draft', {pillar:'meme',format:'Wrong Number',title:'Test',caption:'Try again?',hashtags:['Rim','JumpShot'],slides:[{type:'cover',headline:'Call'}, {type:'printStory',headline:'Missed'}],
    photoExceptions:[1,2].map(slide => ({slide,reason:'HQ Library has no outdoor court in the rain.',searches:['Rim on a rainy outdoor court','Basketball hoop on a wet playground']}))}],
];
const incomplete = calls.at(-1)[1];
if (job.idea.storyId) incomplete.slides[1].headline = 'Left hand first';
calls.push(['save_draft', {...incomplete, slides:[incomplete.slides[0], {...incomplete.slides[1], photo:'photos/ball.png'}], photoExceptions:incomplete.photoExceptions.slice(0,1)}]);
let id=0;
function next() {
  if (!calls.length) return child.stdin.end();
  const [name,args] = calls.shift();
  child.stdin.write(JSON.stringify({id:++id,method:'tools/call',params:{name,arguments:args}})+'\\n');
}
require('node:readline').createInterface({input:child.stdout}).on('line',line => { fs.appendFileSync(process.env.HQ_ROOT + '/said.txt', line + '\\n'); next(); });
next();`;
  // An orange ball on a gray wall, and the ball alone.
  mkdirSync(root + '/photos/cut', { recursive: true });
  const ball = (file, wall) => spawnSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=${wall}:s=64x64,format=rgba,drawbox=16:16:32:32:0xf27a20@1:fill:replace=1`, '-frames:v', '1', root + file]).status === 0;
  const drawn = ball('/photos/ball.png', 'gray') && ball('/photos/cut/ball.png.png', 'black@0');
  const { profileStories, saveStory, storyBrief } = await import('../lib/player-stories.mjs');
  const profileKey = 'person:765', playerName = 'Test Forward';
  const fact = { text:'The forward practiced left-handed finishes.', autoPopulated:true, url:'https://example.org/training' };
  fact.jevCheck = { verdict:'supports', statement:fact.text, url:fact.url, verbatim:false,
    excerpt:'The forward practiced left-handed finishes before the morning shootaround.' };
  const record = { profileKey, playerName, profile:{ name:playerName, found:true, terminal:{ ref:{ facts:{Training:fact} } } } };
  db.savePlayerProfile(record);
  const [card] = await profileStories(profileKey);
  const research = await saveStory(profileKey, card.id);
  for (const writer of ['claude','codex']) {
    writeFileSync(root + '/.local/bin/' + writer, script, { mode: 0o755 });
    const idea = writer === 'codex' ? research : await store.addIdea({ title: 'No export ' + writer, pillar: 'meme', series: 'Wrong Number' });
    const job = await api({ id: idea.id, date: '2099-01-01', writer });
    const item = await until(q => q.recent.find(x => x.key === job.key));
    assert.ok(item.post);
    assert.equal(item.ready, false);
    assert.match(item.note, /No pictures/);
    assert.equal(item.hasProgress, true);
    assert.equal(item.detail, undefined);
    const { selected } = await api(undefined, '?key=' + job.key);
    assert.deepEqual(selected.detail.plan, ['Hook', 'Payoff']);
    const events = selected.detail.events;
    assert.deepEqual(events.map(e => e.phase), [1, 2, 2, 3, 3, 3, 3, 3, 3, 3, 3, 3, 4, 4]);
    // The first save had an empty slide and named a box the ball on slide 3 vanishes into.
    const said = readFileSync(root + '/said.txt', 'utf8'); assert.match(said, /Slide 2: unknown type/); assert.match(said, /Add a photo or attach a clip/); assert.match(said, /Keep the selected series/); if (drawn) assert.match(said, /A cutout vanishes into the orange box\. Use (?!orange)\w+/);
    assert.ok(events.every(e => e.end >= e.start));
    assert.equal(events.at(-1).failed, true);
    assert.equal(selected.detail.preview, null);
    const saved = await store.readPost(item.post);
    assert.equal(saved.status, 'draft');
    if (writer === 'codex') {
      assert.equal(saved.slides[1].headline, 'Left hand first');
      assert.equal(saved.originalIdea.storyId, card.id);
      assert.equal(saved.originalIdea.profileKey, profileKey);
      assert.equal(storyBrief(saved.originalIdea), storyBrief(research));
      assert.ok(!saved.sources.some(s => s.url === fact.url), 'a research lead is not an opened draft source');
      fact.jevCheck.verdict = 'contradicts';
      db.savePlayerProfile(record);
      assert.throws(() => storyBrief(saved.originalIdea), /research changed/);
      assert.equal((await store.readPost(item.post)).status, 'draft');
    }
    // Old layouts arrive as shared kinds, and the best free look is filled in.
    assert.deepEqual(saved.slides.map(s => s.type), ['cover', 'story']);
    assert.deepEqual(saved.production.originalLayouts, ['cover', 'story']);
    assert.deepEqual(saved.production.media.exceptions.map(x => x.slide), [1]);
    assert.ok(LOOKS[saved.look].inks[saved.ink]);
  }
});

test('daily generation enters the paused dashboard queue with the selected writer and only changes on request', async () => {
  const { startDaily } = await import('../lib/daily.mjs');
  const { saveSettings } = await import('../lib/creation-settings.mjs');
  const daily = await startDaily();
  await saveSettings({dailyWriter:'codex',jevRequests:5,jevDollars:.05});
  await api({paused:true},'/pause');
  const idea = await store.addIdea({title:'Daily example'});
  const cli = spawn(process.execPath,[code + '/hq.mjs','generate',idea.id],{
    env:{HOME:root,HQ_ROOT:root,PORT:new URL(base).port},stdio:['ignore','ignore','inherit']});
  assert.equal((await once(cli,'exit'))[0],0);
  const [item] = (await api()).waiting;
  assert.equal(item.daily, daily.startedAt);
  assert.equal(item.writer,'codex');
  await api({key:item.key,writer:'claude'},'/writer');
  assert.equal((await api()).waiting[0].writer,'claude');
  await api({key:item.key},'/stop');
});

test('overlapping tool calls keep the correct timing and never expose raw results', async () => {
  const current = {}, { promise, resolve } = Promise.withResolvers();
  const report = track(change => Object.assign(current, change(current)), {});
  const first = report('read_page', { url: 'https://nba.com/path?key=private' }, () => promise);
  await assert.rejects(report('read_page', { url: 'https://espn.com' }, async () => {
    throw Error('private diagnostics');
  }));
  assert.equal(current.step, 'Reading sources');
  const [a, b] = current.detail.events;
  assert.equal(a.info, 'nba.com');
  assert.equal(a.end, undefined);
  assert.equal(b.failed, true);
  resolve([{ text: 'private page' }]);
  await first;
  assert.equal(a.result, 'Page opened');
  assert.doesNotMatch(JSON.stringify(current.detail), /private/);
});

// A draft whose caption no record supports, as the checker would have left it.
const { markOf, reviewIssue, signature } = await import('../lib/review.mjs');
const check = (post, result) => ({ signature: signature(post), items: [{ where: 'Caption', text: post.caption, result, evidence: [], claims: [{ text: post.caption, kind: 'fact', result }] }] });
async function flagged(patch = {}, result = 'insufficient') {
  const { id } = await draft(patch);
  return store.editPost(id, p => {
    p.production = { claims: [], usage: { requests: 3, cost: .01, go: 0, failed: 0 }, revisions: [{ mark: markOf(p) }], opened: [{ url: 'https://example.org/found/page', title: 'Found page' }] };
    p.verification = check(p, result);
  });
}
// Pretends to be a writer: the first run hands in `post`, and every run's prompt is kept.
function scripted(name, body) {
  writeFileSync(root + '/.local/bin/' + name, `#!${process.execPath}
const fs = require('node:fs'), { DatabaseSync } = require('node:sqlite'), root = process.env.HQ_ROOT;
const db = new DatabaseSync(root + '/data/hq.sqlite');
db.exec('PRAGMA busy_timeout = 10000;');
const job = JSON.parse(db.prepare("SELECT value FROM kv_store WHERE key = 'writing_progress'").get().value);
fs.appendFileSync(root + '/runs-' + job.key, JSON.stringify({ job, prompt: fs.readFileSync(0, 'utf8') }) + '\\n');
const save = next => db.prepare("UPDATE kv_store SET value = ? WHERE key = 'writing_progress'").run(JSON.stringify({ ...job, ...next }));
${body}`, { mode: 0o755 });
}
const runsOf = key => readFileSync(root + '/runs-' + key, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const finished = key => until(q => !q.running && q.recent.find(x => x.key === key));

test('a writer that stops with open lines goes back to the same draft, and only a settled draft ends early', async () => {
  await api({ paused: false }, '/pause'); // an earlier test leaves it paused
  const file = post => `${root}/posts/${post.id.slice(0, 10)}/${post.id.slice(11)}/post.json`;
  const settled = await flagged(), stubborn = await flagged(), edited = await flagged(), unchecked = await flagged({}, 'unchecked');
  const fixed = { ...settled, verification: check(settled, 'supported') };
  await store.editPost(edited.id, p => { p.caption = 'The owner wrote this'; p.verification = check(p, 'insufficient'); });
  for (const [post, count, patch] of [[settled, 2, `if (job.fix) fs.writeFileSync(${JSON.stringify(file(settled))}, ${JSON.stringify(JSON.stringify(fixed))});`], [stubborn, 3, ''], [edited, 1, ''], [unchecked, 1, '']]) {
    scripted('codex', `${patch}\nsave({ post: ${JSON.stringify(post.id)}, reviewed: true });`);
    const { key } = await api(await request('Open lines ' + post.id));
    const done = await finished(key), runs = runsOf(key);
    assert.equal(runs.length, count, post.id);
    assert.equal(done.post, post.id);
    assert.equal(!!runs[0].job.fix, false);
    for (const { job, prompt } of runs.slice(1)) {
      assert.equal(job.post, post.id);
      assert.match(prompt, /No record states this/);
      assert.ok(prompt.includes(post.caption) && prompt.includes('https://example.org/found/page'));
    }
    assert.equal(/stronger evidence/.test(done.note || ''), post === stubborn || post === edited);
  }
});

test('a usage limit ends the request with its reason instead of trying the same writer again', async () => {
  const post = await flagged();
  scripted('codex', `save({ post: ${JSON.stringify(post.id)}, reviewed: true }); process.stderr.write('usage limit reached');`);
  const { key } = await api(await request('Limited'));
  assert.match((await finished(key)).note, /Codex's usage limit/);
  assert.equal(runsOf(key).length, 1);
});

function scriptRepairs(calls) {
  scripted('codex', `db.close();
const child = require('node:child_process').spawn(process.execPath, [${JSON.stringify(code + '/lib/writer-tools.mjs')}, job.key], { env: { ...process.env, CHROME_PATH: root + '/.local/bin/no-render' } });
const calls = ${JSON.stringify(calls)}; let id = 0;
const next = () => calls.length ? child.stdin.write(JSON.stringify({ id: ++id, method: 'tools/call', params: { name: 'fix_wording', arguments: calls.shift() } }) + '\\n') : child.stdin.end();
require('node:readline').createInterface({ input: child.stdout }).on('line', l => { fs.appendFileSync(root + '/fix-said-' + job.key, l + '\\n'); next(); });
next();`);
}

test('an existing draft can be sent back for its open lines, and only its words change', async () => {
  const idea = await store.addIdea({ title: 'Idea behind a flagged draft' });
  const post = await flagged({ idea: idea.id, originalIdea: { id: idea.id, title: idea.title }, hashtags: ['Rim'], score: { kept: true } }, 'insufficient');
  await store.updateIdea(idea.id, { status: 'used', post: post.id });
  const clean = await draft();
  await assert.rejects(api({ fix: clean.id, writer: 'codex' }), /Nothing in this draft needs fixing/);
  const calls = [
    { slides: [{ slide: 1, set: { photo: 'photos/other.jpg' } }, { slide: 9, set: { headline: 'x' } }] },
    { caption: 'He said "this was never on any page"', sources: [{ label: 'Unread', url: 'https://example.org/unread' }] },
    { slides: [{ slide: 2, set: { headline: 'A better ending' } }], caption: 'Plainly a joke' },
  ];
  scriptRepairs(calls);
  const { key, date } = await api({ fix: post.id, writer: 'codex' });
  assert.equal(date, post.date);
  const done = await finished(key), said = readFileSync(root + '/fix-said-' + key, 'utf8').trim().split('\n');
  assert.match(said[0], /photo can't be changed here/);
  assert.match(said[0], /no slide 9/);
  assert.match(said[1], /Source not opened/);
  assert.match(said[1], /aren't on any page/);
  assert.equal(done.fix, 1);
  const after = await store.readPost(post.id);
  assert.equal(after.caption, 'Plainly a joke');
  assert.deepEqual(after.slides.map(s => s.headline), [post.slides[0].headline, 'A better ending']);
  for (const k of ['date', 'time', 'status', 'score', 'idea', 'createdAt', 'hashtags']) assert.deepEqual(after[k], post[k]);
  assert.equal(after.production.revisions.at(-1).wording, true);
  assert.notEqual(reviewIssue(after), '');
  assert.equal((await store.listIdeas()).find(i => i.id === idea.id).post, post.id);
});

test('antigravity and opencode-go queue, run with selected models, expose /api/writers and work via CLI generate', async () => {
  const catRes = await fetch(base + '/api/writers');
  assert.equal(catRes.status, 200);
  const { writers: catalog } = await catRes.json();
  assert.deepEqual(catalog.map(w => w.id), ['codex', 'claude', 'antigravity', 'opencode-go']);
  assert.ok(catalog.find(w => w.id === 'antigravity').models.some(m => m.id === 'gemini-4-neon-xhigh'));
  assert.ok(catalog.find(w => w.id === 'opencode-go').models.some(m => m.id === 'opencode-go/glm-5.4'));

  const agyIdea = await store.addIdea({ title: 'Antigravity test' });
  const ocIdea = await store.addIdea({ title: 'OpenCode Go test' });
  const a = await api({ id: agyIdea.id, writer: 'antigravity', model: 'gemini-4-neon-xhigh', date: '2099-01-01' });
  const b = await api({ id: ocIdea.id, writer: 'opencode-go', model: 'glm-5.4', date: '2099-01-01' });
  assert.equal(a.model, 'gemini-4-neon-xhigh');
  assert.equal(b.model, 'opencode-go/glm-5.4');

  try {
    const agyStdin = JSON.parse(await prompt(a.key));
    assert.equal(agyStdin.event, 'user');
    assert.match(agyStdin.message.content, /Antigravity test/);
    const agyArgs = JSON.parse(readFileSync(root + '/args-' + a.key, 'utf8'));
    assert.equal(agyArgs.model, 'gemini-4-neon-xhigh');
    assert.ok(agyArgs.argv.includes('--model') && agyArgs.argv.includes('gemini-4-neon-xhigh'));
  } finally { release(a.key); }

  try {
    const ocPrompt = await prompt(b.key);
    assert.match(ocPrompt, /OpenCode Go test/);
    const ocArgs = JSON.parse(readFileSync(root + '/args-' + b.key, 'utf8'));
    assert.equal(ocArgs.model, 'opencode-go/glm-5.4');
    assert.ok(ocArgs.argv.includes('--model') && ocArgs.argv.includes('opencode-go/glm-5.4'));
  } finally { release(b.key); }
  await until(j => !j.running);

  // Switching writer on a waiting job clears an incompatible model unless a new model is provided.
  await api({ paused: true }, '/pause');
  const swIdea = await store.addIdea({ title: 'Switch model test' });
  const sw = await api({ id: swIdea.id, writer: 'opencode-go', model: 'glm-5.4', date: '2099-01-01' });
  assert.equal(sw.model, 'opencode-go/glm-5.4');
  const switched = await api({ key: sw.key, writer: 'antigravity' }, '/writer');
  assert.equal(switched.writer, 'antigravity');
  assert.equal(switched.model, undefined);
  const switchedWithModel = await api({ key: sw.key, writer: 'antigravity', model: 'gemini-4-neon-xhigh' }, '/writer');
  assert.equal(switchedWithModel.model, 'gemini-4-neon-xhigh');
  await api({ key: sw.key }, '/stop');

  // CLI generate supports explicit antigravity / opencode-go writer and model argument.
  const { startDaily } = await import('../lib/daily.mjs');
  await startDaily();
  const cliIdea = await store.addIdea({ title: 'CLI OpenCode Go idea' });
  const cli = spawn(process.execPath, [code + '/hq.mjs', 'generate', cliIdea.id, 'opencode-go', 'glm-5.4'], {
    env: { HOME: root, HQ_ROOT: root, PORT: new URL(base).port }, stdio: ['ignore', 'ignore', 'inherit'],
  });
  assert.equal((await once(cli, 'exit'))[0], 0);
  const queued = (await api()).waiting.find(j => j.idea.id === cliIdea.id);
  assert.equal(queued.writer, 'opencode-go');
  assert.equal(queued.model, 'opencode-go/glm-5.4');
  await api({ key: queued.key }, '/stop');
  await api({ paused: false }, '/pause');
});

test('a second wording pass can reduce the open claims without changing the diagnosis', async () => {
  const post = await flagged({ caption: 'First claim. Second claim. Third claim.', hashtags: ['Rim'] });
  scriptRepairs([{ caption: 'Second claim. Third claim.' }, { caption: 'Third claim.' }]);
  const { key } = await api({ fix: post.id, writer: 'codex' });
  await finished(key);
  const after = await store.readPost(post.id);
  assert.equal(after.caption, 'Third claim.');
  const repairs = after.production.revisions.filter(r => r.wording);
  assert.equal(repairs.length, 2);
  assert.ok(repairs[0].repair);
  assert.equal(repairs[0].repair, repairs[1].repair);
});
