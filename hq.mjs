#!/usr/bin/env node
import { dailyPlan } from './lib/daily-plan.mjs';
import { listAssets as dailyAssets } from './lib/assets.mjs';
import { settings } from './lib/creation-settings.mjs';
import { isWriter } from './lib/writers.mjs';
// Command line for the HQ. The dashboard's buttons call the same code.
import { readFile, writeFile } from 'node:fs/promises';
import { randomInt } from 'node:crypto';
import { newsLeads, socialLead } from './dashboard/leads.js';
import { cleanTags, tagProblem } from './studio/editorial.mjs';
import { PILLARS } from './studio/templates.mjs';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { p, listPosts, readPost, writePost, withLock, addIdea, today, config, postDir } from './lib/store.mjs';
import {
  dbStatus, exportDatabase, getAnalyticsPosts, getRetiredPool, getSnapshot,
  importDatabase, listSnapshotDates, migrateLegacyData, setSnapshot, withTx,
} from './lib/db.mjs';
const [cmd, ...args] = process.argv.slice(2);
const print = x => console.log(typeof x === 'string' ? x : JSON.stringify(x, null, 2));
const input = async a => JSON.parse(a === '-' || !a ? await new Response(process.stdin).text() : await readFile(a, 'utf8'));
const HELP = `node hq.mjs <command>
  ingest                    pull scores, box scores, headlines, injuries, moves and trends
  brief                     everything needed to plan today's posts
  daily start               note that the daily run has started
  generate <id> [writer] [model]  queue a daily idea with codex, claude, antigravity or opencode-go
  daily done [file|-]       note what it made: {"missing":["..."],"problems":["..."]}
  add-post [file|-]         save a post from JSON, always as a draft
  render <id|date|all>      export slides (01.jpg, 02.mp4, caption.txt)
  check [id|date]           list what still blocks each post
  small <id>                make a copy of the cover at the size it has on the profile page
  photos "<words>"          search Commons, Library of Congress, Flickr and the web
  save-photo <id>           download one from the search, with its credit and source
  clips "<words>"           search ESPN and YouTube for clips
  save-clip <id> <start> <end>  save part of one, in seconds (60 at most)
  draw                      random shortlist of retired players not featured yet
  topics [file|-]           apply topics chosen by Jev: {"<url>":"trades"}
  decide [file|-]           log one decision or a list of them
  idea "<text>" [type]      save an idea
  idea-sources <id>         research a saved idea and remember relevant publishers
  discover [--focus=...]    synthesize cross-corpus ideas from Warehouse, news, trends & media with Jev
  use-idea <id> <post id>   mark an idea as used by a post
  research "<question>"     search the web with Keenable, TinyFish and Firecrawl together
  transcript <link> [words] search timestamped captions for a News wire item
  read <link>               the text of one page
  pull-pages [handle ...]   save posts from the reference pages (resumes where it stopped)
  lessons                   rebuild reference insights locally, without Jev
  score-pages [handle ...]  grade saved posts, optionally --sample --max=3000
  finish-carousels          grade remaining carousels only after a measured improvement
  watch-grading             follow reference grading and pause or continue
  visuals [id|date]         grade every exported slide with Jev, including skipped posts (read-only)
  score [id|date]           run our own exported posts through the same rubric
  sync                      pull Instagram stats and comments
  db <status|migrate|export|import>  inspect, migrate legacy data/ files, export or import data/hq.sqlite`;
