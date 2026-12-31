import { profileStories, saveStory } from './lib/player-stories.mjs';
import { balances } from './lib/usage.mjs';
import { settings, saveSettings } from './lib/creation-settings.mjs';
import { reviewDraft, reviewIssue, reviewCurrent, reviewInputs } from './lib/review.mjs';
// Local dashboard server. Listens on this computer only.
import http from 'node:http';
import { createReadStream, createWriteStream, existsSync, readdirSync, statSync } from 'node:fs';
import { stat, rename, rm, readFile, readdir } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { p, config, listPosts, listIdeas, addIdea, updateIdea, deleteIdea, deleteShelvedIdeas, updatePost, readPost, editPost, createPost, unapprove, postDir, today, slugify, writeAtomic, tolerate, damaged } from './lib/store.mjs';
import {
  appendAnalyticsAccount, appendAnalyticsPost, appendSwipeFile, dbFile,
  getAnalyticsAccount, getAnalyticsPosts, getAnalyticsReach, getComments, getKv,
  getLatestSnapshot, getRecentSnapshots, getSwipeFile, listSavedPlayerProfiles,
} from './lib/db.mjs';
import { referenceFile, rateReference, searchReferences } from './lib/creative-library.mjs';
import { cleanTags } from './studio/editorial.mjs';
import { renderPost, captionText, inside, versionOf, shaOf, sourceOf } from './lib/render.mjs';
import { compare, feedback, material, observations, reasons } from './lib/editorial-feedback.mjs';
import { recoverExecution } from './lib/draft-revisions.mjs';
import { readiness } from './lib/readiness.mjs';
import { checkPost } from './lib/check.mjs';
import { allPlates } from './lib/craft.mjs';
import { cutOut, cutoutOf } from './lib/cutout.mjs';
import { inkFor } from './lib/photo-ink.mjs';
import { searchClips, clipPreview, saveClip } from './lib/clips.mjs';
import { listAssets, describeAsset, searchPhotos, savePhoto, RIGHTS } from './lib/assets.mjs';
import { summarise } from './lib/analytics.mjs';
import { listDecisions } from './lib/decisions.mjs';
import { pageList, findPosts } from './lib/pagestats.mjs';
import { TEMPLATES, PILLARS } from './studio/templates.mjs';
import { LOOKS, lookOf, rankLooks, dataPhotoProblem } from './studio/looks.mjs';
import { token, detect, sync as syncInstagram } from './lib/instagram.mjs';
import { publishPost, progress, didNotPost } from './lib/publish.mjs';
import { tick, keepAwake } from './lib/schedule.mjs';
import { hosting, syncHosted, planPost, changeQueue, observed } from './lib/hosted.mjs';
import { queue } from './lib/queue.mjs';
import { onThisDay } from './lib/history.mjs';
import { moment, upcoming } from './studio/when.mjs';
import { backup } from './lib/backup.mjs';
import { receipt } from './lib/daily.mjs';
import { developIdea } from './lib/develop.mjs';
import { refineIdea } from './lib/refine.mjs';
import { startWriting, chooseWriter, stopWriting, makeNext, pauseWriting, writing, writers, recoverWriting } from './lib/writer.mjs';
import { writerCatalog } from './lib/writers.mjs';
import { comparePlayers, extractPlayerMentions, gameBoxscore, PLAYER_ALIASES, playerDirectory, playerDossier, resolvePlayers, WAREHOUSE_ARCHETYPES, warehouseArchetypes, warehouseRecords, warehouseRecordsBundle, warehouseStatus } from './lib/warehouse.mjs';
import { AMBIGUOUS_FRANCHISE_TERMS, FRANCHISES, resolveFranchiseQuery } from './lib/franchises.mjs';
import { getPlayerProfile } from './lib/player-profile.mjs';
import { researchSlot } from './lib/player-sources.mjs';
import { savePlayerEvidence } from './lib/player-references.mjs';
import { activeResearchCount, researchStatus, startResearch } from './lib/player-investigation.mjs';
import { activeWorkCount, alchemistMineStatus, ideaGenerationStatus, onActivityChange, runAlchemistMine, runIdeaGeneration, trackWork } from './lib/activity.mjs';
import { retryProfileSection, terminalProfile } from './lib/player-terminal.mjs';
import { readBrefPage } from './lib/bref.mjs';
import {
  ALCHEMIST_ERAS,
  VALID_LENSES,
  alchemistOptions,
  alchemistSeenStats,
  cachedPitches,
  mineVaultStories,
  resetAlchemistSeen,
  settleAlchemistPitches,
} from './lib/alchemist.mjs';
import { cachedGeneratedIdeas, generateIdeas, settleIdeas } from './lib/idea-engine.mjs';
import { triageIdea } from './lib/idea-triage.mjs';
import { checkQueue } from './lib/queue-guard.mjs';
import { autoFocusPhoto, scoutMedia } from './lib/media-scout.mjs';
import { checkStudioPost } from './lib/studio-gate.mjs';
import { cachedMinedComments, mineComments } from './lib/comment-miner.mjs';

const cfg = await config(), PORT = +(process.env.PORT || cfg.port || 4110), HOST = '127.0.0.1';
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.txt': 'text/plain; charset=utf-8' };
const PUBLIC = ['dashboard', 'studio', 'brand', 'posts', 'photos', 'footage'], PAGES = /^research\/meme-pages\/[\w.]+\/(pics|best)\/[\w-]+\.(webp|jpg)$/; // .env and data/ are never served as files
const fail = (code, msg) => Object.assign(new Error(msg), { code });

