import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { writeFileSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { db, draft, root, store } from './helper.mjs';

const { setWarehouseRunner } = await import('../lib/warehouse.mjs');
const { setBrefFetcher } = await import('../lib/bref.mjs');
const {
  analyzeScoreDist, bradleyTerryRanks, classifyControversy, clusterNewsItems,
  dailySlotFor, expectedF1Cutoff, mediaReadinessFor, scoreViralDna,
  selectDailyMix, selectDiverseSlate, seriesExposureBonus,
} = await import('../lib/idea-scoring.mjs');
const { cachedGeneratedIdeas, generateIdeas, harvestCandidates, parseAssetClue, settleIdeas } = await import('../lib/idea-engine.mjs');

afterEach(() => {
  setWarehouseRunner(null);
  setBrefFetcher(null);
});

test('Viral DNA continuous log-lift enforces safety veto, dry-homework guard, and expected lift ordering', () => {
  const unsafe = scoreViralDna({ reaction: 0.9, share: 0.8, safetyVeto: 0.65 });
  assert.equal(unsafe.pass, false);
  assert.equal(unsafe.reason, 'safety_veto');

  const dry = scoreViralDna({ reaction: 0.12, share: 0.18, insider: 0.9, safetyVeto: 0.01 });
  assert.equal(dry.pass, false);
  assert.equal(dry.reason, 'dry_homework');

  const strong = scoreViralDna({
    reaction: 0.92, share: 0.84, culture: 0.88, fanFeeling: 0.82,
    wit: 0.95, coverAnchor: 0.90, insider: 0.91, lasting: 0.85, safetyVeto: 0.0,
  });
  const mild = scoreViralDna({
    reaction: 0.45, share: 0.40, culture: 0.50, fanFeeling: 0.40,
    wit: 0.30, coverAnchor: 0.50, insider: 0.30, lasting: 0.40, safetyVeto: 0.0,
  });
  assert.equal(strong.pass, true);
  assert.equal(mild.pass, true);
  assert.ok(strong.expectedMultiplier > mild.expectedMultiplier * 2, 'strong Viral DNA beats mild candidate cleanly');
});

test('Controversy classifier separates bipolar fan debates, consensus trivia, and objective fact disputes', () => {
  const bipolar = classifyControversy({
    stanceProbs: [0.45, 0.05, 0.05, 0.45],
    sideAProb: 0.51,
    settledByRecord: 0.08,
  });
  assert.equal(bipolar.kind, 'PARTY_LINE_BIPOLAR');
  assert.ok(bipolar.bimodality > 0.8);

  const factCheck = classifyControversy({
    stanceProbs: [0.1, 0.4, 0.4, 0.1],
    sideAProb: 0.49,
    settledByRecord: 0.92,
  });
  assert.equal(factCheck.kind, 'FACT_CHECK_NEEDED');

  const consensus = classifyControversy({
    stanceProbs: [0.0, 0.02, 0.08, 0.90],
    sideAProb: 0.95,
    settledByRecord: 0.10,
  });
  assert.equal(consensus.kind, 'CONSENSUS');
  assert.ok(analyzeScoreDist([0.5, 0, 0, 0.5]).bimodality === 1);
});

test('Expected-F1 dynamic truncation and Bradley-Terry tournament produce calibrated cutoffs and orderings', () => {
  assert.equal(expectedF1Cutoff([0.95, 0.90, 0.85, 0.10, 0.05]), 3);
  const bt = bradleyTerryRanks(['a', 'b', 'c'], [
    { a: 'a', b: 'b', pA: 0.82 },
    { a: 'a', b: 'c', pA: 0.91 },
    { a: 'b', b: 'c', pA: 0.78 },
  ]);
  assert.ok(bt.a > bt.b && bt.b > bt.c);
});

test('Sliding-Window DPP + series rest balances diversity and fills all 4 daily mix slots', () => {
  const posts = [
    { date: '2026-12-22', format: 'The 411', status: 'posted' },
    { date: '2026-12-21', format: 'Wrong Number', status: 'posted' },
  ];
  const bonus = seriesExposureBonus(posts);
  assert.ok(bonus['The Operator'] > bonus['The 411'], 'rested series gets higher exposure bonus');

  const candidates = [
    { id: '1', pillar: 'meme', series: 'Wrong Number', dailySlot: 'meme', players: ['LeBron James'], utility: 0.90 },
    { id: '2', pillar: 'meme', series: 'Wrong Number', dailySlot: 'meme', players: ['LeBron James'], utility: 0.88 },
    { id: '3', pillar: 'news', series: 'The 411', dailySlot: 'news', players: ['Giannis Antetokounmpo'], utility: 0.82 },
    { id: '4', pillar: 'talk', series: 'Party Line', dailySlot: 'third_post', players: ['Allen Iverson'], utility: 0.86 },
    { id: '5', pillar: 'story', series: 'The Operator', dailySlot: 'culture_feature', players: ['David Blatt'], utility: 0.84 },
  ];
  const slate = selectDiverseSlate(candidates, {
    limit: 4,
    recentHistory: [{ pillar: 'meme', series: 'Wrong Number', players: ['LeBron James'] }],
    seriesBonus: bonus,
  });
  // Candidate 1 and 2 are duplicate LeBron Wrong Number; DPP should bring distinct pillars/players to the top 4
  const ids = slate.map(x => x.id);
  assert.ok(ids.includes('3') && ids.includes('4') && ids.includes('5'));

  const mix = selectDailyMix(candidates, { seriesBonus: bonus });
  assert.equal(mix.meme.id, '1');
  assert.equal(mix.news.id, '3');
  assert.equal(mix.third_post.id, '4');
  assert.equal(mix.culture_feature.id, '5');
  assert.equal(dailySlotFor('The Operator', 'story'), 'culture_feature');
});

test('News clustering groups multi-outlet stories and Media Readiness matches local assets & YouTube clips', () => {
  const now = new Date().toISOString();
  const clusters = clusterNewsItems([
    { source: 'ESPN', title: 'Bucks fire GM Jon Horst amid roster turmoil', topic: 'staff', published: now, url: 'https://espn.com/1' },
    { source: 'The Athletic', title: 'Milwaukee Bucks fire GM Jon Horst after tumultuous stretch', topic: 'staff', published: now, url: 'https://athletic.com/1' },
    { source: 'Hoops Rumors', title: 'Bucks fire GM Jon Horst amid turmoil', topic: 'staff', published: now, url: 'https://hoopsrumors.com/1' },
    { source: 'CBS Sports', title: 'Spurs rookie Stephon Castle locks up Cade Cunningham', topic: 'analysis', published: now, url: 'https://cbs.com/1' },
    { source: 'Heavy', title: 'Lakers Get Major Injury News Ahead of Nuggets Rematch', team: 'Lakers', topic: 'injuries', published: now, url: 'https://heavy.com/lakers' },
    { source: 'NESN', title: 'Celtics Get Major Injury News Ahead of Playoff Rematch', team: 'Celtics', topic: 'injuries', published: now, url: 'https://nesn.com/celtics' },
  ]);
  assert.equal(clusters[0].distinctSources, 3);
  assert.ok(clusters[0].consensusBoost > 0.25);
  assert.ok(!clusters.some(c => c.items?.length > 1 && c.lead.title.includes('Lakers') && c.sources.includes('NESN')),
    'entity gate keeps Lakers and Celtics injury headlines in separate clusters');
  assert.equal(clusters.filter(c => c.lead.title.includes('Major Injury News')).length, 2,
    'both Lakers and Celtics injury headlines survive independently');

  const mr = mediaReadinessFor(
    { headline: 'Klay Thompson 2013 game', players: ['Klay Thompson'], teams: ['Warriors'] },
    {
      assets: [{ file: 'photos/klay-thompson-hunched.jpg', kind: 'photo', title: 'Klay Thompson Warriors', rights: 'free' }],
      youtubeVideos: [{ title: 'Klay Thompson vintage shooting clinic', source: 'NBA', url: 'https://youtube.com/watch?v=1', views: 250000 }],
      photoCache: {},
    },
  );
  assert.equal(mr.level, 'local_ready');
  assert.ok(mr.score >= 0.85);
  assert.equal(mr.localPhotos.length, 1);
  assert.equal(mr.youtubeClips.length, 1);

  // Slugged filenames with hyphens/underscores still match player names even when title omits the player
  const slugMatch = mediaReadinessFor(
    { headline: 'Tim Duncan timeless fundamentals', players: ['Tim Duncan'], teams: ['San Antonio Spurs'] },
    {
      assets: [{ file: 'photos/tim-duncan-boris-diaw.jpg', kind: 'photo', title: 'Spurs at Wizards 2/5/14', rights: 'free' }],
      youtubeVideos: [],
      photoCache: {},
    },
  );
  assert.equal(slugMatch.level, 'local_ready');
  assert.equal(slugMatch.localPhotos.length, 1);

  // Player-centered pitches must NOT falsely match an unrelated player's photo on the same team
  const noTeamFalseMatch = mediaReadinessFor(
    { headline: 'Victor Wembanyama blocks', players: ['Victor Wembanyama'], teams: ['San Antonio Spurs'] },
    {
      assets: [{ file: 'photos/tim-duncan-boris-diaw.jpg', kind: 'photo', title: 'Spurs at Wizards 2/5/14', rights: 'free' }],
      youtubeVideos: [],
      photoCache: {},
    },
  );
  assert.equal(noTeamFalseMatch.localPhotos.length, 0);
});

test('Unified Idea Engine fuses News, Trends, Fuel, YouTube, Warehouse Archetypes, Collisions & Local Photos via shared-state Jev', async () => {
  // Seed isolated temp workspace with multi-corpus data in SQLite
  mkdirSync(path.join(root, 'photos'), { recursive: true });

  const now = new Date().toISOString();
  db.setSnapshot('news', '2026-12-23', {
    items: [
      { source: 'ESPN', section: 'National', topic: 'staff', title: 'Bucks fire GM Jon Horst amid roster turmoil', summary: 'Milwaukee moves on from Horst.', url: 'https://espn.com/horst', published: now },
      { source: 'The Athletic', section: 'National', topic: 'staff', title: 'Milwaukee Bucks fire GM Jon Horst amid turmoil', summary: 'Sources confirm firing.', url: 'https://athletic.com/horst', published: now },
      { source: 'Chaz NBA', section: 'Video', topic: 'results', title: 'Kevin Durant and Isaiah Stewart wild technical sequence', url: 'https://youtube.com/watch?v=abc12345678', published: now, views: 650000 },
    ],
  });
  db.setSnapshot('trends', '2026-12-23', {
    topics: [{ name: 'Kevin Durant', kind: 'player', stories: 14, before: 3, sources: ['ESPN', 'CBS', 'Yahoo'], sample: 'Durant erupts', url: 'https://espn.com/kd' }],
    wikipedia: [{ team: 'Milwaukee Bucks', change: 52, views: 15000, average: 9800 }],
    searches: [{ market: 'PH', term: 'Kevin Durant', traffic: '50K+', about: 'Durant highlight', url: 'https://espn.com/kd' }],
    social: [{ site: 'Bluesky', accounts: 12, names: [{ name: 'Kevin Durant', accounts: 5 }] }],
  });
  db.setSnapshot('games', '2026-12-22', {
    date: '2026-12-22',
    fuel: [{ kind: 'ice cold', player: 'Jordan Poole', team: 'WAS', line: '1-14 FG, 4 pts', game: 'WAS 98 @ BOS 112' }],
  });
  db.setSnapshot('league', '2026-12-23', { injuries: [], moves: [] });
  db.setRetiredPool({ players: ['Gary Payton'] });
  writeFileSync(path.join(root, 'photos', 'klay-thompson-2013.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  db.upsertAsset({
    file: 'photos/klay-thompson-2013.jpg', kind: 'photo', title: 'Klay Thompson Warriors March 6, 2013',
    rights: 'free', credit: 'Wikimedia Commons', source: 'https://commons.wikimedia.org/wiki/File:Klay.jpg', addedAt: now,
  });
  await draft({ title: 'Unrelated draft', format: 'White Pages' });

  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'player_collisions') return {
      collisions: [{
        query: 'Kevin Durant', player: 'Kevin Durant', personId: 201142, brefUrl: 'https://www.basketball-reference.com/players/d/duranke01.html',
        kryptonite: { seasonId: '22024', defender: 'Herb Jones', games: 3, possessions: 58.2, fgm: 6, fga: 22, fgPct: 0.273, tov: 4 },
      }],
    };
    if (action === 'story_archetypes') {
      if (params.archetype === 'wrong_number_shame') {
        return { archetype: 'wrong_number_shame', rows: [{ date: '1991-12-27', player: 'Tim Hardaway', team: 'Golden State Warriors', opponent: 'Minnesota Timberwolves', pts: 2, fgm: 0, fga: 17, reb: 3, ast: 13, tov: 2, min: 44, isWin: true, brefUrl: 'https://www.basketball-reference.com/boxscores/199112270MIN.html' }] };
      }
      if (params.archetype === 'role_player_eruptions') {
        return { archetype: 'role_player_eruptions', rows: [{ date: '2001-01-02', player: 'Tony Delk', team: 'Phoenix Suns', opponent: 'Sacramento Kings', pts: 53, reb: 6, ast: 0, fgm: 20, fga: 27, careerPpg: 7.1, careerGames: 757, isWin: false, brefUrl: '' }] };
      }
      if (params.archetype === 'fired_winning_coaches') {
        return { archetype: 'fired_winning_coaches', rows: [{ season: '2015-16', coach: 'D. Blatt', team: 'Cleveland Cavaliers', wins: 30, losses: 11, winPct: 0.732, coachesInSeason: 2, brefUrl: '' }] };
      }
      return { archetype: params.archetype, rows: [] };
    }
    if (action === 'asset_forensics') return {
      forensics: [{
        file: 'photos/klay-thompson-2013.jpg', player: 'Klay Thompson', personId: 202691, fromYear: 2011, toYear: 2026,
        games: 800, highPts: 60, allStars: 5, brefUrl: '',
        exactGame: { date: '2013-03-06', team: 'Golden State Warriors', opponent: 'Sacramento Kings', pts: 19, reb: 3, ast: 2, fgm: 7, fga: 15, isWin: true, brefUrl: '' },
      }],
    };
    if (action === 'records' && params.kind === 'mvp_races') {
      return { rows: [{ season: '2023', winner: 'Joel Embiid', winnerPts: '0.915 share', runnerUp: 'Nikola Jokic', runnerUpPts: '0.674 share', margin: '0.241 share', winnerUrl: '' }] };
    }
    return { rows: [], events: [] };
  });
  setBrefFetcher(async url => ({
    url, cached: true,
    html: `<h1>GSW at MIN</h1><table id="box-GSW-game-basic"><tbody><tr><th data-stat="player">Tim Hardaway</th><td data-stat="pts">2</td><td data-stat="fg">0</td><td data-stat="fga">17</td></tr></tbody></table>`,
  }));

  const stateSizes = [];
  const mockJev = async (state, qs) => {
    stateSizes.push(JSON.stringify(state).length);
    // Verify shared-state backtick path design: Stage 1 puts cards in state.cards
    if (Array.isArray(state.cards)) {
      assert.ok(Object.values(qs).some(q => typeof q.instructions === 'string' && q.instructions.includes('cards[0]')), 'uses backtick path into shared state');
    }
    return {
      model: 'jev-1.16', cost: 0.0004,
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
        if (q.type === 'noul') {
          if (k.startsWith('safe_') || k.startsWith('slop_')) return [k, { type: 'noul', noul: 0.02 }];
          if (k.startsWith('syn_')) return [k, { type: 'noul', noul: k === 'syn_0_0' ? 0.88 : 0.12 }];
          if (k.startsWith('obj_')) return [k, { type: 'noul', noul: 0.25 }];
          return [k, { type: 'noul', noul: 0.84 }];
        }
        if (q.type === 'score') {
          return [k, { type: 'score', score: 1.5, confidence: 0.2, probabilities: [0.40, 0.10, 0.10, 0.40] }];
        }
        if (k.startsWith('grd_')) {
          return [k, { type: 'choice', choice: 'supports', probabilities: { supports: 0.93, partial: 0.04, contradicts: 0.01, unrelated: 0.02 } }];
        }
        if (k.startsWith('ab_') || k.startsWith('ba_')) {
          return [k, { type: 'choice', choice: 'first', probabilities: { first: 0.65, second: 0.35 } }];
        }
        if (k.startsWith('sp_')) {
          return [k, { type: 'choice', choice: 'side_a', probabilities: { side_a: 0.52, side_b: 0.48 } }];
        }
        const keys = Object.keys(q.criteria);
        const idx = Number(k.split('_').at(-1)) || 0;
        const pick = keys[idx % keys.length];
        return [k, { type: 'choice', choice: pick, probabilities: Object.fromEntries(keys.map(c => [c, c === pick ? 0.85 : 0.15 / Math.max(1, keys.length - 1)])) }];
      })),
    };
  };

  const out = await generateIdeas({ dayIso: '2026-12-23', limit: 10, focus: 'all', jevAsk: mockJev });
  assert.equal(out.jevChecked, true);
  checkMixSources(out);
  assert.ok(!out.pitches.some(p => p.grounded === 'warehouse-verified'));
  assert.ok(out.pitches.length >= 5, 'returns diverse multi-source pitch feed');
  assert.ok(out.collisionsCount >= 1, 'synthesizes cross-corpus bisociation collision');
  assert.ok(Object.keys(out.sourceCounts).length >= 5, 'harvests across >= 5 distinct corpora');
  assert.ok(out.pitches.some(p => p.mediaReadiness?.level === 'local_ready'), 'hydrates local photo readiness');
  assert.ok(stateSizes.every(sz => sz < 32000), 'keeps shared state comfortably under Jev 32KB non-long-context threshold');

  // Verify saving a generated idea preserves rich taxonomy metadata in store.mjs
  const top = out.pitches[0];
  const saved = await store.addIdea({
    title: top.title, body: top.body, pillar: top.pillar,
    series: top.series, slot: top.dailySlot, need: top.userNeed,
    shelfLife: top.shelfLife, angle: top.hookArchetype,
    sourceKind: top.sourceKind, mediaReady: top.mediaReadiness?.level,
    score: `${top.expectedLift}x`,
  });
  const reloaded = (await store.listIdeas()).find(i => i.id === saved.id);
  assert.equal(reloaded.series, top.series);
  assert.equal(reloaded.slot, top.dailySlot);
  assert.equal(reloaded.need, top.userNeed);
  assert.equal(reloaded.mediaReady, top.mediaReadiness?.level);
});

