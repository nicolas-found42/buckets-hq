import { discoveredNews } from './idea-sources.mjs';
import { socialLead } from '../dashboard/leads.js';
// Pulls scores, box scores and headlines into data/hq.sqlite. Public feeds and optional Jev topic sorting.
import { today, config } from './store.mjs';
import { getKv, getSnapshot, getLatestSnapshot, setKv, setSnapshot, withTx } from './db.mjs';
import { outdatedReview, reuseTopic, reviewLeads, sortHeadlines } from './topics.mjs';
export { TOPICS } from './topics.mjs';
import { feeds, parseRss, storyUrl, socialLink, pool, readBody } from './feeds.mjs';
import { channelVideos } from './video-feed.mjs';
import { directFeeds, officialNews, socialNews } from './wire-sources.mjs';
import { creditFor, reportingSource, written } from './attribution.mjs';
import { attention, countMentions, uniqueCoverage, videoFilter } from './signals.mjs';
import { warehouseFuelContext, warehouseStatus } from './warehouse.mjs';
export { parseRss, pool, countMentions };

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
async function get(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; feed-reader)' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${r.status} from ${url}`);
  return r.json();
}
const pair = s => (s || '0-0').split('-').map(Number);

export function boxPlayers(summary) {
  const rows = [];
  for (const team of summary.boxscore?.players || []) {
    const s = team.statistics?.[0]; if (!s) continue;
    const at = Object.fromEntries(s.names.map((n, i) => [n, i]));
    for (const a of s.athletes) {
      if (a.didNotPlay || !a.stats?.length) continue;
      const v = n => a.stats[at[n]];
      const [fgm, fga] = pair(v('FG')), [tpm, tpa] = pair(v('3PT')), [ftm, fta] = pair(v('FT'));
      rows.push({ name: a.athlete.displayName, team: team.team.abbreviation, starter: !!a.starter, min: +v('MIN') || 0, pts: +v('PTS'),
        fgm, fga, tpm, tpa, ftm, fta, reb: +v('REB'), ast: +v('AST'), to: +v('TO'), stl: +v('STL'), blk: +v('BLK'), pf: +v('PF'), pm: +v('+/-') });
    }
  }
  return rows;
}

// The numbers most likely to be funny, or worth a headline. Feeds the "Wrong Numbers" format.
export function findFuel(games) {
  const all = games.flatMap(g => g.players.map(x => ({ ...x, game: `${g.away.abbr} ${g.away.score} @ ${g.home.abbr} ${g.home.score}`, gameId: g.id })));
  const top = (list, score, n = 4) => [...list].sort((a, b) => score(b) - score(a)).slice(0, n);
  const fuel = [];
  const add = (kind, list, line) => list.forEach(x => fuel.push({ kind, player: x.name, team: x.team, line: line(x), game: x.game, gameId: x.gameId }));
  add('ice cold', top(all.filter(x => x.fga >= 8 && x.fgm / x.fga <= 0.3), x => x.fga - 3 * x.fgm), x => `${x.fgm}-${x.fga} FG, ${x.pts} pts`);
  add('bricked from three', top(all.filter(x => x.tpa >= 5 && x.tpm / x.tpa <= 0.15), x => x.tpa - 3 * x.tpm), x => `${x.tpm}-${x.tpa} from three`);
  add('free throw crime', top(all.filter(x => x.fta >= 4 && x.ftm / x.fta <= 0.5), x => x.fta - x.ftm), x => `${x.ftm}-${x.fta} FT`);
  add('butterfingers', top(all.filter(x => x.to >= 5), x => x.to), x => `${x.to} turnovers, ${x.ast} assists`);
  add('hacker', top(all.filter(x => x.pf >= 5), x => x.pf - x.min / 100), x => `${x.pf} fouls in ${x.min} minutes`);
  add('worst plus/minus', top(all, x => -x.pm, 3), x => `${x.pm} in ${x.min} minutes`);
  add('best plus/minus', top(all, x => x.pm, 3), x => `+${x.pm} in ${x.min} minutes`);
  add('cardio', top(all.filter(x => x.min >= 18 && x.pts <= 2), x => x.min), x => `${x.pts} pts, ${x.reb} reb, ${x.ast} ast in ${x.min} minutes`);
  add('went off', top(all.filter(x => x.pts >= 30), x => x.pts, 6), x => `${x.pts} pts on ${x.fgm}-${x.fga}, ${x.reb} reb, ${x.ast} ast`);
  add('glass cleaner', top(all.filter(x => x.reb >= 15), x => x.reb), x => `${x.reb} rebounds`);
  return fuel;
}