/** Every series, the one that has rested longest first, so the drafts take turns without a fixed day. */
const seriesUse = posts => Object.entries(PILLARS).flatMap(([pillar, { formats }]) => formats.map(format => { const mine = posts.filter(x => x.format === format && x.status !== 'skipped'); return { format, pillar, last: mine.map(x => x.date).sort().at(-1) || null, posts: mine.length }; })).sort((a, b) => (a.last || '').localeCompare(b.last || ''));
const commands = {
  ingest: async () => { await (await import('./lib/history.mjs')).refreshHistory().catch(() => { }); const r = await (await import('./lib/ingest.mjs')).ingestAll(); const { fuel, ...rest } = r; print(rest); },
  brief: async () => {
    const { timezone, positioning, dailyMix } = await config(), { queue } = await import('./lib/queue.mjs'), q = await queue(), { onThisDay } = await import('./lib/history.mjs'), now = today(timezone), last = today(timezone, -1);
    const [g, n, l, t] = [['games', last], ['news', now], ['league', now], ['trends', now]].map(([d, x]) => getSnapshot(d, x, {}));
    const posts = await listPosts(), { listIdeas } = await import('./lib/store.mjs'), { summarise } = await import('./lib/analytics.mjs');
    const s = await settings();
    print({ dailyWriter: s.dailyWriter, dailyModel: s.dailyModel, today: now, positioning, dailyMix, plan: dailyPlan(dailyMix, posts, now, await dailyAssets()), series: seriesUse(posts), games: (g.games || []).map(x => `${x.away.name} ${x.away.score}, ${x.home.name} ${x.home.score}. ${x.recap}`), fuel: g.fuel, trending: (t.topics || []).slice(0, 15).map(x => ({ name: x.name, stories: x.stories, outlets: x.sources.length, before: x.before, sample: x.sample })), searches: t.searches,
      videos: t.videos?.slice(0, 5), wikipedia: t.wikipedia?.slice(0, 5), social: t.social,
      leads: newsLeads(n.items || []).slice(0, 20).map(({ title, source, url, published, topic, credit, byline }) => ({ title, source, url, published, topic, credit, byline })),
      socialLeads: (n.items || []).filter(i => socialLead(i)).slice(0, 12)
        .map(({ title, url, source, linked, via, manual }) => ({ title, url, source, linked, via, manual, verifyIndependently: true })),
      news: (n.items || []).filter(i => !socialLead(i)).slice(0, 60).map(({ title, summary, url, source, topic, topicBy, speculative, credit, byline, approximate }) => ({ topic, topicBy, speculative, credit, byline, approximate, title, summary: summary?.slice(0, 160), source, url })), moves: (l.moves || []).slice(0, 12), injuries: (l.injuries || []).slice(0, 20).map(({ player, team, status, note }) => ({ player, team, status, note })),
      referenceChecks: (await (await import('./lib/engagement.mjs')).guidance().catch(() => null))?.checks,
      discoveredIdeas: (await (await import('./lib/idea-engine.mjs')).cachedGeneratedIdeas(now).catch(() => null)),
      starredIdeas: (await listIdeas()).filter(i => i.starred && !i.post && ['new', 'developing'].includes(i.status)).map(({ id, title, body, pillar, problem }) => ({ id, title, body, pillar, problem })), openIdeas: (await listIdeas()).filter(i => !i.starred && !i.post && ['new', 'developing'].includes(i.status)).map(({ id, title, pillar }) => ({ id, title, pillar })),
      todaysPosts: posts.filter(x => x.date === now && x.status !== 'skipped').map(({ id, title, format, pillar, time, status }) => ({ id, title, format, pillar, time, status })), queue: { paused: q.paused, everyHours: q.every, inLine: posts.filter(x => x.status === 'queued').length, draftsWaiting: posts.filter(x => x.status === 'draft').length }, onThisDay: (await onThisDay(now.slice(5))).events.map(({ year, title, detail, source, used }) => ({ year, title, detail, source, used })), feedProblems: [...(n.errors || []), ...(t.errors || [])],
      recentPosts: posts.slice(0, 20).map(({ id, title, format, status, slides }) => ({ id, title, format, status, coverType: slides[0]?.type, coverPhoto: slides[0]?.photo })), whatWorks: summarise(getAnalyticsPosts(), posts).formats });
  },
  generate: async () => {
    const { port, timezone } = await config(), date = today(timezone);
    const run = await (await import('./lib/daily.mjs')).receipt(date);
    const s = await settings();
    const writer = args[1] || s.dailyWriter;
    const model = args[2] !== undefined ? args[2] : (writer === s.dailyWriter ? (s.dailyModel || '') : '');
    if (!run || run.finishedAt || !isWriter(writer)) throw Error('Start a daily run, then provide an idea ID and a writer (codex, claude, antigravity or opencode-go).');
    const origin = 'http://127.0.0.1:' + (process.env.PORT || port || 4110);
    const r = await fetch(origin + '/api/write', { method: 'POST', headers: { origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: args[0], writer, ...(model && { model }), date, daily: run.startedAt }) });
    const result = await r.json();
    if (!r.ok) throw Error(result.error);
    print(result);
  },
  'add-post': async () => {
    const list = [].concat(await input(args[0]));
    for (const post of list) {
      if (post.production || post.verification) throw Error('Use Studio to edit a generated post.');
      const issue = tagProblem(post);
      if (issue) print(`${post.id} edit: ${issue}`);
      post.hashtags = cleanTags(post.hashtags);
      const dir = postDir(post.id); if (!Array.isArray(post.slides)) throw new Error(`${post.id}: slides missing`);
      // Only the owner approves, schedules or publishes, so none of that can come from a file.
      for (const k of ['publishAt', 'approved', 'hosted', 'attempt', 'missed', 'tries', 'retryAt', 'lastError', 'postedAt', 'mediaId', 'permalink', 'foundBy', 'export', 'score']) delete post[k];
      const fresh = { createdAt: new Date().toISOString(), date: post.id.slice(0, 10), ...post, status: 'draft' };
      await withLock(`post+${post.id}`, async () => {
        if (!existsSync(path.join(dir, 'post.json'))) return writePost({ ...fresh, date: post.id.slice(0, 10) });
        const old = await readPost(post.id); if (old.production || old.status !== 'draft' || old.attempt) throw new Error(`${post.id}: the owner has already marked this post ${old.status}. Leave it alone.`);
        await writePost({ ...fresh, createdAt: old.createdAt || fresh.createdAt, date: old.date, time: old.time || fresh.time, export: old.export }); // keep the day the owner moved it to
      }); print(`saved ${post.id}`);
    }
  },
  render: async () => {
    const { renderPost } = await import('./lib/render.mjs'), which = args[0];
    if (!which) throw new Error('Say which: a post id, a date, or all.');
    // Making new pictures takes back an approval, so approved posts are only done when named. Posted ones stay as they went out.
    const ids = (await listPosts()).filter(x => x.id === which || (which === 'all' || x.date === which) && ['draft', 'skipped'].includes(x.status)).map(x => x.id);
    if (!ids.length) throw new Error(`No post matches "${which}".`);
    const { pool } = await import('./lib/ingest.mjs');
    await pool(ids, 3, async id => { const r = await renderPost(id); print(`${id}: ${r.export.files.length} slides${r.export.warnings.length ? '\n  ' + r.export.warnings.join('\n  ') : ''}`); });
  },
  check: async () => {
    const { checkPost } = await import('./lib/check.mjs'), { listAssets } = await import('./lib/assets.mjs'), assets = await listAssets(); let bad = 0;
    for (const post of (await listPosts()).filter(x => !args[0] || x.id === args[0] || x.date === args[0])) { const r = checkPost(post, assets); bad += r.problems.length; print(`${post.id}: ${r.problems.length ? 'BLOCKED' : 'ok'}`); r.problems.forEach(x => print(`  fix: ${x}`)); r.notes.forEach(x => print(`  note: ${x}`)); r.editorial.forEach(x => print(`  edit: ${x}`)); }
    if (bad) process.exitCode = 1;
  },
  daily: async () => { const { startDaily, finishDaily } = await import('./lib/daily.mjs'); if (args[0] === 'start') return print(await startDaily()); if (args[0] !== 'done') throw new Error('Say start or done.'); print(await finishDaily(args[1] ? await input(args[1]) : {})); },
  small: async () => {
    const x = await readPost(args[0]), f = x.export?.files?.[0]; if (!f) throw new Error('Render it first.');
    const { execFileSync } = await import('node:child_process'), { tmpdir } = await import('node:os'), out = path.join(tmpdir(), `${x.id}-small.jpg`);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', path.join(postDir(x.id), 'export', f.poster || f.file), '-frames:v', '1', '-vf', 'crop=ih*3/4:ih,scale=150:-2', '-q:v', '4', out]); print(out);
  },
  photos: async () => { const { results, failed } = await (await import('./lib/assets.mjs')).searchPhotos(args.join(' ')); if (failed.length) print(`Skipped: ${failed.join(', ')}`); print(results.slice(0, 40).map(({ id, from, name, about, width, height, licence, free, page, date }) => ({ id, from, licence: licence || (free ? 'free' : 'web'), size: `${width}x${height}`, name: name.slice(0, 90), about: about.slice(0, 120), date, page }))); },
  'save-photo': async () => print(await (await import('./lib/assets.mjs')).savePhoto(args.join(' '))),
  clips: async () => { const { results, failed } = await (await import('./lib/clips.mjs')).searchClips(args.join(' ')); if (failed.length) print(`Skipped: ${failed.join(', ')}`); print(results.slice(0, 40).map(({ id, from, name, by, seconds, date, views, page }) => ({ id, from, by, seconds, name: name.slice(0, 100), date, views, page }))); },
  'save-clip': async () => print(await (await import('./lib/clips.mjs')).saveClip({ id: args[0], start: args[1], end: args[2] })),
  draw: async () => {
    const { players } = getRetiredPool(), used = new Set((await listPosts()).filter(x => x.pillar === 'retired' && x.status !== 'skipped').map(x => x.subject));
    const left = players.filter(x => !used.has(x)), out = []; while (out.length < 6 && left.length) out.push(...left.splice(randomInt(left.length), 1)); print(out);
  },
  topics: async () => {
    const map = await input(args[0]), { TOPICS } = await import('./lib/ingest.mjs'); let n = 0;
    withTx(() => {
      for (const date of listSnapshotDates('news')) {
        const d = getSnapshot('news', date, { items: [] }); let hit = false;
        for (const i of d.items || []) if (map[i.url]) { if (!TOPICS.includes(map[i.url])) throw new Error(`Unknown topic ${map[i.url]}`); i.topic = map[i.url]; i.topicBy = 'jev'; delete i.review; delete i.speculative; n++; hit = true; }
        if (hit) setSnapshot('news', date, d);
      }
    });
    print(`${n} stories sorted`);
  },
  'pull-pages': async () => { const n = args.find(a => a.startsWith('--calls=')), only = args.filter(a => !a.startsWith('--')); print(await (await import('./lib/memepages.mjs')).pullPages({ only: only.length ? only : undefined, maxCalls: n ? +n.slice(8) : undefined })); },
  'watch-grading': async () => (await import('./lib/grading-view.mjs')).watch(),
  lessons: async () => {
    const { posts, visualPosts, librarySize, engagement } = await (await import('./lib/lessons.mjs')).lessons();
    print({ posts, visualPosts, librarySize, weighted: engagement.rubric.filter(c => c.weight).length, validation: engagement.validation });
  },
  'finish-carousels': async () => {
    const { finishCarousels } = await import('./lib/reference-run.mjs');
    print(await finishCarousels());
  },
  'score-pages': async () => {
    const only = args.filter(a => !a.startsWith('--')), m = args.find(a => a.startsWith('--max='));
    if (args.some(a => a.startsWith('--') && a !== '--sample' && !/^--max=\d+$/.test(a))) throw Error('Use --sample and --max=<number>.');
    print(await (await import('./lib/reference-run.mjs')).scorePages({
      sample: args.includes('--sample'), only: only.length ? only : undefined, max: m ? +m.slice(6) : undefined
    }));
  },
  visuals: async () => {
    const { scoreVisuals } = await import('./lib/visual-score.mjs');
    const posts = (await listPosts()).filter(x => x.export?.files?.length && (!args[0] || x.id === args[0] || x.date === args[0]));
    if (!posts.length) throw new Error('No matching exports.');
    for (const post of posts) console.log(JSON.stringify(await scoreVisuals(post)));
  },
  score: async () => { const { scoreOwn } = await import('./lib/score.mjs'); print(await Promise.all((await listPosts()).filter(x => x.status !== 'skipped' && x.export && (!args[0] || x.id === args[0] || x.date === args[0])).map(x => scoreOwn(x.id)))); },
  decide: async () => { const { logDecision } = await import('./lib/decisions.mjs'); for (const d of [].concat(await input(args[0]))) await logDecision(d); print('logged'); },
  idea: async () => print(`saved ${(await addIdea({ title: args[0], pillar: args[1] || 'meme' })).id}`),
  'idea-sources': async () => {
    const { listIdeas } = await import('./lib/store.mjs');
    const { extractPlayerMentions } = await import('./lib/warehouse.mjs');
    const { researchSources, savedPublishers } = await import('./lib/idea-sources.mjs');
    const idea = (await listIdeas()).find(i => i.id === args[0]);
    if (!idea) throw Error('Choose a saved idea ID.');
    const players = extractPlayerMentions([idea.title, idea.body].join(' ')).resolved.map(p => p.canonical);
    const { getLatestSnapshot } = await import('./lib/db.mjs');
    const result = await researchSources(idea.title, players, getLatestSnapshot('news', {}).items || []);
    print({ ...result, records: result.records.map(({ url, publisher }) => ({ url, publisher })), savedPublishers: savedPublishers().map(s => s.site) });
  },
  discover: async () => {
    const focusArg = args.find(a => a.startsWith('--focus='))?.slice(8) || 'all';
    const limitArg = Number(args.find(a => a.startsWith('--limit='))?.slice(8)) || 12;
    const { timezone } = await config();
    const { generateIdeas } = await import('./lib/idea-engine.mjs');
    print(await generateIdeas({ dayIso: today(timezone), focus: focusArg, limit: Math.min(18, Math.max(4, limitArg)) }));
  },
  'use-idea': async () => { await readPost(args[1]); const { updateIdea } = await import('./lib/store.mjs'), i = await updateIdea(args[0], { status: 'used', post: args[1], problem: '' }, { allowUsed: true }); print(`${i.title}: used`); },
  research: async () => { const { results, failed } = await (await import('./lib/web.mjs')).search(args.join(' ')); if (failed.length) print(`Skipped: ${failed.join(', ')}`); print(results.map(({ thumb, ...x }) => ({ ...x, text: x.text.slice(0, 500) }))); },
  transcript: async () => {
    const { lines, ...item } = await (await import('./lib/transcripts.mjs')).transcript(args[0]);
    const query = args.slice(1).join(' ').trim().toLowerCase();
    print({ ...item, lines: lines.filter(l => l.text.toLowerCase().includes(query)) });
  },
  read: async () => { const d = await (await import('./lib/web.mjs')).read(args[0]); print(`${d.title || ''}\n${d.url} ${d.date}\n\n${d.text}`); },
  sync: async () => print(await (await import('./lib/instagram.mjs')).sync()),
  db: async () => {
    const sub = args[0] || 'status', rest = args.slice(1);
    if (sub === 'status') return print(dbStatus());
    if (sub === 'migrate') {
      const fromArg = rest.find(a => a.startsWith('--from='))?.slice(7);
      const gitRef = rest.find(a => a.startsWith('--git-ref='))?.slice(10);
      const force = rest.includes('--force'), cleanup = rest.includes('--cleanup');
      return print(migrateLegacyData({ fromDir: fromArg ? path.resolve(fromArg) : p('data'), gitRef, force, cleanup, markDone: true }));
    }
    if (sub === 'export') {
      const includeAll = rest.includes('--all'), target = rest.find(a => !a.startsWith('--'));
      const out = exportDatabase({ includeAll });
      if (target && target !== '-') { await writeFile(target, JSON.stringify(out, null, 2) + '\n'); return print({ exported: target, includeAll }); }
      return print(out);
    }
    if (sub === 'import') {
      const replace = rest.includes('--replace'), src = rest.find(a => !a.startsWith('--'));
      if (!src) throw new Error('Give a JSON backup file path or "-" for stdin.');
      return print(importDatabase(await input(src), { replace }));
    }
    throw new Error('Use: node hq.mjs db <status|migrate|export|import>');
  },
};
if (!commands[cmd]) { print(HELP); process.exit(cmd ? 1 : 0); }
try { await commands[cmd](); } catch (e) { console.error(`Error: ${e.message}`); process.exit(1); }