test('parseAssetClue preserves ISO dates, harvest reads completed-game fuel, and safety veto blocks collisions', async () => {
  // 1. ISO date separators and hyphenated player names stay intact
  const clueTitle = parseAssetClue({ title: 'Tim Hardaway 1991-12-27', file: 'photos/tim-hardaway.jpg' });
  assert.equal(clueTitle.player, 'Tim Hardaway');
  assert.equal(clueTitle.date, '1991-12-27');
  const clueFile = parseAssetClue({ title: 'Tim Hardaway classic', file: 'photos/tim-hardaway-1991-12-27.jpg' });
  assert.equal(clueFile.player, 'Tim Hardaway');
  assert.equal(clueFile.date, '1991-12-27');
  const clueHyphen = parseAssetClue({ title: 'Karl-Anthony Towns January 1, 2020', file: 'photos/kat-2020.jpg' });
  assert.equal(clueHyphen.player, 'Karl-Anthony Towns');
  assert.equal(clueHyphen.date, '2020-01-01');

  // 2. When today's schedule snapshot has empty fuel, harvestCandidates reads yesterday's completed-game fuel
  //    AND round-robin balances fuel categories instead of letting 4 `ice cold` entries crowd out `went off`/`glass cleaner`.
  db.setSnapshot('games', '2026-12-22', {
    date: '2026-12-22',
    games: [{ id: '1', final: true, home: { abbr: 'CLE', score: 112 }, away: { abbr: 'POR', score: 105 }, players: [] }],
    fuel: [
      { kind: 'ice cold', player: 'Craig Porter Jr.', team: 'CLE', line: '0-8 FG, 0 pts', game: 'POR 105 @ CLE 112' },
      { kind: 'ice cold', player: 'Cold Player Two', team: 'POR', line: '1-12 FG, 3 pts', game: 'POR 105 @ CLE 112' },
      { kind: 'ice cold', player: 'Cold Player Three', team: 'BOS', line: '2-14 FG, 5 pts', game: 'BOS 98 @ NYK 110' },
      { kind: 'ice cold', player: 'Cold Player Four', team: 'NYK', line: '1-10 FG, 4 pts', game: 'BOS 98 @ NYK 110' },
      { kind: 'went off', player: 'Donovan Mitchell', team: 'CLE', line: '46 pts, 6-10 3P', game: 'POR 105 @ CLE 112' },
      { kind: 'glass cleaner', player: 'Jarrett Allen', team: 'CLE', line: '21 reb, 14 pts', game: 'POR 105 @ CLE 112' },
    ],
  });
  db.setSnapshot('games', '2026-12-23', {
    date: '2026-12-23',
    games: [{ id: '2', final: false, home: { abbr: 'LAL' }, away: { abbr: 'BOS' }, players: [] }],
    fuel: [],
  });
  const harvested = await harvestCandidates({ dayIso: '2026-12-23', focus: 'live' });
  const fuelPicks = harvested.candidates.filter(c => c.sourceKind === 'game_fuel');
  assert.ok(fuelPicks.some(c => c.players.includes('Craig Porter Jr.')),
    'falls back to yesterday completed-game snapshot when today has empty fuel');
  assert.ok(fuelPicks.some(c => c.players.includes('Donovan Mitchell') && c.category.includes('went off')),
    'balances fuel categories so went off is not crowded out by 4 ice cold entries');
  assert.ok(fuelPicks.some(c => c.players.includes('Jarrett Allen') && c.category.includes('glass cleaner')),
    'balances fuel categories so glass cleaner is included');

  // 3. Stage 1 safety veto prevents vetoed candidates from entering collision pools or returning
  const vetoJev = async (_state, qs) => ({
    model: 'jev-1.16', cost: 0.0001,
    answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
      if (q.type === 'noul') {
        if (k.startsWith('safe_')) return [k, { type: 'noul', noul: 0.90 }];
        if (k.startsWith('syn_')) return [k, { type: 'noul', noul: 0.95 }];
        if (k.startsWith('slop_')) return [k, { type: 'noul', noul: 0.01 }];
        return [k, { type: 'noul', noul: 0.85 }];
      }
      if (q.type === 'score') return [k, { type: 'score', score: 2, confidence: 0.2, probabilities: [0.4, 0.1, 0.1, 0.4] }];
      const keys = Object.keys(q.criteria);
      return [k, { type: 'choice', choice: keys[0], probabilities: Object.fromEntries(keys.map((c, idx) => [c, idx === 0 ? 0.9 : 0.1 / Math.max(1, keys.length - 1)])) }];
    })),
  });
  db.deleteKv('idea_engine_seen');
  db.deleteVaultCache('ideas', '2026-12-23');
  const vetoOut = await generateIdeas({ dayIso: '2026-12-23', limit: 10, focus: 'all', jevAsk: vetoJev });
  assert.equal(vetoOut.pitches.length, 0, 'all safety-vetoed candidates are excluded from pitches');
  assert.equal(vetoOut.collisionsCount, 0, 'safety-vetoed candidates cannot leak through bisociation collision pools');

  // 4. Offline deterministic path (no OPENROUTER_API_KEY) persists generated results to cache
  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const offlineOut = await generateIdeas({ dayIso: '2026-12-24', limit: 6, focus: 'live' });
    assert.equal(offlineOut.jevChecked, false);
    assert.ok(offlineOut.pitches.length >= 1, 'offline path returns deterministic pitches');
    const cached = await cachedGeneratedIdeas('2026-12-24');
    assert.ok(cached, 'offline path writes generated results to cache');
    assert.equal(cached.pitches.length, offlineOut.pitches.length);
    checkMixSources(offlineOut);
    checkMixSources(cached);
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
  }

  // 5. Retired-player daily rotation spans the entire 64-player pool (not capped at first 12)
  const bigPool = Array.from({ length: 64 }, (_, i) => `Retired Legend ${i}`);
  db.setRetiredPool({ players: bigPool });
  const seenIndices = new Set();
  for (let d = 1; d <= 20; d++) {
    const day = `2026-01-${String(d).padStart(2, '0')}`;
    const h = await harvestCandidates({ dayIso: day, focus: 'warehouse' });
    const ret = h.candidates.find(c => c.sourceKind === 'retired_pool');
    if (ret) seenIndices.add(bigPool.indexOf(ret.players[0]));
  }
  assert.equal(seenIndices.size, 20, 'visits 20 distinct retired players across 20 consecutive days');
  assert.ok([...seenIndices].some(i => i >= 12), 'rotates beyond the first 12 entries of the retired pool');
});