export async function ingestGames(date) {
  const board = await get(`${ESPN}/scoreboard?dates=${date.replaceAll('-', '')}`);
  const games = await pool(board.events || [], 5, async e => {
    const c = e.competitions[0];
    const side = w => { const t = c.competitors.find(x => x.homeAway === w); return { abbr: t.team.abbreviation, name: t.team.shortDisplayName, score: +t.score || 0, record: t.records?.[0]?.summary, winner: !!t.winner }; };
    const done = e.status.type.completed;
    let players = [], error;
    if (done) try { players = boxPlayers(await get(`${ESPN}/summary?event=${e.id}`)); } catch (err) { error = err.message; }
    return { id: e.id, tipoff: e.date, status: e.status.type.shortDetail, final: done, home: side('home'), away: side('away'),
      recap: c.headlines?.[0]?.description?.replace(/^—\s*/, '') || '', url: `https://www.espn.com/nba/game/_/gameId/${e.id}`, players, ...(error && { error }) };
  });
  const fuel = findFuel(games.filter(g => g.final));
  if (fuel.length) {
    const st = await warehouseStatus().catch(() => ({ available: false }));
    if (st?.available) {
      const ctx = await warehouseFuelContext(fuel.slice(0, 16)).catch(() => null);
      if (ctx?.context) {
        for (const item of fuel) {
          const hit = ctx.context[item.player];
          if (hit) item.warehouse = hit;
        }
      }
    }
  }
  const out = { date, fetchedAt: new Date().toISOString(), games, fuel };
  setSnapshot('games', date, out);
  return out;
}

const DAY = 864e5;
const previous = date => new Date(Date.parse(date) - DAY).toISOString().slice(0, 10);
const newest = (a, b) => (b.published || '').localeCompare(a.published || '');
function relevant({ source, tags, title, url, summary }) {
  if (/\b(?:promo|bonus) code\b|best betting sites/i.test(title)) return false;
  if (source === 'New York Post Nets' || source === 'NY Post NBA') return new URL(url).pathname.includes('/sports/');
  if (source === 'BBC Sport Basketball') return /\bNBA\b/i.test(title + ' ' + summary);
  if (source === 'Ballislife') return /\bNBA\b/i.test(title) || tags.some(t => /^NBA$/i.test(t));
  if (source === 'CBS Sports') return new URL(url).pathname.startsWith('/nba/');
  if (source === 'Basketball Network' && new URL(url).pathname.startsWith('/deals/')) return false;
  if (source === 'RealGM') return new URL(url).pathname.startsWith('/wiretap/');
  if (source === 'ClutchPoints' || source === 'Andscape') return tags.some(t => /^NBA$/i.test(t)) || /\/nba/i.test(url);
  if (source === 'Sneaker News' || source === 'Nice Kicks' || source === 'Hypebeast Footwear') return /\b(NBA|basketball|LeBron|Kobe|Air Jordan|Jordan \d|Curry|Durant|KD \d|Ja Morant|Dončić|Doncic|Tatum|Giannis|Kyrie|Anthony Edwards|AE \d|Booker|Harden|Sabrina|Shai|Wemby|Converse Shai|Derrick Rose|Iverson|Penny|Foamposite)\b/i.test(title + ' ' + summary);
  if (source === 'The Bill Simmons Podcast') return /\b(NBA|basketball|hoops|Lakers|Celtics|Warriors|Knicks|Heat|Nuggets|Bucks|Spurs|Thunder|Mavericks|Mavs|Sixers|76ers|Clippers|Suns|Bulls|Rockets|Nets|Cavs|Cavaliers|Pistons|Wolves|Timberwolves|LeBron|Steph|Curry|Jokic|Luka|Giannis|Wemby|Durant|Tatum|Anthony Davis|Draymond)\b/i.test(title + ' ' + summary);
  if (source === 'BasketNews') return /\b(NBA|Lakers|Celtics|Warriors|Knicks|Heat|Nuggets|Bucks|Spurs|Thunder|Mavericks|Sixers|Clippers|Suns|Bulls|Rockets|Nets|Cavs|Raptors|LeBron|Jokic|Luka|Doncic|Giannis|Wembanyama|Durant|DeRozan|Anthony Davis|Draymond)\b/i.test(title + ' ' + summary);
  return true;
}

