// When posts go out. Shared by the dashboard page and the server, so both agree on times and free slots.
import { copyFields } from './copy.mjs';
export const GAP = 20 * 6e4; // two scheduled posts are at least this far apart
/** A date and a clock time in the page's time zone, as a moment. Handles the clock changes in March and November. */
export function moment(date, time, tz) {
  const want = Date.parse(`${date}T${time}:00Z`); if (Number.isNaN(want)) return NaN;
  let at = want; for (let i = 0; i < 2; i++) { const { date: d, time: t } = local(at, tz); at += want - Date.parse(`${d}T${t}:00Z`); }
  return at;
}
export function local(at, tz) {
  const q = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(at)).map(x => [x.type, x.value]));
  return { date: `${q.year}-${q.month}-${q.day}`, time: `${q.hour}:${q.minute}` };
}
export const nextDay = (d, n = 1) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const busy = (posts, at, id) => posts.find(x => x.status === 'approved' && x.id !== id && x.publishAt && Math.abs(Date.parse(x.publishAt) - at) < GAP);
/** The usual posting times over the next days, with what is approved for each. */
export function slots(posts, { postTimes, timezone }, now = Date.now(), days = 2) {
  const first = local(now, timezone).date;
  return Array.from({ length: days }, (_, n) => nextDay(first, n)).flatMap(date => postTimes.map(time => { const at = moment(date, time, timezone); return { date, time, at, post: busy(posts, at) || null }; })).filter(s => s.at > now);
}
/** Where a post should go by default: its own time if that is still ahead and free, otherwise the next free slot. */
export function suggest(post, posts, config, now = Date.now()) {
  const own = moment(post.date, post.time || '12:00', config.timezone); if (own > now + 6e4 && !busy(posts, own, post.id)) return { date: post.date, time: post.time || '12:00' };
  const free = slots(posts.filter(x => x.id !== post.id), config, now + 6e4, 21).find(s => !s.post); return free ? { date: free.date, time: free.time } : { date: nextDay(local(now, config.timezone).date), time: config.postTimes[0] };
}

/* ---------- the queue ---------- */
/** The queued posts in the order they go out. */
export const inLine = (posts, { order = [] }) => { const at = x => { const i = order.indexOf(x.id); return i < 0 ? 1e9 : i; }; return posts.filter(x => x.status === 'queued').sort((a, b) => at(a) - at(b) || (a.approved?.at || '').localeCompare(b.approved?.at || '')); };
/** The first turn after `now`. Turns stay on the same clock times, however late one was sent. */
export const nextTurn = ({ next, every }, now = Date.now()) => { const t = Date.parse(next), step = every * 36e5; return t > now ? t : t + (Math.floor((now - t) / step) + 1) * step; };
/** Queued posts with the time each should go out, and everything that has its own time, in one list. */
export function upcoming(posts, q, now = Date.now()) {
  const line = inLine(posts, q), due = !q.next ? NaN : Date.parse(q.next) > now - 18e5 ? Date.parse(q.next) : nextTurn(q, now);
  return [...line.map((post, i) => ({ post, place: i, at: q.paused || !q.next ? null : due + i * q.every * 36e5 })), ...posts.filter(x => x.status === 'approved' && x.publishAt).map(post => ({ post, at: Date.parse(post.publishAt) }))].sort((a, b) => (a.at ?? 9e15) - (b.at ?? 9e15) || (a.place ?? 0) - (b.place ?? 0));
}
export const clash = (posts, at, id) => busy(posts, at, id) || null;

const DATED = /\b(tonight|tomorrow(?: night)?|yesterday|last night|this (?:morning|afternoon|evening))\b/gi;
const WEEKDAY = /\bon (?:mon|tues|wednes|thurs|fri|satur|sun)day\b/gi;
/** Words like "tomorrow" that are only true on the day the post was written for. */
export function datedWords(post, sendDate) {
  const wrote = post.id.slice(0, 10); if (sendDate === wrote) return [];
  const later = (Date.parse(sendDate) - Date.parse(wrote)) / 864e5 >= 5; // by then "Monday" means another Monday
  const hits = (where, text) => [...new Set([...String(text || '').match(DATED) || [], ...later && String(text || '').match(WEEKDAY) || []].map(w => w.toLowerCase()))].map(word => ({ where, word }));
  return [...post.slides.flatMap((s, i) => hits(`Slide ${i + 1}`, copyFields(s).map(([, v]) => [v].flat(3).join(' ')).join(' '))), ...hits('The caption', post.caption)];
}
