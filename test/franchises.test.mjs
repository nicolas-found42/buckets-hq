import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  FRANCHISES,
  espnFranchiseForQuery,
  expandTeamMediaTerms,
  extractTeamMentions,
  isFullTeamPhrase,
  maskTeamPhrases,
  resolveFranchise,
  resolveFranchiseQuery,
  resolveFranchisesInText,
} from '../lib/franchises.mjs';
import { mediaReadinessFor } from '../lib/idea-scoring.mjs';

test('Hornets / Pelicans / Bobcats 3-way split resolves cleanly across year, code, URL, player career, and Jev', async () => {
  // 1. Temporal resolution on bare "Hornets"
  const h95 = await resolveFranchise('Hornets', { year: 1995 });
  assert.equal(h95.franchiseId, 'charlotte-hornets');
  assert.equal(h95.teamId, 1610612766);
  assert.equal(h95.era.bref, 'CHH');
  assert.equal(h95.ambiguous, false);

  const h06 = await resolveFranchise('Hornets', { year: 2006 });
  assert.equal(h06.franchiseId, 'new-orleans-pelicans');
  assert.equal(h06.teamId, 1610612740);
  assert.equal(h06.era.bref, 'NOK');
  assert.equal(h06.era.name, 'Oklahoma City Hornets');

  const h08 = await resolveFranchise('Hornets', { year: 2008 });
  assert.equal(h08.franchiseId, 'new-orleans-pelicans');
  assert.equal(h08.era.bref, 'NOH');
  assert.equal(h08.era.name, 'New Orleans Hornets');

  const h18 = await resolveFranchise('Hornets', { year: 2018 });
  assert.equal(h18.franchiseId, 'charlotte-hornets');
  assert.equal(h18.era.bref, 'CHO');

  // 2. BRef codes & URLs
  assert.equal((await resolveFranchise('CHH')).franchiseId, 'charlotte-hornets');
  assert.equal((await resolveFranchise('CHO')).franchiseId, 'charlotte-hornets');
  assert.equal((await resolveFranchise('NOH')).franchiseId, 'new-orleans-pelicans');
  assert.equal((await resolveFranchise('NOK')).franchiseId, 'new-orleans-pelicans');
  assert.equal((await resolveFranchise('https://www.basketball-reference.com/boxscores/200803080NOH.html')).franchiseId, 'new-orleans-pelicans');
  assert.equal((await resolveFranchise('https://www.basketball-reference.com/teams/CHH/1995.html')).era.bref, 'CHH');

  // 3. Player-career disambiguation (both canonical currentName AND historical DuckDB season_team_name labels)
  const cp3Canonical = { player: { name: 'Chris Paul' }, teams: [{ team: 'New Orleans Pelicans', from: '2005-06', to: '2010-11' }] };
  const cp3Historical = {
    player: { name: 'Chris Paul' },
    teams: [
      { team: 'Oklahoma City Hornets', from: '2005-06', to: '2006-07' },
      { team: 'New Orleans Hornets', from: '2007-08', to: '2010-11' },
    ],
  };
  const dell = { player: { name: 'Dell Curry' }, teams: [{ team: 'Charlotte Hornets', from: '1988-89', to: '1997-98' }] };
  const baronHistorical = {
    player: { name: 'Baron Davis' },
    teams: [
      { team: 'Charlotte Hornets', from: '1999-00', to: '2001-02' },
      { team: 'New Orleans Hornets', from: '2002-03', to: '2004-05' },
    ],
  };

  for (const cp3 of [cp3Canonical, cp3Historical]) {
    const withCp3 = await resolveFranchise('Hornets', { dossiers: [cp3] });
    assert.equal(withCp3.franchiseId, 'new-orleans-pelicans');
    assert.equal(withCp3.era.bref, 'NOH');
    assert.equal(withCp3.resolvedBy, 'player_career');
    assert.equal(withCp3.ambiguous, false);
  }

  const withDell = await resolveFranchise('Hornets', { dossiers: [dell] });
  assert.equal(withDell.franchiseId, 'charlotte-hornets');
  assert.equal(withDell.era.bref, 'CHH');

  const withBaron = await resolveFranchise('Hornets', { dossiers: [baronHistorical] });
  assert.equal(withBaron.ambiguous, true);
  assert.equal(withBaron.resolvedBy, 'player_split');
  assert.match(withBaron.warning, /Baron Davis played across BOTH franchises/);

  // 4. Bare "Hornets" without context stays honestly ambiguous unless Jev resolves it
  const bare = await resolveFranchise('Hornets');
  assert.equal(bare.ambiguous, true);
  assert.equal(bare.candidates.length, 3);

  const viaJev = await resolveFranchise('Hornets', {
    context: 'Chris Paul led the Hornets to Game 7 against San Antonio in the West semis',
    jevAsk: async (_state, qs) => ({
      model: 'jev-1.16',
      answers: {
        pick: { type: 'choice', choice: 'f_1', probabilities: { f_0: 0.03, f_1: 0.95, f_2: 0.02 } },
      },
    }),
  });
  assert.equal(viaJev.franchiseId, 'new-orleans-pelicans');
  assert.equal(viaJev.resolvedBy, 'jev');
  assert.equal(viaJev.ambiguous, false);
});

