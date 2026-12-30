// What happened on this day. NBA.com keeps one list for each month; the whole year is saved in SQLite and refreshed every month.
import { listIdeas, withLock } from './store.mjs';
import { getHistoryCustom, getKv, setKv } from './db.mjs';
import { warehouseOnThisDay, warehouseStatus } from './warehouse.mjs';
const MONTHS = ['jan', 'feb', 'mar', 'april', 'may', 'june', 'july', 'aug', 'sept', 'oct', 'nov', 'dec'];
export const historyLink = m => `https://www.nba.com/news/history-this-date-in-nba-${MONTHS[m - 1]}`;
const plain = h => h.replace(/<[^>]+>/g, ' ').replace(/&#(\d+);|&#x([\da-f]+);/gi, (_, d, x) => String.fromCodePoint(d ? +d : parseInt(x, 16))).replace(/&(amp|lt|gt|quot|apos|nbsp|rsquo|lsquo|rdquo|ldquo|mdash|ndash|hellip);/g, (_, n) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', mdash: '—', ndash: '–', hellip: '…' })[n]).replace(/\s+/g, ' ').trim();
/** Reads one month's page: a bold date, then what happened in the paragraphs under it. */
export function parseMonth(html, month) {
  const out = []; let now = null;
  for (const [, inner] of html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, '').matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)) {
    let text = plain(inner); const d = /^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.? (\d{1,2}), (\d{4})\b[\s:.–—-]*/.exec(text);
    if (d && (d[0].length >= text.length || /^\s*(<[^>]+>\s*)*<(strong|b)\b/i.test(inner))) { // a date on its own, or in bold
       now = 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(d[1]) / 3 + 1 === month && +d[2] <= 31 ? { day: `${String(month).padStart(2, '0')}-${d[2].padStart(2, '0')}`, year: +d[3], text: '' } : null; if (now) out.push(now); text = text.slice(d[0].length); }
    else if (/^\s*<(strong|b)\b[^>]*>[^<]*<\/\2?\w*>\s*$/i.test(inner)) { now = null; continue; } // another heading
    if (now && text && now.text.length < 600) now.text = `${now.text} ${text}`.trim();
  }
  return out.filter(x => x.text.length > 20);
}
export const refreshHistory = () => withLock('history', async () => {
  const old = getKv('history_nba', {}); if (Date.now() - Date.parse(old.fetchedAt || 0) < 30 * 864e5 && !old.failed?.length) return old;
  const days = {}, failed = [];
  await Promise.all(MONTHS.map(async (name, i) => {
    const m = String(i + 1).padStart(2, '0'); let list = [];
    try { const r = await fetch(historyLink(i + 1), { headers: { 'user-agent': 'Mozilla/5.0 (compatible; history-list/1.0)' }, signal: AbortSignal.timeout(20000) }); if (r.ok) list = parseMonth(await r.text(), i + 1); } catch { /* counted below */ }
    if (list.length < 20) { failed.push(name); for (const [d, e] of Object.entries(old.days || {})) if (d.startsWith(m)) days[d] = e; return; } // keep what we had
    for (const { day, year, text } of list) (days[day] ||= []).push({ year, text });
  }));
  if (!Object.keys(days).length) throw new Error('NBA.com');
  const out = { fetchedAt: new Date().toISOString(), failed, days: Object.fromEntries(Object.entries(days).sort()) }; setKv('history_nba', out); return out;
});
// The first sentence, without stopping at "St. Louis" or "J.J."
const lead = t => { const m = /^[\s\S]{40,}?[.!?](?=["”’)]*\s+[A-Z“"])(?<!\b(?:St|Mr|Dr|Jr|Sr|vs|No|Ft|[A-Z])\.)/.exec(t); const s = m ? m[0] : t; return s.length > 170 ? `${s.slice(0, 160).replace(/\s+\S*$/, '')}…` : s; };
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** Ideas for one day, like "12-22". `idea` is set once the owner saved or used it. */
export async function onThisDay(day, shared = {}) {
  const [m, d] = day.split('-').map(Number);
  const all = shared.history || getKv('history_nba', { days: {} });
  const own = getHistoryCustom(day, { events: [] });
  const ideas = new Map((shared.ideas || await listIdeas()).map(i => [i.title, i]));
  const st = shared.warehouse || await warehouseStatus().catch(() => ({ available: false }));
  const wh = st?.available ? await warehouseOnThisDay(day).catch(() => ({ events: [] })) : { events: [] };
  const norm = (y, t) => `${y}:${String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().slice(0, 40)}`;
  const seen = new Set(own.events.map(o => norm(o.year, o.title)));
  const merged = [...own.events];
  for (const e of all.days?.[day] || []) {
    if (own.events.some(o => +o.year === e.year)) continue;
    const t = lead(e.text);
    const k = norm(e.year, t);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push({ year: e.year, title: t, detail: e.text, source: historyLink(m) });
  }
  for (const e of wh?.events || []) {
    const k = norm(e.year, e.title);
    if (seen.has(k)) continue;
    seen.add(k);
    merged.push({ year: e.year, title: e.title, detail: e.detail, source: e.brefUrl || e.source || '', fromWarehouse: true });
  }
  const events = merged.sort((a, b) => a.year - b.year);
  return { day, name: `${NAMES[m - 1]} ${d}`, events: events.map(e => { const title = `${NAMES[m - 1]} ${d}, ${e.year}: ${e.title}`, i = ideas.get(title.replace(/\s+/g, ' ').trim()); return { ...e, idea: title, saved: i?.id, used: !!e.used || i?.status === 'used' }; }) };
}
