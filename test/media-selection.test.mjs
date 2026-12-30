import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import path from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { db, root } from './helper.mjs';
const { captionMatchesEvent, clipSegment, draftClipAllowed, imageKey,
  localCandidate, mediaTarget, rankMediaCandidates, reviewPhotoBatch, samePhotoProblems } = await import('../lib/media-selection.mjs');
const { meter } = await import('../lib/review.mjs');

const exact = mediaTarget({
  subject: 'Tracy McGrady', eventDate: '2003-12-25', teams: ['Orlando Magic', 'Cleveland Cavaliers'], action: 'drive to the rim',
});

test('local game photo outranks popular wrong-game media, and a linked article date is only a lead', () => {
  const game = localCandidate({ kind: 'photo', file: 'photos/drive.jpg', title: 'Tracy McGrady driving against the Cleveland Cavaliers for the Magic on December 25, 2003', rights: 'licensed' }, 'photo');
  const another = { id: 'archive', name: 'Tracy McGrady drives to the rim for the Orlando Magic in 2002' };
  const article = { id: 'news-date', name: 'Tracy McGrady against the Cavaliers for the Magic', date: '2003-12-25', from: 'Web' };
  const irrelevant = localCandidate({ kind: 'photo', file: 'photos/other.jpg', title: 'Kobe Bryant celebrates' }, 'photo');
  const rows = rankMediaCandidates([another, irrelevant, game, article], 'Tracy McGrady Cleveland Christmas drive', exact);
  assert.deepEqual(rows.map(x => x.item.id), [game.id, article.id, another.id]);
  assert.equal(rows[0].exact, true);
  assert.equal(captionMatchesEvent(game, exact), true);
  assert.equal(captionMatchesEvent(article, { ...exact, eventDate: '2003-09-03' },
    'Tracy McGrady, Magic vs Cavaliers on Sept. 03, 2003'), true);
  assert.equal(captionMatchesEvent(another, exact), false);
  assert.equal(captionMatchesEvent(article, exact), false);
  assert.equal(captionMatchesEvent(article, exact, 'Tracy McGrady, Orlando Magic, goes up against the Cleveland Cavaliers on Dec. 25, 2003.'), true);
  const commons = { ...article, from: 'Wikimedia Commons' };
  assert.equal(captionMatchesEvent(commons, exact), true);
  assert.throws(() => mediaTarget({ subject: 'McGrady', eventDate: '2003-02-29' }), /YYYY-MM-DD/);
  assert.equal(localCandidate({ kind: 'photo', file: 'research/meme-pages/other.jpg' }, 'photo'), null);
});

test('same source image or same image bytes cannot fill two slides or another cover', async () => {
  const shot = (slide, image, file) => ({ slide, file, asset: { image } });
  const local = file => Buffer.from(file.startsWith('copy') ? 'identical bytes' : file);
  const slides = [shot(1, 'https://example.test/drive.jpg?w=400', 'drive'), shot(2, '', 'copy-one'),
    shot(3, '', 'copy-two'), shot(4, 'https://example.test/photo?id=9', 'distinct')];
  const recent = [{ ...shot(1, 'https://example.test/drive.jpg?w=800', 'last-cover'), title: 'Earlier' }];
  assert.deepEqual(await samePhotoProblems(slides, recent, local), [
    '"Earlier" already has this photo on its cover. Find another one.',
    'Slides 2 and 3 use the same photo. Pick a different view.',
  ]);
  assert.notEqual(imageKey('https://example.test/photo?id=9'), imageKey('https://example.test/photo?id=10'));
});

test('metered Jev photo review only processes public candidates and returns supported focus', async t => {
  const photos = [{ item: { id: 'owner', local: true, name: 'Private local photo' }, pic: { data: 'cHJpdmF0ZQ==' } },
    { item: { id: 'public', name: 'Public photo' }, pic: { data: 'cHVibGlj' } }];
  const key = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = 'fixture-key';
  t.after(() => { if (key === undefined) delete process.env.OPENROUTER_API_KEY; else process.env.OPENROUTER_API_KEY = key; });
  let state, questions;
  t.mock.method(globalThis, 'fetch', async (_url, { body }) => {
    ({ state, questions } = JSON.parse(body));
    return Response.json({ model: 'typesafe/jev-1.16', usage: { cost: .01 }, answers: {
      watermark_0: { type: 'noul', noul: .06 }, subject_0: { type: 'noul', noul: .89 },
      crop_0: { type: 'noul', noul: .86 }, box_0: { type: 'box', box: { left: .2, right: .6, top: .1, bottom: .5 } },
      expressive_0: { type: 'noul', noul: .8 }, specific_0: { type: 'noul', noul: .75 }, moment_0: { type: 'noul', noul: .7 },
    } });
  });
  const { run, usage } = meter();
  const result = await reviewPhotoBatch(photos, exact, run);
  assert.equal(usage.requests, 1);
  assert.equal(usage.cost, .01);
  assert.equal(usage.failed, 0);
  assert.equal(result.size, 1);
  assert.equal(result.get('public').focus, '40% 24%');
  assert.doesNotMatch(JSON.stringify(state), /Private local photo|cHJpdmF0ZQ/);
  assert.equal(Object.keys(questions).length, 7);
  const malformed = await reviewPhotoBatch(photos, exact, async () => ({ answers: {} }));
  assert.equal(malformed.size, 0);
});

