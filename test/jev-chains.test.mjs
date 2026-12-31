import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { draft, store } from './helper.mjs';

const { validateAnswers, noul, choice, score, box } = await import('../lib/jev.mjs');
const { setWarehouseRunner } = await import('../lib/warehouse.mjs');
const { setBrefFetcher } = await import('../lib/bref.mjs');
const { gatherWarehouseAndBrefEvidence } = await import('../lib/disambiguate.mjs');
const { mineVaultStories } = await import('../lib/alchemist.mjs');
const { triageIdea } = await import('../lib/idea-triage.mjs');
const { boxToFocus, scoutMedia } = await import('../lib/media-scout.mjs');
const { LOOK_CRITERIA } = await import('../studio/look-rubric.mjs');
const { checkStudioPost } = await import('../lib/studio-gate.mjs');
const { disambiguateTrends } = await import('../lib/signals.mjs');

afterEach(() => {
  setWarehouseRunner(null);
  setBrefFetcher(null);
});

test('validateAnswers enforces strict fail-closed contracts across all 4 Jev primitives', () => {
  const qs = {
    a: noul('ok?'),
    b: choice('pick', { yes: 'y', no: 'n' }),
    c: score('rate', ['low', 'mid', 'high']),
    d: box('face'),
  };
  const valid = {
    a: { type: 'noul', noul: 0.85 },
    b: { type: 'choice', choice: 'yes', probabilities: { yes: 0.9, no: 0.1 } },
    c: { type: 'score', score: 1.7, probabilities: [0.1, 0.2, 0.7] },
    d: { type: 'box', box: { left: 0.2, right: 0.6, top: 0.1, bottom: 0.5 } },
  };
  assert.equal(validateAnswers(qs, valid), valid);
  assert.throws(() => validateAnswers(qs, { ...valid, a: { type: 'noul', noul: 1.5 } }), /Invalid Jev noul/);
  assert.throws(() => validateAnswers(qs, { ...valid, b: { type: 'choice', choice: 'bogus', probabilities: { yes: 0.9, no: 0.1 } } }), /Invalid Jev choice/);
  assert.throws(() => validateAnswers(qs, { ...valid, c: { type: 'score', score: 9 } }), /Invalid Jev score/);
  assert.throws(() => validateAnswers(qs, { ...valid, d: { type: 'box', box: { left: 0.8, right: 0.2, top: 0.1, bottom: 0.5 } } }), /Invalid Jev box/);
});

test('Chain 1 (Disambiguate + Warehouse + BRef) resolves Pistol Pete vs. T-Mac with paired record & BRef verification', async () => {
  const mockA = {
    found: true, coverageThrough: '2026-11-28', allStars: 5,
    player: { personId: 77459, name: 'Pete Maravich', fromYear: 1970, toYear: 1980, brefUrl: 'https://www.basketball-reference.com/players/m/maravpe01.html' },
    career: { Regular: { games: 658, ppg: 24.2, rpg: 4.2, apg: 5.4, careerHighPts: 68 } },
    regularHighs: [{ pts: 68, reb: 6, ast: 6, fgm: 26, fga: 43, ftm: 16, fta: 19, date: '1977-02-25', team: 'New Orleans Jazz', opponent: 'New York Knicks', awayAbbr: 'NYK', awayScore: 107, homeAbbr: 'NOJ', homeScore: 124, brefUrl: 'https://www.basketball-reference.com/boxscores/197702250NOJ.html' }],
    playoffHighs: [], awards: [], salaries: null,
  };
  const mockB = {
    found: true, coverageThrough: '2026-11-28', allStars: 7,
    player: { personId: 1503, name: 'Tracy McGrady', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
    career: { Regular: { games: 938, ppg: 19.6, rpg: 5.6, apg: 4.4, careerHighPts: 62 } },
    regularHighs: [{ pts: 62, reb: 10, ast: 5, fgm: 20, fga: 37, fg3m: 5, fg3a: 14, ftm: 17, fta: 26, date: '2004-03-10', team: 'Orlando Magic', opponent: 'Washington Wizards', awayAbbr: 'WAS', awayScore: 99, homeAbbr: 'ORL', homeScore: 108, brefUrl: 'https://www.basketball-reference.com/boxscores/200403100ORL.html' }],
    playoffHighs: [], awards: [], salaries: null,
  };
  setWarehouseRunner(async action => {
    if (action === 'status') return { available: true };
    if (action === 'compare_players') return { found: true, a: mockA, b: mockB, headToHead: [] };
    if (action === 'game_boxscore') return {
      found: true,
      game: { date: '1977-02-25', seasonType: 'Regular', awayTeam: 'New York Knicks', awayScore: 107, homeTeam: 'New Orleans Jazz', homeScore: 124, brefUrl: 'https://www.basketball-reference.com/boxscores/197702250NOJ.html' },
      players: [{ name: 'Pete Maravich', teamAbbr: 'NOJ', pts: 68, reb: 6, ast: 6, fgm: 26, fga: 43, ftm: 16, fta: 19 }],
    };
    return { found: false };
  });
  setBrefFetcher(async url => ({
    url, cached: true,
    html: url.includes('200403100ORL')
      ? `<h1>WAS at ORL</h1><table id="line_score"><tbody><tr><th data-stat="team">WAS</th><td data-stat="T">99</td></tr><tr><th data-stat="team">ORL</th><td data-stat="T">108</td></tr></tbody></table><table id="box-ORL-game-basic"><tbody><tr><th data-stat="player">Tracy McGrady</th><td data-stat="pts">62</td><td data-stat="trb">10</td><td data-stat="ast">5</td><td data-stat="fg">20</td><td data-stat="fga">37</td><td data-stat="ft">17</td><td data-stat="fta">26</td></tr></tbody></table>`
      : `<h1>Tracy McGrady</h1><table id="highs-reg-season"><tfoot><tr><td data-stat="pts">62</td><td data-stat="trb">17</td><td data-stat="ast">13</td></tr></tfoot></table>`,
  }));

  const mockJev = async (_state, qs) => ({
    model: 'jev-1.16', cost: 0.001,
    answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => [
      k,
      q.type === 'noul' ? { type: 'noul', noul: 0.92 }
        : { type: 'choice', choice: 'head_to_head', probabilities: Object.fromEntries(Object.keys(q.criteria).map(c => [c, c === 'head_to_head' ? 0.9 : 0.02])) },
    ])),
  });

  const recs = await gatherWarehouseAndBrefEvidence(
    "Pistol Pete vs. T-Mac — Pete Maravich's 68-point night against New York on February 25, 1977, and T-Mac's career high",
    { jevAsk: mockJev },
  );
  assert.ok(recs.some(r => r.kind === 'NBA Warehouse' && /Pete Maravich.*68 PTS.*Tracy McGrady.*62 PTS/.test(r.text)), 'emits paired comparison record');
  assert.ok(recs.some(r => r.kind === 'NBA Warehouse' && /Tracy McGrady \("T-Mac"\) regular-season career high is 62 PTS/.test(r.text)), 'emits T-Mac career high record');
  assert.ok(recs.some(r => r.kind === 'Basketball-Reference' && /62 PTS/.test(r.text)), 'emits BRef verification record');
});

