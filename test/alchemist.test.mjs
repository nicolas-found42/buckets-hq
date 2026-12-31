import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { store } from './helper.mjs';

const { setWarehouseRunner } = await import('../lib/warehouse.mjs');
const { setBrefFetcher } = await import('../lib/bref.mjs');
const {
  ALCHEMIST_CATEGORIES,
  alchemistSeenStats,
  cachedPitches,
  mineVaultStories,
  resetAlchemistSeen,
  settleAlchemistPitches,
} = await import('../lib/alchemist.mjs');

afterEach(() => {
  setWarehouseRunner(null);
  setBrefFetcher(null);
  resetAlchemistSeen();
});

test('Story Alchemist passes structured inputs to Warehouse, auto-scopes historical franchises, and weights Jev angleFit', async () => {
  const seenCalls = [];
  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'alchemist_mine') {
      seenCalls.push(params);
      return {
        supported: true,
        filtered: true,
        resolvedPlayer: null,
        categories: {
          upsets: [
            {
              date: '1996-05-12', season: '1995-96', seasonType: 'Playoffs',
              awayTeam: 'Seattle SuperSonics', homeTeam: 'Houston Rockets',
              awayScore: 105, homeScore: 99, winner: 'Seattle SuperSonics', loser: 'Houston Rockets',
              score: '105-99', underdogDecimal: 6.4, brefUrl: '',
            },
          ],
          blown_leads: [
            {
              date: '1994-05-07', seasonType: 'Playoffs',
              loser: 'Seattle SuperSonics', winner: 'Denver Nuggets',
              biggestLead: 20, loserPts: 94, winnerPts: 98, leadChanges: 6, brefUrl: '',
            },
          ],
          ot_marathons: [
            {
              date: '1995-04-29', seasonType: 'Playoffs',
              awayTeam: 'Seattle SuperSonics', awayScore: 120,
              homeTeam: 'Los Angeles Lakers', homeScore: 122, overtimes: 2, brefUrl: '',
            },
          ],
        },
      };
    }
    return { rows: [], events: [] };
  });

  let askedAngle = false;
  const mockJev = async (state, qs) => {
    if (state.requested_angle) askedAngle = true;
    return {
      model: 'jev-1.16',
      cost: 0.001,
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
        if (k.startsWith('fit_')) {
          const isCollapse = /blew a 20-point lead/i.test(String(q.instructions.card || ''));
          return [k, { type: 'noul', noul: isCollapse ? 0.96 : 0.25 }];
        }
        if (q.type === 'noul') return [k, { type: 'noul', noul: 0.82 }];
        if (q.type === 'score') return [k, { type: 'score', score: 2.4, probabilities: [0.05, 0.1, 0.3, 0.55] }];
        const first = Object.keys(q.criteria)[0];
        const pick = Object.hasOwn(q.criteria, 'supports') ? 'supports' : first;
        return [k, { type: 'choice', choice: pick, probabilities: Object.fromEntries(Object.keys(q.criteria).map(c => [c, c === pick ? 0.92 : 0.02])) }];
      })),
    };
  };

  const res = await mineVaultStories({
    team: 'Seattle SuperSonics',
    lens: 'chaos',
    seasonType: 'Playoffs',
    prompt: 'playoff collapses and blown leads',
    limit: 3,
    useBref: false,
    skipSeen: true,
    recordSeen: true,
    jevAsk: mockJev,
  });

  assert.equal(seenCalls.length, 1);
  assert.equal(seenCalls[0].teamId, 1610612760, 'resolves SuperSonics to OKC/SEA canonical team_id');
  assert.equal(seenCalls[0].fromYear, 1967, 'auto-scopes historical franchise start year');
  assert.equal(seenCalls[0].toYear, 2008, 'auto-scopes historical franchise end year');
  assert.equal(seenCalls[0].seasonType, 'Playoffs');
  assert.equal(askedAngle, true, 'passes requested_angle into Jev Stage 1');
  assert.equal(res.pitches.length, 3);
  assert.match(res.pitches[0].title, /blew a 20-point lead/i, 'angleFit floats the collapse story to #1');
  assert.equal(res.pitches[0].scores.angleFit, 0.96);
  assert.match(res.query.resolvedTeam, /Seattle SuperSonics \(1967–2008\)/);
});

