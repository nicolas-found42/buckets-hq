import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { db, root, store } from './helper.mjs';

const { parsePlayerPage, setBrefFetcher } = await import('../lib/bref.mjs');
const { setWarehouseRunner } = await import('../lib/warehouse.mjs');
const {
  getPlayerProfile, profileToEvidenceRecords, setProfileFetchers, summarizeProfile,
} = await import('../lib/player-profile.mjs');
const { gatherIdeaContext } = await import('../lib/idea-evidence.mjs');
const { propose, shortlist } = await import('../lib/refine.mjs');
const { generateIdeas, harvestCandidates } = await import('../lib/idea-engine.mjs');

afterEach(() => {
  setWarehouseRunner(null);
  setBrefFetcher(null);
  setProfileFetchers(null);
});

const SAMPLE_BREF_HTML = `
<div id="meta">
  <h1><span>Pete Maravich</span></h1>
  <p><strong>Peter Press Maravich</strong></p>
  <p>(Pistol Pete)</p>
  <p><strong>Position:</strong> Shooting Guard &#9642; <strong>Shoots:</strong> Right</p>
  <p><span>6-5</span>,&nbsp;<span>197lb</span></p>
  <p><strong>Born: </strong>June 22, 1947 in Aliquippa, Pennsylvania us</p>
  <p><strong>Died:</strong> January 5, 1988</p>
  <p><strong>Relatives</strong>: Father Press Maravich</p>
  <p><strong>College:</strong> LSU</p>
  <p><strong>Draft:</strong> Atlanta Hawks, 1st round (3rd overall), 1970 NBA Draft</p>
  <p><strong>NBA Debut:</strong> October 17, 1970</p>
  <p><strong>Hall of Fame:</strong> Inducted as Player in 1987 (Full List)</p>
</div>
<ul id="bling">
  <li><a>Hall of Fame</a></li>
  <li><a>5x All Star</a></li>
  <li><a>1976-77 Scoring Champ</a></li>
  <li><a>NBA 75th Anniv. Team</a></li>
</ul>
<table id="highs-reg-season"><tfoot><tr><td data-stat="pts">68</td><td data-stat="trb">15</td><td data-stat="ast">18</td></tr></tfoot></table>
<table id="per_game_stats"><tfoot><tr><td data-stat="games">658</td><td data-stat="pts_per_g">24.2</td><td data-stat="trb_per_g">4.2</td><td data-stat="ast_per_g">5.4</td></tr></tfoot></table>
`;

test('parsePlayerPage extracts structured BRef #meta bio and #bling accolades', () => {
  const parsed = parsePlayerPage(SAMPLE_BREF_HTML, 'https://www.basketball-reference.com/players/m/maravpe01.html');
  assert.equal(parsed.name, 'Pete Maravich');
  assert.deepEqual(parsed.bio.nicknames, ['Pistol Pete']);
  assert.equal(parsed.bio.position, 'Shooting Guard');
  assert.equal(parsed.bio.shoots, 'Right');
  assert.equal(parsed.bio.height, '6-5');
  assert.equal(parsed.bio.weight, '197lb');
  assert.equal(parsed.bio.born, 'June 22, 1947 in Aliquippa, Pennsylvania');
  assert.equal(parsed.bio.died, 'January 5, 1988');
  assert.equal(parsed.bio.college, 'LSU');
  assert.equal(parsed.bio.hallOfFame, 'Inducted as Player in 1987');
  assert.deepEqual(parsed.bio.accolades, ['Hall of Fame', '5x All Star', '1976-77 Scoring Champ', 'NBA 75th Anniv. Team']);
  assert.match(parsed.text, /Hall of Fame: Inducted as Player in 1987/);
});