test('Chain 2 (Vault Story Alchemist) runs 2-stage non-circular BRef grounding and keeps offline shape consistent', async () => {
  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'on_this_day') return {
      events: [
        { kind: 'boxscore', year: 2004, date: '2004-03-10', title: 'Tracy McGrady scored 62', detail: '2004-03-10: Tracy McGrady scored 62 PTS vs WAS.', brefUrl: 'https://www.basketball-reference.com/boxscores/200403100ORL.html' },
        { kind: 'birthday', year: 1966, title: 'Tim Hardaway born (5× All-Star)', detail: 'NBA All-Star Tim Hardaway was born on this day in 1966.', source: 'https://www.basketball-reference.com/players/h/hardati01.html' },
      ],
    };
    if (action === 'records' && params.kind === 'upsets') return { rows: [{ date: '2016-03-06', season: '2015-16', winner: 'Los Angeles Lakers', loser: 'Golden State Warriors', score: '112-95', underdogDecimal: 11.5, brefUrl: '' }] };
    return { rows: [], events: [] };
  });
  setBrefFetcher(async url => ({
    url, cached: true,
    html: `<h1>WAS at ORL</h1><table id="box-ORL-game-basic"><tbody><tr><th data-stat="player">Tracy McGrady</th><td data-stat="pts">62</td><td data-stat="trb">10</td><td data-stat="ast">5</td></tr></tbody></table>`,
  }));

  let calls = 0;
  const mockJev = async (_state, qs) => {
    calls++;
    return {
      model: 'jev-1.16', cost: 0.002,
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
        if (q.type === 'noul') return [k, { type: 'noul', noul: 0.88 }];
        if (q.type === 'score') return [k, { type: 'score', score: 2.7, probabilities: [0.02, 0.08, 0.2, 0.7] }];
        if (k.startsWith('grd_')) {
          // Verify grounding receives independent BRef excerpt or raw structured fields (never identical circular copy)
          const rec = String(q.instructions.record || '');
          const isIndependent = rec.includes('Basketball-Reference box score excerpt') || rec.includes('NBA Warehouse structured fields');
          const pick = isIndependent ? 'supports' : 'unrelated';
          return [k, { type: 'choice', choice: pick, probabilities: Object.fromEntries(Object.keys(q.criteria).map(c => [c, c === pick ? 0.94 : 0.02])) }];
        }
        const first = Object.keys(q.criteria)[0];
        const pick = Object.hasOwn(q.criteria, 'White Pages') ? 'White Pages' : first;
        return [k, { type: 'choice', choice: pick, probabilities: Object.fromEntries(Object.keys(q.criteria).map(c => [c, c === pick ? 0.94 : 0.01])) }];
      })),
    };
  };

  const res = await mineVaultStories({ day: '03-10', limit: 3, jevAsk: mockJev });
  assert.equal(calls, 2, 'executes both Jev stages');
  assert.equal(res.pitches.length, 3);
  assert.equal(res.pitches[0].grounded, 'verified');
  assert.ok(res.pitches.every(p => !p.title.startsWith('undefined:')), 'birthday event has valid year headline');

  // Offline fallback returns same title/body contract expected by vault.js
  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const off = await mineVaultStories({ day: '03-10', limit: 2 });
    assert.equal(off.jevChecked, false);
    assert.ok(off.pitches.every(p => typeof p.title === 'string' && typeof p.body === 'string'));
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
  }
});