async function readFeed(feed, last, deadline) {
  const { source, section, url } = feed;
  deadline.throwIfAborted();
  const headers = { 'user-agent': 'Mozilla/5.0 (compatible; feed-reader)' };
  if (last?.etag && section !== 'Video') headers['If-None-Match'] = last.etag;
  const token = url.startsWith('https://api.x.com/') ? process.env.X_BEARER_TOKEN :
    url.startsWith('https://oauth.reddit.com/') ? process.env.REDDIT_BEARER_TOKEN : null;
  if (token) headers.authorization = 'Bearer ' + token;
  if (section === 'Discussion') headers['user-agent'] = 'BucketsHQ/1.0 (https://github.com/nicolas-found42/buckets-hq)';
  const r = await fetch(url, { headers, ...(token && { redirect: 'error' }), signal: AbortSignal.any([deadline, AbortSignal.timeout(6500)]) });
  if (r.status === 304 && headers['If-None-Match']) return { unchanged: true };
  if (!r.ok) {
    await r.body?.cancel();
    throw new Error('HTTP ' + r.status);
  }
  const body = await readBody(r, undefined, section === 'Podcasts');
  let rows;
  if (section === 'Official') rows = officialNews(body, feed);
  else if (socialLead(feed)) rows = socialNews(body, feed);
  else if (source === 'ESPN') {
    rows = JSON.parse(body).articles.filter(a => a && a.type !== 'Preview' && typeof a.published === 'string').map(a => ({
      kind: a.type, title: a.headline, published: a.published, url: storyUrl(a.links?.web?.href),
      summary: typeof a.description === 'string' ? a.description : '',
      ...(typeof a.byline === 'string' && { byline: a.byline.slice(0, 100) }),
    }));
  } else rows = parseRss(body, source, r.url || url);
  return { rows, etag: section !== 'Video' && r.headers.get('etag') };
}

async function pullFeed(feed, last, deadline, onTopic) {
  const { source, section, team } = feed;
  const now = Date.now();
  let rows, etag, fallback, latest;
  const select = entries => {
    const dated = entries.filter(i => i.url && typeof i.title === 'string' && i.title.trim() && Date.parse(i.published) <= now + 300000).sort(newest);
    if (!dated.length && (entries.length || !socialLead(feed))) throw Error('no readable dated stories');
    latest = dated[0];
    return dated.filter(i => Date.parse(i.published) > now - 7 * DAY);
  };
  try {
    const response = await readFeed(feed, last, deadline);
    if (response.unchanged) return { info: last, rows: [] };
    rows = select(response.rows);
    etag = response.etag;
  } catch (error) {
    if (section !== 'Video' || deadline.aborted || error.message === 'HTTP 429') throw error;
    rows = select(await channelVideos(feed, deadline, now));
    fallback = 'channel page';
  }
  // An older, dated result confirms a quiet source. It belongs in the status panel only.
  if (!rows.length && latest) {
    const { title, published, url, approximate } = latest;
    return { info: { source, section, team, count: 0, fallback, quiet: { title, published, url, approximate } }, rows: [] };
  }
  const kept = rows.map(i => ({ ...i, source, section, ...(team && { team }),
    title: i.title.trim().slice(0, 400).toWellFormed(), summary: (i.summary || '').slice(0, 320).toWellFormed(),
    published: new Date(i.published).toISOString() }))
    .filter(relevant).sort(newest).slice(0, source === 'ESPN' ? 50 : 30)
    .map(({ tags, ...i }) => i).filter(onTopic);
  const validator = etag && kept.length ? { etag, citationsParsed: true, urls: kept.map(i => i.url) } : {};
  return { info: { source, section, team, count: kept.length, ...(fallback && { fallback }), ...validator }, rows: kept };
}

function cachedNews(snapshot, now) {
  if (!Array.isArray(snapshot?.items)) return [];
  return snapshot.items.filter(i => {
    const time = Date.parse(i?.published);
    return typeof i?.published === 'string' && time >= now - 7 * DAY && time <= now + 300000 &&
      typeof i.title === 'string' && i.title.trim() && typeof i.source === 'string' && storyUrl(i.url) &&
      (i.summary == null || typeof i.summary === 'string');
  });
}