test('getPlayerProfile fuses all source locations, expands aliases, and caches external lookups', async () => {
  mkdirSync(path.join(root, 'photos'), { recursive: true });

  const date = '2026-12-23';
  db.setSnapshot('news', date, {
    items: [
      { source: 'NBA on NBC', section: 'National', title: 'T-Mac breaks down modern perimeter scoring', summary: 'Tracy McGrady joins NBC studio.', url: 'https://example.com/tmac-nbc', published: '2026-12-23T12:00:00Z' },
      { source: 'NBA on NBC', section: 'Video', title: 'Tracy McGrady reacts to scoring surge', summary: 'T-Mac clip', url: 'https://www.youtube.com/watch?v=tmac1234567', published: '2026-12-23T11:00:00Z', views: 92000 },
    ],
  });
  db.setKv('history_nba', {
    days: {
      '03-10': [{ year: 2004, text: 'Tracy McGrady scores an Orlando Magic franchise-record 62 points against Washington.' }],
      '12-09': [{ year: 2004, text: 'Tracy McGrady scored 13 points in the final 35 seconds to beat San Antonio.' }],
    },
  });
  db.setRetiredPool({ players: ['Tracy McGrady'] });
  db.setSnapshot('trends', date, {
    date,
    topics: [{ name: 'Tracy McGrady', kind: 'player', stories: 6, sources: ['ESPN', 'NBC'], sample: 'T-Mac studio debate', url: 'https://example.com/tmac-nbc' }],
    searches: [{ market: 'US', term: 'Tracy McGrady', traffic: '20K+', about: 'T-Mac 62-point anniversary', url: 'https://trends.google.com/tmac' }],
    videos: [],
    social: [{ site: 'Bluesky', accounts: 50, names: [{ name: 'Tracy McGrady', accounts: 9 }] }],
    wikipedia: [],
  });
  writeFileSync(path.join(root, 'photos', 'tracy-mcgrady-2004.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  db.upsertAsset({
    file: 'photos/tracy-mcgrady-2004.jpg', kind: 'photo', title: 'Tracy McGrady Magic 2004', rights: 'free',
  });

  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'player_dossier') {
      if (!String(params?.name || '').includes('McGrady')) return { found: false };
      return {
        found: true, coverageThrough: '2026-11-28', allStars: 7, mvps: 0,
        player: { personId: 1503, name: 'Tracy McGrady', birthDate: '1979-05-24', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
        career: { Regular: { games: 938, ppg: 19.6, rpg: 5.6, apg: 4.4, careerHighPts: 62 } },
        regularHighs: [{ pts: 62, reb: 10, ast: 5, fgm: 20, fga: 37, ftm: 17, fta: 26, date: '2004-03-10', team: 'Orlando Magic', opponent: 'Washington Wizards', awayAbbr: 'WAS', awayScore: 99, homeAbbr: 'ORL', homeScore: 108, brefUrl: 'https://www.basketball-reference.com/boxscores/200403100ORL.html' }],
        playoffHighs: [],
        draft: { year: 1997, round: 1, overall: 9, pick: 9, team: 'Toronto Raptors', college: null },
        honors: [{ honor: 'All-NBA', team: '1st', count: 2 }],
        topAwardVotes: [],
        teams: [{ team: 'Orlando Magic', from: '2000-01', to: '2003-04', games: 295 }],
        salaries: { seasons: 15, totalUsd: 162000000, peakUsd: 23239562, fromYear: 1998, toYear: 2012 },
      };
    }
    return { found: false };
  });

  let brefCalls = 0, wikiCalls = 0, webCalls = 0;
  setBrefFetcher(async url => {
    brefCalls++;
    return {
      url, cached: false,
      html: `<div id="meta"><h1><span>Tracy McGrady</span></h1><p>(T-Mac)</p><p><strong>Position:</strong> Shooting Guard</p><p><span>6-8</span>, <span>210lb</span></p><p><strong>Hall of Fame:</strong> Inducted as Player in 2017</p></div><ul id="bling"><li><a>Hall of Fame</a></li><li><a>2x Scoring Champ</a></li></ul><table id="highs-reg-season"><tfoot><tr><td data-stat="pts">62</td></tr></tfoot></table>`,
    };
  });
  setProfileFetchers({
    wikiFetch: async () => {
      wikiCalls++;
      return {
        title: 'Tracy McGrady',
        description: 'American basketball player (born 1979)',
        extract: 'Tracy Lamar McGrady Jr., nicknamed T-Mac, is an American Hall of Fame former NBA scoring champion.',
        url: 'https://en.wikipedia.org/wiki/Tracy_McGrady',
        pageviews: { date: '2026-12-22', views: 5400, average: 3200, change: 69 },
        fetchedAt: new Date().toISOString(),
      };
    },
    webSearch: async () => {
      webCalls++;
      return {
        results: [
          { title: 'T-Mac Hall of Fame retrospective', text: 'A look back at McGrady peak years in Orlando.', url: 'https://www.nba.com/news/tmac-hof', date: '2026-12-20', by: ['Keenable'] },
          { title: 'Best NBA player props promo code', text: 'Betting odds', url: 'https://bet365.example/promo', date: '2026-12-22', by: ['Web'] },
        ],
      };
    },
  });

  const profile = await getPlayerProfile('T-Mac');
  assert.equal(profile.found, true);
  assert.equal(profile.name, 'Tracy McGrady');
  assert.equal(profile.bio.position, 'Shooting Guard');
  assert.equal(profile.bio.hallOfFame, 'Inducted as Player in 2017');
  assert.equal(profile.news.local.length, 1);
  assert.equal(profile.news.web.length, 1, 'filters gambling spam and retains clean web result');
  assert.equal(profile.history.milestones.length, 2);
  assert.equal(profile.trends.topic.stories, 6);
  assert.equal(profile.trends.searches.length, 1);
  assert.equal(profile.trends.videos.length, 1);
  assert.equal(profile.trends.social.length, 1);
  assert.equal(profile.trends.playerWikipedia.change, 69);
  assert.equal(profile.media.localPhotos.length, 1);

  const hitSources = profile.sourcesConsulted.filter(s => s.hits > 0).map(s => s.name);
  for (const expected of ['NBA Warehouse', 'Basketball-Reference', 'Wikipedia', 'News Wire', 'Web Search', 'History Archive', 'Trends & Social', 'Local Media']) {
    assert.ok(hitSources.includes(expected), `expected source location "${expected}" in sourcesConsulted`);
  }

  const records = profileToEvidenceRecords(profile);
  const kinds = new Set(records.map(r => r.kind));
  for (const k of ['Wikipedia', 'Basketball-Reference', 'NBA Warehouse', 'History', 'News', 'Web', 'Trends', 'Google Trends', 'YouTube', 'Social']) {
    assert.ok(kinds.has(k), `profileToEvidenceRecords emits ${k}`);
  }
  assert.ok(records.every(r => r.text.length <= 480), 'all emitted evidence records stay compact for single-record Jev grounding');

  // Second call uses disk cache for BRef/Wikipedia/Web without redundant fetches
  const cached = await getPlayerProfile('Tracy McGrady');
  assert.equal(cached.found, true);
  assert.equal(brefCalls, 1);
  assert.equal(wikiCalls, 1);
  assert.equal(webCalls, 1);
  assert.equal(summarizeProfile(cached).name, 'Tracy McGrady');
});

