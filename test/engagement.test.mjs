import test from 'node:test';
import assert from 'node:assert/strict';
import { fit, flags, weighted, engagement } from '../lib/engagement.mjs';
import { CRITERIA } from '../studio/rubric.mjs';

test('weights require consistent within-page evidence and never penalize missing visual scores', () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({
    handle: 'page' + Math.floor(i / 20), at: '2025', log: Math.floor(i / 20) * 10 + i % 2,
    flags: [i % 2 === 1, i >= 100, i % 2 === 0]
  }));
  const rubric = fit(rows);
  assert.ok(rubric[0].weight > 0);
  assert.equal(rubric[1].weight, 0);
  assert.equal(rubric[2].weight, 0);
  assert.equal(rubric[100].ratio, null);
  const mixed = [rubric[0], { i: 100, weight: .3 }];
  assert.equal(weighted([true], mixed), 100);
  assert.equal(weighted([], mixed), null);
  const inverted = CRITERIA.findIndex(c => c.bad);
  assert.equal(flags({ [CRITERIA[inverted].id]: .01 })[inverted], true);
});

test('validation rewards a genuinely new signal and excludes duplicate IDs and hidden likes', () => {
  const data = [];
  for (let j = 0; j < 15; j++) for (let i = 0; i < 100; i++) {
    const sample = i >= 20, success = i % 2 === 0;
    data.push({ code: j + '-' + i, at: '2025', handle: 'p' + j, type: 'carousel', sample, likes: success ? 150 : 100,
      p: { cover_readable: !sample && success ? 1 : 0, cover_one_idea: sample && success ? 1 : 0 } });
  }
  const out = engagement([...data, data[0], { ...data[1], code: 'hidden', likes: null }]);
  assert.equal(out.posts, data.length);
  assert.equal(out.validation.improved, true);
  assert.equal(out.validation.before, .5);
  assert.equal(out.validation.after, 1);
  assert.equal(out.validation.added + out.validation.held, 1200);
});
