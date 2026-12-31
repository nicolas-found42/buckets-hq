// Opt in with an explicit read-only warehouse. helper creates a fresh HQ_ROOT
// before any storage imports. No real posts, saved profiles or paid services.
import assert from 'node:assert/strict';
import test from 'node:test';
import { isDeepStrictEqual } from 'node:util';
import { db } from './helper.mjs';

const { warehousePath } = await import('../lib/warehouse.mjs');
const { terminalProfile } = await import('../lib/player-terminal.mjs');
const { referenceFor } = await import('../lib/player-references.mjs');
const { profileStories, saveStory, storyBrief } = await import('../lib/player-stories.mjs');

const sample = [
  ['Kenny Sailors',78051], ['Ed Macauley',77429], ['Zelmo Beaty',76133],
  ['George Gervin',76804], ['Kevin McHale',1450], ['Boris Diaw',2564],
  ['Ish Smith',202397], ['Marc Gasol',201188], ['Jalen Williams',1631114], ['Ace Bailey',1642846],
];

test('independent warehouse profiles survive offline reopen and story handoff', async t => {
  assert.ok(process.env.NBA_WAREHOUSE_PATH && warehousePath(), 'Set NBA_WAREHOUSE_PATH to the full local DuckDB file');
  const options = {allowExternal:false, includeBref:false};
  for (const [name, id] of sample) await t.test(name, async t => {
    assert.ok(!db.getSavedPlayerProfile(id));
    const start = performance.now();
    const profile = await terminalProfile(name, options);
    const opened = performance.now();
    assert.equal(profile.personId, id);
    assert.deepEqual(referenceFor(profile).facts, {});
    const saved = await terminalProfile(id, options);
    const end = performance.now();
    assert.equal(saved.name, name);
    assert.equal(saved.terminal.persistence.fromCache, true);
    const lines = saved.terminal.stats.lines.filter(r => r.scope === 'Regular');
    assert.ok(lines.length);
    // SQLite stores JSON, so unrecorded optional fields may be absent on reopen.
    const expected = JSON.parse(JSON.stringify(profile.terminal.stats.lines.filter(r => r.scope === 'Regular')));
    assert.ok(isDeepStrictEqual(lines, expected), 'regular season data changed on reopen');
    if (name === 'Ish Smith') assert.ok(new Set(lines.map(r => r.yr)).size < lines.length);
    if (['George Gervin','Zelmo Beaty'].includes(name)) assert.ok(saved.aba?.games > 0);
    const key = saved.terminal.persistence.profileKey;
    const [card] = await profileStories(key);
    assert.ok(card?.evidence.length);
    const idea = await saveStory(key, card.id);
    const brief = JSON.parse(storyBrief(idea).split('\n').at(-1));
    assert.deepEqual(brief.records, card.evidence);
    t.diagnostic(`Build ${Math.round(opened-start)} ms, reopen ${(end-opened).toFixed(1)} ms, ${lines.length} regular season rows`);
  });
});
