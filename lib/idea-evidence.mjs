import { socialLead, sourceLabel } from '../dashboard/leads.js';
// Only public basketball records enter refinement. Never search drafts, comments, keys or account data.
// Consults ALL Buckets HQ source locations in parallel:
//   - Unified Player Profiles (bio, career, history, news, trends, web, media per involved player)
//   - NBA Warehouse & Basketball-Reference (cache-first stats, box scores, matchups)
//   - Local News Wire, Games/Box scores, League (Injuries/Moves/Rosters), Trends (Topics/Wiki/Google/YouTube/Social)
//   - NBA History Archive (full-year On This Day)
//   - Live Web Search (Keenable + TinyFish + Firecrawl)
//   - Live ESPN Uniform checks when jersey numbers are mentioned
import { historyLink } from './history.mjs';
import { storyUrl, teams } from './feeds.mjs';
import { disambiguateQuery, gatherWarehouseAndBrefEvidence } from './disambiguate.mjs';
import { AMBIGUOUS_MENTIONS, extractPlayerMentions, extractTeamMentions } from './warehouse.mjs';
import { espnFranchiseForQuery } from './franchises.mjs';
import { mediaReadinessFor } from './idea-scoring.mjs';
import { researchSources, storySources } from './idea-sources.mjs';
import { samePage } from './web.mjs';
import {
  aliasesForPlayer, getPlayerProfilesForNames, loadLocalCorpora,
  profileToEvidenceRecords, summarizeProfile,
} from './player-profile.mjs';

const rows = value => (Array.isArray(value) ? value.filter(x => x && typeof x === 'object') : []);
const fold = text => String(text || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const words = text => fold(text).match(/[\p{L}\d]+/gu) || [];
const clean = value => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 500).toWellFormed() : '');
// Match saved links even when the note adds tracking or a YouTube timestamp.
function pageKey(url) {
  if (!url) return '';
  const page = samePage(url);
  const video = page.match(/^youtube\.com\/watch\?.*\bv=([\w-]+)/) || page.match(/^youtu\.be\/([\w-]+)/);
  return video ? 'youtube.com/watch?v=' + video[1] : page;
}

