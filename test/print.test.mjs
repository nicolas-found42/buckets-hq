import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { printSlides, slideHtml, slidePosition, TEMPLATES } from '../studio/templates.mjs';
import { editorialNotes } from '../studio/editorial.mjs';
import { altOf } from '../lib/alt.mjs';

const preview = (slides, i) => slideHtml(slides[i], {
  tone: 'blue', series: 'Party Line', handle: 'buckets', fonts: '/brand/fonts',
  asset: file => '/' + file, ...slidePosition(slides, i),
});

test('new drafts retain copy, alt text, custom focus and specialty props across revisions', () => {
  const slides = [
    { type: 'posterCover', headline: 'Lob City', photo: 'one.jpg', focus: '45% 80%' },
    { type: 'dispatch', photo: 'two.jpg', credit: 'Archive', body: 'The pass' },
    { type: 'stat', number: '12', label: 'assists' },
    { type: 'ticket', tag: 'Rank 1', number: '$100K', label: 'per unit' },
    { type: 'matchup', left: '#3', leftName: 'Paul', right: '#32', rightName: 'Griffin' },
    { type: 'quote', quote: 'Go!', name: 'Fan', source: 'Interview' },
    { type: 'lcdCover', display: 'Redial' }, { type: 'outro', headline: 'Call back' },
  ];
  const saved = structuredClone(slides), next = printSlides(slides);
  assert.deepEqual(slides, saved);
  assert.deepEqual(next.map(s => s.type), ['printCover', 'printStory', 'printNumber', 'printNumber', 'printDuel', 'printQuote', 'lcdCover', 'printStory']);
  assert.deepEqual(printSlides(next), next);
  assert.deepEqual(next.map(altOf), slides.map(altOf));
  assert.match(preview(next, 1), /background-position:50% 4%/);
  assert.match(preview(slides, 1), /background-position:50% 20%/);
  assert.match(preview(next, 0), /background-position:45% 80%/);
  assert.doesNotMatch(preview(next, 0), /flight\.png/);
  assert.doesNotMatch(preview(slides, 0), /class="s press/);
  for (const [i, s] of slides.entries()) {
    for (const field of TEMPLATES[s.type].fields) assert.ok(TEMPLATES[next[i].type].fields.includes(field));
    assert.ok(preview(next, i).includes('window.ready'));
  }
});

test('print art follows visible slide order and escapers keep the writer’s copy inert', () => {
  const slides = printSlides([
    { type: 'posterCover', headline: '<rim> & "net"' },
    { type: 'dispatch', tag: 'Act two', body: 'Under the basket' },
    { type: 'outro', headline: 'Swish' }, { type: 'clip' },
  ]);
  const cover = preview(slides, 0), middle = preview(slides, 1), end = preview(slides, 2);
  assert.match(cover, /&lt;rim&gt; &amp; &quot;net&quot;/);
  assert.match(cover, /brand\/print\/flight.png/);
  assert.doesNotMatch(middle, /buzzer.png/);
  assert.match(end, /brand\/print\/buzzer.png/);
  assert.match(end, /03 \/ 03/);
  assert.doesNotMatch(end, /viewBox="0 0 74 28"/);
  slides[3].file = 'footage/clip.mp4';
  assert.doesNotMatch(preview(slides, 2), /buzzer.png/);
  for (const name of ['flight', 'buzzer']) assert.ok(existsSync(new URL('../brand/print/' + name + '.png', import.meta.url)));
  const dense = printSlides([{ type: 'ticket' }, { type: 'quote' }, { type: 'dispatch' }]);
  assert.match(editorialNotes({ slides: dense }).join(' '), /Three text layouts/);
});
