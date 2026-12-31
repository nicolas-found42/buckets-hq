import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import {
  canonicalBrefUrl, extractTables, isBrefUrl, parseBoxScore, parsePlayerPage,
  parseSchedulePage, readBrefPage, revealBrefHtml, setBrefFetcher,
} from '../lib/bref.mjs';
import {
  WAREHOUSE_ARCHETYPES, canonicalPlayerName, extractDates, extractPlayerMentions,
  formatComparisonFact, formatDossierFact, setWarehouseRunner, warehouseArchetypes,
  warehousePath, warehouseRecords, warehouseRecordsBundle,
} from '../lib/warehouse.mjs';

afterEach(() => {
  setBrefFetcher(null);
  setWarehouseRunner(null);
});

test('BRef URL validation allows official pages and blocks robots-disallowed & SSRF URLs', () => {
  assert.equal(isBrefUrl('https://www.basketball-reference.com/boxscores/200403100ORL.html'), true);
  assert.equal(isBrefUrl('https://m.basketball-reference.com/boxscores/200403100ORL.html'), true);
  assert.equal(isBrefUrl('https://evil.example/boxscores/200403100ORL.html'), false);

  assert.equal(
    canonicalBrefUrl('https://basketball-reference.com/boxscores/200403100ORL.html').url,
    'https://www.basketball-reference.com/boxscores/200403100ORL.html',
  );
  assert.equal(
    canonicalBrefUrl('https://m.basketball-reference.com/boxscores/200403100ORL.html').url,
    'https://www.basketball-reference.com/boxscores/200403100ORL.html',
  );
  assert.equal(
    canonicalBrefUrl('/players/m/mcgratr01.html').url,
    'https://www.basketball-reference.com/players/m/mcgratr01.html',
  );
  // Disallowed by BRef robots.txt
  assert.throws(() => canonicalBrefUrl('https://www.basketball-reference.com/players/m/mcgratr01/gamelog/2004/'), /robots\.txt/);
  assert.throws(() => canonicalBrefUrl('https://www.basketball-reference.com/players/m/mcgratr01/splits/'), /robots\.txt/);
  assert.throws(() => canonicalBrefUrl('https://www.basketball-reference.com/players/m/mcgratr01/shooting/2004/'), /robots\.txt/);
  // SSRF / traversal / wrong protocol
  assert.throws(() => canonicalBrefUrl('http://www.basketball-reference.com/boxscores/200403100ORL.html'), /Only https/);
  assert.throws(() => canonicalBrefUrl('https://www.basketball-reference.com/boxscores/../gamelog/2004'), /Invalid/);
  assert.throws(() => canonicalBrefUrl('https://127.0.0.1/boxscores/200403100ORL.html'), /Only https/);
});

test('BRef HTML parser strips scripts before uncommenting, ignores data-id=, and produces inline-labeled excerpts', () => {
  const html = `<!doctype html><html><head><title>WAS at ORL</title><script>var x = "<!-- <table id='fake'></table> -->";</script></head><body>
    <h1>Washington Wizards at Orlando Magic Box Score, March 10, 2004</h1>
    <!--
    <table data-id="wrong-id" id="line_score">
      <tbody>
        <tr><th data-stat="team">WAS</th><td data-stat="1">14</td><td data-stat="2">26</td><td data-stat="3">32</td><td data-stat="4">27</td><td data-stat="T">99</td></tr>
        <tr><th data-stat="team">ORL</th><td data-stat="1">15</td><td data-stat="2">34</td><td data-stat="3">32</td><td data-stat="4">27</td><td data-stat="T">108</td></tr>
      </tbody>
    </table>
    -->
    <table data-table-id="nope" id="box-ORL-game-basic">
      <tbody>
        <tr><th data-stat="player" data-append-csv="mcgratr01"><a href="/players/m/mcgratr01.html">Tracy McGrady</a></th><td data-stat="mp">45:50</td><td data-stat="fg">20</td><td data-stat="fga">37</td><td data-stat="fg3">5</td><td data-stat="fg3a">14</td><td data-stat="ft">17</td><td data-stat="fta">26</td><td data-stat="trb">10</td><td data-stat="ast">5</td><td data-stat="stl">1</td><td data-stat="blk">0</td><td data-stat="pts">62</td><td data-stat="plus_minus">+11</td></tr>
      </tbody>
    </table>
  </body></html>`;

  assert.equal(revealBrefHtml(html).includes('fake'), false);
  const tables = extractTables(html);
  assert.equal(tables.has('line_score'), true);
  assert.equal(tables.has('wrong-id'), false);
  assert.equal(tables.has('nope'), false);

  const parsed = parseBoxScore(html, 'https://www.basketball-reference.com/boxscores/200403100ORL.html');
  assert.equal(parsed.date, '2004-03-10');
  assert.equal(parsed.lineScore[0].total, 99);
  assert.equal(parsed.lineScore[1].total, 108);
  assert.equal(parsed.teams[0].players[0].player, 'Tracy McGrady');
  assert.equal(parsed.teams[0].players[0].pts, 62);
  assert.match(parsed.text, /Tracy McGrady \(ORL, 2004-03-10\): 62 PTS, 10 REB, 5 AST/);
});