test('gatherIdeaContext blocks first-name false positives (Pete Nance) and stop-word noise while consulting all sources', async () => {
  db.setSnapshot('news', '2026-12-23', {
    items: [
      { source: 'Noise Blog', section: 'Local', title: 'What presents would you give each shooting guard?', summary: 'Would you rather pick a point guard?', url: 'https://example.com/noise-guard', published: '2026-12-23T10:00:00Z' },
      { source: 'Bucks Blog', section: 'Local', title: 'Bucks do right by Pete Nance', summary: 'Pete Nance roster spot update.', url: 'https://example.com/pete-nance', published: '2026-12-23T09:00:00Z' },
      { source: 'Hoops Wire', section: 'National', title: 'Tracy McGrady reflects on his 62-point game', summary: 'T-Mac remembers facing Washington.', url: 'https://example.com/tmac-62', published: '2026-12-23T08:00:00Z' },
    ],
  });
  db.setKv('history_nba', {
    days: {
      '02-25': [{ year: 1977, text: 'Pete Maravich scored a career-high 68 points for the New Orleans Jazz.' }],
      '03-10': [{ year: 2004, text: 'Tracy McGrady scores an Orlando Magic record 62 points against the Wizards.' }],
    },
  });
  db.setKv('league_rosters', {
    at: '2026-12-23',
    players: [{ name: 'Pete Nance', team: 'Milwaukee Bucks', jersey: '15' }],
  });

  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'compare_players') {
      const a = {
        found: true, coverageThrough: '2026-11-28', allStars: 7,
        player: { personId: 1503, name: 'Tracy McGrady', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
        career: { Regular: { games: 938, ppg: 19.6, careerHighPts: 62 } },
        regularHighs: [{ pts: 62, reb: 10, ast: 5, fgm: 20, fga: 37, ftm: 17, fta: 26, date: '2004-03-10', team: 'Orlando Magic', opponent: 'Washington Wizards', brefUrl: 'https://www.basketball-reference.com/boxscores/200403100ORL.html' }],
        playoffHighs: [], teams: [], honors: [],
      };
      const b = {
        found: true, coverageThrough: '2026-11-28', allStars: 5,
        player: { personId: 77459, name: 'Pete Maravich', fromYear: 1970, toYear: 1979, brefUrl: 'https://www.basketball-reference.com/players/m/maravpe01.html' },
        career: { Regular: { games: 658, ppg: 24.2, careerHighPts: 68 } },
        regularHighs: [{ pts: 68, reb: 6, ast: 6, fgm: 26, fga: 43, ftm: 16, fta: 19, date: '1977-02-25', team: 'New Orleans Jazz', opponent: 'New York Knicks', brefUrl: 'https://www.basketball-reference.com/boxscores/197702250NOJ.html' }],
        playoffHighs: [], teams: [], honors: [],
      };
      return { found: true, a, b, headToHead: [] };
    }
    if (action === 'player_dossier') {
      const isPete = String(params.name || '').includes('Maravich');
      return {
        found: true, coverageThrough: '2026-11-28', allStars: isPete ? 5 : 7,
        player: isPete
          ? { personId: 77459, name: 'Pete Maravich', fromYear: 1970, toYear: 1979, brefUrl: 'https://www.basketball-reference.com/players/m/maravpe01.html' }
          : { personId: 1503, name: 'Tracy McGrady', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
        career: { Regular: { games: isPete ? 658 : 938, ppg: isPete ? 24.2 : 19.6, careerHighPts: isPete ? 68 : 62 } },
        regularHighs: [], playoffHighs: [], teams: [], honors: [],
      };
    }
    return { found: false, collisions: [] };
  });
  setBrefFetcher(async url => ({
    url, cached: true,
    html: url.includes('maravpe01') ? SAMPLE_BREF_HTML : `<h1>Tracy McGrady</h1><div id="meta"><p>(T-Mac)</p></div><table id="highs-reg-season"><tfoot><tr><td data-stat="pts">62</td></tr></tfoot></table>`,
  }));

  const ctx = await gatherIdeaContext('Who would you rather guard, T-Mac dropping 62 or Pistol Pete dropping 68?\n[1] NBA Warehouse · https://www.basketball-reference.com/boxscores/200403100ORL.html', {
    allowExternal: true,
    wikiFetch: async name => (name.includes('Warehouse') ? null : {
      title: name,
      description: 'American basketball player',
      extract: `${name} was a prolific NBA scorer and Hall of Famer.`,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(name.replace(/ /g, '_'))}`,
      fetchedAt: new Date().toISOString(),
    }),
    webSearch: async q => ({
      results: [{ title: `Deep dive: ${q.slice(0, 40)}`, text: '**Comparing** explosive scoring nights across NBA eras.', url: 'https://nba.com/news/scoring-duel', date: '2026-12-21', by: ['Firecrawl'] }],
    }),
  });

  const joined = ctx.evidence.map(e => e.text).join('\n');
  assert.doesNotMatch(joined, /Pete Nance/, 'must not match unrelated players sharing only a first name');
  assert.doesNotMatch(joined, /What presents would you give/, 'must not match generic stop-word noise');
  assert.doesNotMatch(joined, /\*\*Comparing\*\*/, 'strips markdown asterisks from web snippets');
  assert.match(joined, /Tracy McGrady reflects on his 62-point game/, 'expands T-Mac alias into local news');
  assert.match(joined, /Orlando Magic record 62 points/, 'expands T-Mac alias into local history');
  assert.match(joined, /Pete Maravich scored a career-high 68 points/, 'finds Pistol Pete history');
  assert.equal(ctx.profiles.length, 2, 'attaches profiles for both involved players and ignores non-player labels like NBA Warehouse');
  assert.ok(!ctx.profiles.some(p => p.name === 'NBA Warehouse'), 'never creates a player profile for NBA Warehouse');

  const kinds = new Set(ctx.evidence.map(e => e.kind));
  for (const k of ['NBA Warehouse', 'Basketball-Reference', 'Wikipedia', 'History', 'News', 'Web']) {
    assert.ok(kinds.has(k), `multi-source evidence includes ${k}`);
  }
});

test('refine shortlist and propose enforce multi-source diversity and pass playerProfiles to writer', async () => {
  const candidates = [
    { kind: 'NBA Warehouse', text: 'Warehouse record 1', url: 'https://bref.example/1' },
    { kind: 'NBA Warehouse', text: 'Warehouse record 2', url: 'https://bref.example/2' },
    { kind: 'NBA Warehouse', text: 'Warehouse record 3', url: 'https://bref.example/3' },
    { kind: 'NBA Warehouse', text: 'Warehouse record 4', url: 'https://bref.example/4' },
    { kind: 'NBA Warehouse', text: 'Warehouse record 5', url: 'https://bref.example/5' },
    { kind: 'Wikipedia', text: 'Wikipedia bio for Tracy McGrady', url: 'https://en.wikipedia.org/wiki/Tracy_McGrady' },
    { kind: 'History', text: '2004-03-10 · Tracy McGrady scores 62 points', url: 'https://www.nba.com/news/history-this-date-in-nba-mar' },
    { kind: 'News', text: '2026-12-23 · NBC · T-Mac studio debate', url: 'https://example.com/tmac' },
  ];

  // Even if Warehouse records score slightly higher (0.98..0.94), shortlist MUST include Wikipedia, History, News (>= 0.65)
  const kept = await shortlist({ title: 'T-Mac 62', body: '' }, candidates, async (_state, qs) => ({
    model: 'jev-1.16',
    answers: Object.fromEntries(Object.keys(qs).map((k, idx) => [k, { type: 'noul', noul: idx < 5 ? 0.98 - idx * 0.01 : 0.84 }])),
  }));
  const keptKinds = new Set(kept.map(r => r.kind));
  assert.ok(keptKinds.has('NBA Warehouse'));
  assert.ok(keptKinds.has('Wikipedia'), 'Wikipedia survives shortlist alongside Warehouse');
  assert.ok(keptKinds.has('History'), 'History survives shortlist alongside Warehouse');
  assert.ok(keptKinds.has('News'), 'News survives shortlist alongside Warehouse');

  let seenProfiles = null;
  const mockJev = async (_state, qs) => ({
    model: 'jev-1.16',
    answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
      if (k.startsWith('match')) return [k, { type: 'noul', noul: 0.90 }];
      if (k === 'dna_safetyVeto') return [k, { type: 'noul', noul: 0.02 }];
      if (q.type === 'noul') return [k, { type: 'noul', noul: 0.92 }];
      if (q.type === 'score') return [k, { type: 'score', score: 1.5, probabilities: [0.4, 0.1, 0.1, 0.4] }];
      if (k.startsWith('fact')) return [k, { type: 'choice', choice: 'supports', probabilities: { supports: 0.97, partial: 0.02, contradicts: 0.0, unrelated: 0.01 } }];
      const keys = Object.keys(q.criteria);
      return [k, { type: 'choice', choice: keys[0], probabilities: Object.fromEntries(keys.map((c, i) => [c, i === 0 ? 0.9 : 0.1 / Math.max(1, keys.length - 1)])) }];
    })),
  });

  const out = await propose({ title: 'T-Mac 62-point night', body: '' }, {
    retrieve: async () => ({
      evidence: candidates,
      profiles: [{ name: 'Tracy McGrady', careerLine: '19.6 PPG', bioSummary: 'Hall of Famer', newsCount: 1, historyCount: 2, topNews: [], topHistory: [], trendsSummary: [] }],
      sourceCoverage: [{ name: 'NBA Warehouse', hits: 5 }, { name: 'Wikipedia', hits: 1 }, { name: 'History Archive', hits: 1 }, { name: 'News Wire', hits: 1 }],
    }),
    media: async () => ({ level: 'needs_sourcing', score: 0, localPhotos: [], localClips: [], youtubeClips: [], cachedPhotos: 0 }),
    jevAsk: mockJev,
    write: async (_idea, selected, _writer, ctx) => {
      seenProfiles = ctx.profiles;
      const whIdx = selected.findIndex(r => r.kind === 'NBA Warehouse');
      const wikiIdx = selected.findIndex(r => r.kind === 'Wikipedia');
      return {
        title: 'Was T-Mac unstoppable on his 62-point night?',
        angle: 'Pair his 62-point explosion with his Hall of Fame career arc.',
        check: 'How many points did he score in the third quarter?',
        facts: [
          { claim: 'Warehouse record 1 confirms his career high.', source: whIdx },
          { claim: 'Wikipedia profiles Tracy McGrady.', source: wikiIdx },
        ],
      };
    },
  });

  assert.equal(seenProfiles.length, 1);
  assert.equal(seenProfiles[0].name, 'Tracy McGrady');
  assert.equal(out.profiles.length, 1);
  assert.ok(out.sourceCoverage.length >= 4);
  assert.deepEqual(new Set(out.sources.map(s => s.kind)), new Set(['NBA Warehouse', 'Wikipedia']));
});

test('idea-engine hydrates unified Player Profiles onto player-involving candidates including retired pool', async () => {
  db.setRetiredPool({ players: ['Tracy McGrady'] });
  db.setKv('history_nba', {
    days: { '03-10': [{ year: 2004, text: 'Tracy McGrady scores 62 points for the Orlando Magic.' }] },
  });
  db.setSnapshot('news', '2026-12-23', {
    items: [{ source: 'NBC', section: 'National', title: 'T-Mac debates modern scoring', summary: 'Tracy McGrady speaks.', url: 'https://example.com/tmac', published: '2026-12-23T12:00:00Z' }],
  });

  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'player_dossier') {
      if (!String(params?.name || '').includes('McGrady')) return { found: false };
      return {
        found: true, coverageThrough: '2026-11-28', allStars: 7,
        player: { personId: 1503, name: 'Tracy McGrady', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
        career: { Regular: { games: 938, ppg: 19.6, rpg: 5.6, apg: 4.4, careerHighPts: 62 } },
        regularHighs: [], playoffHighs: [], teams: [], honors: [],
      };
    }
    return { rows: [], events: [] };
  });
  setBrefFetcher(async url => ({ url, cached: true, html: `<h1>Tracy McGrady</h1><div id="meta"><p>(T-Mac)</p></div>` }));
  setProfileFetchers({
    wikiFetch: async () => ({
      title: 'Tracy McGrady', description: 'American basketball player',
      extract: 'Tracy McGrady is a Hall of Fame former NBA guard.',
      url: 'https://en.wikipedia.org/wiki/Tracy_McGrady',
      fetchedAt: new Date().toISOString(),
    }),
    webSearch: async () => ({ results: [] }),
  });

  const harvested = await harvestCandidates({ dayIso: '2026-12-23', focus: 'warehouse' });
  const ret = harvested.candidates.find(c => c.sourceKind === 'retired_pool');
  assert.ok(ret, 'harvests retired_pool candidate');
  assert.equal(ret.playerProfiles.length, 1, 'attaches unified Player Profile');
  assert.equal(ret.playerProfiles[0].name, 'Tracy McGrady');
  assert.ok(ret.sources.some(s => s.label.includes('Wikipedia')), 'attaches Wikipedia source link');
  assert.ok(ret.sources.some(s => s.label.includes('Basketball-Reference')), 'attaches BRef source link');
  assert.ok(ret.sources.some(s => s.label.includes('NBC')), 'attaches News source link');
  assert.ok(ret.sourceLocations.length >= 4, 'draws from multiple source locations');

  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    const out = await generateIdeas({ dayIso: '2026-12-23', focus: 'warehouse', limit: 6 });
    assert.ok(out.profilesConsulted.some(p => p.name === 'Tracy McGrady'));
    assert.ok(out.sourcesConsulted.length >= 4);
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
  }
});

test('local Wikipedia trends remain relevance-filtered and useBref opt-out / shared live BRef budget are enforced', async () => {
  const { mineVaultStories } = await import('../lib/alchemist.mjs');
  const { createBrefBudget } = await import('../lib/player-profile.mjs');

  db.setSnapshot('trends', '2026-12-23', {
    date: '2026-12-23',
    topics: [],
    wikipedia: [
      { date: '2026-12-23', team: 'Boston Celtics', change: 42, views: 21000, url: 'https://en.wikipedia.org/wiki/Boston_Celtics' },
      { date: '2026-12-23', team: 'Orlando Magic', change: 18, views: 9400, url: 'https://en.wikipedia.org/wiki/Orlando_Magic' },
    ],
    searches: [],
    videos: [],
    social: [],
  });
  db.setRetiredPool({ players: ['Tracy McGrady'] });

  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'player_dossier') {
      if (!String(params?.name || '').includes('McGrady')) return { found: false };
      return {
        found: true, coverageThrough: '2026-11-28', allStars: 7,
        player: { personId: 1503, name: 'Tracy McGrady', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
        career: { Regular: { games: 938, ppg: 19.6, careerHighPts: 62 } },
        regularHighs: [], playoffHighs: [], teams: [], honors: [],
      };
    }
    if (action === 'records' && params.kind === 'top_scoring') {
      return {
        rows: [{
          date: '2004-03-10', seasonType: 'Regular', player: 'Tracy McGrady', team: 'Orlando Magic',
          opponent: 'Washington Wizards', teamScore: 108, oppScore: 99, pts: 62, reb: 10, ast: 5,
          fgm: 20, fga: 37, matchup: 'WAS 99 at ORL 108',
          brefUrl: 'https://www.basketball-reference.com/boxscores/200403100ORL.html',
        }],
      };
    }
    return { rows: [], events: [] };
  });

  // 1. Unrelated Boston Celtics Wikipedia trend must NOT leak into a T-Mac query
  const ctx = await gatherIdeaContext('T-Mac dropping 62', { allowExternal: false });
  const wikiTexts = ctx.evidence.filter(e => e.kind === 'Wikipedia').map(e => e.text).join('\n');
  assert.doesNotMatch(wikiTexts, /Boston Celtics/, 'unrelated local team Wikipedia trends stay filtered out');

  // 2. useBref: false prevents ALL BRef fetches in both generateIdeas and mineVaultStories
  let brefFetches = 0;
  setBrefFetcher(async url => {
    brefFetches++;
    return { url, cached: false, html: `<h1>${url}</h1>` };
  });

  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    await generateIdeas({ dayIso: '2026-12-23', focus: 'warehouse', limit: 4, useBref: false });
  } finally {
    if (prevKey !== undefined) process.env.OPENROUTER_API_KEY = prevKey;
  }
  assert.equal(brefFetches, 0, 'generateIdeas({ useBref: false }) performs zero BRef fetches');

  const mockJev = async (_state, qs) => ({
    model: 'jev-1.16', cost: 0.0001,
    answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
      if (q.type === 'noul') return [k, { type: 'noul', noul: 0.9 }];
      if (q.type === 'score') return [k, { type: 'score', score: 2.5, probabilities: [0.05, 0.05, 0.3, 0.6] }];
      const keys = Object.keys(q.criteria);
      return [k, { type: 'choice', choice: keys[0], probabilities: Object.fromEntries(keys.map((c, i) => [c, i === 0 ? 0.92 : 0.08 / Math.max(1, keys.length - 1)])) }];
    })),
  });
  await mineVaultStories({ day: '12-23', limit: 2, useBref: false, jevAsk: mockJev });
  assert.equal(brefFetches, 0, 'mineVaultStories({ useBref: false }) performs zero BRef fetches');

  // 3. Shared createBrefBudget(2) strictly bounds concurrent uncached live BRef fetches to 2
  const budget = createBrefBudget(2);
  let liveCalls = 0;
  setBrefFetcher(async url => {
    const cached = url.includes('cached01');
    if (!cached) liveCalls++;
    return { url, cached, html: `<h1>${url}</h1>` };
  });
  const res = await Promise.all([
    budget.run('https://www.basketball-reference.com/players/c/cached01.html'),
    budget.run('https://www.basketball-reference.com/players/a/alpha01.html'),
    budget.run('https://www.basketball-reference.com/players/b/beta01.html'),
    budget.run('https://www.basketball-reference.com/players/g/gamma01.html'),
  ]);
  assert.equal(liveCalls, 2, 'concurrent budget.run() caps uncached live fetches at 2 while cached pages cost 0');
  assert.equal(res.filter(Boolean).length, 3);
  assert.equal(res[3], null);

  // 4. Injury records only match the injured player's own name, never another player mentioned in the note
  db.setKv('league_rosters', {
    at: '2026-12-23',
    players: [{ name: 'LeBron James', team: 'Los Angeles Lakers', jersey: '23' }],
  });
  db.setSnapshot('league', '2026-12-23', {
    date: '2026-12-23',
    injuries: [
      { team: 'Dallas Mavericks', player: 'Anthony Davis', status: 'Out', note: 'Sidelined; formerly teamed with LeBron James.' },
      { team: 'Los Angeles Lakers', player: 'LeBron James', status: 'Probable', note: 'Left foot soreness.' },
    ],
    moves: [],
  });
  const lebron = await getPlayerProfile('LeBron James', { allowExternal: false, includeBref: false });
  assert.equal(lebron.league.injuries.length, 1, 'ignores another player injury that only mentions LeBron in the note');
  assert.equal(lebron.league.injuries[0].player, 'LeBron James');
  assert.equal(lebron.league.injuries[0].status, 'Probable');
  const lebronEvidence = profileToEvidenceRecords(lebron).filter(r => r.kind === 'Injuries');
  assert.equal(lebronEvidence.length, 1);
  assert.doesNotMatch(lebronEvidence[0].text, /Dallas Mavericks|Anthony Davis/);

  // 5. Generational suffix isolation: Gary Payton II roster/games/news/trends never bleed into Gary Payton (Sr.)
  db.setRetiredPool({ players: ['Gary Payton'] });
  db.setKv('league_rosters', {
    at: '2026-12-23',
    players: [{ name: 'Gary Payton II', team: 'Golden State Warriors', jersey: '0' }],
  });
  db.setSnapshot('games', '2026-12-22', {
    date: '2026-12-22',
    games: [{
      final: true,
      away: { name: 'Warriors', score: 110 },
      home: { name: 'Suns', score: 102 },
      url: 'https://www.espn.com/nba/game/_/gameId/1',
      players: [{ name: 'Gary Payton II', team: 'GSW', pts: 14, reb: 5, ast: 2, fgm: 6, fga: 8 }],
    }],
  });
  db.setSnapshot('news', '2026-12-23', {
    items: [
      { source: 'ESPN', section: 'National', title: 'Gary Payton II sparks Warriors bench', summary: 'GP2 energy off the bench.', url: 'https://example.com/gp2', published: '2026-12-23T10:00:00Z' },
      { source: 'ESPN', section: 'National', title: 'Gary Payton reflects on 1996 DPOY run', summary: 'The Glove talks defense.', url: 'https://example.com/gp1', published: '2026-12-23T09:00:00Z' },
    ],
  });
  const gp1 = await getPlayerProfile('Gary Payton', { allowExternal: false, includeBref: false });
  assert.equal(gp1.found, true);
  assert.equal(gp1.bio.active, false, 'Gary Payton II roster entry must not mark retired Gary Payton active');
  assert.equal(gp1.league.roster, null, 'Gary Payton II roster entry must not attach to Gary Payton');
  assert.equal(gp1.league.recentGames.length, 0, 'Gary Payton II box score must not attach to Gary Payton');
  assert.equal(gp1.news.local.length, 1, 'Gary Payton II headline must not attach to Gary Payton');
  assert.match(gp1.news.local[0].title, /1996 DPOY/);

  // 6. gatherIdeaContext reuses a single Jev disambiguation call instead of invoking disambiguateQuery twice
  let jevCalls = 0;
  const countJev = async (_state, qs) => {
    jevCalls++;
    return {
      model: 'jev-1.16',
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
        if (q.type === 'noul') return [k, { type: 'noul', noul: 0.2 }];
        const keys = Object.keys(q.criteria);
        return [k, { type: 'choice', choice: keys[0], probabilities: Object.fromEntries(keys.map((c, i) => [c, i === 0 ? 0.9 : 0.1 / Math.max(1, keys.length - 1)])) }];
      })),
    };
  };
  await gatherIdeaContext('Tracy McGrady 62 points', { allowExternal: false, jevAsk: countJev });
  assert.equal(jevCalls, 1, 'disambiguateQuery runs once and is reused by gatherWarehouseAndBrefEvidence');

  // 7. Identical local + profile News articles deduplicate cleanly by canonical URL/key (no double-counting)
  db.setSnapshot('news', '2026-12-23', {
    items: Array.from({ length: 10 }, (_, idx) => ({
      source: `Outlet ${idx + 1}`,
      section: 'National',
      title: `Tracy McGrady story ${idx + 1}`,
      summary: `Long summary about Tracy McGrady scoring ${'x'.repeat(260)} item ${idx + 1}.`,
      url: `https://example.com/tmac-story-${idx + 1}`,
      published: '2026-12-23T12:00:00Z',
    })),
  });
  const dedupCtx = await gatherIdeaContext('Tracy McGrady 62 points', { allowExternal: false });
  const newsRecs = dedupCtx.evidence.filter(e => e.kind === 'News');
  const uniqueNewsUrls = new Set(newsRecs.map(e => e.url));
  assert.equal(newsRecs.length, uniqueNewsUrls.size, 'local and profile News records deduplicate to unique article URLs');

  // 8. Quick Check premise verification preserves claim-specific playoff high records even with many source kinds populated
  const { triageIdea } = await import('../lib/idea-triage.mjs');
  setWarehouseRunner(async (action, params) => {
    if (action === 'status') return { available: true };
    if (action === 'compare_players') {
      const a = {
        found: true, coverageThrough: '2026-11-28', allStars: 7,
        player: { personId: 1503, name: 'Tracy McGrady', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
        career: { Regular: { games: 938, ppg: 19.6, careerHighPts: 62 }, Playoffs: { games: 50, ppg: 22.2 } },
        regularHighs: [{ pts: 62, reb: 10, ast: 5, date: '2004-03-10', team: 'Orlando Magic', opponent: 'Washington Wizards', brefUrl: '' }],
        playoffHighs: [{ pts: 46, reb: 5, ast: 6, date: '2003-04-23', team: 'Orlando Magic', opponent: 'Detroit Pistons', brefUrl: '' }],
        teams: [{ team: 'Orlando Magic', from: '2000-01', to: '2003-04', games: 295 }], honors: [],
      };
      const b = {
        found: true, coverageThrough: '2026-11-28', allStars: 5,
        player: { personId: 77459, name: 'Pete Maravich', fromYear: 1970, toYear: 1979, brefUrl: 'https://www.basketball-reference.com/players/m/maravpe01.html' },
        career: { Regular: { games: 658, ppg: 24.2, careerHighPts: 68 }, Playoffs: { games: 26, ppg: 18.7 } },
        regularHighs: [{ pts: 68, reb: 6, ast: 6, date: '1977-02-25', team: 'New Orleans Jazz', opponent: 'New York Knicks', brefUrl: '' }],
        playoffHighs: [{ pts: 37, reb: 9, ast: 6, date: '1972-04-02', team: 'Atlanta Hawks', opponent: 'Boston Celtics', brefUrl: '' }],
        teams: [{ team: 'Atlanta Hawks', from: '1970-71', to: '1973-74', games: 302 }], honors: [],
      };
      return { found: true, a, b, headToHead: [] };
    }
    if (action === 'player_dossier') {
      const isPete = String(params?.name || '').includes('Maravich');
      return {
        found: true, coverageThrough: '2026-11-28', allStars: isPete ? 5 : 7,
        player: isPete
          ? { personId: 77459, name: 'Pete Maravich', fromYear: 1970, toYear: 1979, brefUrl: 'https://www.basketball-reference.com/players/m/maravpe01.html' }
          : { personId: 1503, name: 'Tracy McGrady', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
        career: { Regular: { games: isPete ? 658 : 938, ppg: isPete ? 24.2 : 19.6 } },
        regularHighs: [], playoffHighs: [], teams: [], honors: [],
      };
    }
    return { found: false, collisions: [] };
  });
  let seenPremiseEvidence = [];
  const triageJev = async (_state, qs) => {
    if (qs.premise) seenPremiseEvidence = qs.premise.instructions.evidence || [];
    return {
      model: 'jev-1.16', cost: 0.001,
      answers: Object.fromEntries(Object.entries(qs).map(([k, q]) => {
        if (k === 'hasStat') return [k, { type: 'noul', noul: 0.95 }];
        if (k === 'premise') return [k, { type: 'choice', choice: 'confirmed', probabilities: { confirmed: 0.96, debunked: 0.01, nuanced: 0.02, unverifiable: 0.01 } }];
        if (q.type === 'score') return [k, { type: 'score', score: 2.0, probabilities: [0.1, 0.2, 0.4, 0.3] }];
        if (q.type === 'noul') return [k, { type: 'noul', noul: k === 'dna_safetyVeto' ? 0.02 : 0.85 }];
        const keys = Object.keys(q.criteria);
        return [k, { type: 'choice', choice: keys[0], probabilities: Object.fromEntries(keys.map((c, i) => [c, i === 0 ? 0.9 : 0.1 / Math.max(1, keys.length - 1)])) }];
      })),
    };
  };
  await triageIdea({
    title: 'T-Mac 46-point playoff career high vs Pistol Pete 37-point playoff career high',
    body: 'Compare their playoff career highs.',
  }, { jevAsk: triageJev });
  assert.ok(seenPremiseEvidence.some(e => e.includes('playoff career high is 46 PTS')), 'premiseCheck receives T-Mac playoff career high');
  assert.ok(seenPremiseEvidence.some(e => e.includes('playoff career high is 37 PTS')), 'premiseCheck receives Pistol Pete playoff career high');
});

test('picking namesakes by ID keeps their cached Basketball-Reference records separate', async () => {
  setWarehouseRunner(async (action, { personId }) => {
    if (action === 'status') return { available: true };
    if (action === 'player_dossier') return { found: true, player: {
      name: 'Charles Jones', personId,
      brefUrl: 'https://www.basketball-reference.com/players/j/jonesch0' + (personId === 279 ? 1 : 2) + '.html',
    } };
  });
  const fetched = [];
  setBrefFetcher(async url => {
    fetched.push(url);
    return { url, html: '<h1>Charles Jones</h1><div id="meta"><p>Center</p></div>' };
  });
  for (const id of [279, 77178, 279]) {
    const profile = await getPlayerProfile(id, { includeWiki: false, includeWeb: false });
    assert.equal(profile.personId, id);
    assert.equal(profile.bref.url, profile.bio.brefUrl);
  }
  assert.equal(fetched.length, 2);
});