test('Story Alchemist skips seen stories across runs, steps deeper automatically, and honors dismiss/reset', async () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const offsetsSeen = [];
    setWarehouseRunner(async (action, params) => {
      if (action === 'status') return { available: true };
      if (action === 'alchemist_mine') {
        offsetsSeen.push(params.offset);
        const start = Number(params.offset || 0);
        const rows = Array.from({ length: 6 }, (_, i) => {
          const n = start + i + 1;
          return {
            date: `20${String(10 + (n % 15)).padStart(2, '0')}-02-${String((n % 27) + 1).padStart(2, '0')}`,
            seasonType: 'Regular',
            player: `Guard ${n}`,
            team: 'Boston Celtics',
            opponent: 'Miami Heat',
            pts: 0,
            fgm: 0,
            fga: 12 + (n % 8),
            reb: 2,
            ast: 1,
            tov: 4,
            min: 34,
            isWin: n % 2 === 0,
            brefUrl: '',
          };
        });
        return { supported: true, filtered: false, categories: { wrong_number_shame: rows } };
      }
      return { rows: [] };
    });

    const run1 = await mineVaultStories({
      lens: 'wrong_number_shame',
      day: '',
      limit: 3,
      useBref: false,
      skipSeen: true,
      recordSeen: true,
    });
    assert.equal(run1.pitches.length, 3);
    assert.equal(alchemistSeenStats().shown, 3);

    const run2 = await mineVaultStories({
      lens: 'wrong_number_shame',
      day: '',
      limit: 3,
      useBref: false,
      skipSeen: true,
      recordSeen: true,
    });
    assert.equal(run2.pitches.length, 3);
    const ids1 = new Set(run1.pitches.map(p => p.id));
    assert.ok(run2.pitches.every(p => !ids1.has(p.id)), 'second run produces zero overlap with first run');
    assert.ok(offsetsSeen[1] > offsetsSeen[0], 'second run advances SQL offset automatically');

    // Dismissing one pitch removes it from cachedPitches immediately and increments dismissed count
    const victim = run2.pitches[0].id;
    settleAlchemistPitches({ ids: [victim], how: 'dismissed' });
    const cached = await cachedPitches('');
    assert.ok(cached.pitches.every(p => p.id !== victim), 'dismissed pitch is stripped from cached run');
    assert.equal(cached.seen.dismissed, 1);
    assert.ok(cached.recentRuns.length >= 2, 'keeps recent run history');

    // Reset clears seen history cleanly
    const reset = resetAlchemistSeen();
    assert.equal(reset.ok, true);
    assert.ok(reset.cleared >= 6);
    assert.equal(alchemistSeenStats().total, 0);
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
  }
});