test('Chain 2 (Alchemist) reserves candidate slots for new story archetypes when legacy pools are full', async () => {
  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'on_this_day') return { events: Array.from({ length: 4 }, (_, i) => ({ date: `200${i}-03-11`, title: `OTD ${i}`, detail: `Event ${i}` })) };
    if (action === 'records' && params.kind === 'top_scoring') return { rows: Array.from({ length: 4 }, (_, i) => ({ date: `201${i}-01-01`, seasonType: 'Regular', player: `Scorer ${i}`, pts: 60 + i, reb: 5, ast: 5, matchup: 'A vs B' })) };
    if (action === 'records' && params.kind === 'upsets') return { rows: Array.from({ length: 4 }, (_, i) => ({ date: `202${i}-02-01`, season: '2023-24', winner: `Dog ${i}`, loser: 'Fav', score: '110-100', underdogDecimal: 9 + i })) };
    if (action === 'records' && params.kind === 'mvp_races') return { rows: Array.from({ length: 3 }, (_, i) => ({ season: `199${i}`, winner: `Win ${i}`, winnerPts: 900, runnerUp: `Run ${i}`, runnerUpPts: 890, margin: '10' })) };
    if (action === 'records' && params.kind === 'salaries') return { rows: Array.from({ length: 2 }, (_, i) => ({ season: `202${i}-25`, player: `Star ${i}`, team: 'LAL', salary: 50e6 })) };
    if (action === 'story_archetypes' && params.archetype === 'draft_steals') return { rows: [{ draftYear: 2014, pick: 41, player: 'Nikola Jokic', team: 'DEN', careerPpg: 21.6, careerGames: 700, allStars: 7, mvps: 3 }] };
    if (action === 'story_archetypes' && params.archetype === 'playoff_risers') return { rows: [{ player: 'Jamal Murray', regPpg: 17.5, poPpg: 24.2, diff: 6.7, poGames: 65 }] };
    if (action === 'story_archetypes' && params.archetype === 'triple_double_monsters') return { rows: [{ date: '2022-12-27', seasonType: 'Regular', player: 'Luka Doncic', team: 'DAL', opponent: 'NYK', pts: 60, reb: 21, ast: 10 }] };
    if (action === 'story_archetypes' && params.archetype === 'five_by_five') return { rows: [{ date: '1990-03-03', player: 'Hakeem Olajuwon', team: 'HOU', opponent: 'GSW', pts: 29, reb: 18, ast: 9, stl: 5, blk: 11 }] };
    return { rows: [] };
  });
  let seen = [];
  const mockJev = async (_state, qs) => {
    const entries = Object.entries(qs);
    if (entries.some(([k]) => k.startsWith('cult_'))) {
      seen = entries.filter(([k]) => k.startsWith('cult_')).map(([, q]) => String(q.instructions.card || ''));
    }
    return {
      cost: 0.001, model: 'jev-1.16',
      answers: Object.fromEntries(entries.map(([k, q]) => {
        if (q.type === 'noul') return [k, { type: 'noul', noul: 0.85 }];
        if (q.type === 'score') return [k, { type: 'score', score: 2.5, probabilities: [0.05, 0.1, 0.25, 0.6] }];
        const first = Object.keys(q.criteria)[0];
        return [k, { type: 'choice', choice: first, probabilities: Object.fromEntries(Object.keys(q.criteria).map(c => [c, c === first ? 0.9 : 0.02])) }];
      })),
    };
  };
  await mineVaultStories({ day: '03-11', limit: 6, useBref: false, jevAsk: mockJev });
  assert.equal(seen.length, 16, 'sends full 16-card slate to Jev');
  for (const cat of ['Draft Steal:', 'Playoff Riser:', 'Triple-Double Monster:', '5×5 Club:']) {
    assert.ok(seen.some(s => s.startsWith(cat)), `expected ${cat} to be included despite full legacy pools`);
  }
});