test('handles all historical renames, relocations, defunct franchises, and cross-system abbreviations', async () => {
  // Baltimore Bullets I (1947-54, BLB) vs II (1963-73, BAL -> Wizards)
  const b48 = await resolveFranchise('Baltimore Bullets', { year: 1948 });
  assert.equal(b48.franchiseId, 'baltimore-bullets-1947');
  assert.equal(b48.era.bref, 'BLB');
  const b70 = await resolveFranchise('Baltimore Bullets', { year: 1970 });
  assert.equal(b70.franchiseId, 'washington-wizards');
  assert.equal(b70.era.bref, 'BAL');

  // Denver Nuggets 1949-50 (DNN) vs modern (DEN)
  assert.equal((await resolveFranchise('Denver Nuggets', { year: 1949 })).era.bref, 'DNN');
  assert.equal((await resolveFranchise('Denver Nuggets', { year: 2023 })).era.bref, 'DEN');

  // Syracuse Nationals, Fort Wayne Pistons, New York Nets, SuperSonics, ESPN codes
  const syr = await resolveFranchise('SYR');
  assert.equal(syr.franchiseId, 'philadelphia-76ers');
  assert.equal(syr.era.name, 'Syracuse Nationals');

  const ftw = await resolveFranchise('Fort Wayne Pistons');
  assert.equal(ftw.franchiseId, 'detroit-pistons');
  assert.equal(ftw.era.bref, 'FTW');

  const nyn = await resolveFranchise('NYN');
  assert.equal(nyn.franchiseId, 'brooklyn-nets');
  assert.equal(nyn.era.name, 'New York Nets');

  const espnNo = await resolveFranchise('NO', { year: 2006 });
  assert.equal(espnNo.franchiseId, 'new-orleans-pelicans');
  assert.equal(espnNo.era.bref, 'NOK');

  assert.equal((await resolveFranchise('GS')).franchiseId, 'golden-state-warriors');
  assert.equal((await resolveFranchise('SA')).franchiseId, 'san-antonio-spurs');
  assert.equal((await resolveFranchise('UTAH')).franchiseId, 'utah-jazz');
  assert.equal((await resolveFranchise('WSH')).franchiseId, 'washington-wizards');

  // Free-text resolution associates each mention with its own local year/date
  const multi = await resolveFranchisesInText('How do the 2008 New Orleans Hornets compare to the 1995 Charlotte Hornets?');
  assert.equal(multi.resolutions.length, 2);
  assert.equal(multi.resolutions[0].franchiseId, 'new-orleans-pelicans');
  assert.equal(multi.resolutions[0].era.bref, 'NOH');
  assert.equal(multi.resolutions[1].franchiseId, 'charlotte-hornets');
  assert.equal(multi.resolutions[1].era.bref, 'CHH');
  assert.ok(multi.notes.length >= 2);
  assert.match(multi.contextBlock, /2014 NBA history transfer/);

  const multiBare = await resolveFranchisesInText('Compare the 1995 Hornets to the 2008 Hornets');
  assert.deepEqual(multiBare.resolutions.map(r => `${r.franchiseId}:${r.era.bref}`), [
    'charlotte-hornets:CHH',
    'new-orleans-pelicans:NOH',
  ]);

  // Full dates & season strings distinguish pre-relocation vs post-relocation eras within relocation years
  assert.equal((await resolveFranchisesInText('Thunder 2008-11-01')).resolutions[0].era.bref, 'OKC');
  assert.equal((await resolveFranchisesInText('SuperSonics 2008-04-16')).resolutions[0].era.bref, 'SEA');
  assert.equal((await resolveFranchisesInText('Lakers 1960-11-01')).resolutions[0].era.bref, 'LAL');
  assert.equal((await resolveFranchisesInText('Lakers 1960-03-15')).resolutions[0].era.bref, 'MNL');
  assert.equal((await resolveFranchisesInText('Hornets 2002-04-10')).resolutions[0].era.bref, 'CHH');
  assert.equal((await resolveFranchisesInText('Hornets 2002-11-01')).resolutions[0].era.bref, 'NOH');
  assert.equal((await resolveFranchisesInText('Hornets 2005-04-15')).resolutions[0].era.bref, 'NOH');
  assert.equal((await resolveFranchisesInText('Hornets 2005-11-01')).resolutions[0].era.bref, 'NOK');
  assert.equal((await resolveFranchisesInText('Hornets 2014-10-29')).resolutions[0].era.bref, 'CHO');
  assert.equal((await resolveFranchisesInText('Bobcats 2014-04-20')).resolutions[0].era.bref, 'CHA');
  assert.equal((await resolveFranchise('Thunder 2008-09')).era.bref, 'OKC');
  assert.equal((await resolveFranchise('Thunder 2008')).era.bref, 'OKC');

  // Ambiguous multi-word phrases stay ambiguous through extraction so resolution uses full temporal context
  assert.deepEqual(extractTeamMentions('Washington Capitols 1948-04-01'), ['Washington Capitols']);
  const wsc48 = await resolveFranchisesInText('Washington Capitols 1948-04-01');
  assert.equal(wsc48.resolutions[0].franchiseId, 'washington-capitols');
  assert.equal(wsc48.resolutions[0].era.bref, 'WSC');
  const wsa70 = await resolveFranchisesInText('Washington Capitols 1970-02-01');
  assert.equal(wsa70.resolutions[0].franchiseId, 'virginia-squires');
  assert.equal(wsa70.resolutions[0].era.bref, 'WSA');
  const blb48 = await resolveFranchisesInText('Baltimore Bullets 1948-04-21');
  assert.equal(blb48.resolutions[0].franchiseId, 'baltimore-bullets-1947');
  assert.equal(blb48.resolutions[0].era.bref, 'BLB');
  const dnn49 = await resolveFranchisesInText('Denver Nuggets 1949-11-10');
  assert.equal(dnn49.resolutions[0].franchiseId, 'denver-nuggets-1949');
  assert.equal(dnn49.resolutions[0].era.bref, 'DNN');
  const bareNuggets49 = await resolveFranchisesInText('Nuggets 1949-11-10');
  assert.equal(bareNuggets49.resolutions[0].franchiseId, 'denver-nuggets-1949');
  assert.equal(bareNuggets49.resolutions[0].era.bref, 'DNN');
  const bareNuggets23 = await resolveFranchisesInText('Nuggets 2023-06-12');
  assert.equal(bareNuggets23.resolutions[0].franchiseId, 'denver-nuggets');
  assert.equal(bareNuggets23.resolutions[0].era.bref, 'DEN');

  // Cross-system code collisions check temporal compatibility before preferring a modern BRef code
  const mil53 = await resolveFranchise('MIL 1953');
  assert.equal(mil53.franchiseId, 'atlanta-hawks');
  assert.equal(mil53.era.bref, 'MLH');
  const was48 = await resolveFranchise('WAS 1948');
  assert.equal(was48.franchiseId, 'washington-capitols');
  assert.equal(was48.era.bref, 'WSC');
  const phi55 = await resolveFranchise('PHI 1955');
  assert.equal(phi55.franchiseId, 'golden-state-warriors');
  assert.equal(phi55.era.bref, 'PHW');
  const chi61 = await resolveFranchise('CHI 1961');
  assert.equal(chi61.franchiseId, 'washington-wizards');
  assert.equal(chi61.era.bref, 'CHP');

  // Shared MCP/API query entrypoint routes multi-team sentences through resolveFranchisesInText
  const twoTeams = await resolveFranchiseQuery('Lakers vs Celtics');
  assert.equal(twoTeams.mode, 'text');
  assert.deepEqual(twoTeams.resolutions.map(r => r.franchiseId), ['los-angeles-lakers', 'boston-celtics']);

  const twoHornets = await resolveFranchiseQuery('Compare the 1995 Hornets to the 2008 Hornets');
  assert.equal(twoHornets.mode, 'text');
  assert.deepEqual(twoHornets.resolutions.map(r => r.era.bref), ['CHH', 'NOH']);

  const singleCode = await resolveFranchiseQuery('NOH');
  assert.equal(singleCode.mode, 'single');
  assert.equal(singleCode.resolution.franchiseId, 'new-orleans-pelicans');

  // Player names containing team nicknames (e.g. Magic Johnson, Thunder Dan) never trigger false franchises
  const magicLakers = await resolveFranchiseQuery('Magic Johnson and the Lakers in 1991');
  assert.equal(magicLakers.mode, 'single');
  assert.equal(magicLakers.resolution.franchiseId, 'los-angeles-lakers');
  assert.equal(magicLakers.resolution.era.bref, 'LAL');

  const thunderDan = await resolveFranchiseQuery('Thunder Dan and the Suns in 1993');
  assert.equal(thunderDan.mode, 'single');
  assert.equal(thunderDan.resolution.franchiseId, 'phoenix-suns');

  const realMagic = await resolveFranchiseQuery('Orlando Magic 1995');
  assert.equal(realMagic.mode, 'single');
  assert.equal(realMagic.resolution.franchiseId, 'orlando-magic');

  // Media-readiness expands current full names ("Los Angeles Lakers" -> "Lakers") while keeping
  // ambiguous city-qualified eras ("New Orleans Hornets") separate from Charlotte photos.
  assert.deepEqual(expandTeamMediaTerms(['Los Angeles Lakers']), ['Los Angeles Lakers', 'Lakers']);
  assert.deepEqual(expandTeamMediaTerms(['New Orleans Hornets']), ['New Orleans Hornets']);
  const lakersTeams = extractTeamMentions('Los Angeles Lakers arena history');
  const mediaHit = mediaReadinessFor(
    { headline: 'Los Angeles Lakers arena history', players: [], teams: lakersTeams },
    {
      assets: [{ kind: 'photo', file: 'photos/lakers-arena.jpg', title: 'Lakers arena', rights: 'free' }],
      youtubeVideos: [{ title: 'Lakers arena history', source: 'NBA', url: 'https://yt.example/1', views: 50000 }],
    },
  );
  assert.equal(mediaHit.level, 'local_ready');
  assert.equal(mediaHit.localPhotos.length, 1);
  assert.equal(mediaHit.youtubeClips.length, 1);

  const nohNoCross = mediaReadinessFor(
    { headline: 'New Orleans Hornets 2008', players: [], teams: extractTeamMentions('New Orleans Hornets 2008') },
    { assets: [{ kind: 'photo', file: 'photos/charlotte-hornets.jpg', title: 'Charlotte Hornets', rights: 'free' }] },
  );
  assert.equal(nohNoCross.localPhotos.length, 0);

  // Shared historical nicknames disambiguate cleanly across NBA & ABA eras
  const wat50 = await resolveFranchisesInText('Hawks 1950-01-01');
  assert.equal(wat50.resolutions[0].franchiseId, 'waterloo-hawks');
  assert.equal(wat50.resolutions[0].era.bref, 'WAT');
  const stl58 = await resolveFranchisesInText('Hawks 1958-04-12');
  assert.equal(stl58.resolutions[0].franchiseId, 'atlanta-hawks');
  assert.equal(stl58.resolutions[0].era.bref, 'STL');
  const hsm68 = await resolveFranchisesInText('Mavericks 1968-01-01');
  assert.equal(hsm68.resolutions[0].franchiseId, 'spirits-of-st-louis');
  assert.equal(hsm68.resolutions[0].era.bref, 'HSM');
  assert.equal(hsm68.resolutions[0].league, 'ABA');
  const dal11 = await resolveFranchisesInText('Mavericks 2011-06-12');
  assert.equal(dal11.resolutions[0].franchiseId, 'dallas-mavericks');
  assert.equal(dal11.resolutions[0].era.bref, 'DAL');
  const rkt70 = await resolveFranchise('Rockets', { year: 1970 });
  assert.equal(rkt70.ambiguous, true);
  const rkt95 = await resolveFranchise('Rockets', { year: 1995 });
  assert.equal(rkt95.franchiseId, 'houston-rockets');
  assert.equal(rkt95.era.bref, 'HOU');

  // ABA/NBA merger-spanning eras report ABA before 1976 and NBA from 1976 onward
  const nets74 = await resolveFranchiseQuery('New York Nets 1974');
  assert.equal(nets74.mode, 'single');
  assert.equal(nets74.resolution.league, 'ABA');
  assert.equal(nets74.resolution.era.bref, 'NYA');
  const nets76Nba = await resolveFranchiseQuery('New York Nets 1976-10-22');
  assert.equal(nets76Nba.resolution.league, 'NBA');
  assert.equal(nets76Nba.resolution.era.bref, 'NYN');
  assert.equal((await resolveFranchiseQuery('Indiana Pacers 1973')).resolution.league, 'ABA');
  assert.equal((await resolveFranchiseQuery('Indiana Pacers 1998')).resolution.league, 'NBA');
  assert.equal((await resolveFranchiseQuery('San Antonio Spurs 1975')).resolution.league, 'ABA');
  assert.equal((await resolveFranchiseQuery('Denver Nuggets 1975')).resolution.league, 'ABA');
  assert.equal((await resolveFranchiseQuery('Denver Nuggets 2023')).resolution.league, 'NBA');

  // ESPN uniform lookup routes New Orleans Hornets -> Pelicans (NO) and Bobcats -> Hornets (CHA)
  // without leaking DuckDB/BRef historical abbreviations (MIL/NYK/PHI/CHI) into active ESPN matching.
  assert.equal(espnFranchiseForQuery('New Orleans Hornets #3 jersey').targetNickname, 'pelicans');
  assert.equal(espnFranchiseForQuery('Charlotte Bobcats #3 jersey').targetNickname, 'hornets');
  assert.equal(espnFranchiseForQuery('Seattle SuperSonics #20 jersey').targetNickname, 'thunder');
  assert.equal(espnFranchiseForQuery('Baltimore Bullets #41 jersey').targetNickname, 'wizards');
  assert.equal(espnFranchiseForQuery('Hornets #3 jersey'), null);
  assert.deepEqual(espnFranchiseForQuery('Atlanta Hawks #11 jersey').abbrs, ['ATL']);
  assert.deepEqual(espnFranchiseForQuery('Brooklyn Nets #7 jersey').abbrs, ['BKN', 'NJ']);
  assert.deepEqual(espnFranchiseForQuery('Golden State Warriors #30 jersey').abbrs, ['GS']);
  assert.deepEqual(espnFranchiseForQuery('Washington Wizards #0 jersey').abbrs, ['WSH']);

  // Registry integrity: all 30 active NBA franchises present + team phrase masking clean
  assert.equal(FRANCHISES.filter(f => f.active).length, 30);
  assert.equal(isFullTeamPhrase('Fort Wayne Pistons'), true);
  assert.equal(isFullTeamPhrase('New Orleans/Oklahoma City Hornets'), true);
  assert.equal(maskTeamPhrases('Syracuse Nationals beat Fort Wayne Pistons').trim(), 'beat');
  assert.deepEqual(extractTeamMentions('New Orleans Hornets vs Charlotte Bobcats'), ['New Orleans Hornets', 'Charlotte Bobcats']);
});
