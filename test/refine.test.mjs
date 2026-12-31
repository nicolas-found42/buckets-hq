import test from 'node:test';
import assert from 'node:assert/strict';
import { db, store } from './helper.mjs';
const { ideaEvidence } = await import('../lib/idea-evidence.mjs');
const { propose, refineIdea } = await import('../lib/refine.mjs');
const { rosters } = await import('../lib/ingest.mjs');

const input = { title: 'Should the Clippers retire these numbers?', body: '3 and 32', pillar: 'talk' };
const retrieve = async () => [
  { kind: 'News', text: 'A report about another team' },
  { kind: 'Uniforms', text: 'Clippers roster · #3 A, #32 B', url: 'https://example.org/roster' },
];
const pitch = { title: 'Who should get the next banner?', angle: 'Compare both jerseys.', check: 'Any retirement plans?',
  facts: [{ claim: 'The roster lists A at #3.', source: 0 }, { claim: 'A retires tomorrow.', source: 0 }] };

function jev(t, change = () => {}) {
  process.env.OPENROUTER_API_KEY = 'test';
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.match(url, /^https:\/\/openrouter\.ai\//);
    const { model, state, questions } = JSON.parse(options.body);
    calls.push({ state, questions });
    const answers = {};
    for (const [k, q] of Object.entries(questions)) {
      if (q.type === 'noul') {
        const val = k === 'dna_safetyVeto' ? 0.02 : k === 'settled' ? 0.25 : 0.92;
        answers[k] = { type: 'noul', noul: val };
      } else if (q.type === 'score') {
        answers[k] = { type: 'score', score: 1.5, probabilities: [0.42, 0.08, 0.08, 0.42] };
      } else if (k.startsWith('fact')) {
        const sc = k === 'fact1' ? 0.84 : 0.99;
        answers[k] = { type: 'choice', choice: 'supports', probabilities: { supports: sc, partial: 1 - sc, unrelated: 0, contradicts: 0 } };
      } else {
        const keys = Object.keys(q.criteria);
        const pick = k === 'fit0' ? 'unrelated' : Object.hasOwn(q.criteria, 'Party Line') ? 'Party Line'
          : Object.hasOwn(q.criteria, 'talk') ? 'talk'
            : Object.hasOwn(q.criteria, 'side_a') ? 'side_a'
              : keys[0];
        const probs = Object.fromEntries(keys.map(c => [c, c === pick ? (pick === 'side_a' ? 0.5 : 0.85) : (pick === 'side_a' ? 0.5 : 0.15 / Math.max(1, keys.length - 1))]));
        answers[k] = { type: 'choice', choice: pick, probabilities: probs };
      }
    }
    change(answers);
    return Response.json({ model, answers });
  });
  return calls;
}