test('BRef player page & schedule parser extract career highs and box-score links', async () => {
  const playerHtml = `<h1>Tracy McGrady</h1><!--
    <table id="highs-reg-season"><tfoot><tr><td data-stat="pts">62</td><td data-stat="trb">17</td><td data-stat="ast">13</td></tr></tfoot></table>
    <table id="highs-playoffs"><tfoot><tr><td data-stat="pts">46</td><td data-stat="trb">13</td><td data-stat="ast">13</td></tr></tfoot></table>
  -->`;
  const p = parsePlayerPage(playerHtml, 'https://www.basketball-reference.com/players/m/mcgratr01.html');
  assert.equal(p.regHighs.pts, '62');
  assert.equal(p.poHighs.pts, '46');
  assert.match(p.text, /Regular-Season Career Highs.*62 PTS/);

  const schedHtml = `<h1>1976-77 Schedule</h1><table id="schedule"><tbody><tr><td data-stat="date_game">Fri, Feb 25, 1977</td><td data-stat="visitor_team_name">New York Knicks</td><td data-stat="visitor_pts">107</td><td data-stat="home_team_name">New Orleans Jazz</td><td data-stat="home_pts">124</td><td data-stat="box_score_text"><a href="/boxscores/197702250NOJ.html">Box Score</a></td></tr></tbody></table>`;
  const s = parseSchedulePage(schedHtml, 'https://www.basketball-reference.com/leagues/NBA_1977_games.html');
  assert.equal(s.games.length, 1);
  assert.equal(s.games[0].boxUrl, 'https://www.basketball-reference.com/boxscores/197702250NOJ.html');

  setBrefFetcher(async () => ({ html: playerHtml, cached: true, url: 'https://www.basketball-reference.com/players/m/mcgratr01.html' }));
  const page = await readBrefPage('https://www.basketball-reference.com/players/m/mcgratr01.html');
  assert.equal(page.by, 'Basketball-Reference (cached)');
  assert.match(page.text, /62 PTS/);
});

