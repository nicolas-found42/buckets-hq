import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { root } from './helper.mjs';
const { GENRE_RUBRIC, genreQuestions, gradeGenre, phoneQuestions, gradePhone, rubricPrompt, genreKey } = await import('../studio/genre-rubric.mjs');
const { GENRES, MEDIA, choicesFor, genreGuide, processFor, directionFor } = await import('../studio/genres.mjs');
const { loadPrinciples, principlesFor, searchPrinciples, lessonsText } = await import('../lib/creative-lessons.mjs');
const { creativeQuestions, gradeCreative, reviewCreative } = await import('../lib/creative-review.mjs');
const { aiTells, voiceTells } = await import('../studio/editorial.mjs');

test('the six genres keep independent theme, series and media choices with separate rubrics', () => {
  assert.deepEqual(Object.keys(GENRES).sort(), ['comparison', 'drama', 'history', 'meme', 'news', 'ragebait']);
  assert.deepEqual(Object.keys(GENRE_RUBRIC).sort(), ['comparison', 'drama', 'history', 'meme', 'news', 'ragebait']);
  for (const [key, spec] of Object.entries(GENRE_RUBRIC)) {
    assert.equal(spec.criteria.reduce((n, c) => n + c.weight, 0), 100, key);
    assert.ok(spec.must.length >= 3, key);
    assert.ok(GENRES[key].label && GENRES[key].hint && GENRES[key].look);
    assert.ok(rubricPrompt(key).includes('*'));
  }
  assert.equal(genreKey('throwback'), 'history');
  assert.equal(genreKey('style'), null);
  for (const media of Object.keys(MEDIA)) {
    const idea = { treatment: 'ragebait', theme: 'Sneakers', mediaMode: media, series: 'Shoe Phone', pillar: 'style' };
    assert.deepEqual(choicesFor(idea), { genre: 'ragebait', theme: 'Sneakers', mediaMode: media, series: 'Shoe Phone' });
    assert.equal(genreGuide(idea).genre, 'ragebait');
    assert.match(directionFor(idea), /Requested genre: Ragebait/);
  }
  assert.equal(processFor({ treatment: 'meme', mediaMode: 'photos' }).compact, true);
  assert.equal(processFor({ treatment: 'news', mediaMode: 'auto' }).compact, false);
  assert.equal(processFor({ treatment: 'news', mediaMode: 'mixed' }).depth, 'deep');
});

test('genre grading separates must-haves, weighted misses and feedback', () => {
  const questions = genreQuestions('news');
  assert.ok(Object.keys(questions).length >= 8);
  const all = Object.fromEntries(Object.keys(questions).map(k => [k, .95]));
  const strong = gradeGenre('news', all);
  assert.equal(strong.grade, 'strong');
  assert.equal(strong.score, 100);
  const weak = gradeGenre('news', { ...all, g_news_lead: .1, g_news_why: .1, g_news_sources: .1, g_news_media: .1 });
  assert.equal(weak.grade, 'weak');
  assert.deepEqual(weak.failedMust.slice(0, 2), ['news_lead', 'news_why']);
  assert.ok(weak.score < 60 && weak.feedback.some(x => /confirmed change/i.test(x)));
  const fair = gradeGenre('news', { ...all, g_news_lead: .1, g_news_why: .1 });
  assert.equal(fair.grade, 'fair');
  assert.equal(fair.failedMust.length, 2);
  assert.equal(gradeGenre('unknown', all), null);
  const single = phoneQuestions({ single: true });
  assert.equal(Object.hasOwn(single, 'phone_swipe'), false);
  assert.equal(Object.hasOwn(phoneQuestions({ slides: 2 }), 'phone_swipe'), false);
  assert.equal(Object.hasOwn(phoneQuestions({ slides: 3 }), 'phone_swipe'), true);
  assert.equal(Object.hasOwn(single, 'phone_original'), false);
  const phone = gradePhone({ phone_cover: .9, phone_read: .9, phone_stop: .9, phone_share: .9, phone_media: .9, phone_clutter: .05, phone_human: .9 }, { single: true });
  assert.equal(phone.score, 100);
  assert.equal(gradePhone({ phone_cover: .2, phone_read: .2, phone_stop: .2, phone_swipe: .2, phone_share: .2, phone_media: .2, phone_clutter: .9, phone_human: .2 }, { slides: 3 }).score, 0);
});

