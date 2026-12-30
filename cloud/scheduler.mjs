// One strongly consistent queue per Instagram account. Only this object owns its
// clock. The Mac stages immutable bytes and asks it to commit one approval.
import { GAP, local, nextTurn } from '../studio/when.mjs';
import { upload, attach, release, clean, serve } from './media.mjs';
import { prepare, publish, inspect, verifyConnection } from './graph.mjs';

const MIN = 60000, HOUR = 60 * MIN;
const iso = t => new Date(t).toISOString();
const fail = (message, code = 409) => { throw Object.assign(new Error(message), { code }); };
const json = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const mediaPath = /^\/media\/([a-f0-9]{64})$/;
const validKey = key => typeof key === 'string' && /^[a-f0-9]{32}$/.test(key);
const hours = [1, 2, 3, 4, 6, 8, 12, 24];
const authorized = async (request, key) => {
  if (!key) return false;
  const hash = text => crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return crypto.subtle.timingSafeEqual(await hash(request.headers.get('authorization') || ''), await hash('Bearer ' + key));
};

export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    const read = mediaPath.test(path) && ['GET', 'HEAD'].includes(request.method);
    if (!read && !await authorized(request, env.QUEUE_KEY)) return json({ error: 'Unauthorized' }, 401);
    if (!env.IG_TOKEN || !env.IG_HANDLE || !env.IG_ACCOUNT_ID || !env.PUBLIC_ORIGIN) return json({ error: 'The hosted queue is not configured.' }, 503);
    if (path === '/health' && request.method === 'GET') {
      try { await verifyConnection(env); }
      catch { return json({ error: 'Check the Instagram account and publishing access.' }, 503); }
      return json({ handle: env.IG_HANDLE, ok: true });
    }
    const id = env.QUEUE.idFromName(env.IG_HANDLE);
    return env.QUEUE.get(id).fetch(request);
  },
};

function settings({ every, next, paused }, now) {
  if (!hours.includes(every) || typeof paused !== 'boolean' ||
    (next == null ? !paused : !Number.isFinite(Date.parse(next)))) fail('Check the queue settings.', 400);
  return { every, paused, next: next && Date.parse(next) <= now && !paused ? iso(nextTurn({ next, every }, now)) : next };
}

const inLine = s => s.jobs.filter(j => !j.at && j.state !== 'checking');
const turnUsed = (s, now) => { s.queue.next = iso(nextTurn(s.queue, now)); };
function due(s) {
  const line = inLine(s)[0], times = s.jobs.filter(j => j.at && j.state === 'waiting');
  const own = times.sort((a, b) => Math.max(a.at, a.retry || 0) - Math.max(b.at, b.retry || 0))[0];
  const at = own ? Math.max(own.at, own.retry || 0) : Infinity;
  const turn = line && !s.queue.paused ? Math.max(Date.parse(s.queue.next), line.retry || 0) : Infinity;
  const free = s.last + GAP;
  return Math.max(free, at) <= Math.max(free, turn) ? { job: own, time: Math.max(free, at) } : { job: line, time: Math.max(free, turn) };
}
function wake(s) {
  const sending = s.jobs.find(j => j.state === 'sending');
  const checks = s.jobs.filter(j => j.state === 'checking' && j.checkAt).map(j => j.checkAt);
  return Math.min(sending?.until ?? due(s).time, ...checks, s.cleanAt || Infinity);
}