test('Chain 3 (Idea Triage) flags debunked claims against Warehouse records', async () => {
  setWarehouseRunner(async action => {
    if (action === 'status') return { available: true };
    if (action === 'player_dossier') return {
      found: true, coverageThrough: '2026-11-28', allStars: 7,
      player: { name: 'Tracy McGrady', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
      career: { Regular: { games: 938, ppg: 19.6, careerHighPts: 62 } },
      regularHighs: [{ pts: 62, reb: 10, ast: 5, fgm: 20, fga: 37, ftm: 17, fta: 26, date: '2004-03-10', team: 'Orlando Magic', opponent: 'Washington Wizards', awayAbbr: 'WAS', awayScore: 99, homeAbbr: 'ORL', homeScore: 108, brefUrl: '' }],
      playoffHighs: [], awards: [], salaries: null,
    };
    return { found: false };
  });
  const mockJev = async (_state, qs) => ({
    model: 'jev-1.16', cost: 0.001,
    answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
      if (k === 'hasStat') return [k, { type: 'noul', noul: 0.95 }];
      if (k === 'premise') return [k, { type: 'choice', choice: 'debunked', probabilities: { confirmed: 0.01, debunked: 0.96, nuanced: 0.02, unverifiable: 0.01 } }];
      if (q.type === 'score') return [k, { type: 'score', score: 2.0, probabilities: [0.1, 0.2, 0.4, 0.3] }];
      if (q.type === 'noul') return [k, { type: 'noul', noul: k === 'dna_safetyVeto' ? 0.02 : 0.75 }];
      const first = Object.keys(q.criteria)[0];
      return [k, { type: 'choice', choice: first, probabilities: Object.fromEntries(Object.keys(q.criteria).map(c => [c, c === first ? 0.9 : 0.01])) }];
    })),
  });

  const out = await triageIdea({ title: 'T-Mac once scored 75 points against the Knicks', body: '' }, { jevAsk: mockJev });
  assert.equal(out.statCheck.verdict, 'debunked');
  assert.match(out.recommendation, /Stop: official NBA records contradict/);
  assert.ok(out.expectedLift > 1, 'computes Viral DNA lift');
  assert.ok(out.controversy?.kind, 'classifies controversy');
  assert.ok(out.dailySlot, 'assigns daily slot');
  assert.ok(out.mediaReadiness?.level, 'hydrates media readiness');
});

test('Chain 3 (Idea Triage) resolves team + date + betting odds and explicit BRef URLs instead of unverifiable', async () => {
  let seenBoxParams = null;
  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'game_boxscore') {
      seenBoxParams = params;
      return {
        found: true,
        game: {
          gameId: '0021500931', date: '2016-03-06', season: '2015-16', seasonType: 'Regular',
          awayTeam: 'Golden State Warriors', awayAbbr: 'GSW', homeTeam: 'Los Angeles Lakers', homeAbbr: 'LAL',
          awayScore: 95, homeScore: 112, brefUrl: 'https://www.basketball-reference.com/boxscores/201603060LAL.html',
          betting: { homeDecimal: 22.73, awayDecimal: 1.02, winnerDecimalOdds: 22.73 },
        },
        players: [
          { name: 'Jordan Clarkson', side: 'home', teamAbbr: 'LAL', pts: 25, reb: 4, ast: 0, fgm: 10, fga: 21, ftm: 1, fta: 1 },
          { name: 'Stephen Curry', side: 'away', teamAbbr: 'GSW', pts: 18, reb: 6, ast: 4, fgm: 6, fga: 20, ftm: 5, fta: 5 },
        ],
      };
    }
    return { found: false };
  });
  setBrefFetcher(async url => ({
    url, cached: true,
    html: `<h1>GSW at LAL</h1><table id="line_score"><tbody><tr><th data-stat="team">GSW</th><td data-stat="T">95</td></tr><tr><th data-stat="team">LAL</th><td data-stat="T">112</td></tr></tbody></table><table id="box-LAL-game-basic"><tbody><tr><th data-stat="player">Jordan Clarkson</th><td data-stat="pts">25</td><td data-stat="trb">4</td><td data-stat="ast">0</td></tr></tbody></table>`,
  }));

  let premiseEvidence = [];
  const mockJev = async (_state, qs) => {
    if (qs.premise) premiseEvidence = qs.premise.instructions.evidence || [];
    return {
      model: 'jev-1.16', cost: 0.001,
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
        if (k === 'hasStat') return [k, { type: 'noul', noul: 0.96 }];
        if (k === 'premise') return [k, { type: 'choice', choice: 'confirmed', probabilities: { confirmed: 0.97, debunked: 0.01, nuanced: 0.01, unverifiable: 0.01 } }];
        if (q.type === 'score') return [k, { type: 'score', score: 2.2, probabilities: [0.05, 0.1, 0.35, 0.5] }];
        if (q.type === 'noul') return [k, { type: 'noul', noul: k === 'dna_safetyVeto' ? 0.02 : 0.8 }];
        const keys = Object.keys(q.criteria);
        const pick = Object.hasOwn(q.criteria, 'White Pages') ? 'White Pages' : Object.hasOwn(q.criteria, 'history') ? 'history' : keys[0];
        return [k, { type: 'choice', choice: pick, probabilities: Object.fromEntries(keys.map(c => [c, c === pick ? 0.85 : 0.15 / Math.max(1, keys.length - 1)])) }];
      })),
    };
  };

  const input = {
    title: 'Los Angeles Lakers stun Golden State Warriors as 22.73x underdogs',
    body: '2016-03-06 (2015-16): Los Angeles Lakers beat Golden State Warriors 112-95 at 22.73x decimal odds.\nhttps://www.basketball-reference.com/boxscores/201603060LAL.html',
  };
  const out = await triageIdea(input, { jevAsk: mockJev });

  assert.equal(seenBoxParams.date, '2016-03-06');
  assert.equal(seenBoxParams.team, 'LAL');
  assert.equal(seenBoxParams.teamId, 1610612747);
  assert.equal(seenBoxParams.opponent, 'GSW');
  assert.equal(seenBoxParams.opponentTeamId, 1610612744);
  assert.equal(out.statCheck.verdict, 'confirmed');
  assert.ok(premiseEvidence.some(e => e.includes('22.73x decimal odds') && e.includes('112')), 'includes Warehouse betting odds & final score');
  assert.equal(out.statCheck.authority, 'NBA Warehouse');
  assert.ok(!premiseEvidence.some(e => e.includes('Basketball-Reference')));
  const fallback = await triageIdea(input, { jevAsk: async (state, qs) => {
    const result = await mockJev(state, qs);
    if (qs.premise?.instructions.evidence.some(x => x.startsWith('[NBA Warehouse]'))) {
      result.answers.premise = { type: 'choice', choice: 'unverifiable',
        probabilities: { confirmed: 0, debunked: 0, nuanced: 0, unverifiable: 1 } };
    }
    return result;
  } });
  assert.equal(fallback.statCheck.authority, 'Basketball-Reference');
  assert.ok(premiseEvidence.some(e => e.includes('Basketball-Reference official box score')));
  assert.equal(out.pillar.choice, 'history');
  assert.equal(out.series.choice, 'White Pages');
});