function linkedPages(text) {
  return new Set((text.match(/https?:\/\/[^\s<>"\]]+/gi) || [])
    .map(url => pageKey(storyUrl(url.replace(/[.,;!)]+$/, '')))).filter(Boolean));
}

const attentionKinds = new Set(['Trends', 'Google Trends', 'Social', 'YouTube', 'Podcasts', 'Media']);
export function researchOnly(record) {
  return record.speculative || attentionKinds.has(record.kind) ||
    (record.kind === 'Wikipedia' && /pageviews|daily views/i.test(record.text));
}

export function splitEvidence(records) {
  const candidates = [], signals = [];
  for (const record of records) {
    if (!researchOnly(record)) candidates.push(record);
    else if (signals.length < 4) signals.push({ kind: record.kind, text: record.text.slice(0, 220) });
  }
  return { candidates, signals };
}

const STOP_WORDS = new Set([
  'the', 'they', 'them', 'that', 'this', 'these', 'those', 'and', 'for', 'from', 'with',
  'are', 'was', 'were', 'been', 'being', 'their', 'have', 'has', 'had', 'how', 'did', 'does',
  'his', 'her', 'its', 'our', 'your', 'you', 'about', 'into', 'onto', 'over', 'under', 'after',
  'before', 'between', 'nba', 'what', 'when', 'where', 'why', 'who', 'whom', 'which', 'while',
  'would', 'could', 'should', 'rather', 'than', 'then', 'more', 'most', 'less', 'least', 'best',
  'better', 'worst', 'ever', 'just', 'like', 'make', 'made', 'take', 'took', 'give', 'gave',
  'will', 'can', 'not', 'but', 'all', 'any', 'one', 'two', 'out', 'off', 'too', 'very', 'still',
  'vs', 'versus', 'or', 'if', 'so', 'no', 'yes', 'up', 'down', 'own', 'same', 'other',
  'guard', 'forward', 'center', 'point', 'points', 'pts', 'dropping', 'dropped', 'drop',
  'scored', 'scoring', 'score', 'game', 'games', 'season', 'seasons', 'career', 'high', 'highs',
  'player', 'players', 'team', 'teams', 'win', 'wins', 'won', 'loss', 'lost', 'year', 'years',
  'time', 'times', 'night', 'day', 'today', 'now', 'new', 'old', 'big', 'great', 'greatest',
]);

// A number on the current roster says nothing about who wore it in an earlier season.
// Look up a few games identified by the local NBA history archive, always on the named team's side.
async function uniforms(query, roster, archive, add) {
  const numbers = new Set(query.replace(/\b\d+\s+(?:best|greatest|top|players)\b/gi, '').match(/\b\d{1,2}\b/g));
  if (!numbers.size || !/\b(jerseys?|uniforms?|numbers?|retir\w*)\b|#\d/i.test(query)) return;
  const terms = new Set(words(query));
  const histMatch = espnFranchiseForQuery(query);
  const targetNickname = histMatch?.targetNickname || '';
  const player = targetNickname
    ? roster.find(x => x.team && words(clean(x.team)).at(-1) === targetNickname)
    : roster.find(x => x.team && terms.has(words(clean(x.team)).at(-1)));
  if (!player) return;
  const nickname = words(clean(player.team)).at(-1);
  const signal = AbortSignal.timeout(5000);
  const get = async path => {
    const r = await fetch('https://site.api.espn.com/apis/site/v2/sports/basketball/nba/' + path, { signal });
    if (!r.ok) throw Error('No roster');
    return r.json();
  };
  let abbr = player.abbr;
  if (!abbr) {
    const list = await get('teams?limit=40');
    abbr = list.sports[0].leagues[0].teams.find(x => words(clean(x.team.displayName)).at(-1) === nickname)?.team.abbreviation;
  }
  if (!/^[A-Z]{2,5}$/.test(abbr || '')) return;
  const matchAbbrs = new Set([abbr, ...(histMatch?.abbrs || [])]);
  const record = (label, athletes, url) => {
    const matches = rows(athletes).filter(a => numbers.has(String(a.jersey)) && a.displayName);
    if (matches.length) add('Uniforms', label + ' · ' + player.team + ' · ' +
      matches.map(a => '#' + a.jersey + ' ' + a.displayName).join(', '), url, 100);
  };
  const clincher = e => /series.clinching|game 7/i.test(e.text);
  const archiveMatch = e => {
    if (histMatch?.archiveRx) return histMatch.archiveRx.test(e.text);
    // Keep Charlotte Hornets archive lookup from accidentally matching 2002-2013 New Orleans Hornets games
    if (nickname === 'hornets' && /\b(?:new\s+orleans|oklahoma\s+city)\s+hornets\b/i.test(e.text)) return false;
    return words(e.text).includes(nickname);
  };
  const games = archive.filter(e => archiveMatch(e) && /\b(series|game 7|playoffs|finals)\b/i.test(e.text))
    .sort((a, b) => clincher(b) - clincher(a) || b.year - a.year).slice(0, 3);
  await Promise.allSettled([
    get('teams/' + abbr + '/roster').then(d => record('ESPN roster ' + (d.season?.displayName || new Date().toISOString().slice(0, 10)),
      rows(d.athletes).flatMap(a => a.items || [a]),
      'https://www.espn.com/nba/team/roster/_/name/' + abbr.toLowerCase())),
    ...games.map(async e => {
      const board = await get('scoreboard?dates=' + e.date.replaceAll('-', ''));
      const game = rows(board.events).find(g => g.competitions?.[0]?.competitors?.some(c => matchAbbrs.has(c.team?.abbreviation)));
      if (!game || !/^\d+$/.test(game.id)) return;
      const box = await get('summary?event=' + game.id);
      const side = rows(box.boxscore?.players).find(t => matchAbbrs.has(t.team?.abbreviation));
      record('ESPN box score ' + e.date, rows(side?.statistics?.[0]?.athletes).map(a => a.athlete),
        'https://www.espn.com/nba/boxscore/_/gameId/' + game.id);
    }),
  ]);
}

function externalAllowed(opts = {}) {
  if (typeof opts.allowExternal === 'boolean') return opts.allowExternal;
  if (opts.webSearch || opts.wikiFetch) return true;
  if (process.env.HQ_ROOT && process.env.HQ_PROFILE_EXTERNAL !== '1') return false;
  return true;
}

const KIND_CAP = {
  'NBA Warehouse': 8,
  'Basketball-Reference': 6,
  Wikipedia: 6,
  History: 8,
  News: 10,
  Web: 8,
  Trends: 5,
  'Google Trends': 4,
  YouTube: 5,
  Social: 4,
  Uniforms: 6,
  Games: 5,
  'Box scores': 5,
  Injuries: 4,
  Moves: 4,
  Roster: 4,
};

/**
 * Selects up to `limit` candidates while balancing across ALL populated source kinds
 * so no single database or feed can crowd out other consulted sources.
 */
function selectBalancedCandidates(candidates, limit = 48) {
  const byKind = new Map();
  for (const c of candidates) {
    if (!byKind.has(c.kind)) byKind.set(c.kind, []);
    byKind.get(c.kind).push(c);
  }
  for (const list of byKind.values()) list.sort((a, b) => b.score - a.score);

  // Order groups by their top record's score so strongest sources lead while every kind gets round-robin slots
  const groups = [...byKind.entries()]
    .sort((a, b) => (b[1][0]?.score || 0) - (a[1][0]?.score || 0))
    .map(([kind, list]) => ({ kind, list: list.slice(0, KIND_CAP[kind] || 6), idx: 0 }));

  const out = [];
  let progressed = true;
  while (out.length < limit && progressed) {
    progressed = false;
    for (const g of groups) {
      if (out.length >= limit) break;
      if (g.idx < g.list.length) {
        out.push(g.list[g.idx++]);
        progressed = true;
      }
    }
  }
  return out;
}

/**
 * Gathers multi-source evidence, unified Player Profiles, and explicit source coverage for an idea query.
 * Consults ALL source locations: Player Profiles, NBA Warehouse, Basketball-Reference, Wikipedia,
 * Local News Wire, Live Web Search, History Archive, Trends/Google/YouTube/Social, Games, League, and Uniforms.
 */
export async function gatherIdeaContext(query, opts = {}) {
  const rawQuery = String(query || '');
  const [corpora, disambig] = await Promise.all([
    opts.corpora || loadLocalCorpora(),
    disambiguateQuery(rawQuery, { jevAsk: opts.jevAsk }).catch(() => null),
  ]);
  const { news, games, league, trends, roster, history } = corpora;

  // Combine deterministic extraction + disambiguated players so aliases ("T-Mac", "Pistol Pete") expand cleanly.
  // Use full phrases and distinctive surnames (never bare first names like "Pete" -> "Pete Nance") for player entity hits.
  const detMentions = extractPlayerMentions(rawQuery).resolved;
  const canonicalPlayers = [...new Set([
    ...(disambig?.players || []).map(p => p.canonical),
    ...detMentions.map(p => p.canonical),
  ].filter(Boolean))].slice(0, 3);
  const expandedAliases = canonicalPlayers.flatMap(name => aliasesForPlayer(name));
  const playerSurnames = new Set(canonicalPlayers.map(name => {
    const parts = words(name).filter(w => !/^(jr|sr|ii|iii|iv)$/.test(w));
    return parts.at(-1) || '';
  }).filter(s => s.length >= 5 && !AMBIGUOUS_MENTIONS.has(s) && !STOP_WORDS.has(s)));
  const playerPhrases = expandedAliases.map(fold).filter(s => s.length >= 4);
  const firstNames = new Set(canonicalPlayers.map(name => words(name)[0]).filter(Boolean));

  const queryWords = words(rawQuery.replace(/https?:\/\/\S+/gi, ''));
  const filteredTerms = queryWords.filter(w => w.length > 1 && !STOP_WORDS.has(w) && !(canonicalPlayers.length && firstNames.has(w)));
  const baseTerms = filteredTerms.length ? filteredTerms : queryWords.filter(w => w.length > 1);
  const terms = new Set([...baseTerms, ...playerSurnames]);
  const teamMentions = extractTeamMentions(rawQuery, { exclude: [...canonicalPlayers, ...expandedAliases] });
  const teamTerms = [...new Set([
    ...teams.map(([name]) => words(name).at(-1)).filter(w => terms.has(w)),
    ...teamMentions.map(t => words(t).at(-1)).filter(Boolean),
  ])];
  const hasEntities = canonicalPlayers.length > 0 || teamTerms.length > 0;

  const links = linkedPages(rawQuery);
  const candidates = [];
  const seenByKey = new Map();
  const seenArticleByUrl = new Map();
  const STRUCTURED = new Set(['Uniforms', 'NBA Warehouse', 'Basketball-Reference', 'Franchise Lineage']);
  const URL_DEDUPED_KINDS = new Set(['News', 'Web', 'YouTube', 'Podcasts']);

  const add = (kind, text, url, boost = 0, { force = false, speculative = false, context = false, key } = {}) => {
    text = clean(text);
    if (!text) return;
    const cleanUrl = key == null ? storyUrl(url) : url;
    const dedupeKey = `${kind}:${text}`;
    const normUrl = key ?? pageKey(cleanUrl);
    const linked = URL_DEDUPED_KINDS.has(kind) && links.has(normUrl);

    const foldedText = fold(text);
    const textWords = words(text);
    const hits = new Set(textWords.filter(w => terms.has(w)));
    const playerPhraseHit = playerPhrases.some(ph => foldedText.includes(ph));
    const playerSurnameHit = textWords.some(w => playerSurnames.has(w));
    const teamHit = teamTerms.some(w => hits.has(w));

    if (!linked && !force && !STRUCTURED.has(kind)) {
      if (!hits.size && !playerPhraseHit && !playerSurnameHit) return;
      // When the idea names specific players or teams, require a real entity hit or multiple strong terms
      if (hasEntities && !playerPhraseHit && !playerSurnameHit && !teamHit && hits.size < 2) return;
    }

    const jersey = kind === 'Roster' && teamHit && queryWords.includes(text.match(/#(\d+)$/)?.[1]);
    const entityBonus = (playerPhraseHit ? 10 : 0) + (playerSurnameHit ? 6 : 0) + (teamHit ? 4 : 0);
    const score = linked ? 150 : boost || (kind === 'Uniforms' ? 100 : hits.size + entityBonus + (jersey ? 2 : 0));

    const existing = seenByKey.get(dedupeKey)
      || (normUrl && URL_DEDUPED_KINDS.has(kind) ? seenArticleByUrl.get(normUrl) : null);
    if (existing) {
      if (speculative) existing.speculative = true;
      if (context) Object.assign(existing, { context: true, text });
      if (score > existing.score) existing.score = score;
      if (!existing.url && cleanUrl) existing.url = cleanUrl;
      return;
    }

    const rec = { kind, text, url: cleanUrl, score, ...(context && { context }), ...(speculative && { speculative: true }) };
    seenByKey.set(dedupeKey, rec);
    if (normUrl && URL_DEDUPED_KINDS.has(kind)) seenArticleByUrl.set(normUrl, rec);
    candidates.push(rec);
  };

  // 1. Local News Wire
  const seenNews = new Set();
  for (const day of news) for (const i of rows(day?.items)) {
    if (typeof i.title === 'string' && !socialLead(i)) {
      const url = storyUrl(i.url);
      const key = pageKey(url);
      if (key && seenNews.has(key)) continue;
      if (key) seenNews.add(key);
      const kind = i.section === 'Video' ? 'YouTube' : i.section === 'Podcasts' ? 'Podcasts' : 'News';
      add(kind, [clean(i.published).slice(0, 10), sourceLabel(i), i.speculative && 'Rumor', i.title, i.summary].filter(Boolean).join(' · '), url, 0, { speculative: i.speculative, key });
    }
  }
  // 2. Local Games & Box scores
  for (const day of games) for (const g of rows(day?.games)) {
    if (!g.final || !g.home || !g.away) continue;
    const scoreStr = [day.date, g.away.name, g.away.score, 'at', g.home.name, g.home.score].join(' ');
    add('Games', scoreStr + ' · ' + clean(g.recap), g.url);
    for (const a of rows(g.players)) add('Box scores', scoreStr + ' · ' + [a.name, a.team, a.pts, 'PTS', a.reb, 'REB', a.ast, 'AST'].join(' '), g.url);
  }
  // 3. Local League (Injuries & Moves)
  for (const day of league) {
    for (const i of rows(day?.injuries)) add('Injuries', [day.date, i.team, i.player, i.status, i.note].join(' '), 'https://www.espn.com/nba/injuries');
    for (const m of rows(day?.moves)) add('Moves', [m.date, m.team, m.what].join(' '), 'https://www.espn.com/nba/transactions');
  }
  // 4. Local Trends (Topics, Wikipedia team views, Google Trends, YouTube, Social)
  for (const t of rows(trends[0]?.topics)) add('Trends', [trends[0].date, t.name, 'in', t.stories, 'stories in HQ coverage', t.sample].join(' '), t.url);
  for (const w of rows(trends[0]?.wikipedia)) {
    const chg = w.change != null ? `${w.change > 0 ? '+' : ''}${w.change}%` : '';
    add('Wikipedia', [w.date || trends[0]?.date, w.team, chg && `${chg} Wikipedia pageviews`, w.views && `${w.views} daily views`].filter(Boolean).join(' · '), w.url);
  }
  for (const q of rows(trends[0]?.searches)) {
    add('Google Trends', [trends[0]?.date, q.market || 'US', q.term || q.name || q.title, q.traffic, q.about].filter(Boolean).join(' · '), q.url);
  }
  for (const v of rows(trends[0]?.videos)) {
    if (typeof v.title === 'string') add('YouTube', [clean(v.published).slice(0, 10), v.source, v.title, v.views != null && `${v.views} views`].filter(Boolean).join(' · '), v.url);
  }
  for (const s of rows(trends[0]?.social)) {
    for (const n of rows(s.names)) {
      add('Social', [trends[0]?.date, s.site, n.name, `${n.accounts} of ${s.accounts} accounts mentioning`].filter(Boolean).join(' · '));
    }
  }
  // 5. Local NBA.com History Archive
  const archive = [];
  for (const [day, events] of Object.entries(history?.days || {})) {
    if (!/^\d\d-\d\d$/.test(day)) continue;
    for (const e of rows(events)) {
      if (!Number.isInteger(e.year) || !clean(e.text)) continue;
      const date = e.year + '-' + day;
      archive.push({ date, text: e.text, year: e.year });
      add('History', date + ' · ' + e.text, historyLink(Number(day.slice(0, 2))));
    }
  }
  // 6. Local Rosters
  const players = rows(roster?.players);
  for (const a of players) {
    if (!a.name || !a.team) continue;
    const number = a.jersey != null ? '#' + a.jersey : '';
    add('Roster', [roster.at, a.team, a.name, number].filter(Boolean).join(' · '));
  }

  // 7. Parallel deep consultation: Uniforms + NBA Warehouse/BRef + Player Profiles + Query Web Search
  let profiles = [];
  let research;
  await Promise.allSettled([
    uniforms(rawQuery, players, archive, add),
    gatherWarehouseAndBrefEvidence(rawQuery, { includeCollisions: true, jevAsk: opts.jevAsk, disambiguated: disambig }).then(list => {
      for (const r of list) add(r.kind, r.text, r.url, r.priority, { force: true });
    }),
    canonicalPlayers.length
      ? getPlayerProfilesForNames(canonicalPlayers, {
          corpora,
          maxPlayers: 3,
          allowExternal: externalAllowed(opts),
          wikiFetch: opts.wikiFetch,
          includeWeb: false,
        }).then(list => {
          profiles = list;
          for (const prof of list) {
            for (const rec of profileToEvidenceRecords(prof)) {
              add(rec.kind, rec.text, rec.url, rec.score, { force: true, speculative: rec.speculative });
            }
          }
        })
      : Promise.resolve(),
    researchSources(rawQuery, canonicalPlayers, news.flatMap(day => rows(day.items)), {
      ...opts, allowExternal: externalAllowed(opts),
    }).then(result => {
      research = result;
      for (const r of result.records) add(r.kind, r.text, r.url, 118, { force: true, context: true });
    }),
  ]);

  const balanced = selectBalancedCandidates(candidates, 48);
  const evidence = balanced.map(({ score, ...record }) => record);

  const countByKind = new Map();
  for (const r of evidence) countByKind.set(r.kind, (countByKind.get(r.kind) || 0) + 1);
  const sourceCoverage = [
    { name: 'NBA Warehouse', hits: countByKind.get('NBA Warehouse') || 0 },
    { name: 'Basketball-Reference', hits: countByKind.get('Basketball-Reference') || 0 },
    { name: 'Wikipedia', hits: countByKind.get('Wikipedia') || 0 },
    { name: 'History Archive', hits: countByKind.get('History') || 0 },
    { name: 'News Wire', hits: countByKind.get('News') || 0 },
    { name: 'Web Search', hits: countByKind.get('Web') || 0 },
    {
      name: 'Trends & Social',
      hits: (countByKind.get('Trends') || 0) + (countByKind.get('Google Trends') || 0) +
        (countByKind.get('YouTube') || 0) + (countByKind.get('Social') || 0),
    },
    {
      name: 'League & Games',
      hits: (countByKind.get('Games') || 0) + (countByKind.get('Box scores') || 0) +
        (countByKind.get('Injuries') || 0) + (countByKind.get('Moves') || 0) +
        (countByKind.get('Roster') || 0) + (countByKind.get('Uniforms') || 0),
    },
    { name: 'Player Profiles', hits: profiles.length },
  ];

  const independent = storySources(evidence.filter(r => !researchOnly(r)));
  sourceCoverage.push({ name: 'Non-stat sources', hits: independent.length });
  for (const site of research?.publishers || []) {
    sourceCoverage.push({ name: site, hits: research.records.filter(r => r.publisher === site).length });
  }
  return {
    evidence,
    profiles: profiles.map(summarizeProfile).filter(Boolean),
    sourceCoverage,
    research,
    webQueried: !!research?.attempted?.length,
    webHits: research?.records.length || 0,
  };
}

/** Backward-compatible evidence list for refinement and tests. */
export async function ideaEvidence(query, opts = {}) {
  const ctx = await gatherIdeaContext(query, opts);
  return ctx.evidence;
}

/**
 * Computes supply-side media readiness (local saved photos/clips, cached photo searches,
 * and ingested YouTube channel clips) for a single idea without touching drafts or private data.
 */
export async function gatherIdeaMedia(text, shared) {
  const raw = String(text || '').trim();
  const { assets, news, trends, photoCache } = await (shared || loadLocalCorpora());
  const links = linkedPages(raw);
  const clips = new Map();
  for (const v of [...rows(news[0]?.items).filter(i => i.section === 'Video'), ...rows(trends[0]?.videos)]) {
    const url = storyUrl(v.url);
    const key = pageKey(url);
    if (key && v.title && !clips.has(key)) clips.set(key, { ...v, url });
  }
  const linked = [...links].map(key => clips.get(key)).find(Boolean);
  if (linked) clips.delete(pageKey(linked.url));
  const youtubeVideos = linked ? [linked, ...clips.values()] : [...clips.values()];
  const subject = raw.split(/\n(?:Player profile:|Source \(|YouTube clip:|\[\d+\] )/i)[0].replace(/https?:\/\/\S+/gi, '');
  const players = extractPlayerMentions(subject).resolved.map(r => r.canonical);
  const teamsFound = extractTeamMentions(subject);
  return mediaReadinessFor(
    { headline: subject, players, teams: teamsFound, videoUrl: linked?.url },
    { assets, youtubeVideos, photoCache },
  );
}
