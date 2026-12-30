// The queue and "On this day".
import { $, $$, esc, href, clock, api, act, toast, dialog, formData, reload, draw, live } from './app.js';
import { exported, nearDay, moments, toReview, hostedProgress } from './plan.js';
import { makePost } from './writer.js';
import { inLine, local, nextDay, nextTurn, upcoming } from '/studio/when.mjs';
const hours = n => n === 1 ? 'every hour' : `every ${n} hours`;
const pic = x => { const f = x.export?.files?.[0]; return f ? `<img src="${exported(x, f.poster || f.file)}" alt="" loading="lazy">` : '<i></i>'; };

/** What goes out next. `limit` shortens it for Today. */
export function line(S, limit) {
  const q = S.queue, all = upcoming(S.posts, q), queued = inLine(S.posts, q), wait = toReview(S).length;
  const list = limit ? all.slice(0, limit) : all;
  const end = queued.length && !q.paused && q.next ? all.filter(x => x.place != null).at(-1)?.at : null;
  const hosted = S.hosting?.enabled;
  const rows = list.map(({ post: x, at, place }) => {
    const progress = hostedProgress(x);
    const busy = x.sending || x.attempt || ['sending', 'checking'].includes(x.hosted?.state);
    const controls = place == null ? '' : `<button data-to="up" data-id="${esc(x.id)}" aria-label="Move up: ${esc(x.title)}"${!busy && place ? '' : ' disabled'}>Up</button><button data-to="down" data-id="${esc(x.id)}" aria-label="Move down: ${esc(x.title)}"${!busy && place < queued.length - 1 ? '' : ' disabled'}>Down</button>`;
    const remove = `<button class="plain" data-out="${esc(x.id)}" aria-label="Take out: ${esc(x.title)}"${busy ? ' disabled' : ''}>Take out</button>`;
    const timing = progress || (x.sending ? 'Posting now' : x.attempt ? 'Checking with Instagram' : at ? moments(at, S) : 'When you start it');
    return `<li>${pic(x)}<span class="num">${timing}</span><span><a href="#studio/${esc(x.id)}"><b>${esc(x.title)}</b></a><br><span class="quiet small">${esc(x.format)} · ${x.hosted ? 'Hosted' : 'On this Mac'} · ${place == null ? 'Own time' : 'Queue'}${x.lastError ? `<br><span class="state bad">${esc(x.lastError)}</span>` : ''}</span></span>${limit ? '' : `<span class="row">${controls}${remove}</span>`}</li>`;
  }).join('');
  return `<div class="head"><h2 style="margin:0">${limit ? 'What goes out next' : 'In line'}</h2><div class="row">${limit ? '<a class="btn" href="#queue">Open the queue</a>' : '<button id="qcheck">Check tone & overlap (Jev)</button><button id="pace">Change the pace</button>'}<button${q.paused ? ' class="main"' : ''} id="pause">${q.paused ? 'Start the queue' : 'Pause the queue'}</button></div></div>
    <div id="qguard" aria-live="polite"></div>
    ${!limit && hosted && S.hosting.error ? `<div class="warn"><p>Couldn't refresh the hosted schedule. ${esc(S.hosting.error)}</p></div>` : ''}
    ${!limit && hosted && S.hosting.legacy ? '<div class="warn"><p>Finish or take out the posts scheduled on this Mac before approving new ones for hosted publishing. Keep Buckets HQ running and this Mac awake for those posts.</p></div>' : ''}
    ${!limit && hosted && !S.hosting.error && !S.hosting.legacy ? '<p class="quiet">This Mac can sleep once the hosted scheduler confirms your posts.</p>' : ''}
    <p${q.paused ? ' class="state bad"' : ' class="quiet"'} role="status">${q.paused ? 'The queue is paused. Posts with their own time still go out.' : `The next post in line goes out ${hours(q.every)}. ${q.next ? `Next turn ${moments(Math.max(nextTurn(q, Date.now() - 18e5), 0), S)}.` : ''}`}</p>
    ${rows ? `<ol class="list line">${rows}</ol>` : ''}
    <p>${!queued.length ? '<b>The queue is empty.</b> Nothing goes out at the next turn until you add a post.' : end ? `The queue runs out after ${moments(end, S)}.` : ''} ${wait ? `${wait} draft${wait === 1 ? ' is' : 's are'} waiting. <a href="#studio/${esc(toReview(S)[0].id)}">Look at the first one</a>` : 'No drafts are waiting.'}</p>`;
}
export function wireLine(el) {
  const shown = live();
  const again = async () => { await reload(); await draw({ keep: true }); }, on = (s, fn) => { const b = $(s, el); if (b) b.onclick = () => fn(b); };
  on('#pause', b => act(b, async () => { const q = await api('queue/pause', { paused: !shown.queue.paused }); await again(); toast(q.paused ? 'Queue paused. Posts with their own time still go out.' : `Queue started. Next turn ${moments(Date.parse(q.next), live())}.`); }));
  on('#pace', pace);
  on('#qcheck', b => act(b, async () => {
    const r = await api('queue/check', {});
    const out = $('#qguard', el);
    if (!out) return;
    if (!r.jevChecked || r.error) {
      out.innerHTML = `<section class="refinement" style="margin-bottom:14px"><div class="row small"><b>Jev Queue Guard</b> <span class="badge badge-warn">Not run</span></div><p class="small">${esc(r.error || 'Jev is unavailable — queue was not checked.')}</p></section>`;
      return;
    }
    const issues = (r.items || []).filter(x => x.status !== 'clear');
    const ov = r.overlaps || [];
    const summary = !r.checked
      ? 'No upcoming posts in the queue to check.'
      : !r.signalsChecked
        ? 'No recent news or injury signals saved yet — tone and freshness could not be checked.'
        : issues.length ? '' : 'No tone clashes or stale premises found.';
    out.innerHTML = `<section class="refinement" style="margin-bottom:14px">
      <div class="row small"><b>Jev Queue Guard</b><span class="quiet">Checked ${r.checked} posts against ${r.signalsChecked || 0} recent signals</span></div>
      ${issues.length ? `<ul class="list">${issues.map(x => `<li><span><b>${esc(x.title)}</b> <span class="badge ${x.status === 'hold' ? 'badge-bad' : 'badge-warn'}">${esc(x.status)}</span><br><span class="small">${esc(x.note)}</span></span></li>`).join('')}</ul>` : `<p class="small">${esc(summary)}</p>`}
      ${ov.length ? `<p class="small"><b>Back-to-back overlaps:</b></p><ul class="list">${ov.map(o => `<li><span>${esc(o.suggestion)} (${Math.round(o.score * 100)}%)</span>${o.bQueued ? `<button type="button" data-to="down" data-id="${esc(o.bId)}">Move down</button>` : ''}</li>`).join('')}</ul>` : ''}
    </section>`;
    $$('[data-to]', out).forEach(mb => mb.onclick = () => act(mb, async () => { await api('queue/move', { id: mb.dataset.id, key: shown.posts.find(p => p.id === mb.dataset.id)?.hosted?.key, to: 'down' }); await again(); toast('Moved down in queue'); }));
  })); $$('[data-to]', el).forEach(b => b.onclick = () => act(b, async () => { const { id, to } = b.dataset; await api('queue/move', { id, to, key: shown.posts.find(p => p.id === id)?.hosted?.key }); await again(); const same = $(`[data-id="${CSS.escape(id)}"][data-to="${to}"]:not(:disabled)`) || $(`[data-id="${CSS.escape(id)}"]:not(:disabled)`); same?.focus(); }));
  $$('[data-out]', el).forEach(b => b.onclick = () => act(b, async () => { const x = shown.posts.find(p => p.id === b.dataset.out); await (x.hosted || x.status === 'queued' ? api('queue/remove', { id: x.id, key: x.hosted?.key }) : api('post', { id: x.id, status: 'draft' })); await again(); }, 'Taken out. It is a draft again.'));
}
function pace() {
  const S = live(), q = S.queue, tz = S.config.timezone, t = local(q.next ? nextTurn(q) : Math.ceil(Date.now() / 36e5) * 36e5, tz);
  dialog('Change the pace', `<form id="pf"><label>Hours between posts<select name="every">${[1, 2, 3, 4, 6, 8, 12, 24].map(n => `<option value="${n}"${n === q.every ? ' selected' : ''}>${n}</option>`).join('')}</select></label><div class="row"><label>Next one on<input type="date" name="date" value="${t.date}" min="${S.today}" required></label><label>At<input type="time" name="time" value="${t.time}" required></label></div><p class="quiet" style="margin-top:14px" id="per" role="status"></p><button class="main">Save</button></form>`, d => {
    const f = $('#pf', d), show = () => { const n = 24 / +f.every.value; $('#per', d).textContent = `That uses ${n === 1 ? '1 post' : `${n} posts`} a day, day and night.`; }; f.oninput = show; show();
    f.onsubmit = async e => { e.preventDefault(); if (await act($('button', f), () => api('queue/pace', formData(f)), 'Saved')) { d.close(); await reload(); await draw({ keep: true }); } };
  });
}
export const queueView = S => ({ html: `<h1>Queue</h1>${line(S)}`, wire: wireLine });

/* ---------- On this day ---------- */
const row = e => `<li><span><b>${esc(e.year)}</b> ${esc(e.title)}${e.detail && e.detail !== e.title ? `<details><summary>More</summary><p>${esc(e.detail)}</p>${e.source ? `<p><a href="${href(e.source)}" target="_blank" rel="noopener">Source</a></p>` : ''}</details>` : ''}</span><span class="row">${e.used ? '<span class="quiet">Used</span>' : `${e.saved ? '<span class="quiet">Saved</span>' : `<button class="plain" data-keep="${esc(e.idea)}" aria-label="Save as idea: ${esc(e.year)}">Save as idea</button>`}<button data-post="${esc(e.idea)}" aria-label="Make a post: ${esc(e.year)}">Make a post</button>`}</span></li>`;
export const past = (H, limit) => H.events?.length ? `<ul class="list past">${(limit ? H.events.filter(e => !e.used).slice(-limit) : H.events).map(row).join('')}</ul>` : '<p class="quiet">Nothing listed for this day.</p>';
export function wirePast(el, H, date) {
  const idea = async title => { const e = H.events.find(x => x.idea === title); return live().ideas.find(i => i.id === e.saved) || api('ideas', { title, body: `${e.detail || ''}\n${e.source || ''}`.trim(), pillar: 'history' }); };
  $$('[data-keep]', el).forEach(b => b.onclick = () => act(b, async () => { await idea(b.dataset.keep); await reload(); await draw({ keep: true }); }, 'Saved to Ideas'));
  $$('[data-post]', el).forEach(b => b.onclick = () => act(b, async () => { const i = await idea(b.dataset.post); H.events.find(x => x.idea === b.dataset.post).saved = i.id; await reload(); makePost(i, date); }));
}
export async function historyView(S, [date]) {
  const on = /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? date : S.today, H = on === S.today ? S.history : await api(`history?day=${on.slice(5)}`), left = H.events.filter(e => !e.used).length;
  return { html: `<div class="head"><h1>On this day: ${esc(H.name)}</h1><div class="row"><a class="btn" href="#history/${nextDay(on, -1)}">Day before</a>${on === S.today ? '' : '<a class="btn" href="#history">Today</a>'}<a class="btn" href="#history/${nextDay(on)}">Day after</a></div></div><div id="maker" hidden></div>
    <p class="quiet">${left ? `${left} idea${left === 1 ? '' : 's'} from NBA history. Nothing here is posted unless you make a post from it.` : ''}</p>${past(H)}<p class="quiet small">From NBA.com's list. Making a post checks the facts again.</p>`, wire: el => wirePast(el, H, on < S.today ? undefined : on) };
}