// The editor supplies the description. Never fetch a pasted URL or treat it as verified reporting.
export function addSocialLink(url, description) {
  const post = typeof url === 'string' && socialLink(url);
  if (!post) throw Object.assign(Error('Use an r/nba discussion or a tracked reporter’s X post.'), { code: 400 });
  const title = typeof description === 'string' && description.trim().replace(/\s+/g, ' ');
  if (!title || title.length > 240) throw Object.assign(Error('Describe the lead in 1 to 240 characters.'), { code: 400 });
  return withTx(() => {
    const news = getLatestSnapshot('news', {});
    if (!news.date || !Array.isArray(news.items)) throw Object.assign(Error('Pull fresh data before adding a link.'), { code: 409 });
    const existing = news.items.find(i => i.url === post.url || socialLink(i.url)?.url === post.url);
    if (existing) return { section: existing.section, source: existing.source, duplicate: true };
    const source = post.section === 'Discussion' ? 'Reddit r/nba' : 'X reporters';
    news.items.unshift({ ...post, title, source, manual: true, published: new Date().toISOString(), topic: 'other', topicBy: 'rule' });
    setSnapshot('news', news.date, news);
    return { section: post.section, source };
  });
}

export async function ingestNews(date) {
  const prev = getSnapshot('news', date, { items: [] });
  const yesterday = getSnapshot('news', previous(date), { items: [] });
  const roster = getKv('league_rosters', { players: [] });
  const onTopic = videoFilter(roster.players.map(x => x.name));
  const now = Date.now(), current = cachedNews(prev, now), prior = cachedNews(yesterday, now);
  const owners = new Map(current.map(item => [storyUrl(item.url), item.source]));
  // A validator without its cached articles would turn a 304 into data loss.
  const last = new Map();
  for (const info of Array.isArray(prev?.feeds) ? prev.feeds : []) {
    if (info?.etag && info.citationsParsed && Array.isArray(info.urls) && info.urls.length === info.count && info.count > 0 &&
        info.urls.every(url => owners.get(url) === info.source)) last.set(info.source, info);
  }
  const deadline = AbortSignal.timeout(15000);
  const collect = async feed => {
    try { return await pullFeed(feed, last.get(feed.source), deadline, onTopic); }
    catch (e) {
      const { source, section, team } = feed;
      return { info: { source, section, team, error: e instanceof SyntaxError ? 'unreadable response' : e.message }, rows: [] };
    }
  };
  // Give slow channel pages their own pool so they cannot starve written news.
  const results = (await Promise.all([
    pool([...feeds.filter(f => f.section !== 'Video'), ...directFeeds()], 12, collect),
    pool(feeds.filter(f => f.section === 'Video'), 5, collect),
  ])).flat();
  const missed = new Set(results.filter(r => r.info.error || r.info.quiet).map(r => r.info.source));
  const fallback = prior.filter(i => i.manual || (missed.has(i.source) && (i.section === 'Video' || Date.parse(i.published) >= now - DAY)));
  const saved = new Map([...fallback, ...current].map(i => [storyUrl(i.url), i]));
  const known = new Map(prior.map(i => [storyUrl(i.url), i]));
  // A native feed or manual entry owns its metadata when the same story was discovered on the web.
  const additional = discoveredNews(now).filter(i => !saved.has(i.url) && relevant(i) && onTopic(i));
  for (const i of [...additional, ...results.flatMap(r => r.rows)]) {
    const old = saved.get(i.url) || known.get(i.url);
    if (i.approximate && old?.source === i.source) {
      i.published = old.published;
      i.summary ||= old.summary;
      i.views ??= old.views;
    }
    const credit = written(i) && creditFor(i);
    if (credit) i.credit = credit;
    Object.assign(i, { topic: ruleTopic(i), topicBy: 'rule' });
    reuseTopic(i, old);
    saved.set(i.url, i);
  }
  for (const item of [...saved.values()].sort(newest)) {
    if (item.section === 'Local' && /\b(?:game|gameday|postgame|open|discussion)[ -]?thread\b/i.test(item.title)) {
      item.section = 'Discussion';
      delete item.review;
      item.topicBy = 'rule';
    }
    if (!written(item)) continue;
    for (const link of item.citations || []) {
      const post = socialLink(link);
      if (!post || saved.has(post.url)) continue;
      saved.set(post.url, { ...post, source: post.section === 'Reporters' ? 'X links in coverage' : 'Reddit links in coverage',
        via: item.source, linked: item.url, title: item.title, published: item.published, topic: item.topic, topicBy: 'rule' });
    }
  }
  const sorted = [...saved.values()].sort(newest), info = results.map(x => x.info);
  // The league replaces its injury PDF several times an hour. Keep only the latest edition.
  const report = sorted.find(i => i.source === 'NBA Injury Report');
  const items = sorted.filter(i => i.source !== 'NBA Injury Report' || i === report);
  const errors = info.filter(f => f.error).map(f => f.source + ': ' + f.error);
  for (const item of items) {
    if (!outdatedReview(item)) continue;
    delete item.review;
    delete item.speculative;
    Object.assign(item, { topic: ruleTopic(item), topicBy: 'rule' });
  }
  const reviewable = items.filter(i => !socialLead(i));
  const jev = await sortHeadlines(reviewable);
  if (jev.status === 'ok' || jev.status === 'current') jev.leads = await reviewLeads(reviewable);
  const out = { date, fetchedAt: new Date().toISOString(), errors, feeds: info, jev, items };
  withTx(() => {
    // A link may have been added while public feeds or Jev were in flight.
    const concurrent = getLatestSnapshot('news', {})?.items || [];
    for (const entry of concurrent) {
      if (entry.manual && !saved.has(entry.url) && Date.parse(entry.published) >= now - 7 * DAY) items.push(entry);
    }
    items.sort(newest);
    setSnapshot('news', date, out);
  });
  return out;
}