test('Jev selects context via shared state, supplies editorial brief, and checks individual citations', async t => {
  const calls = jev(t);
  let seenBrief = null;
  const result = await propose(input, {
    retrieve,
    media: async () => ({ level: 'local_ready', score: 0.7, localPhotos: [{ file: 'photos/cp3.jpg', title: 'CP3 Clippers', rights: 'free' }], localClips: [], youtubeClips: [], cachedPhotos: 0 }),
    write: async (idea, records, _writer, ctx) => {
      assert.equal(idea.type, 'Stats and debates');
      assert.deepEqual(records.map(r => r.text), [(await retrieve())[1].text]);
      seenBrief = ctx;
      return pitch;
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].state.records.length, 2, 'shared-state sends candidate records once in state');
  assert.equal(calls[0].questions.fit0.instructions.includes('records[0]'), true, 'match question references backtick path');
  assert.equal(calls[1].questions.fact0.instructions.record, result.sources[0].text);
  assert.equal(calls[1].questions.fact0.instructions.claim, pitch.facts[0].claim);
  assert.equal(seenBrief.editorial.series.choice, 'Party Line');
  assert.equal(seenBrief.editorial.controversy.kind, 'PARTY_LINE_BIPOLAR');
  assert.equal(seenBrief.mediaReadiness.level, 'local_ready');
  assert.equal(result.editorial.series.choice, 'Party Line');
  assert.ok(result.editorial.expectedLift > 1, 'emits Viral DNA lift');
  assert.equal(result.mediaReadiness.level, 'local_ready');
  assert.equal(result.reviewed, 2);
  assert.match(result.body, /#3\. \[1\]/);
  assert.doesNotMatch(result.body, /tomorrow/);
  assert.match(result.body, /\[1\] Uniforms · https:\/\/example.org\/roster/);
  assert.match(result.warnings.join(' '), /left out/);
  assert.deepEqual(await store.listIdeas(), []);
  assert.deepEqual(await store.listPosts(), []);
  const saved = await store.addIdea(result);
  assert.equal((await store.listIdeas()).find(i => i.id === saved.id).body, result.body);
});

test('invalid assessments or unavailable Jev cannot endorse a claim', async t => {
  jev(t, answers => { if (answers.fact0) answers.fact0.probabilities.supports = '1'; });
  const settings = { retrieve, write: async () => pitch };
  for (const key of ['test', '']) {
    process.env.OPENROUTER_API_KEY = key;
    const result = await propose(input, settings);
    assert.equal(result.reviewed, null);
    assert.deepEqual(result.sources, []);
    assert.match(result.body, /Needs review/);
    assert.doesNotMatch(result.body, /roster|tomorrow/);
  }
});

test('empty input, invalid citations and invented links fail without changing an idea', async t => {
  const before = await store.listIdeas();
  jev(t);
  for (const title of ['   ', 'x'.repeat(501)]) await assert.rejects(refineIdea({ title }), { code: 400 });
  for (const bad of [null, { ...pitch, angle: 'https://invented.example' }, pitch]) {
    await assert.rejects(propose(input, { retrieve: async () => [], write: async () => bad }), { code: 502 });
  }
  const empty = await refineIdea({ title: '', body: 'a sketch' }, { retrieve: async () => [], write: async () => ({ ...pitch, facts: [] }) });
  assert.equal(empty.reviewed, 0);
  assert.match(empty.warnings.join(' '), /No supporting facts/);
  assert.deepEqual(await store.listIdeas(), before);
});

test('dated public records and team-specific uniforms stay separate from private ideas and opponents', async t => {
  const date = '2026-12-22', write = (dir, data) => db.setSnapshot(dir, date, { date, ...data });
  await store.addIdea({ title: 'Clippers private idea' });
  write('news', { items: [{ title: 'Clippers headline', url: 'javascript:alert(1)' }] });
  write('games', { games: [{ final: true, home: { name: 'Clippers', score: 100 }, away: { name: 'Spurs', score: 98 },
    players: [{ name: 'A', pts: 31, reb: 4, ast: 5 }] }] });
  write('trends', { topics: [{ name: 'Clippers', stories: 8 }] });
  write('league', { moves: [{ team: 'Clippers', what: 'Transaction' }], injuries: [{ team: 'Clippers', player: 'A', status: 'out' }] });
  db.setKv('history_nba', { days: { '05-02': [{ year: 2015, text: 'Clippers win Game 7' }] } });
  const team = { id: 12, abbreviation: 'LAC', displayName: 'LA Clippers' };
  const side = (team, displayName) => ({ team, statistics: [{ athletes: [{ athlete: { jersey: '3', displayName } }] }] });
  const replies = {
    'teams?limit=40': { sports: [{ leagues: [{ teams: [{ team }] }] }] },
    'teams/12/roster': { athletes: [{ displayName: 'Current', jersey: '32' }] },
    'teams/LAC/roster': { season: { displayName: '2026-27' }, athletes: [{ displayName: 'Current', jersey: '32' }] },
    'scoreboard?dates=20150502': { events: [{ id: '123', competitions: [{ competitors: [{ team }] }] }] },
    'summary?event=123': { boxscore: { players: [side({ abbreviation: 'SAS' }, 'Opponent'), side(team, 'Former')] } },
  };
  t.mock.method(globalThis, 'fetch', async url => Response.json(replies[url.split('/nba/')[1]]));
  assert.deepEqual(await rosters(), [{ name: 'Current', team: 'LA Clippers', jersey: '32', abbr: 'LAC' }]);
  const found = await ideaEvidence(input.title + ' ' + input.body);
  assert.deepEqual(new Set(found.map(x => x.kind)), new Set(['News', 'Games', 'Box scores', 'History', 'Injuries', 'Moves', 'Trends', 'Roster', 'Uniforms']));
  assert.equal(found.find(x => x.kind === 'News').url, '');
  assert.ok(found.some(x => x.text.includes('2015-05-02') && x.text.includes('#3 Former') && x.url.endsWith('/123')));
  assert.ok(found.some(x => x.text.includes('2026-27') && x.text.includes('#32 Current')));
  assert.doesNotMatch(JSON.stringify(found), /Opponent|private idea/);
  globalThis.fetch.mock.mockImplementation(async () => { throw Error('offline'); });
  assert.ok((await ideaEvidence('Clippers jersey #32')).some(x => x.kind === 'Roster' && x.text.includes('#32')));
});

test('cross-corpus public signals (Wikipedia, Google Trends, YouTube, Social) and shared-state shortlist enter refinement', async t => {
  const { shortlist } = await import('../lib/refine.mjs');
  const { gatherIdeaMedia } = await import('../lib/idea-evidence.mjs');
  const { setBrefFetcher } = await import('../lib/bref.mjs');
  const { gatherWarehouseAndBrefEvidence } = await import('../lib/disambiguate.mjs');
  const { setWarehouseRunner } = await import('../lib/warehouse.mjs');

  const date = '2026-12-23';
  db.setSnapshot('trends', date, {
    date,
    topics: [{ name: 'Warriors', stories: 14, sample: 'Warriors rematch' }],
    wikipedia: [{ date, team: 'Golden State Warriors', change: 48, views: 19200, url: 'https://en.wikipedia.org/wiki/Golden_State_Warriors' }],
    searches: [{ market: 'US', term: 'Warriors Lakers', traffic: '100K+', about: 'Historic upset revisit', url: 'https://trends.google.com/' }],
    videos: [{ title: 'Lakers stun Warriors 2016 highlights', source: 'NBA', views: 540000, published: '2026-12-22T12:00:00Z', url: 'https://www.youtube.com/watch?v=abc12345678' }],
    social: [{ site: 'Bluesky', accounts: 80, names: [{ name: 'Warriors', accounts: 19 }] }],
  });

  const found = await ideaEvidence('Lakers stun Warriors 2016 upset');
  const kinds = new Set(found.map(x => x.kind));
  assert.ok(kinds.has('Wikipedia'), 'includes Wikipedia surge');
  assert.ok(kinds.has('Google Trends'), 'includes Google Trends search');
  assert.ok(kinds.has('YouTube'), 'includes YouTube clip');
  assert.ok(kinds.has('Social'), 'includes Social chatter');

  const media = await gatherIdeaMedia('Lakers stun Warriors 2016 upset');
  assert.equal(media.level, 'video_lead');
  assert.equal(media.youtubeClips.length, 1);

  // Photo-search cache in SQLite hydrates cached_ready when no local/YT media exists
  db.setPhotoSearchMap({
    p1: { name: 'Syracuse Nationals 1955 team photo', about: 'Syracuse Nationals championship' },
    p2: { name: 'Syracuse Nationals Dolph Schayes', about: 'Syracuse Nationals archive' },
  });
  const cachedMedia = await gatherIdeaMedia('Syracuse Nationals 1955 Finals');
  assert.equal(cachedMedia.level, 'cached_ready');
  assert.equal(cachedMedia.cachedPhotos, 2);

  // Shared-state shortlist sends records once in state and cuts off low-relevance tail
  let seenState = null;
  const kept = await shortlist({ title: 'Lakers upset Warriors', body: '' }, found.slice(0, 4), async (state, qs) => {
    seenState = state;
    return {
      model: 'jev-1.16',
      answers: Object.fromEntries(Object.keys(qs).map((k, idx) => [k, { type: 'noul', noul: idx < 2 ? 0.94 : 0.2 }])),
    };
  });
  assert.equal(seenState.records.length, 4);
  assert.equal(kept.length, 2);

  // Explicit pasted BRef URL still works even when DuckDB Warehouse is unavailable
  setWarehouseRunner(async () => ({ available: false }));
  setBrefFetcher(async url => ({
    url, cached: true,
    html: `<h1>GSW at LAL</h1><table id="line_score"><tbody><tr><th data-stat="team">GSW</th><td data-stat="T">95</td></tr><tr><th data-stat="team">LAL</th><td data-stat="T">112</td></tr></tbody></table><table id="box-LAL-game-basic"><tbody><tr><th data-stat="player">Jordan Clarkson</th><td data-stat="pts">25</td><td data-stat="trb">4</td><td data-stat="ast">0</td></tr></tbody></table>`,
  }));
  try {
    const ev = await gatherWarehouseAndBrefEvidence('Check https://www.basketball-reference.com/boxscores/201603060LAL.html');
    assert.equal(ev.length, 1);
    assert.equal(ev[0].kind, 'Basketball-Reference');
    assert.match(ev[0].text, /GSW 95 at LAL 112/);
  } finally {
    setWarehouseRunner(null);
    setBrefFetcher(null);
  }
});

test('only used narrative claims count and Basketball-Reference can supply a missing field', async t => {
  let missing = false;
  jev(t, answers => {
    if (!answers.fact0) return;
    answers.fact1 = answers.fact0;
    answers.gap2.noul = missing ? .97 : .01;
    answers.story3.noul = .01;
  });
  const records = [
    { kind: 'News', text: 'Unrelated story' },
    { kind: 'NBA Warehouse', text: 'Player had 45 points.' },
    { kind: 'Basketball-Reference', text: 'Player had 46 points and four steals.' },
    { kind: 'Web', context: true, text: 'A teammate remembers the drill.', url: 'https://one.com/memory' },
    { kind: 'Web', context: true, text: 'He trapped the ball handler.', url: 'https://two.com/strategy' },
    { kind: 'Web', context: true, text: 'The box score shows 46 points.', url: 'https://three.com/game' },
  ];
  const run = () => propose(input, {
    retrieve: async () => records,
    write: async (_, selected) => {
      const facts = [3,4,2,5,1].map(i => ({ claim: i === 2 ? missing ? 'Four steals.' : '46 points.' : records[i].text,
        source: selected.findIndex(r => r.text === records[i].text) }));
      return { ...pitch, facts };
    },
  });
  const result = await run();
  assert.deepEqual(result.storySites, ['one.com','two.com']);
  assert.match(result.details, /45 points/);
  assert.doesNotMatch(result.details, /46 points/);
  missing = true;
  assert.match((await run()).details, /Four steals/);
});

test('Refine idea returns a weak-only contract search without treating a lead as a verified fact', async t => {
  const { researchSources, savedPublishers } = await import('../lib/idea-sources.mjs');
  const note = { title: 'Toll Free: who is outplaying their contract?', body: 'Rank production per $100,000. Private slide instructions.' };
  const calls = [];
  const url = 'https://www.basketball-reference.com/contracts/players.html';
  const research = await researchSources(note.title + ' ' + note.body, [], [], {
    topic: note.title, refine: true,
    webSearch: async (query, { site }) => {
      calls.push(query);
      if (site) return { results: [] };
      if (query.includes('salaries')) return { results: [
        { title: 'NBA contract table', url, text: 'Historical salaries' },
        { title: 'Duplicate', url: url + '?utm_source=test', text: 'Historical salaries' },
        { title: 'Private', url: 'http://127.0.0.1/stats', text: 'No' },
      ] };
      if (query.includes('analysis')) return { results: [{ title: 'Unrelated game log', url: 'https://nba.com/stats/log', text: 'No match' }] };
      return { results: [] };
    },
    jevAsk: async () => { throw Error('No reporting candidates expected'); },
  });
  assert.ok(calls.some(q => q.includes('salaries')));
  assert.ok(calls.some(q => q.includes('analysis')));
  assert.ok(calls.every(q => !q.includes('Private slide')));
  assert.equal(research.leads.length, 2);
  assert.deepEqual(research.records, []);
  assert.deepEqual(savedPublishers(), []);
  jev(t, a => {
    if (a.fit0) {
      a.fit0 = { type: 'choice', choice: 'weak', probabilities: { strong: .04, weak: .91, unrelated: .05 } };
      a.fit1 = { type: 'choice', choice: 'unrelated', probabilities: { strong: .01, weak: .02, unrelated: .97 } };
    }
  });
  const options = {
    retrieve: async () => ({ research, evidence: [] }),
    write: async (_, selected, writer, { leads }) => {
      assert.deepEqual(selected, []);
      assert.deepEqual(leads.map(l => l.url), [url]);
      return { title: note.title, angle: 'Explain the math, then count down from 10 to 1.', check: 'Which season is covered?', facts: [] };
    },
  };
  const result = await refineIdea(note, options);
  assert.equal(result.leads[0].strength, 'weak');
  assert.match(result.details, /count down/);
  assert.match(result.body, /Unverified lead \(weak match\)/);
  assert.ok(result.body.includes(url));
  assert.doesNotMatch(result.body, /\[1\]|stats\/log/);
  assert.deepEqual(result.sources, []);
  assert.deepEqual(result.storySites, []);
  await assert.rejects(refineIdea(note, { ...options, write: async () => pitch }), { code: 502 });
});

test('the public refiner keeps one supported publisher and flags the remaining draft work', async t => {
  jev(t);
  const record = { kind: 'Web', context: true, text: 'A teammate remembers the drill.', url: 'https://one.com/memory' };
  const result = await refineIdea(input, {
    retrieve: async () => ({ evidence: [{ kind: 'News', text: 'Unrelated' }, record], research: { failed: ['Firecrawl'] } }),
    write: async () => ({ ...pitch, facts: [{ claim: record.text, source: 0 }] }),
  });
  assert.deepEqual(result.storySites, ['one.com']);
  assert.match(result.body, /drill\. \[1\]/);
  assert.equal(result.leads.length, 0);
  assert.match(result.warnings.join(' '), /one more publisher.*Firecrawl/);
});

test('an unrated search result stays visible but is never saved as a graded link', async () => {
  const lead = { kind: 'Web', url: 'https://example.com/unknown', title: 'A possible lead', text: 'Reported claim' };
  const result = await refineIdea(input, {
    retrieve: async () => ({ evidence: [], research: { leads: [lead] } }),
    jevAsk: async () => { throw Error('offline'); },
    write: async () => ({ ...pitch, facts: [] }),
  });
  assert.equal(result.leads[0].strength, 'unrated');
  assert.match(result.body, /Jev was unavailable/);
  assert.doesNotMatch(result.body, /example.com|Reported claim/);
  assert.equal(result.sources.length, 0);
});

test('propose accepts antigravity and opencode-go and forwards normalized model', async t => {
  jev(t);
  const seen = [];
  await propose({ ...input, writer: 'antigravity', model: 'gemini-4-neon-xhigh' }, {
    retrieve,
    write: async (_idea, _records, writer, ctx) => { seen.push({ writer, model: ctx.model }); return pitch; },
  });
  await propose({ ...input, writer: 'opencode-go', model: 'glm-5.4' }, {
    retrieve,
    write: async (_idea, _records, writer, ctx) => { seen.push({ writer, model: ctx.model }); return pitch; },
  });
  assert.deepEqual(seen, [
    { writer: 'antigravity', model: 'gemini-4-neon-xhigh' },
    { writer: 'opencode-go', model: 'opencode-go/glm-5.4' },
  ]);
  await assert.rejects(propose({ ...input, writer: 'opencode-go', model: 'anthropic/claude-opus-5-5' }, { retrieve, write: assert.fail }), { code: 400 });
});
