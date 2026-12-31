// Dashboard shell: state, routing and small helpers. Each view returns HTML and may wire up its own events.
import { sound } from './sounds.js';
import { views } from './views.js';
import { studio, follow } from './studio.js';
import { followWriter, generationView, generationCount } from './writer.js';
import { queueView, historyView } from './queue.js';
import { vaultView } from './vault.js';
import { ask, caption, drawPages, drawStatus, logOn, raise } from './shell.js';
export const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const href = u => /^https?:\/\//i.test(u || '') ? esc(u) : '#';
export const fmt = n => n == null || Number.isNaN(n) ? '–' : Math.abs(n) >= 1e6 ? `${(n / 1e6).toFixed(1).replace('.0', '')}M` : Math.abs(n) >= 1e4 ? `${Math.round(n / 1e3)}K` : Math.round(n).toLocaleString('en-US');
export const day = d => new Date(`${d.slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
export const shortDay = d => new Date(d.length > 10 ? d : `${d}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
export const clock = t => { const [h, m] = String(t || '12:00').split(':'); return `${+h % 12 || 12}:${m} ${+h < 12 ? 'AM' : 'PM'}`; };
export const file = rel => '/' + rel.split('/').map(encodeURIComponent).join('/');
export async function api(path, body, method) {
  const r = await fetch(`/api/${path}`, body === undefined ? {} : { method: method || 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).catch(() => { throw Object.assign(new Error('The HQ did not answer. Is Buckets HQ still running?'), { down: true }); });
  const d = await r.json().catch(() => ({ error: 'The HQ gave an answer that can\'t be read. Quit Buckets HQ and open it again.' })); if (!r.ok) throw new Error(d.error || 'That did not work.'); return d;
}
let timer; export function toast(msg, bad, cue = bad ? 'error' : 'balloon') { if (document.documentElement.classList.contains('on')) sound(cue); const t = $('#toast'); t.className = bad ? 'bad' : ''; t.textContent = msg; clearTimeout(timer); timer = setTimeout(() => { t.textContent = ''; }, bad ? 8000 : 3500); }
let inflight = 0;
export const isWorking = () => inflight > 0;
export async function trackBusy(fn) { inflight++; try { return await fn(); } finally { inflight = Math.max(0, inflight - 1); } }
// Runs an action from a button: shows it is working, reports failure, never leaves the button stuck.
export async function act(btn, fn, done) { const was = btn?.textContent; if (btn) { btn.disabled = true; btn.textContent = 'Working'; } return trackBusy(async () => { try { const r = await fn(); if (done) toast(done); return r; } catch (e) { toast(e.message, true); } finally { if (btn?.isConnected) { btn.disabled = false; btn.textContent = was; } } }); }
export function dialog(title, html, wire) {
  const d = $('#dlg'); d.innerHTML = `<form method="dialog"><button class="plain x">Close</button></form><h1 id="dlg-title">${esc(title)}</h1>${html}`; wire?.(d); if (!d.open) { sound('default'); d.showModal(); } d.scrollTop = 0; return d;
}
$('#dlg').addEventListener('close', () => { $('#dlg').innerHTML = ''; });
if (!('closedBy' in HTMLDialogElement.prototype)) { const d = $('#dlg'), out = e => { const r = d.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; }; let down = false; d.addEventListener('pointerdown', e => { down = out(e); }); d.addEventListener('pointerup', e => { if (down && out(e)) d.close(); }); }
export const formData = f => Object.fromEntries(new FormData(f));

export let S = null; export const live = () => S; export const reload = async () => { S = await api('state'); drawNav(); return S; };
const NAV = [['today', 'Today'], ['queue', 'Queue', s => s.posts.filter(x => x.status === 'queued').length], ['studio', 'Studio', s => s.posts.filter(x => x.status === 'draft').length], ['generation', 'Generation', generationCount], ['history', 'On this day'], ['wire', 'News wire'], ['trends', 'Trends'], ['vault', 'Stats vault'], ['pages', 'Reference pages'], ['creative', 'Creative Library'], ['photos', 'Photos', s => s.assets.filter(a => a.kind === 'photo').length], ['clips', 'Clips', s => s.assets.filter(a => a.kind === 'video').length], ['ideas', 'Ideas', s => s.ideas.length], ['analytics', 'Analytics'], ['notes', 'Notes and decisions']];
const here = () => location.hash.slice(1).replace(/^assets$/, 'photos').split('/').map(decodeURIComponent);
function drawNav() { const [v] = here(); drawPages(NAV.map(([k, l, n]) => [k, l, n?.(S)]), v || 'today'); drawStatus(S); }
// A way to find the focused thing again after the page is redrawn.
const mark = () => { const a = document.activeElement; if (!$('#main').contains(a)) return ''; const h = a.getAttribute('href'); return a.id && a.id !== 'main' ? `#${CSS.escape(a.id)}` : h ? `a[href="${CSS.escape(h)}"]` : ''; };
export async function draw({ keep } = {}) {
  const [v = 'today', ...rest] = here(), main = $('#main'), y = main.scrollTop, on = keep && mark(), view = v === 'studio' ? studio : v === 'queue' ? queueView : v === 'generation' ? generationView : v === 'history' ? historyView : v === 'vault' ? vaultView : views[v || 'today'] || views.today; drawNav();
  try { const { html, wire } = await view(S, rest); main.innerHTML = html; wire?.(main); } catch (e) { main.innerHTML = `<h1>That page did not open</h1><p>${esc(e.message)}</p>`; console.error(e); }
  const title = $('h1', main)?.textContent || 'Today'; document.title = `${title} | Buckets HQ`; caption(title); main.scrollTop = keep ? y : 0; if (on) $(on, main)?.focus({ preventScroll: true });
}
export let leaving = () => true; export const guard = fn => { leaving = fn || (() => true); };
let last = location.hash;
// Studio changes the selected slide in place, without a hashchange event.
export function replaceRoute(hash) { history.replaceState(null, '', hash); last = location.hash; }
addEventListener('hashchange', async () => {
  if (location.hash === last) return;
  if (!leaving(true)) {
    const to = location.hash;
    replaceRoute(last || '#today');
    drawNav();
    if ($('#ask').open || !await ask('You have changes that are not saved. Leave anyway?', { careful: true })) return;
    replaceRoute(to || '#today');
  }
  guard(); raise(); last = location.hash; draw(); $('#main').focus({ preventScroll: true });
});
$('.skip').onclick = e => { e.preventDefault(); $('#main').focus(); }; // not a link to another page
addEventListener('beforeunload', e => { if (!leaving(true)) e.preventDefault(); });
// Keeps up with Instagram, the daily job and other windows while the page is open. Never redraws over unsaved edits or an open box.
const looks = () => JSON.stringify([
  S.posts.map(x => [x.id, x.status, x.shelf, x.version, x.publishAt, x.date, x.time, x.attempt, x.missed, x.sending, x.hosted?.state, x.lastError]),
  S.daily, S.queue, S.hosting?.enabled, S.hosting?.error, S.hosting?.legacy, S.outdated, S.damaged, S.backup?.ahead,
]);
const typing = () => /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
let checking = false; async function keepUp(ask) {
  if (document.hidden || !S || checking) return; checking = true;
  try {
    const was = new Map(S.posts.map(x => [x.id, x.status])), before = looks(), [v = 'today', id] = here(), mine = JSON.stringify(S.posts.find(x => x.id === id)); if (ask && S.connected) await api('look', {}); await reload();
    const now = S.posts.filter(x => x.status === 'posted' && was.has(x.id) && was.get(x.id) !== 'posted'); if (looks() === before) return;
    const shows = v === '' || v === 'today' || v === 'queue' || v === 'studio' && (!id || id === 'later' || id === 'trash' || JSON.stringify(S.posts.find(x => x.id === id)) !== mine); if (shows && !isWorking() && leaving(true) && !typing() && !$('#dlg').open && !$('#ask').open) await draw({ keep: true }); const sent = now.filter(x => ['schedule', 'queue'].includes(x.foundBy)), found = now.filter(x => !['dashboard', 'schedule', 'queue'].includes(x.foundBy)); if (sent.length) toast(`Posted: ${sent.map(x => x.title).join(', ')}`); else if (found.length) toast(`Found on Instagram: ${found.map(x => x.title).join(', ')}`);
  } catch { /* the next check tries again */ } finally { checking = false; }
}
globalThis.hqSafe = () => !isWorking() && leaving(true) && !typing() && !$('#dlg').open && !$('#ask').open; // the Mac app asks before it reloads the page
setInterval(() => keepUp(), 30000); document.addEventListener('visibilitychange', () => keepUp(true));
const drawn = reload().then(() => draw());
Promise.all([drawn, logOn(drawn)]).then(() => { api('publish').then(p => { if (p.step) follow(); }).catch(() => { }); followWriter(); }).catch(e => { sound('critical-stop'); $('#main').innerHTML = e.down ? '<h1>The HQ is not running</h1><p>Open Buckets HQ from Applications, then reload this page.</p>' : `<h1>The HQ is running, but something it needs is broken</h1><p>${esc(e.message)}</p><p>Your posts and ideas are still in the folder, and an older copy is on GitHub. Ask Claude to fix this.</p>`; });