function checkMixSources({ pitches, dailyMix }) {
  const picks = Object.values(dailyMix).filter(Boolean);
  assert.ok(picks.length);
  for (const pick of picks) {
    const row = pitches.find(p => p.id === pick.id);
    assert.ok(row?.research);
    assert.equal(pick.body, row.body);
    assert.deepEqual(pick.research, row.research);
  }
}

test('reading an earlier Daily Mix restores reporting and clears a held pitch without rewriting the cache', async () => {
  const day = '2026-11-25';
  const pick = { id: 'story', body: 'Original idea' };
  const row = { ...pick, body: 'Original idea with reporting and links', research: { publishers: ['a.org', 'b.org'] } };
  const old = { pitches: [row], dailyMix: { meme: pick, news: null, third_post: { id: 'held' } } };
  db.setVaultCache('ideas', day, old);
  const restored = await cachedGeneratedIdeas(day);
  assert.deepEqual(restored.dailyMix, { meme: row, news: null, third_post: null });
  assert.deepEqual(db.getVaultCache('ideas', day), old);
});

test('each run suggests something new, and saved, dismissed or shelved ideas never return', async t => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  t.after(() => { if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey; });
  const day = '2026-12-23', now = new Date().toISOString();
  const topics = ['Celtics unveil parquet restoration', 'Mavericks hire shooting guru', 'Suns retire mascot costume', 'Hornets sue popcorn vendor', 'Raptors open rooftop court', 'Kings light beam early',
    'Jazz rename practice gym', 'Pacers ban hallway scooters', 'Magic adopt stadium cat', 'Bulls repaint tunnel mural', 'Spurs lose team luggage', 'Nets cancel halftime drone'];
  db.setSnapshot('news', day, { items: topics.map((title, i) => ({ source: 'Desk ' + i, section: 'National', topic: 'culture', title, summary: '', url: 'https://example.org/' + i, published: now })) });
  for (const kind of ['trends', 'league']) db.setSnapshot(kind, day, {});
  db.setSnapshot('games', day, { date: day, fuel: [] });
  db.deleteKv('idea_engine_seen');
  db.deleteVaultCache('ideas', day);
  const shelved = await store.addIdea({ title: topics[0] });
  await store.updateIdea(shelved.id, { status: 'shelved' });
  const run = () => generateIdeas({ dayIso: day, focus: 'live', limit: 4, useBref: false });

  const seen = new Set(), titles = out => out.pitches.map(p => p.title);
  let out = await run(), runs = 0;
  const first = out;
  for (; !out.nothingNew && runs < 10; runs++, out = await run()) {
    assert.ok(out.pitches.length);
    assert.equal(new Set(titles(out)).size, out.pitches.length);
    for (const title of titles(out)) { assert.ok(!seen.has(title), 'repeated ' + title); seen.add(title); }
  }
  assert.ok(runs >= 2);
  assert.ok(!seen.has(topics[0]), 'a shelved idea is not suggested again');
  for (const title of topics.slice(1)) assert.ok(seen.has(title), 'every story gets its turn: ' + title);

  // With nothing new the last list stays. Handled rows leave it, also after a restart.
  const left = out.pitches;
  assert.ok(left.length);
  settleIdeas({ ids: [left[0].id], day });
  assert.deepEqual((await cachedGeneratedIdeas(day)).pitches.map(p => p.id), left.slice(1).map(p => p.id));
  settleIdeas({ ids: [first.pitches[0].id], how: 'saved', day });
  assert.throws(() => settleIdeas({ ids: ['unknown'], day }), /gone/);

  // A month later an ignored story may come back. A handled one may not.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 31 * 864e5 });
  const later = new Date().toISOString();
  db.setSnapshot('news', day, { items: topics.map((title, i) => ({ source: 'Desk ' + i, section: 'National', topic: 'culture', title, summary: '', url: 'https://example.org/' + i, published: later })) });
  db.deleteVaultCache('ideas', day);
  const back = new Set();
  for (out = await run(), runs = 0; !out.nothingNew && runs < 10; runs++, out = await run()) titles(out).forEach(x => back.add(x));
  assert.ok(back.size);
  assert.ok(!back.has(left[0].title) && !back.has(first.pitches[0].title));
});