test('clip range validates finite bounded timecodes and carries rights separately', () => {
  assert.deepEqual(clipSegment({ duration: 9 }, 3, 4).samples, [3, 5, 6.75]);
  assert.throws(() => clipSegment({ duration: 9 }, 3, 7), /exceeds/);
  assert.throws(() => clipSegment({ duration: 9 }, 0, .5), /1 and 60/);
  assert.throws(() => clipSegment({ duration: 9 }, Infinity, 4), /start/);
  assert.equal(draftClipAllowed({ rights: 'licensed' }), true);
  assert.equal(draftClipAllowed({ rights: 'unlicensed' }), false);
});

test('writer MCP searches and previews saved photos and clips in a temporary HQ', { timeout: 15000 }, async t => {
  const asset = { file: 'photos/tracy.png', kind: 'photo', title: 'Tracy McGrady for the Orlando Magic against the Cleveland Cavaliers, Dec. 25, 2003',
    rights: 'licensed', credit: 'HQ fixture', source: 'https://example.test/photos/tracy' };
  const video = { ...asset, file: 'footage/clips/tracy.mp4', kind: 'video', width: 160, height: 90, duration: 4 };
  const unknown = { ...video, file: 'footage/clips/unlicensed.mp4', rights: 'unlicensed' };
  function fixture(file, args) {
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=160x90:r=24', ...args, path.join(root, file)]);
  }
  fixture(asset.file, ['-frames:v', '1']);
  fixture(video.file, ['-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an']);
  fixture(unknown.file, ['-t', '4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-an']);
  db.upsertAssets([asset, video, unknown]);
  const key = 'media-fixture';
  db.setKv('writing_progress', { key, running: true, server: process.pid, idea: { title: 'Tracy McGrady', pillar: 'history' } });
  const child = spawn(process.execPath, [path.join(import.meta.dirname, '../lib/writer-tools.mjs'), key], {
    env: { HQ_ROOT: root, PATH: process.env.PATH }, stdio: ['pipe', 'pipe', 'inherit'],
  });
  const rl = createInterface({ input: child.stdout });
  const exited = once(child, 'exit');
  t.after(async () => {
    if (child.exitCode === null) {
      child.stdin.end();
      await exited;
    }
  });
  let serial = 0;
  const call = async (name, args) => {
    const response = once(rl, 'line');
    child.stdin.write(JSON.stringify({ id: ++serial, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    const [line] = await Promise.race([response, exited.then(([code]) => { throw Error(`Writer MCP exited with code ${code}`); })]);
    return JSON.parse(line).result;
  };
  const result = async (...args) => {
    const r = await call(...args);
    assert.equal(r.isError, undefined, r.content[0].text);
    return { value: JSON.parse(r.content[0].text), content: r.content };
  };
  const { value: photos } = await result('find_photos', { query: 'Tracy McGrady Christmas open drive', target: exact, localOnly: true });
  const photo = photos.results[0];
  assert.equal(photo.local, true);
  assert.equal((await call('save_photo', { id: photo.id })).isError, true);
  const viewed = await result('look_at_photos', { ids: [photo.id], target: exact });
  assert.equal(viewed.content[1].mimeType, 'image/jpeg');
  const saved = await result('save_photo', { id: photo.id });
  assert.deepEqual([saved.value.photo, saved.value.credit, saved.value.source, saved.value.rights], [asset.file, asset.credit, asset.source, asset.rights]);
  const archive = { ...exact, archive: true };
  assert.equal((await call('find_photos', { query: 'Tracy McGrady portrait', target: archive, localOnly: true })).isError, true);
  await result('find_photos', { query: 'Orlando Cleveland 2003 Tracy McGrady Christmas', target: exact, localOnly: true });
  await result('find_photos', { query: 'Tracy McGrady portrait', target: archive, localOnly: true });
  await result('look_at_photos', { ids: [photo.id], target: archive });
  assert.equal((await result('save_photo', { id: photo.id })).value.credit, 'Archive · HQ fixture');
  const { value: clips } = await result('find_clips', { query: 'Tracy McGrady', target: exact, localOnly: true });
  const ship = clips.results.find(x => x.rights === 'licensed'), hold = clips.results.find(x => x.rights === 'unlicensed');
  assert.equal((await call('look_at_clips', { id: ship.id, start: 3.5, duration: 1 })).isError, true);
  const timing = { start: 0.5, duration: 2 };
  const chosen = await result('look_at_clips', { id: ship.id, ...timing });
  const images = chosen.content.filter(x => x.type === 'image');
  assert.equal(images.length, chosen.content.some(x => x.text?.includes('FilmCraft framing test')) ? 4 : 3);
  assert.deepEqual(chosen.value.slideFields, { file: video.file, ...timing, mute: true, credit: video.credit, shape: 'wide' });
  assert.equal((await result('look_at_clips', { id: hold.id, ...timing })).value.slideFields, undefined);
});