test('Warehouse nickname/alias extraction, date parsing, compact fact formatting, and HQ_ROOT isolation', () => {
  assert.equal(canonicalPlayerName('T-Mac'), 'Tracy McGrady');
  assert.equal(canonicalPlayerName("Pistol Pete's"), 'Pete Maravich');

  const query = "Pistol Pete vs. T-Mac — Pete Maravich's 68-point night against New York on February 25, 1977, and T-Mac's career high";
  const mentions = extractPlayerMentions(query);
  const names = mentions.resolved.map(r => r.canonical);
  assert.ok(names.includes('Pete Maravich'), 'resolves Pistol Pete');
  assert.ok(names.includes('Tracy McGrady'), 'resolves T-Mac');

  // Single-player alias queries must not duplicate the alias phrase, and team names must not attach to 2-word names
  assert.deepEqual(extractPlayerMentions('Pistol Pete career high').resolved.map(r => r.canonical), ['Pete Maravich']);
  assert.deepEqual(extractPlayerMentions('Tracy McGrady Orlando Magic 62').resolved.map(r => r.canonical), ['Tracy McGrady']);

  const dates = extractDates(query);
  assert.deepEqual(dates, ['1977-02-25']);

  const mockA = {
    found: true, coverageThrough: '2026-11-28', allStars: 5,
    player: { name: 'Pete Maravich', fromYear: 1970, toYear: 1980, brefUrl: 'https://www.basketball-reference.com/players/m/maravpe01.html' },
    career: { Regular: { games: 658, ppg: 24.2, rpg: 4.2, apg: 5.4, careerHighPts: 68 } },
    regularHighs: [{ pts: 68, reb: 6, ast: 6, fgm: 26, fga: 43, ftm: 16, fta: 19, date: '1977-02-25', team: 'New Orleans Jazz', opponent: 'New York Knicks', awayAbbr: 'NYK', awayScore: 107, homeAbbr: 'NOJ', homeScore: 124, brefUrl: 'https://www.basketball-reference.com/boxscores/197702250NOJ.html' }],
  };
  const mockB = {
    found: true, coverageThrough: '2026-11-28', allStars: 7,
    player: { name: 'Tracy McGrady', fromYear: 1997, toYear: 2012, brefUrl: 'https://www.basketball-reference.com/players/m/mcgratr01.html' },
    career: { Regular: { games: 938, ppg: 19.6, rpg: 5.6, apg: 4.4, careerHighPts: 62 } },
    regularHighs: [{ pts: 62, reb: 10, ast: 5, fgm: 20, fga: 37, fg3m: 5, fg3a: 14, ftm: 17, fta: 26, date: '2004-03-10', team: 'Orlando Magic', opponent: 'Washington Wizards', awayAbbr: 'WAS', awayScore: 99, homeAbbr: 'ORL', homeScore: 108, brefUrl: 'https://www.basketball-reference.com/boxscores/200403100ORL.html' }],
  };

  const fB = formatDossierFact(mockB, 'T-Mac');
  assert.ok(fB.text.length < 460, 'fits inside idea-evidence 500-char clean() cap');
  assert.match(fB.text, /Tracy McGrady \("T-Mac"\) regular-season career high is 62 PTS on 2004-03-10/);
  assert.match(fB.text, /938 regular-season games/);

  const pair = formatComparisonFact(mockA, mockB, 'Pistol Pete', 'T-Mac');
  assert.ok(pair.text.length < 460, 'paired comparison fits inside 500-char clean() cap');
  assert.match(pair.text, /Pete Maravich \(Pistol Pete\) scored 68 PTS on 1977-02-25/);
  assert.match(pair.text, /Tracy McGrady \(T-Mac\) scored 62 PTS on 2004-03-10/);

  // Strict HQ_ROOT isolation: never leaks host Application Support DB when HQ_ROOT is set
  const prevRoot = process.env.HQ_ROOT, prevWh = process.env.NBA_WAREHOUSE_PATH;
  try {
    process.env.HQ_ROOT = '/tmp/nonexistent-hq-test-root-xyz';
    delete process.env.NBA_WAREHOUSE_PATH;
    assert.equal(warehousePath(), null);
  } finally {
    if (prevRoot === undefined) delete process.env.HQ_ROOT; else process.env.HQ_ROOT = prevRoot;
    if (prevWh === undefined) delete process.env.NBA_WAREHOUSE_PATH; else process.env.NBA_WAREHOUSE_PATH = prevWh;
  }
});

test('warehouseRecordsBundle loads all 22 categories in one worker pass and warms per-category caches', async () => {
  assert.equal(WAREHOUSE_ARCHETYPES.length, 18);
  for (const k of ['draft_steals', 'playoff_risers', 'triple_double_monsters', 'five_by_five', 'suitcase_journeymen', 'ot_marathons', 'franchise_lifers']) {
    assert.ok(WAREHOUSE_ARCHETYPES.includes(k), `missing archetype ${k}`);
  }
  const calls = [];
  setWarehouseRunner(async (action, params) => {
    calls.push(action);
    if (action === 'records_bundle') {
      return {
        limit: params.limit,
        queryMs: 42,
        records: { top_scoring: [{ player: 'Wilt Chamberlain', pts: 100 }], upsets: [], mvp_races: [], salaries: [] },
        archetypes: Object.fromEntries(WAREHOUSE_ARCHETYPES.map(k => [k, [{ kind: k }]])),
      };
    }
    throw new Error(`unexpected individual worker call: ${action}`);
  });
  const first = await warehouseRecordsBundle(15);
  assert.equal(first.cached, false);
  assert.equal(first.records.top_scoring[0].pts, 100);
  assert.deepEqual(calls, ['records_bundle']);

  // Second bundle call and individual category lookups must hit the warmed cache with zero extra worker calls
  const second = await warehouseRecordsBundle(15);
  assert.equal(second.cached, true);
  const topScoring = await warehouseRecords('top_scoring', 15);
  assert.equal(topScoring.rows[0].pts, 100);
  const steals = await warehouseArchetypes('draft_steals', 15, 0);
  assert.equal(steals.rows[0].kind, 'draft_steals');
  assert.deepEqual(calls, ['records_bundle']);
});