test('Story Alchemist handles unknown player/team gracefully, rotates Surprise recipes, and formats all 23 categories cleanly', async () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    setWarehouseRunner(async (action, params) => {
      if (action === 'status') return { available: true };
      if (action === 'alchemist_mine') {
        if (params.player === 'Not A Real Player') {
          return { supported: true, playerNotFound: params.player, categories: {} };
        }
        return {
          supported: true,
          filtered: false,
          categories: {
            on_this_day: [{ year: 1995, date: '1995-03-28', title: 'Jordan double-nickel', detail: '55 PTS at MSG.' }],
            top_scoring: [{ date: '2006-01-22', seasonType: 'Regular', player: 'Kobe Bryant', team: 'LAL', opponent: 'TOR', matchup: 'LAL vs TOR', pts: 81, reb: 6, ast: 2, fgm: 28, fga: 46 }],
            upsets: [{ date: '2016-03-06', season: '2015-16', winner: 'LAL', loser: 'GSW', score: '112-95', underdogDecimal: 22.73 }],
            mvp_races: [{ season: '1990', winner: 'Magic Johnson', winnerPts: '0.691 share', runnerUp: 'Charles Barkley', runnerUpPts: '0.667 share', margin: '0.024 share' }],
            salaries: [{ season: '2025', player: 'Stephen Curry', team: 'GSW', salary: 55761216 }],
            draft_steals: [{ draftYear: 2014, pick: 41, player: 'Nikola Jokic', team: 'DEN', allStars: 7, mvps: 3, careerPpg: 21.6, careerGames: 700 }],
            playoff_risers: [{ player: 'Jamal Murray', regPpg: 17.5, poPpg: 24.2, diff: 6.7, poGames: 65 }],
            triple_double_monsters: [{ date: '2022-12-27', seasonType: 'Regular', player: 'Luka Doncic', team: 'DAL', opponent: 'NYK', pts: 60, reb: 21, ast: 10 }],
            five_by_five: [{ date: '1990-03-03', player: 'Hakeem Olajuwon', team: 'HOU', opponent: 'GSW', pts: 29, reb: 18, ast: 9, stl: 5, blk: 11 }],
            role_player_eruptions: [{ date: '2001-01-02', player: 'Tony Delk', team: 'PHX', opponent: 'SAC', pts: 53, reb: 6, ast: 1, fgm: 20, fga: 27, careerPpg: 9.1, careerGames: 545 }],
            wrong_number_shame: [{ date: '1991-12-27', player: 'Tim Hardaway', team: 'GSW', opponent: 'MIN', pts: 2, fgm: 0, fga: 17, reb: 4, ast: 13, tov: 2, min: 44, isWin: true }],
            kryptonite_matchups: [{ seasonId: '2023-24', scorer: 'Star A', defender: 'Clamp B', games: 4, possessions: 62.5, ptsAllowed: 14, fgm: 5, fga: 22, fgPct: 0.227, tov: 5 }],
            combine_freaks: [{ season: '2018', player: 'Mo Bamba', height: "6'11\"", wingspan: "7'10\"", plusWingspanIn: 11, maxVertIn: 36, careerPpg: 6.8, careerGames: 360 }],
            long_buzzer_beaters: [{ date: '2007-03-26', player: 'Rasheed Wallace', team: 'DET', opponent: 'DEN', period: 4, secondsLeft: 0, distanceFeet: 62, action: 'Jump Shot' }],
            blown_leads: [{ date: '1996-11-27', seasonType: 'Regular', loser: 'Denver Nuggets', winner: 'Utah Jazz', biggestLead: 36, loserPts: 103, winnerPts: 107 }],
            fired_winning_coaches: [{ season: '2015-16', coach: 'David Blatt', team: 'Cleveland Cavaliers', wins: 30, losses: 11, winPct: 0.732, replacedBy: 'Tyronn Lue' }],
            boomerang_stints: [{ player: 'Devin Harris', team: 'Dallas Mavericks', stints: 3, games: 474, firstDate: '2004-11-02', lastDate: '2019-04-10' }],
            crowded_jerseys: [{ team: 'Atlanta Hawks', jersey: '12', players: 30, fromSeason: '1950-51', toSeason: '2024-25' }],
            ghost_arenas: [{ arena: 'London O2 Arena', city: 'London', state: '', games: 2, firstDate: '2011-03-04', lastDate: '2011-03-05' }],
            bargain_stars: [{ season: '2016', player: 'Isaiah Thomas', team: 'BOS', salaryUsd: 6912869, ppg: 22.2, games: 82 }],
            suitcase_journeymen: [{ player: 'Ish Smith', teams: 13, games: 805, fromSeason: '2010-11', toSeason: '2023-24' }],
            ot_marathons: [{ date: '1951-01-06', seasonType: 'Regular', awayTeam: 'Indianapolis Olympians', awayScore: 75, homeTeam: 'Rochester Royals', homeScore: 73, overtimes: 6 }],
            franchise_lifers: [{ player: 'Dirk Nowitzki', team: 'Dallas Mavericks', games: 1522, ppg: 20.7, fromSeason: '1998-99', toSeason: '2018-19' }],
          },
        };
      }
      return { rows: [] };
    });

    // Unknown team returns warning cleanly
    const badTeam = await mineVaultStories({ team: 'Mars Martians', useBref: false });
    assert.equal(badTeam.pitches.length, 0);
    assert.match(badTeam.warning, /Could not recognize franchise/);

    // Unknown player returns warning cleanly
    const badPlayer = await mineVaultStories({ player: 'Not A Real Player', useBref: false });
    assert.equal(badPlayer.pitches.length, 0);
    assert.match(badPlayer.warning, /Could not find player/);

    // Every single one of the 23 categories produces a valid non-undefined card
    for (const cat of ALCHEMIST_CATEGORIES) {
      const r = await mineVaultStories({ lens: cat, day: '03-28', limit: 2, useBref: false });
      assert.equal(r.pitches.length, 1, `category ${cat} produced a pitch`);
      assert.ok(!r.pitches[0].title.includes('undefined'), `${cat} title has no undefined`);
      assert.ok(!r.pitches[0].body.includes('undefined'), `${cat} body has no undefined`);
    }

    // Surprise mode rotates recipes and exposes rolled inputs in query
    const s1 = await mineVaultStories({ surprise: true, useBref: false, skipSeen: true, recordSeen: true });
    const s2 = await mineVaultStories({ surprise: true, useBref: false, skipSeen: true, recordSeen: true });
    assert.equal(s1.query.surprise, true);
    assert.equal(s2.query.surprise, true);
    assert.notEqual(s1.query.prompt, s2.query.prompt, 'consecutive Surprise runs roll distinct themes');

    // Already-saved ideas with matching titles are skipped when skipSeen is enabled
    await store.addIdea({ title: "Rasheed Wallace's 62-foot Q4 buzzer beater (2007-03-26)", body: 'Already saved.' });
    const dupCheck = await mineVaultStories({ lens: 'long_buzzer_beaters', skipSeen: true, useBref: false });
    assert.equal(dupCheck.pitches.length, 0, 'skips pitch whose title is already in Ideas');
    assert.equal(dupCheck.exhaustedSeen, true);
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
  }
});

