// Research accumulates by player. Rates, rankings and current state are snapshots,
// so never concatenate totals or mix two different game counts in a season.
import { samePage } from './web.mjs';
import { categories } from '../dashboard/player-slots.js';

const distinct = rows => [...new Set(rows)];
const present = value => value != null && value !== '' && (!Array.isArray(value) || value.length);
function fill(fresh, old) {
  const result = { ...old };
  for (const [key, value] of Object.entries(fresh || {})) {
    if (present(value) || !(key in result)) result[key] = value;
  }
  return result;
}

function union(fresh = [], old = [], key = JSON.stringify) {
  const seen = new Map();
  for (const row of [...fresh, ...old]) {
    const id = key(row);
    if (!seen.has(id)) seen.set(id, row);
  }
  return [...seen.values()];
}

export function sourcesByPage(...lists) {
  const pages = new Map();
  for (const row of lists.flat()) {
    if (!row?.url) continue;
    const key = samePage(row.url);
    const prev = pages.get(key);
    // Callers supply fresh observations first. A long cached snippet
    // cannot override a shorter correction, but can fill a missing field.
    const item = fill(prev, row);
    if (row.topics) item.topics = distinct([...(item.topics || []), ...row.topics]);
    pages.set(key, item);
  }
  return [...pages.values()];
}

export function discoveryArchive(sources, manifest, previous) {
  // Full article bodies already live in the player-articles cache.
  const citations = (manifest || []).map(({ id, text, ...citation }) => citation);
  return sourcesByPage(sources, citations, previous).map(item => ({
    ...item, category: categories.includes(item.category) ? item.category : categories[1],
  }));
}

export function retainProfile(profile, saved) {
  if (!saved) return;
  // A full official leaderboard supersedes the previous ranking. When
  // coverage shrinks or disappears the older observations are still useful.
  profile.highHistory = [...(saved.highHistory || [])];
  for (const [scope,key] of [['Regular','regularHighs'],['Playoffs','playoffHighs']]) {
    const previous = saved[key] || [], current = profile[key] || [];
    const complete = current.length && profile.career?.[scope]?.games >= (saved.career?.[scope]?.games ?? 0);
    if (complete) {
      const displaced = previous.filter(old => !current.some(g => g.date === old.date && g.pts === old.pts));
      profile.highHistory = union(displaced.map(g => ({...g, scope})), profile.highHistory);
    } else {
      profile[key] = union(current, previous, g => [g.date,g.team,g.opponent].join('|')).sort((a,b) => b.pts-a.pts);
    }
  }
  const roster = profile.league?.rosterAvailable === false ? saved.league?.roster : profile.league?.roster;
  for (const key of ['bio', 'history', 'news', 'trends', 'media', 'league', 'wikipedia', 'bref', 'draft', 'career', 'aba', 'salaries']) {
    if (!saved[key]) continue;
    if (!profile[key]) profile[key] = saved[key];
    else if (!Array.isArray(profile[key]) && typeof profile[key] === 'object') profile[key] = fill(profile[key], saved[key]);
  }
  // A complete roster can explicitly clear a team or jersey. Keep the prior
  // observation as history, not as evidence of current membership.
  profile.league.roster = roster ?? null;
  profile.bio.currentTeam = roster?.team ?? null;
  profile.bio.currentJersey = roster?.jersey ?? null;
  if (roster) profile.bio.active = true;
  const prior = saved.league?.roster;
  if (prior && (prior.team !== roster?.team || prior.jersey !== roster?.jersey)) {
    profile.league.rosterHistory = union([prior], saved.league.rosterHistory);
  }
  for (const [section, keys] of Object.entries({
    bio: ['aliases', 'accolades'], history: ['milestones'], news: ['local', 'web'],
    trends: ['videos', 'searches', 'social', 'teamWiki'], league: ['moves', 'injuries', 'recentGames'],
    bref: ['preNBA'], media: ['localPhotos', 'localClips'],
  })) {
    for (const key of keys) {
      if (!saved[section]?.[key]?.length) continue;
      const rows = profile[section][key], prior = saved[section][key];
      profile[section][key] = ['local','web','videos'].includes(key) && [...rows,...prior].every(r => r.url)
        ? sourcesByPage(rows, prior) : union(rows, prior);
    }
  }
  profile.teams = union(profile.teams, saved.teams, r => r.team);
  profile.sourcesConsulted = union(profile.sourcesConsulted, saved.sourcesConsulted, r => r.name);
  profile.honors = union(profile.honors, saved.honors, r => [r.honor,r.team].join('|'));
  profile.topAwardVotes = union(profile.topAwardVotes, saved.topAwardVotes);
  for (const key of ['mvps', 'allStars']) profile[key] = Math.max(profile[key] || 0, saved[key] || 0);
}

// The scoring leaderboard only returns five rows. Its history also holds
// superseded scores, so check displaced games against the full log before
// prepareStats reduces that log to aggregates.
export function confirmedScoringGames(profile, games) {
  if (!profile.highHistory?.length) return [];
  const log=new Map((games || []).filter(g=>g.scope==='Regular' && g.gameId!=null).map(g=>[g.gameId,g]));
  return profile.highHistory.filter(high=>{
    if (high.scope!=='Regular' || profile.regularHighs?.some(g=>g.gameId===high.gameId)) return false;
    const game=log.get(high.gameId);
    return game && high.date===game.date && high.pts===game.pts &&
      high.team===game.team && high.opponent===game.opponentName;
  });
}