test('Chain 1 selects era-specific team filters separately per date when comparing two eras of one franchise', async () => {
  const seenCalls = [];
  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'game_boxscore') {
      seenCalls.push(params);
      return {
        found: true,
        game: {
          gameId: `g-${params.date}`, date: params.date, season: params.date.startsWith('1960-03') ? '1959-60' : '1960-61',
          seasonType: 'Regular', awayTeam: params.team === 'MNL' ? 'Minneapolis Lakers' : 'Los Angeles Lakers',
          awayAbbr: params.team, homeTeam: 'St. Louis Hawks', homeAbbr: 'STL', awayScore: 101, homeScore: 99,
        },
        players: [],
      };
    }
    return { found: false };
  });

  const recs = await gatherWarehouseAndBrefEvidence('Lakers 1960-03-15 versus Lakers 1960-11-01', { maxLiveBref: 0 });
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].date, '1960-03-15');
  assert.equal(seenCalls[0].team, 'MNL');
  assert.equal(seenCalls[0].teamId, 1610612747);
  assert.equal(seenCalls[0].opponent, undefined);
  assert.equal(seenCalls[1].date, '1960-11-01');
  assert.equal(seenCalls[1].team, 'LAL');
  assert.equal(seenCalls[1].teamId, 1610612747);
  assert.equal(seenCalls[1].opponent, undefined);
  assert.ok(recs.some(r => r.text.includes('Minneapolis Lakers')));
  assert.ok(recs.some(r => r.text.includes('Los Angeles Lakers')));

  // Single mention spanning a relocation ("Lakers 1960-03-16 and 1960-11-02") re-resolves era per date
  seenCalls.length = 0;
  await gatherWarehouseAndBrefEvidence('Lakers 1960-03-16 and 1960-11-02', { maxLiveBref: 0 });
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].date, '1960-03-16');
  assert.equal(seenCalls[0].team, 'MNL');
  assert.equal(seenCalls[1].date, '1960-11-02');
  assert.equal(seenCalls[1].team, 'LAL');
  assert.equal(seenCalls[1].teamId, 1610612747);
  assert.equal(seenCalls[1].opponent, undefined);

  // Multi-date matchup query retains undated matchup team alongside exact-date match
  seenCalls.length = 0;
  await gatherWarehouseAndBrefEvidence('Lakers vs Celtics on 2022-06-16 and 2010-06-17', { maxLiveBref: 0 });
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].date, '2022-06-16');
  assert.equal(seenCalls[0].team, 'LAL');
  assert.equal(seenCalls[0].opponent, 'BOS');
  assert.equal(seenCalls[1].date, '2010-06-17');
  assert.equal(seenCalls[1].team, 'LAL');
  assert.equal(seenCalls[1].opponent, 'BOS');

  // Repeated franchise on multiple dates within the same era preserves every date binding
  seenCalls.length = 0;
  await gatherWarehouseAndBrefEvidence('Lakers 2008-06-17 vs Celtics 2008-06-17 and Lakers 2009-06-14 vs Magic 2009-06-14', { maxLiveBref: 0 });
  assert.equal(seenCalls.length, 2);
  assert.equal(seenCalls[0].date, '2008-06-17');
  assert.equal(seenCalls[0].team, 'LAL');
  assert.equal(seenCalls[0].opponent, 'BOS');
  assert.equal(seenCalls[1].date, '2009-06-14');
  assert.equal(seenCalls[1].team, 'LAL');
  assert.equal(seenCalls[1].opponent, 'ORL');
});