export async function ingestLeague(date) {
  const [inj, tx] = await Promise.all([get(`${ESPN}/injuries`), get(`${ESPN}/transactions?limit=60`)]);
  const injuries = inj.injuries.flatMap(t => t.injuries.map(i => ({ team: t.displayName, player: i.athlete?.displayName, status: i.status, note: i.shortComment || '', type: i.details?.type || '', returns: i.details?.returnDate || '', updated: i.date })))
    .sort((a, b) => (b.updated || '').localeCompare(a.updated || ''));
  const moves = tx.transactions.map(t => ({ date: t.date.slice(0, 10), team: t.team?.displayName || '', what: t.description }));
  const out = { date, fetchedAt: new Date().toISOString(), injuries, moves };
  setSnapshot('league', date, out);
  return out;
}

/* ---------- topics: a rule sorts the obvious ones, Jev settles the rest (see PLAYBOOK.md) ---------- */
const RULES = [
  ['fantasy', /\b(fantasy basketball|fantasy nba|nba dfs|player props?|best bets)\b/i],
  ['draft', /\b(mock draft|draft (class|prospects?|lottery|rankings|stock)|nba draft board)\b/i],
  ['staff', /\b(fire[ds]?|hir(?:e[ds]?|ing)|dismiss(?:ed|es)?)\b.{0,32}\b(coach|GM|general manager)\b/i],
  ['drama', /\b(scandal|suspended|suspension|discipline|fined|ejected|feud)\b/i],
  ['previews', /\b(game (?:preview|thread|discussion)|how to watch|start time|discussion thread)\b/i],
  ['injuries', /\b(injur|ruled out|sidelined|surgery|sprain|torn|tear|achilles|hamstring|concussion|questionable|out (for|indefinitely|weeks))/i],
  ['trades', /\b(trade[sd]?|trading|signs?|signed|waive[sd]?|buyout|free agen|extension|acquire|10-day|two-way|deal with)\b/i],
  ['results', /\b(recap|highlights|final score|defeat|beats?|rout|edge|hold off|\d{2,3}-\d{2,3})\b/i],
  ['milestones', /\b(record|milestone|career[- ]high|all-time|first player|history|triple-double|\d,000)/i],
  ['culture', /\b(sneakers?|air jordan|fan reaction|jersey swap|mascot)\b/i],
  ['business', /\b(nike|adidas|contract|lawsuit|sponsor|ratings|expansion|investor|deal)\b/i],
];
export const ruleTopic = item => RULES.find(([, re]) => re.test(item.title))?.[0] || 'other';