test('Story Alchemist restricts prompt-seeded entity pools to the selected lens categories', async () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const calls = [];
    setWarehouseRunner(async (action, params) => {
      if (action === 'status') return { available: true };
      if (action === 'alchemist_mine') {
        calls.push(params);
        return {
          supported: true,
          filtered: Boolean(params.player),
          categories: {
            salaries: [
              { season: '2025', player: params.player || 'Stephen Curry', team: 'LAL', salary: 48728845 },
            ],
            top_scoring: [
              { date: '2014-03-03', seasonType: 'Regular', player: 'LeBron James', team: 'MIA', opponent: 'CHA', matchup: 'MIA vs CHA', pts: 61, reb: 7, ast: 4 },
            ],
          },
        };
      }
      return { rows: [] };
    });

    const res = await mineVaultStories({
      lens: 'salaries',
      prompt: 'LeBron James biggest contracts',
      day: '',
      limit: 4,
      useBref: false,
    });
    assert.equal(calls.length, 2, 'runs base query plus prompt-seeded player query');
    assert.deepEqual(calls[0].categories, ['salaries']);
    assert.deepEqual(calls[1].categories, ['salaries'], 'prompt-seeded query stays strictly inside selected lens');
    assert.equal(calls[1].player, 'LeBron James');
    assert.ok(res.pitches.every(p => p.sourceCategory === 'salaries'), 'never leaks top_scoring into salaries lens');
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
  }
});

test('Story Alchemist HTTP routes validate inputs and track dismiss, save, and reset', async t => {
  const { spawn } = await import('node:child_process');
  const { once } = await import('node:events');
  const { existsSync, symlinkSync } = await import('node:fs');
  const path = await import('node:path');
  const { root } = await import('./helper.mjs');

  const code = path.dirname(import.meta.dirname);
  for (const x of ['server.mjs', 'lib', 'studio', 'dashboard']) {
    const dest = path.join(root, x);
    if (!existsSync(dest)) symlinkSync(path.join(code, x), dest);
  }
  const port = 24000 + (process.pid % 15000);
  const base = `http://localhost:${port}`;
  const proc = spawn('node', [path.join(code, 'server.mjs'), '--app'], {
    env: { ...process.env, PORT: String(port), NBA_WAREHOUSE_PATH: 'off' },
    stdio: ['pipe', 'ignore', 'inherit'],
  });
  t.after(async () => {
    proc.stdin.end();
    await once(proc, 'exit');
  });
  for (let i = 0; i < 100; i++) {
    const ok = await fetch(`${base}/api/app`).then(r => r.ok).catch(() => false);
    if (ok) break;
    await new Promise(r => setTimeout(r, 50));
  }

  const get = p => fetch(`${base}/api/${p}`);
  const post = (p, body) => fetch(`${base}/api/${p}`, {
    method: 'POST',
    headers: { origin: base, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

  // GET /api/vault/pitches returns options + seen stats and validates day
  const initRes = await get('vault/pitches?day=03-10');
  assert.equal(initRes.status, 200);
  const initJson = await initRes.json();
  assert.ok(Array.isArray(initJson.options?.lenses) && initJson.options.lenses.length >= 6);
  assert.ok(Array.isArray(initJson.options?.presets) && initJson.options.presets.length >= 5);
  assert.equal((await get('vault/pitches?day=99-99')).status, 400);

  // POST /api/vault/mine input validation
  assert.equal((await post('vault/mine', { lens: 'bogus_lens' })).status, 400);
  assert.equal((await post('vault/mine', { era: '1890s' })).status, 400);
  assert.equal((await post('vault/mine', { seasonType: 'Preseason' })).status, 400);
  assert.equal((await post('vault/mine', { day: '13-45' })).status, 400);
  assert.equal((await post('vault/mine', { fromYear: 1800 })).status, 400);

  // Dismiss, save via /api/ideas with alchemistPitch, and reset seen history
  assert.equal((await post('vault/pitches/dismiss', { ids: [] })).status, 400);
  const dis = await post('vault/pitches/dismiss', { ids: ['pitch-dismiss-1'], how: 'dismissed' });
  assert.equal(dis.status, 200);
  assert.equal((await dis.json()).seen.dismissed, 1);

  const savedIdea = await post('ideas', { title: 'Saved Alchemist Story', body: 'Fact body', pillar: 'history', alchemistPitch: 'pitch-saved-1' });
  assert.equal(savedIdea.status, 200);
  const afterSave = await (await get('vault/pitches?day=03-10')).json();
  assert.equal(afterSave.seen.saved, 1);
  assert.equal(afterSave.seen.dismissed, 1);

  const resetRes = await post('vault/pitches/reset', {});
  assert.equal(resetRes.status, 200);
  const resetJson = await resetRes.json();
  assert.equal(resetJson.ok, true);
  assert.ok(resetJson.cleared >= 2);
});