const latest = (kind, fb) => tolerate(dbFile(), () => getLatestSnapshot(kind, fb), fb);
// This process keeps running the code it started with. Notice when the files on disk are newer.
const codeAge = () => Math.max(...['server.mjs', ...['lib', 'studio'].flatMap(d => readdirSync(p(d)).filter(f => /\.(mjs|py)$/.test(f)).map(f => `${d}/${f}`))].map(f => statSync(p(f)).mtimeMs));
const pageAge = () => Math.max(...['dashboard', 'studio'].flatMap(d => readdirSync(p(d)).map(f => statSync(p(d, f)).mtimeMs))); // the files the page is made of
const startedWith = codeAge(), KEYS = ['FIRECRAWL_API_KEY', 'TINYFISH_API_KEY', 'KEENABLE_API_KEY'];
async function research() {
  const out = [];
  for (const f of (await readdir(p('research'))).filter(f => f.endsWith('.md'))) { const text = await readFile(p('research', f), 'utf8'); out.push({ id: f.slice(0, -3), title: text.match(/^#\s+(.+)$/m)?.[1] || f, body: text.replace(/^#\s+.+\n+/, ''), updated: (await stat(p('research', f))).mtime }); }
  return out.sort((a, b) => b.updated - a.updated);
}
const isBusy = () => activeWorkCount() > 0 || activeResearchCount() > 0;
async function state() {
  const cfg = await config(), now = today(cfg.timezone), dbPath = dbFile();
  // One damaged store only costs its own part of the page. `damaged` in the answer says which.
  const safe = (fn, fb) => tolerate(dbPath, fn, fb);
  const [posts, ideas, assets, news, league, trends, stats, account, reach, comments, decisions, notes, sync, swipe, history, daily, saved, line, wh, minedComments, generatedIdeas, games] = await Promise.all([
    listPosts(), listIdeas(), safe(listAssets, []), latest('news', { items: [], errors: [] }), latest('league', { injuries: [], moves: [] }), latest('trends', { topics: [], searches: [] }),
    safe(() => getAnalyticsPosts(), []), safe(() => getAnalyticsAccount(), []), safe(() => getAnalyticsReach(), []), safe(() => getComments({ limit: 100, reverse: true }), []),
    safe(listDecisions, []), research(), safe(() => getKv('analytics_sync', {}), {}), safe(() => getSwipeFile({ reverse: true }), []),
    onThisDay(now.slice(5)).catch(() => ({ events: [] })), safe(() => receipt(now), null), backup(),
    safe(queue, { paused: true, every: 2, next: null, order: [], theme: { time: '13:00', days: {} } }),
    warehouseStatus().catch(() => ({ available: false })), cachedMinedComments().catch(() => null), cachedGeneratedIdeas(now).catch(() => null),
    safe(() => getRecentSnapshots('games', 2), []),
  ]);
  const sending = progress()?.id;
  const warehouse = wh?.available ? { available: true, minGameDate: wh.minGameDate, maxGameDate: wh.maxGameDate, nbaGames: wh.nbaGames, abaGames: wh.abaGames, playerBoxRows: wh.playerBoxRows, people: wh.people, brefPlayers: wh.brefPlayers } : { available: false };
  return { config: cfg, today: now, editorial:{...observations(), reasonsList:reasons}, posts: posts.map(x => {
    const check = checkPost(x, assets);
    const review = x.status === 'draft' ? readiness(x, assets, check) : null;
    const version = versionOf(x);
    const score = x.status !== 'draft' ? x.score :
      x.score?.version === version && x.score.inputs === reviewInputs(x) && x.export?.of === sourceOf(x) ? x.score : null;
    return { ...x, score, material:material(x), readiness: review, version, revision: shaOf(JSON.stringify(x)), staleSlides: x.export?.of !== sourceOf(x), reviewIssue: reviewIssue(x), reviewCurrent: x.production && reviewCurrent(x), check, fullCaption: captionText(x), sending: x.id === sending }; }), ideas, assets, rights: RIGHTS, news, league, trends, games: games.filter(Boolean), history, warehouse, minedComments, generatedIdeas: { ...(generatedIdeas || { day: now, pitches: [], dailyMix: {} }), ...ideaGenerationStatus() }, analytics: summarise(stats, posts), reach, account, comments, decisions, research: notes, swipe, sync, connected: !!await token(), watch, queue: line, hosting: await hosting(posts, line),
    plates: await allPlates(), daily, backup: saved, damaged: damaged(), missingKeys: KEYS.filter(k => !process.env[k]), outdated: codeAge() > startedWith };
}
/** The short version for the Mac app: what goes out next and what needs a look. */
async function appState() {
  const [posts, q, job, cfg] = [await listPosts(), await queue(), await writing(), await config()], cover = x => { const f = x.export?.files?.[0]; return f ? `/posts/${x.id.slice(0, 10)}/${encodeURIComponent(x.id.slice(11))}/export/${encodeURIComponent(f.poster || f.file)}` : null; };
  const problems = posts.flatMap(x => x.status === 'draft' && x.missed ? [`"${x.title}" didn't go out. ${x.missed.why}`] : ['approved', 'queued'].includes(x.status) && x.lastError ? [`"${x.title}": the last try failed. ${x.lastError}`] : []);
  const host = await hosting(posts, q);
  if (host.error) problems.push(host.error);
  if (posts.some(p => p.hosted?.state === 'pending')) problems.push('Keep HQ open until the hosted scheduler confirms the post.');
  return { sending: !!progress(), writing: !!job.running, busy: isBusy(), outdated: codeAge() > startedWith, page: pageAge(), timezone: cfg.timezone, paused: q.paused, every: q.every, drafts: posts.filter(x => x.status === 'draft').length, problems, line: upcoming(posts, q).map(({ post, at }) => ({ id: post.id, title: post.title, format: post.format, at, cover: cover(post), hosted: !!post.hosted, confirmed: !!post.hosted && post.hosted.state !== 'pending' })) };
}
const num = v => { if (v === '' || v === null || v === undefined) return undefined; const n = Number(String(v).replace(/,/g, '')); if (!Number.isFinite(n) || n < 0) throw fail(400, `"${v}" is not a number.`); return n; };
const need = (v, what) => { if (!String(v ?? '').trim()) throw fail(400, `${what} is empty.`); return String(v).trim(); };
const link = v => { if (!v) return ''; let u; try { u = new URL(v); } catch { throw fail(400, 'That is not a full link. It should start with https://'); } if (!/^https?:$/.test(u.protocol)) throw fail(400, 'Links must start with https://'); return u.href; };

let busy = null; // one pull at a time
const single = fn => busy ||= fn().finally(() => { busy = null; });
// Looks at Instagram on its own while the dashboard is open: new posts every five minutes, full numbers every six hours or when something new is up.
const watch = { at: null, error: null }; let looking = null;
const look = () => looking ||= (async () => {
  if (!await token() || progress()) return [];
  try {
    const found = await detect(), { lastSync } = getKv('analytics_sync', {});
    if (found.length || Date.now() - Date.parse(lastSync || 0) > 6 * 36e5) await syncInstagram();
    Object.assign(watch, { at: new Date().toISOString(), error: null }); return found;
  } catch (e) { watch.error = e.message; return []; }
})().finally(() => { looking = null; });
let job = {}; // the last publish. It runs on its own, so closing or reloading the page doesn't matter.
const send = (id, options) => { job = { id }; return publishPost(id, options).then(() => { job = { id, done: true }; syncInstagram().catch(() => { }); }, e => { job = { id, error: e.message }; throw e; }); };
async function startPublish(id, version) {
  if (leaving) throw fail(409, 'The HQ is restarting. Try again in a moment.');
  if (progress()) throw fail(409, 'A post is already being published.');
  const run = send(id, { version }); run.finally(() => setTimeout(beat, 3000).unref()).catch(() => { }); run.catch(() => { }); await Promise.race([run, new Promise(r => setTimeout(r, 1500))]); return progress() || job; // problems found right away come back right away
}
async function refreshKeepAwake() {
  try {
    const [line, posts, activeJob] = await Promise.all([queue(), listPosts(), writing()]);
    const scheduled = posts.some(x => !x.hosted && (x.status === 'approved' || x.status === 'queued' && !line.paused));
    keepAwake(scheduled || !!progress() || !!activeJob.running || isBusy());
  } catch { /* the next beat tries again */ }
}
onActivityChange(() => { refreshKeepAwake(); });
// Twice a minute: settle unclear attempts and send what is due.
let leaving = false; // asked to stop, so no new posts
async function beat() {
  if (looking) await looking; if (leaving) return;
  await syncHosted().catch(e => console.error(e.message));
  try { const r = await tick(send); for (const id of [...(r.sent || []), ...(r.back || [])]) console.log(`${new Date().toLocaleTimeString()} ${r.sent.includes(id) ? 'Posted' : 'Not posted'}: ${id}`); } catch (e) { console.error(e); }
  await refreshKeepAwake();
}
const day = v => { if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '') || Number.isNaN(Date.parse(v))) throw fail(400, 'Pick a date.'); return v; };
function setLook(post, { look, ink }) {
  if (look === undefined) return;
  if (!Object.hasOwn(LOOKS, look)) throw fail(400, 'Pick a look from the list.');
  delete post.look; delete post.ink;
  Object.assign(post, lookOf({ look, ink }));
}
function validateSlides(slides) {
  if (!Array.isArray(slides) || !slides.length || slides.length > 20) throw fail(400, 'A post needs 1 to 20 slides.');
  for (const s of slides) {
    if (!TEMPLATES[s.type]) throw fail(400, `Unknown template ${s.type}`);
    for (const f of [s.photo, s.cutout, s.file]) if (f) try { inside(f); } catch (e) { throw fail(400, e.message); }
    if (s.cutout && s.cutout !== cutoutOf(s.photo || '')) throw fail(400, 'A cutout must come from the photo on the same slide.');
  }
}

// Shelved posts use the existing non-publishable status. Keep their files and idea
// links intact, and apply pending editor changes in the same locked write.
function shelve({ id, revision, shelf, caption, hashtags, slides, look, ink }) {
  if (!['later', 'trash', 'restore'].includes(shelf)) throw fail(400, 'Choose a Studio section.');
  return editPost(id, post => {
    if (post.status === 'posted' || post.attempt || progress()?.id === id) throw fail(409, 'This post is on Instagram or being sent.');
    if (shaOf(JSON.stringify(post)) !== revision) throw fail(409, 'The post changed. Reload Studio before moving it.');
    if (shelf === 'restore') {
      if (!post.shelf) throw fail(409, 'This post has already been restored.');
      delete post.shelf;
      post.status = 'draft';
      return;
    }
    if (post.shelf === 'trash') throw fail(409, 'Restore this post before moving it.');
    if (slides) { validateSlides(slides); post.slides = slides; }
    setLook(post, { look, ink });
    if (caption !== undefined) post.caption = String(caption);
    if (hashtags !== undefined) post.hashtags = cleanTags(hashtags);
    unapprove(post);
    delete post.missed;
    post.status = 'skipped';
    post.shelf = shelf;
  });
}

const routes = {
  'GET /api/creative-library': (_,q) => searchReferences(q),
  'POST /api/creative-library': rateReference,
  'GET /api/usage': balances,
  'GET /api/creation-settings': settings,
  'POST /api/creation-settings': saveSettings,
  'POST /api/review': b => trackWork('review', () => reviewDraft(b)),
  'POST /api/recover-execution': b => trackWork('recover-execution', async () => {
    const { id, ref, version } = b;
    const original = await readPost(id);
    if (versionOf(original) !== version) throw fail(409,'Reopen the draft before copying.');
    const copy = await recoverExecution(original,ref);
    return { id:copy.id };
  }),
  'POST /api/preference': compare,
  'POST /api/editorial-feedback': feedback,
  'POST /api/shelf': shelve,
  'GET /api/state': () => state(),
  'GET /api/app': () => appState(),
  'POST /api/stop': async () => { if ((await writing()).running || isBusy()) throw fail(409, 'Buckets HQ is still working.'); goAway(); return { ok: true }; },
  'GET /api/pages': () => pageList(),
  'GET /api/page-posts': (_, q) => findPosts(Object.fromEntries(q)),
  'POST /api/wire/link': async b => (await import('./lib/ingest.mjs')).addSocialLink(b.url, b.title),
  'POST /api/transcript': b => trackWork('transcript', async () => (await import('./lib/transcripts.mjs')).transcript(need(b.url, 'The wire link'), undefined, b.captions)),
  'POST /api/ingest': () => trackWork('ingest', async () => { const { ingestAll } = await import('./lib/ingest.mjs'); const { fuel, ...r } = await single(ingestAll); return r; }),
  'POST /api/sync': () => syncInstagram(),
  'POST /api/look': async () => ({ found: Date.now() - Date.parse(watch.at || 0) > 45000 ? await look() : [] }),
  'GET /api/publish': () => progress() || job,
  'POST /api/publish': async b => { if (looking) await looking; return startPublish(b.id, need(b.version, 'The version')); },
  'POST /api/approve': async b => { const post = await planPost(b, true); beat(); return post; },
  'POST /api/queue/add': async b => { const post = await planPost(b, false); beat(); return post; },
  'POST /api/queue/move': b => changeQueue('move', b),
  'POST /api/queue/remove': b => changeQueue('remove', b),
  'POST /api/queue/pause': async b => { const q = await changeQueue('pause', b); beat(); return q; },
  'POST /api/queue/pace': async b => changeQueue('pace', { every: b.every, next: moment(day(b.date), b.time || '', (await config()).timezone) }),
  'GET /api/history': (_, q) => { const d = q.get('day'); if (!/^\d{2}-\d{2}$/.test(d || '')) throw fail(400, 'Pick a day.'); return onThisDay(d); },
  'POST /api/did-not-post': b => didNotPost(b.id),
  // Moves a post to another day. Its folder keeps the first date, so nothing has to be renamed.
  'POST /api/move': b => { if (!/^\d{2}:\d{2}$/.test(b.time || '')) throw fail(400, 'Pick a time.'); return editPost(b.id, post => { if (post.status === 'posted') throw fail(409, 'This post is already on Instagram.'); unapprove(post); delete post.missed; Object.assign(post, { date: day(b.date), time: b.time }); }); },
  'POST /api/use-clip': b => trackWork('use-clip', async () => {
    const file = need(b.file, 'The clip'), clip = (await listAssets()).find(a => a.file === file && a.kind === 'video'); if (!clip) throw fail(404, 'That clip isn\'t saved.');
    await editPost(b.id, post => { const s = post.slides[b.slide]; if (post.status === 'posted') throw fail(409, 'This post is already on Instagram.'); if (s?.type !== 'clip' || s.file) throw fail(409, 'That slide no longer needs a clip. The clip is saved under Clips.');
      Object.assign(s, { file, start: 0, duration: Math.max(1, Math.min(60, Math.floor((clip.duration || 12) * 10) / 10)), credit: ['free', 'unlicensed'].includes(clip.rights) ? clip.credit : '' }); unapprove(post); });
    return renderPost(b.id);
  }),
  'GET /api/writers': async (_, q) => ({ writers: await writerCatalog({ refresh: q.get('refresh') === '1' }) }),
  'GET /api/write': async (_, q) => ({ ...await writing(q.get('key')), available: writers() }),
  'POST /api/write': async b => { const r = await startWriting(b); refreshKeepAwake(); return r; },
  'POST /api/write/stop': b => stopWriting(b),
  'POST /api/write/writer': chooseWriter,
  'POST /api/write/next': b => makeNext(b),
  'POST /api/write/pause': b => pauseWriting(b),
  'POST /api/ideas/develop': b => trackWork('ideas/develop', () => developIdea(b)),
  'POST /api/ideas/refine': b => trackWork('ideas/refine', () => refineIdea(b)),
  'POST /api/ideas/triage': b => trackWork('ideas/triage', () => triageIdea(b)),
  'GET /api/ideas/generated': async (_, q) => {
    const d = q.get('day') || today((await config()).timezone);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw fail(400, 'Pick a date (YYYY-MM-DD).');
    return { ...((await cachedGeneratedIdeas(d)) || { day: d, pitches: [], dailyMix: {}, cached: false }), ...ideaGenerationStatus() };
  },
  'POST /api/ideas/generate': async b => {
    const d = b.day || today((await config()).timezone);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw fail(400, 'Pick a date (YYYY-MM-DD).');
    const focus = ['all', 'live', 'warehouse', 'media', 'collisions', 'debates'].includes(b.focus) ? b.focus : 'all';
    return runIdeaGeneration({ day: d, focus }, () => generateIdeas({ dayIso: d, focus, limit: Math.min(18, Math.max(4, Number(b.limit) || 12)), useBref: b.useBref !== false }));
  },
  'POST /api/ideas/generated/dismiss': async b => settleIdeas({ ids: b.ids, day: today((await config()).timezone) }),
  'POST /api/queue/check': b => trackWork('queue/check', () => checkQueue(b)),
  'POST /api/photos/scout': b => trackWork('photos/scout', () => scoutMedia({ kind: 'photo', query: need(b.q, 'The search'), items: b.items || [] })),
  'POST /api/clips/scout': b => trackWork('clips/scout', () => scoutMedia({ kind: 'clip', query: need(b.q, 'The search'), items: b.items || [] })),
  'POST /api/photos/ink': b => inkFor(need(b.file, 'The photo file'), b.cutouts, { keep: b.keep, next: b.next }).then(ink => ({ ink }), () => { throw fail(400, 'That photo can\'t be read.'); }),
  'POST /api/photos/cutout': b => trackWork('photos/cutout', () => cutOut(need(b.file, 'The photo file'))).catch(e => { throw fail(400, e.message); }),
  'POST /api/photos/focus': b => trackWork('photos/focus', () => autoFocusPhoto(need(b.file, 'The photo file'), { subject: b.subject || 'NBA player' })),
  'POST /api/studio/check': b => trackWork('studio/check', () => checkStudioPost(need(b.id, 'The post id'))),
  'POST /api/comments/mine': b => trackWork('comments/mine', () => mineComments({ limit: Math.min(50, Math.max(5, Number(b.limit) || 30)) })),
  'GET /api/vault/status': async () => {
    const wh = await warehouseStatus();
    if (!wh?.available) return { available: false };
    const { fingerprint, ...pub } = wh;
    return pub;
  },
  'GET /api/vault/players': async () => ({
    players: await playerDirectory().catch(() => null),
    aliases: PLAYER_ALIASES,
  }),
  'GET /api/vault/search': async (_, q) => {
    const query = need(q.get('q'), 'Player name');
    return resolvePlayers([query], 10);
  },
  'GET /api/vault/player': async (_, q) => {
    const id = q.get('id');
    return playerDossier(id && /^\d+$/.test(id) ? Number(id) : need(q.get('name'), 'Player name'));
  },
  'POST /api/player/research': b => trackWork('player/research', () => researchSlot(b.personId,b.slot)),
  'POST /api/player/evidence': b => savePlayerEvidence(b),
  'GET /api/player/profiles': () => ({ profiles: listSavedPlayerProfiles({ limit: 80 }) }),
  'GET /api/player/profile/stories': (_,q) => profileStories(need(q.get('key'),'Saved profile')),
  'POST /api/player/profile/stories': b => saveStory(need(b.profileKey,'Saved profile'),need(b.storyId,'Story')),
  'POST /api/player/profile/investigate': b => { const r = startResearch(need(b.profileKey,'Saved profile')); refreshKeepAwake(); return r; },
  'GET /api/player/profile/investigate': (_, q) => researchStatus(need(q.get('key'),'Saved profile')),
  'POST /api/player/profile/retry': b => trackWork('player/profile/retry', () => retryProfileSection({
    profileKey: b.profileKey,
    personId: b.personId,
    name: b.name,
    section: need(b.section, 'Section'),
  })),
  'GET /api/player/profile': (_, q) => trackWork('player/profile', async () => {
    const id = q.get('id');
    const target = id && /^\d+$/.test(id) ? Number(id) : need(q.get('name'), 'Player name');
    if (q.get('terminal') === '1') {
      return terminalProfile(target, {
        refineTone: q.get('refine') === 'tone',
        refresh: q.get('refresh') === '1',
        rebuild: q.get('rebuild') === '1',
      });
    }
    return getPlayerProfile(target, { refresh: q.get('refresh') === '1', includeCollisions: true });
  }),
  'GET /api/vault/compare': async (_, q) => comparePlayers(need(q.get('a'), 'First player'), need(q.get('b'), 'Second player')),
  'GET /api/vault/game': async (_, q) => gameBoxscore({ date: day(q.get('date')), ...(q.get('team') && { team: q.get('team') }), ...(q.get('player') && { player: q.get('player') }) }),
  'GET /api/vault/records-bundle': async (_, q) => {
    const limit = Math.min(25, Math.max(1, Number(q.get('limit')) || 15));
    const res = await warehouseRecordsBundle(limit);
    return res || { limit, records: {}, archetypes: {}, cached: false, totalMs: 0 };
  },
  'GET /api/vault/records': async (_, q) => {
    const kind = q.get('kind') || 'top_scoring';
    if (!['top_scoring', 'upsets', 'mvp_races', 'salaries'].includes(kind)) throw fail(400, 'Choose top_scoring, upsets, mvp_races, or salaries.');
    return warehouseRecords(kind, Math.min(25, Math.max(1, Number(q.get('limit')) || 12)));
  },
  'GET /api/vault/archetypes': async (_, q) => {
    const kind = q.get('kind') || 'role_player_eruptions';
    if (!WAREHOUSE_ARCHETYPES.includes(kind)) throw fail(400, `Choose one of: ${WAREHOUSE_ARCHETYPES.join(', ')}.`);
    const limit = Math.min(20, Math.max(1, Number(q.get('limit')) || 10));
    const offset = Math.min(200, Math.max(0, Number(q.get('offset')) || 0));
    return warehouseArchetypes(kind, limit, offset);
  },
  'GET /api/vault/franchises': () => ({ franchises: FRANCHISES, ambiguous: AMBIGUOUS_FRANCHISE_TERMS }),
  'GET /api/vault/franchise': async (_, q) => {
    const query = need(q.get('q'), 'Team, code, or context');
    const yearRaw = q.get('year');
    const year = yearRaw && /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : null;
    const date = q.get('date') || '';
    const player = (q.get('player') || '').trim();
    const dossiers = [];
    if (player) {
      const d = await playerDossier(player).catch(() => null);
      if (d?.found) dossiers.push({ dossier: d, alias: player });
    }
    const exclude = extractPlayerMentions(query).resolved
      .filter(p => p.alias)
      .flatMap(p => [p.mention, p.canonical]);
    return resolveFranchiseQuery(query, { year, date, dossiers, exclude });
  },
  'GET /api/vault/pitches': async (_, q) => {
    const rawDay = q.get('day');
    const d = rawDay === '' ? '' : (rawDay || today((await config()).timezone).slice(5));
    if (d && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d)) throw fail(400, 'Pick a valid calendar day (MM-DD).');
    const runId = (q.get('runId') || '').trim();
    const cached = await cachedPitches(d, { runId });
    return cached
      ? { ...cached, ...alchemistMineStatus(), options: alchemistOptions() }
      : { day: d, pitches: [], cached: false, ...alchemistMineStatus(), seen: alchemistSeenStats(), recentRuns: [], options: alchemistOptions() };
  },
  'POST /api/vault/mine': async b => {
    const rawDay = b.day === undefined ? today((await config()).timezone).slice(5) : String(b.day || '').trim();
    if (rawDay && !/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(rawDay)) throw fail(400, 'Pick a valid calendar day (MM-DD).');
    const lens = String(b.lens || 'mix').trim();
    if (!VALID_LENSES.has(lens)) throw fail(400, 'Choose a valid Story Alchemist lens or category.');
    const era = String(b.era || 'all').trim();
    if (!Object.hasOwn(ALCHEMIST_ERAS, era)) throw fail(400, 'Choose a valid era.');
    const seasonType = String(b.seasonType || 'all').trim();
    if (!['all', 'Regular', 'Playoffs'].includes(seasonType)) throw fail(400, 'Choose all, Regular, or Playoffs.');
    const parseYear = v => {
      if (v === undefined || v === null || v === '') return null;
      const n = Number(v);
      if (!Number.isInteger(n) || n < 1946 || n > 2030) throw fail(400, 'Year must be between 1946 and 2030.');
      return n;
    };
    const fromYear = parseYear(b.fromYear);
    const toYear = parseYear(b.toYear);
    const round = b.round === undefined || b.round === null || b.round === '' ? null : Math.max(0, Math.min(50, Math.trunc(Number(b.round) || 0)));
    return runAlchemistMine(() => mineVaultStories({
      day: rawDay,
      limit: Math.min(10, Math.max(2, Number(b.limit) || 6)),
      useBref: b.useBref !== false,
      prompt: String(b.prompt || '').slice(0, 240),
      lens,
      player: String(b.player || '').slice(0, 80),
      team: String(b.team || '').slice(0, 80),
      era,
      fromYear,
      toYear,
      seasonType,
      skipSeen: b.skipSeen !== false,
      recordSeen: b.recordSeen !== false,
      round,
      surprise: b.surprise === true,
    }));
  },
  'POST /api/vault/pitches/dismiss': async b => settleAlchemistPitches({ ids: b.ids, how: b.how === 'saved' ? 'saved' : 'dismissed' }),
  'POST /api/vault/pitches/reset': async () => resetAlchemistSeen(),
  'POST /api/bref/fetch': async b => readBrefPage(need(b.url, 'Basketball-Reference URL'), { refresh: b.refresh === true }),
  'POST /api/ideas': async ({ suggestion, alchemistPitch, storyId, profileKey, ...b }) => {
    const idea = await addIdea({ ...b, suggestion });
    // The idea is saved either way. A stale suggestion only means its row is already gone.
    if (suggestion) try { settleIdeas({ ids: [suggestion], how: 'saved', day: today((await config()).timezone) }); } catch (e) { if (e.code !== 404) throw e; }
    if (alchemistPitch) try { settleAlchemistPitches({ ids: [alchemistPitch], how: 'saved' }); } catch { /* ignore */ }
    return idea;
  },
  'POST /api/idea': b => updateIdea(b.id, b),
  'POST /api/idea/delete': b => deleteIdea(need(b.id, 'The idea')),
  'POST /api/ideas/delete-shelved': () => deleteShelvedIdeas(),
  'POST /api/post': async b => {
    if (['approved', 'queued'].includes(b.status)) throw fail(400, 'Approve needs a day and a time, or a place in the queue.');
    if (progress()?.id === b.id && b.status === 'posted') throw fail(409, 'This post is being sent right now.');
    if (b.permalink !== undefined) b.permalink = link(b.permalink);
    if (b.status === 'posted' && (await readPost(b.id)).hosted) {
      if (!/^https:\/\/(?:www\.)?instagram\.com\/(?:p|reel)\/[\w-]+\/?$/.test(b.permalink || '')) throw fail(400, 'Enter the Instagram post link.');
      return observed(b.id, b.key, { permalink: b.permalink, timestamp: new Date().toISOString() });
    }
    if (b.hashtags !== undefined) b.hashtags = cleanTags(b.hashtags);
    if (b.sources !== undefined) b.sources = [].concat(b.sources).map(x => ({ label: need(x.label, 'The source name'), url: link(x.url) }));
    if (b.title !== undefined) b.title = need(b.title, 'The title');
    const { date, time, ...patch } = b;
    const saved = await updatePost(b.id, patch);
    return { ...saved, revision: shaOf(JSON.stringify(saved)) };
  },
  'POST /api/slides': async b => {
    validateSlides(b.slides);
    await editPost(b.id, post => { if (post.shelf) throw fail(409, 'Restore this post first.'); if (post.status === 'posted') throw fail(409, 'This post is already on Instagram.'); post.slides = b.slides; setLook(post, b);
      const problem = dataPhotoProblem(post.look, post.slides);
      if (problem) throw fail(400, problem);
      unapprove(post);
    });
    return renderPost(b.id).catch(e => { throw fail(500, `Your edits are saved, but the pictures couldn't be made: ${e.message}`); });
  },
  'POST /api/new-post': async b => {
    const title = need(b.title, 'The title'); if (!PILLARS[b.pillar]) throw fail(400, 'Pick a content type.');
    day(b.date); const [{ look, ink }] = rankLooks({ pillar: b.pillar, title, recent: (await listPosts()).filter(x => x.status !== 'skipped') });
    const post = await createPost(b.date, title, () => ({ date: b.date, time: b.time || '12:00', pillar: b.pillar, format: PILLARS[b.pillar].formats[0], title, caption: '', hashtags: [], sources: [], status: 'draft', createdAt: new Date().toISOString(), look, ink, slides: [{ type: 'cover', headline: title }, { type: 'finale', headline: 'The last word' }] }));
    await renderPost(post.id); return post;
  },
  'POST /api/cover': b => trackWork('cover', async () => {
    const { id, revision, mode } = b;
    if (!['craft', 'studio', 'build'].includes(mode) || !/^[a-f0-9]{24}$/.test(revision))
      throw fail(400, 'Choose the cover on the latest draft.');
    const post = await readPost(id);
    if (post.slides[0]?.type !== 'cover' || !post.slides[0].photo || !post.slides[0].credit)
      throw fail(400, 'Start with a credited photo cover.');
    const job = await writing();
    if (job.running && (job.key === post.production?.run || job.post === id || job.idea.id === post.idea))
      throw fail(409, 'Wait until Generation finishes this draft.');
    return renderPost(id, null, { revision, mode });
  }),
  'POST /api/render': b => trackWork('render', () => renderPost(b.id)),
  'POST /api/asset': b => describeAsset(b.file, b),
  'POST /api/photos/search': b => searchPhotos(need(b.q, 'The search')),
  'POST /api/clips/search': b => searchClips(need(b.q, 'The search')),
  'POST /api/clips/preview': b => trackWork('clips/preview', () => clipPreview(need(b.id, 'The clip'))),
  'POST /api/clips/save': b => trackWork('clips/save', () => saveClip({ id: need(b.id, 'The clip'), start: b.start, end: b.end })),
  'POST /api/photos/save': b => trackWork('photos/save', () => savePhoto(need(b.id, 'The photo'))),
  'POST /api/stats': async b => {
    const at = new Date().toISOString();
    if (b.postId) { await readPost(b.postId); const row = { at, source: 'typed in', postId: b.postId }; for (const k of ['views', 'reach', 'likes', 'comments', 'saves', 'shares', 'follows']) row[k] = num(b[k]); if (Object.values(row).filter(v => typeof v === 'number').length === 0) throw fail(400, 'Fill in at least one number.'); appendAnalyticsPost(row); return row; }
    const row = { at, source: 'typed in', followers: num(b.followers) }; if (row.followers === undefined) throw fail(400, 'Enter a follower count.'); appendAnalyticsAccount(row); return row;
  },
  'POST /api/swipe': async b => { const row = { at: new Date().toISOString(), url: link(b.url), account: String(b.account || '').trim(), why: need(b.why, 'Why it works'), format: String(b.format || '').trim() }; appendSwipeFile(row); return row; },
  'POST /api/research': async b => { const title = need(b.title, 'The title').replace(/\n/g, ' '); let id = `${today()}-${slugify(title) || 'note'}`; if (existsSync(p('research', `${id}.md`))) id += `-${Date.now()}`; await writeAtomic(p('research', `${id}.md`), `# ${title}\n\n${String(b.body || '').trim()}\n`); return { id }; },
  'POST /api/open': async b => { const dir = b.id ? path.join(postDir(b.id), 'export') : p('footage', 'clips'); if (!existsSync(dir)) throw fail(404, 'Nothing exported yet.'); spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [dir], { stdio: 'ignore', detached: true }).on('error', () => { }).unref(); return { ok: true }; },
};
async function body(req) {
  if (!/^application\/json/.test(req.headers['content-type'] || '')) throw fail(415, 'Send JSON.');
  let s = ''; for await (const c of req) { s += c; if (s.length > 2e6) throw fail(413, 'Too large'); }
  try { return JSON.parse(s || '{}'); } catch { throw fail(400, 'Bad JSON'); }
}
async function upload(req, name) {
  const ext = path.extname(name || '').toLowerCase(), video = /^\.(mp4|mov|m4v|webm|mkv)$/.test(ext);
  if (!video && !/^\.(jpe?g|png|webp)$/.test(ext)) throw fail(415, 'Use MP4, MOV, WEBM, JPG, PNG or WEBP.');
  const dir = video ? 'footage/clips' : 'photos', base = slugify(path.basename(name, path.extname(name))) || 'file';
  let rel = `${dir}/${base}${ext}`, n = 2; while (existsSync(p(rel))) rel = `${dir}/${base}-${n++}${ext}`;
  const tmp = p(`${rel}.part`);
  try { await pipeline(req, createWriteStream(tmp, { flags: 'wx' })); await rename(tmp, p(rel)); } catch (e) { await rm(tmp, { force: true }); throw e; }
  return (await listAssets()).find(a => a.file === rel);
}
async function serve(req, res, rel) {
  if ((!PUBLIC.includes(rel.split('/')[0]) && !PAGES.test(rel)) || rel.split('/').some(s => s.startsWith('.'))) throw fail(404, 'Not found');
  return streamFile(req, res, inside(rel));
}
async function streamFile(req,res,file) {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) throw fail(404, 'Not found');
  const head = { 'content-type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', 'cache-control': 'no-cache', 'accept-ranges': 'bytes', 'x-content-type-options': 'nosniff' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    const start = m[1] ? +m[1] : Math.max(0, info.size - +m[2]), end = m[1] && m[2] ? Math.min(+m[2], info.size - 1) : info.size - 1;
    if (start > end || start >= info.size) { res.writeHead(416, { 'content-range': `bytes */${info.size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${info.size}`, 'content-length': end - start + 1 });
    return req.method === 'HEAD' ? res.end() : pipeline(createReadStream(file, { start, end }), res).catch(() => { });
  }
  res.writeHead(200, { ...head, 'content-length': info.size });
  return req.method === 'HEAD' ? res.end() : pipeline(createReadStream(file), res).catch(() => { });
}
const server = http.createServer(async (req, res) => {
  const json = (code, d) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(d)); };
  try {
    // Only answer pages this server served, so another website can't drive the HQ through your browser.
    const port = server.address().port, hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
    if (!hosts.includes(req.headers.host)) throw fail(403, 'Wrong host');
    if (req.method !== 'GET' && req.method !== 'HEAD' && !hosts.some(h => req.headers.origin === `http://${h}`)) throw fail(403, 'Wrong origin');
    const url = new URL(req.url, `http://${req.headers.host}`), key = `${req.method} ${url.pathname}`;
    if (['GET','HEAD'].includes(req.method) && url.pathname==='/api/creative-media') {
      if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site']!=='same-origin') throw fail(403,'Wrong origin');
      const q=url.searchParams;
      res.setHeader('Cross-Origin-Resource-Policy','same-origin');
      return await streamFile(req,res,referenceFile(q.get('code'),q.get('i')));
    }
    if (key === 'PUT /api/upload') return json(200, await upload(req, url.searchParams.get('name')));
    if (key === 'GET /api/player/profile/stream') {
      const q = url.searchParams;
      const id = q.get('id');
      const target = id && /^\d+$/.test(id) ? Number(id) : need(q.get('name'), 'Player name');
      res.writeHead(200, {
        'content-type': 'application/x-ndjson; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      const writeEvent = obj => {
        if (!res.writableEnded && !res.destroyed) res.write(JSON.stringify(obj) + '\n');
      };
      try {
        const profile = await trackWork('player/profile/stream', () => terminalProfile(target, {
          refresh: q.get('refresh') === '1',
          rebuild: q.get('rebuild') === '1',
          onProgress: ev => writeEvent({ type: 'progress', ...ev }),
        }));
        writeEvent({ type: 'done', profile });
      } catch (err) {
        writeEvent({ type: 'error', error: err.message || 'Could not load player profile.' });
      }
      if (!res.writableEnded) res.end();
      return;
    }
    if (Object.hasOwn(routes, key)) return json(200, await routes[key](req.method === 'POST' ? await body(req) : {}, url.searchParams));
    if (req.method !== 'GET' && req.method !== 'HEAD') throw fail(404, 'Not found');
    await serve(req, res, url.pathname === '/' ? 'dashboard/index.html' : decodeURIComponent(url.pathname.slice(1)));
  } catch (e) { if (!res.headersSent) json(typeof e.code === 'number' ? e.code : 500, { error: e.message }); else res.destroy(); if (typeof e.code !== 'number') console.error(e); }
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. The dashboard may already be open at http://localhost:${PORT}` : e.message); process.exit(1); });
/** Stops, but never in the middle of sending a post or finishing active work. */
async function goAway() { leaving = true; while (progress() || isBusy()) await new Promise(r => setTimeout(r, 300)); setTimeout(() => process.exit(0), 300); }
if (process.argv.includes('--check')) process.exit(0); // the app asks this first: does this version start at all?
// The app holds the other end. When the app is gone, this ends too, so two copies never send the same post.
if (process.argv.includes('--app')) { process.stdin.on('end', goAway).on('error', goAway).resume(); }
server.listen(PORT, HOST, () => {
  recoverWriting().catch(e => console.error(e)); look(); setInterval(look, 5 * 6e4).unref(); beat(); setInterval(beat, 30000).unref();
  const u = `http://localhost:${server.address().port}`; console.log(`${new Date().toLocaleString()} Buckets HQ is running at ${u}`); if (process.argv.includes('--open')) spawn('open', [u], { stdio: 'ignore' }).on('error', () => { });
});
