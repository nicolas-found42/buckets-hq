import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTags, tagProblem, editorialNotes } from '../studio/editorial.mjs';
import { slidePosition } from '../studio/templates.mjs';
import { visualCriteria, visualGrade } from '../studio/visual-rubric.mjs';
import { altOf } from '../lib/alt.mjs';

test('tags keep the first spelling, distinguish jerseys and reject filler-only generated sets', () => {
  assert.deepEqual(cleanTags(['#Jokić', 'jokic\u0301', '#NBA', 'nba', '___']), ['Jokić', 'NBA']);
  assert.equal(tagProblem({ caption: 'Who wore #3 and #32?', hashtags: ['#Clippers', 'NBA'] }), '');
  assert.match(tagProblem({ caption: 'Go #Clippers', hashtags: ['Clippers'] }), /Move hashtags/);
  for (const hashtags of [[], ['NBA', 'sports'], ['#32'], ['Dee Brown'], ['A','B','C','D','E','F']]) assert.ok(tagProblem({ hashtags }));
});

test('unfilled clips neither consume a page nor hide repetition in a story', () => {
  const slides = [{ type: 'posterCover' }, { type: 'stat' }, { type: 'clip' }, { type: 'stat' }, { type: 'stat' }, { type: 'clip' }];
  assert.deepEqual(slidePosition(slides, 4), { last: true, page: 4, total: 4, turn: 2, numbered: true });
  const post = { slides, caption: 'Dee Brown wore Pumps.\n\nThoughts?', hashtags: ['DeeBrown'] };
  assert.ok(editorialNotes(post).some(t => t.includes('Three text layouts')));
  assert.ok(editorialNotes(post).some(t => t.includes('question')));
  slides[2].file = 'play.mp4';
  assert.equal(slidePosition(slides, 4).page, 5);
  assert.deepEqual(editorialNotes({ ...post, caption: 'Dee Brown wore Pumps.\n\nDid you notice the shoes or the dunk first?' }), []);
  assert.equal(altOf({ type: 'matchup', left: '#3', leftName: 'Paul', right: '#32', rightName: 'Griffin' }), '#3 Paul. #32 Griffin.');
});

test('visual review covers 100 unique questions and separates misses from uncertain or broken answers', () => {
  assert.equal(new Set(visualCriteria.map(c => c.question)).size, 100);
  const p = Object.fromEntries(visualCriteria.map(c => [c.id, 0.8]));
  assert.equal(Object.keys(p).length, 100);
  const result = visualGrade({ ...p, cover1: 0.2, type1: 0.79 });
  assert.equal(result.met, 98);
  assert.deepEqual(result.missed, ['cover1']);
  assert.deepEqual(result.uncertain, ['type1']);
  assert.equal(result.scores.Cover, 9);
  for (const value of [null, undefined, NaN, 2]) assert.throws(() => visualGrade({ ...p, cover1: value }), /cover1/);
});
