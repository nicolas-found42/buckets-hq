import test from 'node:test';
import assert from 'node:assert/strict';
import { root } from './helper.mjs';
import { MEDIA, GENRES, choicesFor } from '../studio/genres.mjs';
import { coverage } from '../tools/creative-benchmark.mjs';
const {principlesFor} = await import('../lib/creative-lessons.mjs');

test('each production route has compatible guidance even without a private catalog',()=>{
  const briefs = Object.keys(GENRES).map(genre=>({id:genre,genre,sentence:'A surprising finish',mediaMode:'auto'}));
  const report = coverage(briefs,principlesFor,choicesFor,Object.keys(MEDIA));
  for (const [mode,{total,...misses}] of Object.entries(report)) {
    assert.equal(total,6);
    assert.deepEqual(Object.values(misses),[0,0,0,0,0],mode);
  }
  const task={genre:'meme',mediaMode:'mixed'};
  const areas = (stage,slides)=>principlesFor({...task,slides},{stage}).map(r=>r.area);
  assert.deepEqual([...new Set(areas('caption'))],['humor','voice']);
  assert.ok(!areas('storyboard',1).includes('carousel'));
  assert.ok(areas('storyboard',3).includes('carousel'));
  assert.deepEqual([...new Set(areas('video'))],['video']);
});