test('Chain 1 excludes resolved player names from team filters (Magic Johnson) and parses nested kryptonite collisions', async () => {
  const { extractPlayerMentions, extractTeamMentions } = await import('../lib/warehouse.mjs');
  assert.deepEqual(extractTeamMentions('Magic Johnson Lakers 1991-06-02'), ['Lakers']);
  assert.deepEqual(extractTeamMentions('Magic Johnson beat the Orlando Magic'), ['Magic']);
  assert.deepEqual(extractTeamMentions('LA Clippers 2015-05-02'), ['Los Angeles Clippers']);
  assert.deepEqual(extractTeamMentions('Seattle SuperSonics 1996-06-16'), ['Seattle SuperSonics']);
  assert.deepEqual(extractTeamMentions('New Orleans Hornets vs Charlotte Bobcats 2008-03-08'), ['New Orleans Hornets', 'Charlotte Bobcats']);
  assert.deepEqual(extractTeamMentions('New Orleans/Oklahoma City Hornets 2006-03-06'), ['Oklahoma City Hornets']);
  assert.deepEqual(extractTeamMentions('Charlotte Hornets 1995-03-11'), ['Charlotte Hornets']);
  assert.deepEqual(extractTeamMentions('Syracuse Nationals vs Fort Wayne Pistons 1955-04-10'), ['Syracuse Nationals', 'Fort Wayne Pistons']);
  assert.deepEqual(extractPlayerMentions('LA Clippers 2015-05-02').resolved, []);
  assert.deepEqual(extractPlayerMentions('Seattle SuperSonics 1996-06-16').resolved, []);
  assert.deepEqual(extractPlayerMentions('Syracuse Nationals vs Fort Wayne Pistons 1955-04-10').resolved, []);
  assert.deepEqual(extractPlayerMentions('New Orleans Hornets vs Charlotte Bobcats 2008-03-08').resolved, []);

  let seenBoxParams = null;
  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'player_dossier') {
      return {
        found: true, coverageThrough: '2026-11-28', allStars: 12,
        player: { personId: 77142, name: 'Magic Johnson', fromYear: 1979, toYear: 1996, brefUrl: 'https://www.basketball-reference.com/players/j/johnsma02.html' },
        career: { Regular: { games: 906, ppg: 19.5, careerHighPts: 46 } },
        regularHighs: [{ pts: 46, reb: 10, ast: 12, date: '1986-12-23', team: 'Los Angeles Lakers', opponent: 'Sacramento Kings', brefUrl: '' }],
        playoffHighs: [], awards: [], salaries: null,
      };
    }
    if (action === 'player_collisions') {
      return {
        collisions: [{
          query: 'Magic Johnson',
          player: 'Magic Johnson',
          personId: 77142,
          brefUrl: 'https://www.basketball-reference.com/players/j/johnsma02.html',
          kryptonite: {
            seasonId: '2024-25', defender: 'Dennis Johnson', games: 6,
            possessions: 74.2, fgm: 12, fga: 34, fgPct: 0.353, tov: 7,
          },
        }],
      };
    }
    if (action === 'game_boxscore') {
      seenBoxParams = params;
      return {
        found: true,
        game: {
          gameId: '0049000071', date: '1991-06-02', season: '1990-91', seasonType: 'Playoffs',
          awayTeam: 'Los Angeles Lakers', awayAbbr: 'LAL', homeTeam: 'Chicago Bulls', homeAbbr: 'CHI',
          awayScore: 93, homeScore: 91, brefUrl: 'https://www.basketball-reference.com/boxscores/199106020CHI.html',
        },
        players: [{ name: 'Magic Johnson', side: 'away', teamAbbr: 'LAL', pts: 19, reb: 10, ast: 11, fgm: 4, fga: 5, ftm: 11, fta: 11 }],
      };
    }
    return { found: false };
  });

  const recs = await gatherWarehouseAndBrefEvidence('Magic Johnson Lakers 1991-06-02 matchup', { includeCollisions: true, maxLiveBref: 0 });
  assert.equal(seenBoxParams.date, '1991-06-02');
  assert.equal(seenBoxParams.team, 'LAL');
  assert.equal(seenBoxParams.opponent, undefined);
  assert.ok(recs.some(r => r.text.includes('Los Angeles Lakers 93 at Chicago Bulls 91')), 'finds actual 1991-06-02 Lakers-Bulls game');
  assert.ok(recs.some(r => r.text.includes('2024-25') && r.text.includes('Dennis Johnson held Magic Johnson to 12-34 (35.3% FG) with 7 TOV')), 'emits nested kryptonite matchup record with season scope');
});