export class InstagramQueue {
  constructor(ctx, env) {
    this.storage = ctx.storage;
    this.env = env;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS plan (id INTEGER PRIMARY KEY, data TEXT NOT NULL)');
    this.sql.exec('CREATE TABLE IF NOT EXISTS receipt (key TEXT PRIMARY KEY, data TEXT NOT NULL)');
  }
  read() {
    const row = this.sql.exec('SELECT data FROM plan WHERE id=1').toArray()[0];
    return row ? JSON.parse(row.data) : { jobs: [], queue: null, last: 0 };
  }
  receipt(key) {
    const row = this.sql.exec('SELECT data FROM receipt WHERE key=?', key).toArray()[0];
    return row && JSON.parse(row.data);
  }
  // No awaits inside the mutation. In particular, a second request can never
  // reserve the same turn or interleave a cancellation with the publish claim.
  async change(fn) {
    const s = this.read();
    this.storage.transactionSync(() => {
      fn(s);
      this.sql.exec('INSERT OR REPLACE INTO plan VALUES(1, ?)', JSON.stringify(s));
    });
    const t = wake(s);
    if (Number.isFinite(t)) await this.storage.setAlarm(Math.max(Date.now() + 100, t));
    else await this.storage.deleteAlarm();
    return s;
  }
  finish(s, j, outcome) {
    s.jobs = s.jobs.filter(x => x.key !== j.key);
    if (j.files) release(this.storage, j.files);
    const result = { key: j.key, id: j.id, ...outcome };
    this.sql.exec('INSERT INTO receipt VALUES(?, ?)', j.key, JSON.stringify(result));
  }
  view(s, keys) {
    const active = s.jobs.map(({ key, id, state, error }) => ({ key, id, state, error }));
    const finished = keys.map(k => this.receipt(k)).filter(Boolean);
    return { handle: this.env.IG_HANDLE, queue: s.queue && { ...s.queue, order: inLine(s).map(j => j.id) }, items: [...active, ...finished] };
  }
  async fetch(request) {
    try {
      const { pathname } = new URL(request.url), file = pathname.match(mediaPath)?.[1];
      if (file && request.method === 'PUT') {
        await upload(this.storage, request, file);
        await this.change(s => { s.cleanAt ||= Date.now() + HOUR + MIN; });
        return json({ ok: true });
      }
      if (file && ['GET', 'HEAD'].includes(request.method)) {
        const active = this.read().jobs.some(j => j.state === 'sending' && j.until > Date.now() && j.files.some(f => f.key === file));
        return active ? serve(this.storage, request, file) : new Response(null, { status: 404 });
      }
      if (pathname !== '/control' || request.method !== 'POST') return json({ error: 'Not found' }, 404);
      const b = await request.json(), { keys = [] } = b;
      if (b.handle !== this.env.IG_HANDLE) fail('Wrong Instagram account.');
      if (!Array.isArray(keys) || !keys.every(validKey)) fail('Invalid approval keys.', 400);
      const s = b.action === 'state' ? this.read() : await this.change(state => this.apply(state, b, Date.now()));
      return json(this.view(s, keys));
    } catch (e) {
      return [400, 404, 409, 413, 415, 416, 423].includes(e.code) ? json({ error: e.message }, e.code) : json({ error: 'Hosted queue request failed. Refresh to check it.' }, 500);
    }
  }
  apply(s, b, now) {
    const { action, key } = b;
    if (action === 'recover') {
      if (!validKey(key) || !b.id) fail('Invalid pending approval.', 400);
      if (!this.receipt(key) && !s.jobs.some(j => j.key === key))
        this.finish(s, { key, id: b.id }, { state: 'failed', error: 'The hosted scheduler never received the approval. Approve again.' });
      return;
    }
    if (!s.queue) {
      s.queue = settings(b.initial, now);
      s.last = Math.min(now, +b.initial.last || 0);
    }
    const q = s.queue;
    if (action === 'pause') {
      if (typeof b.paused !== 'boolean') fail('Choose whether to pause.', 400);
      if (b.paused && s.jobs.some(j => j.state === 'sending' && !j.at)) fail('A post is being sent. Wait for it to finish.');
      if (q.paused && !b.paused) q.next = iso(q.next ? nextTurn(q, now) : Math.ceil((now + MIN) / HOUR) * HOUR);
      q.paused = b.paused;
      return;
    }
    if (action === 'pace') {
      if (!(Date.parse(b.next) > now)) fail('Pick a later time.', 400);
      if (s.jobs.some(j => !j.at && j.state === 'sending')) fail('Wait until the current post finishes.');
      s.queue = settings({ ...q, next: b.next, every: b.every }, now);
      return;
    }
    if (!validKey(key)) fail('Invalid approval.', 400);
    const j = s.jobs.find(j => j.key === key);
    if (this.receipt(key)) return; // a late add cannot undo a cancellation
    if (action === 'add') {
      if (j) return;
      const job = b.job;
      if (!/^\d{4}-\d\d-\d\d_[\w-]+$/.test(job.id) || !job.caption?.trim() || job.caption.length > 2200 ||
        !Array.isArray(job.files) || job.files.length < 2 || job.files.length > 20) fail('Check the post and its exports.', 400);
      if (s.jobs.some(x => x.id === job.id)) fail('This post is already hosted.');
      if (job.at != null) {
        if (!Number.isSafeInteger(job.at) || job.at < now - MIN || job.at > now + 90 * 24 * HOUR) fail('Pick a time in the next three months.');
        if (s.jobs.some(x => x.at && Math.abs(x.at - job.at) < GAP)) fail('Another post is within 20 minutes of that time.');
      } else if (!q.paused && Date.parse(q.next) <= now && !inLine(s).length) turnUsed(s, now);
      local(now, job.timezone);
      attach(this.storage, job.files);
      const { id, caption, files, timezone, day, at, relative, weekday } = job;
      const item = { id, caption, files, timezone, day, at, relative, weekday, key, state: 'waiting', tries: 0, retry: 0 };
      if (b.first && !job.at) s.jobs.unshift(item); else s.jobs.push(item);
      return;
    }
    if (action === 'seen' && (b.media?.id || b.media?.permalink) && j) {
      if (j.state !== 'checking' && !j.at) s.last = now;
      this.finish(s, j, { state: 'posted', media: b.media });
      return;
    }
    if (j && j.state !== 'waiting') fail('Instagram may already have this post. Wait for confirmation before changing it.');
    if (action === 'remove') {
      if (!j) fail('The hosted approval is missing. Check the scheduler before removing this post.');
      this.finish(s, j, { state: 'removed' });
      return;
    }
    if (action !== 'move' || !j || j.at) fail('That post is no longer in line.');
    const line = inLine(s), i = line.indexOf(j);
    if (!['up', 'down', 'first'].includes(b.to)) fail('Choose a direction.', 400);
    line.splice(i, 1);
    line.splice(b.to === 'first' ? 0 : Math.max(0, i + (b.to === 'up' ? -1 : 1)), 0, j);
    s.jobs = [...line, ...s.jobs.filter(x => !line.includes(x))];
  }