export function retainStats(stats, saved) {
  if (!saved) return stats;
  const season = row => row.scope + ':' + row.yr;
  const games = rows => rows.reduce((n, r) => n + r.g, 0);
  const lines = [];
  for (const id of distinct([...saved.lines, ...stats.lines].map(season))) {
    const old = saved.lines.filter(r => season(r) === id);
    const fresh = stats.lines.filter(r => season(r) === id);
    if (games(old) > games(fresh)) lines.push(...old);
    else for (const row of fresh) {
      const prev = old.find(r => r.tm === row.tm && r.g === row.g);
      if (prev) {
        row.last = [prev.last, row.last].filter(Boolean).sort().at(-1) || '';
        row.honors = union(row.honors, prev.honors);
      }
      lines.push(row);
    }
  }
  stats.lines = lines.sort((a,b) => a.yr - b.yr || (a.last || '9999').localeCompare(b.last || '9999'));
  if (games(stats.lines) !== games(saved.lines)) {
    // Historical rows can carry a career rank computed at the earlier cutoff.
    for (const row of lines) if (saved.lines.includes(row)) {
      for (const key of ['points_rank', 'ppg_rank', 'wins_rank']) delete row[key];
    }
  }
  for (const [scope, record] of Object.entries(stats.records)) {
    const old = saved.records?.[scope];
    if (!old) continue;
    // Trust a new snapshot that still covers the previous games, even
    // when the official correction lowers a high or a threshold count.
    const dates = new Set(record.dates);
    // Older profiles only stored the dates of the high games themselves.
    const knownDates = old.dates ?? Object.values(old.highs).map(g => g?.date).filter(Boolean);
    if (record.games < old.games || knownDates.some(date => !dates.has(date))) {
      stats.records[scope] = old;
      continue;
    }
    const priorDates = new Set(old.dates);
    for (const [key, game] of Object.entries(old.highs)) {
      if (!game) continue;
      // A game can still be present while one box score column is missing.
      // Carry forward the union of observed dates so repeated partial refreshes
      // cannot turn a temporary gap into a confirmed downward correction.
      const previousGaps = new Set(old.missingDates?.[key]);
      const gaps = record.missingDates[key];
      const stillMissing = gaps.filter(date => old.dates && (!priorDates.has(date) || previousGaps.has(date)));
      if (stillMissing.length === gaps.length && record.highs[key]) continue;
      record.missingDates[key] = stillMissing;
      if (!record.highs[key] || record.highs[key][key] < game[key]) record.highs[key] = game;
      if (key === 'pts') record.thresholds = record.thresholds.map((n,i) => Math.max(n, old.thresholds[i]));
    }
  }
  for (const key of ['comps', 'teammates', 'opponents']) {
    if (saved[key]) stats[key] = union(stats[key], saved[key], r => r.pid ?? r.name ?? r.player);
  }
  stats.series = union(stats.series, saved.series, r => [r.yr,r.team,r.opponent].join('|'));
  stats.votes = union(stats.votes, saved.votes, r => r.yr);
  stats.honors = union(stats.honors, saved.honors, r => [r.yr,r.honor,r.honor_team].join('|'));
  if (saved.jerseys) stats.jerseys = union(stats.jerseys, saved.jerseys);
  if (saved.moves) stats.moves = union(stats.moves, saved.moves).sort((a,b) => String(a.date).localeCompare(String(b.date)));
  return fill(stats, saved);
}

// Keep previous readings separately so an updated interpretation can replace
// the displayed one without destroying its earlier wording or citation.
export function retainFindings(next, saved, invalidated = new Set()) {
  if (!saved) return;
  const earlier = [...(saved.earlier || [])];
  function compare(label, old, current) {
    if (old && current && JSON.stringify(old) !== JSON.stringify(current)) earlier.push({ label, value: old });
  }
  for (const key of ['tagline', 'origin']) compare(key, saved.ref[key], next.ref[key]);
  for (const [label, old] of Object.entries(saved.ref.facts || {})) {
    const current = next.ref.facts[label];
    if (invalidated.has(label)) {
      compare(label, old, current);
      continue;
    }
    const rejected = ['unsupported', 'contradicts'].includes(current?.jevCheck?.verdict);
    if (!current?.text || (old.url && !current.url) || (rejected && old.jevCheck?.verdict === 'supports')) next.ref.facts[label] = old;
    else if (old.text !== current.text || old.url !== current.url || old.detail !== current.detail || old.evidence !== current.evidence) compare(label, old, current);
  }
  for (const field of ['comentionStories', 'peerStories', 'clusterStories']) {
    for (const [label, old] of Object.entries(saved[field] || {})) {
      const current = next[field][label];
      next[field][label] = typeof old === 'object' ? fill(current, old) : current || old;
      compare(label, old, next[field][label]);
    }
  }
  next.earlier = union(earlier);
}