test('Chain 3 (Idea Triage) excludes the checked idea itself from overlap detection', async () => {
  setWarehouseRunner(async () => ({ available: false }));
  const self = await store.addIdea({ title: 'Bucks fire GM Jon Horst in wake of suspension', body: 'Fired Tuesday after suspension.' });
  const other = await store.addIdea({ title: 'Celtics retire banner in Boston', body: 'Unrelated story.' });
  const seenCandidates = [];
  const mockJev = async (state, qs) => {
    for (const ex of state.existing || []) seenCandidates.push(ex);
    return {
      model: 'jev-1.16', cost: 0.001,
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
        if (k === 'hasStat') return [k, { type: 'noul', noul: 0.05 }];
        if (k === 'pillarFit') return [k, { type: 'noul', noul: 0.92 }];
        if (k === 'dna_safetyVeto') return [k, { type: 'noul', noul: 0.02 }];
        if (q.type === 'score') return [k, { type: 'score', score: 1.5, probabilities: [0.3, 0.2, 0.2, 0.3] }];
        if (k.startsWith('dup_')) {
          const idx = Number(k.slice(4));
          const same = String(state.existing?.[idx] || '').includes('Jon Horst');
          return [k, { type: 'noul', noul: same ? 1.0 : 0.05 }];
        }
        if (q.type === 'noul') return [k, { type: 'noul', noul: 0.72 }];
        const first = Object.keys(q.criteria)[0];
        return [k, { type: 'choice', choice: first, probabilities: Object.fromEntries(Object.keys(q.criteria).map(c => [c, c === first ? 0.9 : 0.01])) }];
      })),
    };
  };

  const onSelf = await triageIdea({ id: self.id, title: self.title, body: self.body }, { jevAsk: mockJev });
  assert.equal(onSelf.duplicates.length, 0, 'existing idea should not flag itself as a duplicate');
  assert.ok(seenCandidates.every(c => !c.includes('Jon Horst')), 'self idea omitted from Jev overlap candidates');
  assert.ok(seenCandidates.some(c => c.includes(other.title)), 'other open ideas still checked');

  // Without id (creating a brand-new idea with the same pitch), the saved idea IS still flagged.
  for (let i = 0; i < 20; i++) await store.addIdea({ title: 'Unrelated archive story ' + i });
  seenCandidates.length = 0;
  const onNew = await triageIdea({ title: self.title, body: self.body }, { jevAsk: mockJev });
  assert.equal(seenCandidates.length, 16);
  assert.match(seenCandidates[0], /Jon Horst/);
  assert.equal(onNew.duplicates.length, 1);
  assert.equal(onNew.duplicates[0].id, self.id);
  assert.equal(onNew.duplicates[0].level, 'duplicate');
});

test('Chain 5 (Media Scout + Jev box() Auto-Focus) converts bounding boxes to CSS focus and filters watermarks', async () => {
  setWarehouseRunner(async () => ({ available: false }));
  assert.equal(boxToFocus({ left: 0.2, right: 0.6, top: 0.1, bottom: 0.5 }), '40% 24%');
  const mockJev = async (_state, qs) => ({
    model: 'jev-1.16', cost: 0.002,
    answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
      if (q.type === 'box') return [k, { type: 'box', box: { left: 0.3, right: 0.7, top: 0.1, bottom: 0.4 } }];
      if (k === 'wm_0') return [k, { type: 'noul', noul: 0.05 }];
      if (k === 'wm_1') return [k, { type: 'noul', noul: 0.92 }];
      return [k, { type: 'noul', noul: 0.88 }];
    })),
  });
  const res = await scoutMedia({
    kind: 'photo',
    query: 'Tracy McGrady Magic dunk',
    items: [
      { id: 'p1', name: 'Tracy McGrady Magic 2003', from: 'Wikimedia', image: 'https://example.com/1.jpg' },
      { id: 'p2', name: 'Getty watermarked preview', from: 'Web', image: 'https://example.com/2.jpg' },
    ],
    jevAsk: mockJev,
    downloadFn: async () => ({ data: Buffer.from([1, 2, 3]) }),
    imageNorm: async () => Buffer.from([1, 2, 3]),
  });
  assert.equal(res.picks.length, 1);
  assert.equal(res.picks[0].id, 'p1');
  assert.equal(res.picks[0].focus, '50% 21%');
});

test('Chain 6 (Studio Gate) maps 0-based exported slides without overwriting Slide 1', async () => {
  const post = await draft({ title: 'Two-slide gate check' });
  let seenVisualKeys = [];
  const mockJev = async (state, qs) => {
    if (state.slide_1) seenVisualKeys = Object.keys(state).filter(k => k.startsWith('slide_'));
    return {
      model: 'jev-1.16', cost: 0.001,
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => [
        k,
        q.type === 'score' ? { type: 'score', score: 2.5, probabilities: [0.05, 0.1, 0.25, 0.6] }
          : { type: 'noul', noul: k.startsWith('alt_') ? 0.1 : 0.9 },
      ])),
    };
  };
  const res = await checkStudioPost(post.id, { jevAsk: mockJev, renderImage: async () => Buffer.from([1, 2, 3]) });
  assert.deepEqual(seenVisualKeys, ['slide_1', 'slide_2']);
  assert.deepEqual(res.slides.map(s => s.slide), [1, 2]);
  assert.equal(res.ready, true);
});