  async alarm() {
    const now = Date.now();
    let task;
    await this.change(s => {
      if (s.cleanAt && s.cleanAt <= now) {
        clean(this.storage, now);
        const oldest = this.sql.exec('SELECT min(created) AS t FROM hq_staged_media WHERE attached=0').toArray()[0].t;
        s.cleanAt = oldest ? oldest + HOUR + MIN : null;
      }
      const check = s.jobs.find(j => j.state === 'checking' && j.checkAt && j.checkAt <= now);
      if (check) { check.checkAt = now + 5 * MIN; task = check; return; }
      // A crash during preparation is safe to retry. No publish call is made
      // until the attempt has been persisted under a different state.
      const sending = s.jobs.find(j => j.state === 'sending');
      if (sending && sending.until > now) return;
      if (sending) sending.state = 'waiting';
      const { job, time } = due(s);
      if (!job || time > now) return;
      if (!job.at && now - Date.parse(s.queue.next) > Math.min(HOUR, s.queue.every * HOUR / 2)) {
        turnUsed(s, now); return;
      }
      const today = local(now, job.timezone).date;
      const stale = today !== job.day && today !== job.id.slice(0, 10) &&
        (job.relative || job.weekday && Date.parse(today) - Date.parse(job.id.slice(0, 10)) >= 5 * 24 * HOUR);
      if (stale || job.at && now - job.at > 3 * HOUR) {
        this.finish(s, job, { state: 'failed', error: stale ? 'The date changed. Check time-sensitive wording.' : 'The hosted scheduler missed this time.' });
        return;
      }
      job.state = 'sending';
      job.until = now + 5 * MIN;
      task = job;
    });
    if (!task) return;
    if (task.state === 'checking') return this.check(task);
    let container;
    try {
      container = await prepare(this.env, task, task.files.map(f => this.env.PUBLIC_ORIGIN + '/media/' + f.key));
    } catch (e) {
      await this.change(s => {
        const j = s.jobs.find(j => j.key === task.key && j.until === task.until);
        if (!j) return;
        if (e.progress && (j.polls || 0) < 12) {
          // Large video carousels may need several alarms to poll all the
          // children within the per-invocation subrequest budget.
          j.progress = e.progress;
          j.polls = (j.polls || 0) + 1;
          j.until = Date.now() + 15000;
          return;
        }
        delete j.progress;
        if (++j.tries >= 3) {
          this.finish(s, j, { state: 'failed', error: e.message });
          return;
        }
        Object.assign(j, { state: 'waiting', error: e.message, retry: Date.now() + 5 * MIN });
      });
      return;
    }
    // Persist the container *before* calling media_publish. No retry or second
    // alarm can publish a checking job, even if the response never arrives.
    let claimed = false;
    await this.change(s => {
      const j = s.jobs.find(j => j.key === task.key && j.state === 'sending' && j.until === task.until);
      if (!j) return;
      const at = Date.now();
      Object.assign(j, { state: 'checking', container, attempted: at, checkAt: at + MIN, error: null });
      release(this.storage, j.files);
      delete j.files;
      if (!j.at) turnUsed(s, at);
      s.last = at;
      claimed = true;
    });
    if (!claimed || !this.read().jobs.some(j => j.key === task.key && j.container === container)) return;
    const media = await publish(this.env, container).catch(() => null);
    if (media) await this.change(s => {
      const j = s.jobs.find(j => j.key === task.key);
      if (!j) return;
      s.last = Date.now();
      this.finish(s, j, { state: 'posted', media });
    });
  }
  async check(task) {
    const status = await inspect(this.env, task.container).catch(() => null);
    await this.change(s => {
      const j = s.jobs.find(j => j.key === task.key);
      if (!j) return;
      if (status === 'ERROR' || status === 'EXPIRED' || status === 'FINISHED' && Date.now() - j.attempted >= 10 * MIN) {
        this.finish(s, j, { state: 'failed', error: 'Instagram did not publish the carousel. Check the feed before approving it again.' });
      } else if (status === 'PUBLISHED') {
        j.error = 'Instagram confirmed publication. Waiting for HQ to match the post.';
        j.checkAt = null;
      } else if (Date.now() - j.attempted > HOUR) {
        j.error = 'Check Instagram and sync HQ. This post will not be sent again.';
        j.checkAt = Date.now() + HOUR;
      }
    });
  }
}