test('creative lessons work without the private corpus and layer a safely parsed local overlay', () => {
  const before = loadPrinciples({ publicOnly: true });
  assert.ok(before.length >= 10);
  assert.ok(before.some(p => p.id === 'voice-statement-endings') && before.some(p => p.id === 'humor-native-photo-container'));
  const noPrivate = loadPrinciples();
  assert.equal(noPrivate.some(p => p.source.startsWith('principles-')), false);
  const dir = path.join(root, 'research', 'corpus');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'app-lessons.json'), JSON.stringify([
    { id: 'private-rule-one', area: 'design', claim: 'Private finding about covers', instruction: 'Use one focal face.', confidence: 'high', applies_to: { genre: ['meme'], kind: ['photo', 'carousel'] }, how_to_check_in_app: 'Check the thumbnail' },
    { id: 'private-pipeline-rule', area: 'pipeline', claim: 'Do not show this to the writer', instruction: 'Code change', confidence: 'high' },
    { claim: 42 }, null, 'ignored',
  ]));
  const withPrivate = loadPrinciples();
  const added = withPrivate.find(p => p.id === 'private-rule-one');
  assert.equal(added?.source, 'app-lessons.json');
  assert.equal(withPrivate.some(p => p.id === 'private-pipeline-rule'), false);
  assert.deepEqual(added.genres, ['meme']);
  assert.equal(loadPrinciples({ publicOnly: true }).some(p => p.id === 'private-rule-one'), false);
  const ranked = principlesFor({ title: 'Sneaker cover', body: 'A shoe photo', genre: 'meme', mediaMode: 'photos' }, { limit: 3 });
  assert.ok(ranked.length <= 3);
  assert.match(lessonsText({ title: 'Sneaker cover', genre: 'meme' }), /Do:/);
  assert.ok(searchPrinciples('focal face', { genre: 'meme' }).some(p => p.id === 'private-rule-one'));
});

test('creative review combines genre and phone questions and grades the export answers', () => {
  const questions = creativeQuestions({ genre: 'meme', single: true });
  assert.ok(questions.g_meme_hook && questions.phone_cover && !questions.phone_swipe);
  const answers = Object.fromEntries(Object.keys(questions).map(k => [k, { type: 'noul', noul: k === 'phone_clutter' ? .1 : .94 }]));
  const graded = gradeCreative({ genre: 'meme', single: true }, answers);
  assert.equal(graded.genre.grade, 'strong');
  assert.equal(graded.phone.score, 100);
  assert.equal(graded.score, 100);
  assert.throws(() => gradeCreative({ genre: 'meme', single: true }, { ...answers, g_meme_hook: { type: 'noul', noul: 2 } }), /meme_hook/);
});

test('phone-size creative review builds real export sheets and grades genre plus phone questions', async () => {
  const dir = path.join(root, 'posts', '2026-12-30', 'test', 'export');
  mkdirSync(dir, { recursive: true });
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=orange:s=1080x1350', '-frames:v', '1', path.join(dir, '01.jpg')]);
  const post = { id: '2026-12-30_test', caption: 'A specific caption.', hashtags: ['Test'], originalIdea: { treatment: 'meme' },
    slides: [{ type: 'cover', headline: 'One line' }], export: { files: [{ slide: 0, file: '01.jpg' }] } };
  let seen;
  const result = await reviewCreative(post, { request: async (state, questions) => {
    seen = { state, questions };
    return { answers: Object.fromEntries(Object.keys(questions).map(k => [k, { type: 'noul', noul: k === 'phone_clutter' ? .05 : .9 }])), cost: 0 };
  } });
  assert.equal(result.genre.id, 'meme');
  assert.equal(result.genre.grade, 'strong');
  assert.equal(result.phone.score, 100);
  assert.equal(Object.hasOwn(seen.questions, 'phone_swipe'), false);
  assert.ok(seen.state.some(x => x && x.type === 'image_url'));
  assert.match(JSON.stringify(seen.state.map(x => typeof x === 'string' ? x : 'image')), /Total slides: 1/);
});

test('AI-tell checks flag template phrasing without rejecting natural fan copy', () => {
  assert.deepEqual(aiTells('Dee Brown wore Pumps.'), []);
  assert.ok(aiTells('It is not just a dunk, it is a testament to the culture.').length >= 2);
  assert.ok(voiceTells({ caption: 'It is not just a shoe. It is a testament to everything.', slides: [] }).some(x => /AI\/template/.test(x)));
  assert.deepEqual(voiceTells({ caption: 'Dee Brown wore Pumps.', slides: [{ type: 'cover', headline: 'Dee Brown' }] }), []);
});

test('the media review is blind to both caption and brief, then checks the promised ending', async () => {
  const dir = path.join(root, 'posts', '2026-12-30', 'promise', 'export');
  mkdirSync(dir,{recursive:true});
  execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','color=c=orange:s=1080x1350','-frames:v','1',path.join(dir,'01.jpg')]);
  const states = [];
  const post = {id:'2026-12-30_promise',caption:'Hidden detail',production:{commission:{ending:'Lost ending'}},
    originalIdea:{treatment:'history'},slides:[{type:'cover'}],export:{files:[{slide:0,file:'01.jpg'}]}};
  const result = await reviewCreative(post,{request:async (state,qs) => {
    states.push(JSON.stringify(state));
    return {answers:Object.fromEntries(Object.keys(qs).map(k => [k,{type:'noul',noul:k === 'ending' ? .01 : .99}]))};
  }});
  assert.doesNotMatch(states[0],/Hidden detail|Lost ending/);
  assert.match(states[1],/Hidden detail/);
  assert.match(result.promise.problems.join(),/Lost ending/);
});

test('encoded clip review samples both sides of the decisive moment',async () => {
  const {sequence} = await import('../lib/creative-review.mjs');
  const file = path.join(root,'footage','clips','action.mp4');
  execFileSync('ffmpeg',['-y','-v','error','-f','lavfi','-i','testsrc2=s=320x240:r=25:d=2','-an',file]);
  const clip = await sequence(file,1.5);
  assert.equal(clip.audio,false);
  assert.equal(clip.frames.length,7);
  assert.notDeepEqual(clip.frames[0],clip.frames.at(-1));
});