test('the Studio check runs the art review on a post with a look and is not ready when it fails', async () => {
  const post = await draft({ title: 'Look check', look: 'card', ink: 'teal', slides: [{ type: 'cover', headline: 'One', photo: 'photos/fixture.png' }, { type: 'finale', headline: 'Two' }] }), sizes = [];
  const run = bad => checkStudioPost(post.id, { renderImage: async (f, o) => { sizes.push(o?.width || 540); return Buffer.from([1]); }, jevAsk: async (state, qs) => ({ model: 'jev', cost: .001,
    answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => [k, q.type === 'score' ? { type: 'score', score: 2.5, probabilities: [0, 0, .5, .5] } : { type: 'noul', noul: k === 'pictures_colour' ? bad : LOOK_CRITERIA.find(c => c.id === k)?.bad || k.startsWith('alt_') ? .05 : .95 }])) }) });
  const good = await run(.05); assert.equal(good.art.grade, 'yes'); assert.equal(good.ready, true); assert.deepEqual(sizes, [540, 540, 384]);
  const tinted = await run(.9); assert.equal(tinted.ready, false); assert.deepEqual(tinted.art.failedMust, ['pictures_colour']); assert.ok(tinted.notes.some(n => /^Art: .*full color/.test(n)));
});

test('Chain 7 (Google Trends NBA disambiguation) rescues ambiguous Heat story via Jev while rejecting weather', async () => {
  // No unambiguous team names (like "Celtics") so deterministic regex drops both and Jev must rescue the NBA one
  const xml = `<rss><channel>
    <item><title>Heat</title><ht:approx_traffic>50K+</ht:approx_traffic><ht:news_item><ht:news_item_title>Heat rally in fourth quarter behind Bam Adebayo double-double</ht:news_item_title><ht:news_item_url>https://example.com/heat-game</ht:news_item_url></ht:news_item></item>
    <item><title>Heat wave</title><ht:approx_traffic>100K+</ht:approx_traffic><ht:news_item><ht:news_item_title>Record summer heat wave hits desert forecast</ht:news_item_title><ht:news_item_url>https://example.com/weather</ht:news_item_url></ht:news_item></item>
  </channel></rss>`;
  const asked = [];
  const mockJev = async (_state, qs) => {
    for (const q of Object.values(qs)) asked.push(q.instructions.term);
    return {
      model: 'jev-1.16', cost: 0.001,
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => [
        k, { type: 'noul', noul: /Bam Adebayo/i.test(JSON.stringify(q.instructions)) ? 0.96 : 0.04 },
      ])),
    };
  };
  const out = await disambiguateTrends(xml, 'US', [], { jevAsk: mockJev });
  assert.ok(asked.includes('Heat'), 'ambiguous Heat item actually reached Jev');
  assert.equal(out.length, 1);
  assert.equal(out[0].term, 'Heat');
});

test('an absent game gets a dated Basketball-Reference lookup without a pasted URL', async () => {
  setWarehouseRunner(async action => action === 'status' ? { available: true } : { found: false });
  setBrefFetcher(async url => ({
    url, cached: true, html: url.endsWith('202612200LAL.html')
      ? '<table id="line_score"><tbody><tr><th data-stat="team">GSW</th><td data-stat="T">95</td></tr><tr><th data-stat="team">LAL</th><td data-stat="T">112</td></tr></tbody></table>'
      : '<h1>No game</h1>',
  }));
  const rows = await gatherWarehouseAndBrefEvidence('Los Angeles Lakers vs Golden State Warriors 2026-12-20');
  const stats = rows.filter(r => r.kind !== 'Franchise Lineage');
  assert.equal(stats.length, 1);
  assert.equal(stats[0].kind, 'Basketball-Reference');
  assert.match(stats[0].text, /GSW 95 at LAL 112/);
});

test('Studio rechecks stay on the reviewed draft and cannot overwrite a newer edit', async () => {
  const post = await draft({production:{revisions:[]}});
  let change = false;
  const options = {renderImage:async () => Buffer.from([1]),jevAsk:async (state,qs) => {
    if (change && state.slide_1) await store.editPost(post.id,p => { p.caption = 'New words'; });
    return {cost:0, answers:Object.fromEntries(Object.entries(qs).map(([k,q]) => [k,
      q.type === 'score' ? {type:'score',score:2.5,probabilities:[.05,.1,.25,.6]} : {type:'noul',noul:.9}]))};
  }};
  const result = await checkStudioPost(post.id,options);
  assert.equal(result.saved,true);
  assert.equal(result.ready,false,'missing factual review');
  const saved = (await store.readPost(post.id)).production.studioReview;
  assert.ok(saved.inputs);
  change = true;
  await assert.rejects(checkStudioPost(post.id,options),/changed during review/);
  const current = await store.readPost(post.id);
  assert.equal(current.caption,'New words');
  assert.deepEqual(current.production.studioReview,saved);
});