/* ---------- trends: who is being talked about, by how many outlets, against the day before ---------- */
// Full rosters, refreshed weekly, so a player counts even on a night his team didn't play.
export async function rosters() {
  const old = getKv('league_rosters', { at: 0, players: [] });
  if (Date.now() - Date.parse(old.at || 0) < 7 * 864e5) return old.players;
  try {
    const { sports } = await get(`${ESPN}/teams?limit=40`);
    const players = (await pool(sports[0].leagues[0].teams, 6, async ({ team }) => {
      const d = await get(`${ESPN}/teams/${team.id}/roster`);
      return d.athletes.flatMap(x => x.items || [x]).map(a => ({ name: a.displayName, team: team.displayName, jersey: a.jersey, abbr: team.abbreviation }));
    })).flat();
    setKv('league_rosters', { at: new Date().toISOString(), players });
    return players;
  } catch { return old.players; }
}
export async function buildTrends(date) {
  const prevDay = previous(date);
  const news = getSnapshot('news', date, { items: [] });
  const players = new Set((await rosters()).map(x => x.name));
  for (const d of [date, prevDay]) for (const g of (getSnapshot('games', d, { games: [] })).games) g.players.forEach(x => players.add(x.name));
  (getSnapshot('league', date, { injuries: [] })).injuries.forEach(i => i.player && players.add(i.player));
  const prior = getSnapshot('news', prevDay, { items: [] });
  const now = Date.now(), items = cachedNews(news, now);
  const recent = [...items, ...cachedNews(prior, now)].filter(i => Date.parse(i.published) >= now - DAY && Date.parse(i.published) <= now);
  // A single publisher's team feeds must not multiply its weight in Trends.
  const coverage = uniqueCoverage(recent.filter(written).sort(newest))
    .map(i => ({ ...i, source: reportingSource(i) }));
  const before = getSnapshot('trends', prevDay, null);
  const was = new Map((before?.topics || []).map(t => [t.name, t.stories]));
  const topics = countMentions(coverage, [...players]).map(t => ({ ...t, before: before ? was.get(t.name) || 0 : null }))
    .sort((a, b) => b.sources.length - a.sources.length || b.stories - a.stories).slice(0, 40);
  const signals = await attention([...players], getSnapshot('trends', date, null) || before);
  const videos = items.filter(i => i.section === 'Video' && Number.isFinite(i.views))
    .filter(i => Date.parse(i.published) >= now - 7 * DAY && Date.parse(i.published) <= now)
    .sort((a, b) => b.views - a.views).slice(0, 20).map(({ source, title, url, published, views, approximate }) => ({ source, title, url, published, views, approximate }));
  const recentPods = items.filter(i => i.section === 'Podcasts' && Date.parse(i.published) >= now - 7 * DAY && Date.parse(i.published) <= now).sort(newest);
  const podcastTopics = countMentions(recentPods, [...players])
    .sort((a, b) => b.sources.length - a.sources.length || b.stories - a.stories).slice(0, 15);
  const podcasts = recentPods.slice(0, 25).map(({ source, title, url, published, summary }) => ({ source, title, url, published, summary: (summary || '').slice(0, 160) }));
  const out = { date, builtAt: new Date().toISOString(), window: 'last 24 hours', stories: coverage.length,
    outlets: new Set(coverage.map(i => i.source)).size, topics, videos, podcasts, podcastTopics, ...signals };
  setSnapshot('trends', date, out);
  return out;
}

export async function ingestAll() {
  const { timezone } = await config();
  const [now, last] = [today(timezone), today(timezone, -1)];
  let leagueError;
  const gameErrors = [];
  const scores = date => ingestGames(date).catch(e => { gameErrors.push('Scores ' + date + ': ' + e.message); return { games: [], fuel: [] }; });
  const [games, tonight, news, league] = await Promise.all([scores(last), scores(now), ingestNews(now), ingestLeague(now).catch(e => { leagueError = `Injuries and moves: ${e.message}`; return { injuries: [], moves: [] }; })]);
  const trends = await buildTrends(now);
  return { last, now, games: games.games.length, tonight: tonight.games.length, news: news.items.length, injuries: league.injuries.length, moves: league.moves.length, trending: trends.topics.slice(0, 8).map(t => t.name), fuel: games.fuel,
    feeds: news.feeds.filter(f => !f.error).length, channelFallbacks: news.feeds.filter(f => f.fallback).length, quiet: news.feeds.filter(f => f.quiet).map(f => f.source), jev: news.jev,
    errors: [leagueError, ...gameErrors, ...trends.errors, ...news.errors, ...games.games.filter(g => g.error).map(g => g.error)].filter(Boolean) };
}
