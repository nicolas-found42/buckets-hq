// Planning: what goes out when, approving, moving to another day, and the notices at the top of Today.
import { $, $$, esc, day, shortDay, clock, api, act, toast, dialog, formData, reload, draw, live } from './app.js';
import { suggest, local, datedWords, inLine, nextTurn, upcoming } from '/studio/when.mjs';

/** The folder of a post comes from its ID, so it stays the same when the post moves to another day. */
export const exported = (x, name) => `/posts/${x.id.slice(0, 10)}/${encodeURIComponent(x.id.slice(11))}/${x.archiveVersion ? 'versions/' + encodeURIComponent(x.archiveVersion) : 'export'}/${encodeURIComponent(name)}?${Date.parse(x.export.at)}`;
export const nearDay = (d, S) => { const gap = Math.round((Date.parse(d) - Date.parse(S.today)) / 864e5); return gap === 0 ? 'Today' : gap === 1 ? 'Tomorrow' : gap === -1 ? 'Yesterday' : shortDay(d); };
/** "today at 8:00 PM", in the page's time zone. */
export const moments = (at, S) => { const t = local(at, S.config.timezone); return `${nearDay(t.date, S).replace(/^(Today|Tomorrow|Yesterday)$/, m => m.toLowerCase())} at ${clock(t.time)}`; };
const goes = (x, S) => { const at = upcoming(S.posts, S.queue).find(u => u.post.id === x.id)?.at; return at ? moments(at, S) : ''; };
export function hostedProgress(x) {
  if (x.hosted?.state === 'pending') return 'Awaiting hosted confirmation';
  if (x.hosted?.state === 'sending') return 'Posting from the hosted queue';
  if (x.hosted?.state === 'checking') return 'Checking with Instagram';
  return '';
}
export function status(x) {
  if (x.status === 'posted') return '<span class="state ok">Posted</span>';
  const progress = hostedProgress(x);
  if (progress) return `<span class="state ${x.hosted.state === 'sending' ? 'ok' : 'bad'}">${progress}</span>`;
  if (x.sending) return '<span class="state ok">Posting now</span>';
  if (x.attempt) return '<span class="state bad">Checking with Instagram</span>';
  if (['approved', 'queued'].includes(x.status)) {
    const time = goes(x, live());
    const label = x.hosted ? 'Hosted' : x.status === 'approved' ? 'Scheduled on this Mac' : 'In the queue on this Mac';
    return `<span class="state ok">${label}${time ? `, goes out ${time}` : x.status === 'queued' ? ', paused' : ''}</span>`;
  }
  if (x.shelf === 'later') return 'Saved for later';
  if (x.shelf === 'trash') return 'In Trash';
  if (x.status === 'skipped') return 'Skipped';
  if (x.missed) return '<span class="state bad">Didn\'t go out</span>';
  if (x.production && x.readiness) return x.readiness.ready ? 'Ready for owner review' : '<span class="state bad">Needs attention</span>';
  return x.check.problems.length ? '<span class="state bad">Needs a fix</span>' : 'Draft';
}

/** Drafts still to decide, in the order they are planned. */
export const toReview = S => S.posts.filter(x => x.status === 'draft' && !x.hosted).sort((a, b) => a.date.localeCompare(b.date) || (a.time || '').localeCompare(b.time || ''));
export const slideStrip = x => `<div class="outgoing" tabindex="0" role="group" aria-label="The slides, in order">${(x.export?.files || []).map((f, i) => f.poster ? `<video controls muted playsinline preload="none" style="max-height:240px;max-width:100%" poster="${exported(x,f.poster)}" src="${exported(x,f.file)}"></video>` : `<img src="${exported(x, f.file)}" alt="Slide ${i + 1}">`).join('')}</div>`;
export const datedNote = (x, date) => { const hits = datedWords(x, date); return hits.length ? `<div class="warn">${hits.map(h => `<p>${esc(h.where)} says "${esc(h.word)}". It was written for ${day(x.id.slice(0, 10))}.</p>`).join('')}</div>` : ''; };

/** Shows exactly what goes out and asks when. `next` runs after it is planned. */
export function approve(id, next) {
  const S = live(), x = S.posts.find(q => q.id === id), q = S.queue, tz = S.config.timezone;
  if (x.hosted) return toast('Take this post out of the hosted schedule before changing it.', true);
  const hosted = S.hosting?.enabled;
  const others = S.posts.filter(p => p.id !== id), ahead = inLine(others, q).length;
  const bad = [...x.check.problems];
  if (hosted && S.hosting.legacy) bad.push('Finish or take out the posts scheduled on this Mac before approving a new one.');
  const own = x.status === 'approved' ? { date: x.date, time: x.time } : suggest(x, S.posts, S.config);
  const turn = q.paused || !q.next ? null : nextTurn(q, Date.now()), place = n => turn ? `about ${moments(turn + n * q.every * 36e5, S)}` : 'once you start the queue', pick = x.status === 'approved' ? 'own' : 'last';
  const choice = (v, name, note) => `<label><input type="radio" name="how" value="${v}"${v === pick ? ' checked' : ''}><b>${name}</b> <span class="quiet">${note}</span></label>`;
  dialog(['approved', 'queued'].includes(x.status) ? 'Change when it goes out' : 'When should it go out?', `<p><b>${esc(x.title)}</b></p>${slideStrip(x)}<p class="pre">${esc(x.fullCaption)}</p>${x.check.notes.map(n => `<p class="quiet">${esc(n)}</p>`).join('')}${bad.length ? `<div class="warn">${bad.map(p => `<p>${esc(p)}</p>`).join('')}</div>` : ''}
    <form id="when"><fieldset class="how" aria-label="When it goes out">${choice('last', 'End of the queue', `${ahead ? `after ${ahead} other${ahead === 1 ? '' : 's'}, ` : ''}${place(ahead)}`)}${ahead ? choice('first', 'Front of the queue', place(0)) : ''}${choice('own', 'A time I pick', '')}</fieldset>
    <div class="row" id="own" style="align-items:end;margin-bottom:14px"><label>Day<input type="date" name="date" value="${own.date}" min="${S.today}" required></label><label>Time<input type="time" name="time" value="${own.time}" required></label></div>
    <div id="dated" role="status"></div><p class="quiet">It posts to <b>@${esc(S.config.handle)}</b> by itself. ${hosted
      ? 'Keep Buckets HQ open until the hosted scheduler confirms the post. After that, this Mac can sleep. Take the post out before making changes.'
      : 'Keep this Mac awake and Buckets HQ running. You can close the window. If you edit the post before it goes out, approve it again.'}</p>
    <p id="why" role="alert" class="state bad"></p><p id="approval-progress" role="status" class="quiet" hidden></p><button class="main"${bad.length ? ' disabled' : ''}>Approve</button></form>`, d => {
    const f = $('#when', d), how = () => f.elements.how.value, at = () => ({ date: f.elements.date.value, time: f.elements.time.value });
    const show = () => { $('#own', d).hidden = how() !== 'own'; $$('#own input', d).forEach(i => { i.disabled = how() !== 'own'; }); const on = how() === 'own' ? at().date : local(turn ? turn + (how() === 'last' ? ahead : 0) * q.every * 36e5 : Date.now(), tz).date; $('#dated', d).innerHTML = datedNote(x, on); };
    f.oninput = show; show();
    f.onsubmit = async e => {
      e.preventDefault();
      const b = $('button.main', f), line = how() === 'last' || how() === 'first';
      if (b.disabled) return;
      const problem = $('#why', d), progress = $('#approval-progress', d);
      b.disabled = true;
      problem.textContent = '';
      progress.hidden = false;
      progress.textContent = hosted ? 'Sending the approved slides and caption to the hosted scheduler…' : 'Saving the approval…';
      try {
        await (line ? api('queue/add', { id, version: x.version, first: how() === 'first' }) : api('approve', { id, version: x.version, ...at() }));
      } catch (err) {
        progress.hidden = true;
        problem.textContent = err.message;
        const refreshed = await reload().catch(() => null);
        const current = refreshed?.posts.find(q => q.id === id);
        b.disabled = !!current && (!!current.hosted || current.status === 'posted' || current.version !== x.version);
        if (b.disabled) {
          if (f.isConnected) d.addEventListener('close', () => draw({ keep: true }), { once: true });
          else if (!d.open && x.id === location.hash.split('/')[1]) await draw({ keep: true });
        }
        return;
      }
      const refreshed = await reload().catch(() => null);
      const n = refreshed?.posts.find(q => q.id === id);
      const open = f.isConnected;
      if (open) d.close();
      if (n?.status === 'posted') toast('Posted to Instagram.');
      else if (!n) toast('Approval saved. Reload the queue to check its status.', true);
      else if (hosted && !n.hosted && !['approved', 'queued'].includes(n.status)) toast(n.missed?.why || 'Check the post in Studio.', true);
      else if (n.hosted?.state === 'pending') toast('Keep Buckets HQ open while it waits for hosted confirmation.');
      else if (n.hosted) toast('Hosted scheduler confirmed. This Mac can sleep.');
      else {
        const t = goes(n, refreshed);
        toast(n.status === 'queued' ? `In the queue${t ? `, goes out ${t}` : ''}` : `Goes out ${t}`);
      }
      if (open && n?.hosted?.state !== 'pending' && ['approved', 'queued', 'posted'].includes(n?.status)) await next?.();
      else if (!d.open && x.id === location.hash.split('/')[1] && refreshed) await draw({ keep: true });
    };
  });
}
export function move(id) {
  const S = live(), x = S.posts.find(q => q.id === id);
  dialog('Move to another day', `<p><b>${esc(x.title)}</b></p><form id="mv"><div class="row"><label>Day<input type="date" name="date" value="${x.date < S.today ? S.today : x.date}" required autofocus></label><label>Time<input type="time" name="time" value="${esc(x.time || '12:00')}" required></label></div><div id="dated" role="status"></div><p class="quiet">This only plans it. It goes out after you approve it.</p><button class="main">Move</button></form>`, d => {
    const f = $('#mv', d), show = () => { $('#dated', d).innerHTML = datedNote(x, f.date.value); }; f.oninput = show; show();
    f.onsubmit = async e => { e.preventDefault(); if (await act($('button.main', f), () => api('move', { id, ...formData(f) }), 'Moved')) { d.close(); await reload(); await draw({ keep: true }); } };
  });
}

/* ---------- Today ---------- */
const KEY = { FIRECRAWL_API_KEY: 'Firecrawl', TINYFISH_API_KEY: 'TinyFish', KEENABLE_API_KEY: 'Keenable' };
export const missingKeys = S => S.missingKeys.length ? `${S.missingKeys.map(k => KEY[k]).join(' and ')} ${S.missingKeys.length > 1 ? 'have' : 'has'} no key here, so searches find less. The key belongs in your zsh startup file as ${S.missingKeys.join(' and ')}.` : '';
/** Things that need the owner. Nothing here when all is well. */
export function notices(S) {
  const open = x => `<a href="#studio/${esc(x.id)}">${esc(x.title)}</a>`, out = [];
  if (S.outdated) out.push('The HQ was updated. Click its icon in the Dock to use the new version.');
  for (const d of S.damaged) out.push(`<b>${esc(d.file)}</b>: ${esc(d.why)} Everything else still works. An older copy is on GitHub.`);
  if (S.hosting?.enabled && S.hosting.error) out.push(`Couldn't refresh the hosted schedule. ${esc(S.hosting.error)}`);
  if (S.hosting?.legacy) out.push('Posts scheduled on this Mac still need Buckets HQ running and the Mac awake.');
  for (const x of S.posts) {
    if (x.status === 'posted') continue;
    if (x.hosted?.state === 'pending') out.push(`${open(x)} is waiting for hosted confirmation. Keep Buckets HQ open.`);
    else if (x.hosted?.state === 'checking') out.push(`The hosted scheduler is checking whether ${open(x)} went out.`);
    else if (x.attempt && !x.sending) out.push(`${open(x)}: Instagram didn't confirm it. ${x.attempt.live ? 'It did go up. Its link should show up here soon.' : 'The dashboard is checking and won\'t send it twice.'}`);
    else if (x.missed && x.status === 'draft') out.push(`${open(x)} didn't go out. ${esc(x.missed.why)}`);
  }
  if (S.connected && S.watch.error) out.push(`Instagram didn't answer: ${esc(S.watch.error)}${S.posts.some(x => !x.hosted && ['approved', 'queued'].includes(x.status)) ? ' HQ will retry its connection.' : ''}`);
  if (!S.connected) out.push('Instagram isn\'t connected, so nothing can be posted from here. Follow "Connect Instagram" in README.md.');
  if (S.missingKeys.length) out.push(esc(missingKeys(S)));
  return out.length ? `<div class="warn">${out.map(t => `<p>${t}</p>`).join('')}</div>` : '';
}
const at = t => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
/** What this morning's run did. */
export function dailyLine(S) {
  const r = S.daily, mine = S.posts.filter(x => x.id.startsWith(S.today)), now = local(Date.now(), S.config.timezone).time, start = S.config.dailyAt || '08:00';
  if (r?.finishedAt) { const n = r.made?.length || 0, more = [...(r.coverage || []).map(s => s.key.replaceAll('_', ' ') + ' · ' + s.drafted + '/' + s.target + ' drafted · ' + s.ready + ' ready'), r.short ? `${r.short} short of today's plan.` : '', ...(r.missing || []), ...(r.problems || [])].filter(Boolean); return `<p>The daily job made ${n} draft${n === 1 ? '' : 's'}, done at ${at(r.finishedAt)}.</p>${more.length ? `<ul class="note" style="padding-left:20px">${more.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}`; }
  if (r?.startedAt) return Date.now() - Date.parse(r.startedAt) < 2 * 36e5 ? `<p role="status">The daily job is making today's drafts. It started at ${at(r.startedAt)}.</p>` : `<div class="warn"><p>The daily job started at ${at(r.startedAt)} and didn't finish. Its drafts may be incomplete.</p></div>`;
  if (mine.length) return '';
  return now < `${start.slice(0, 3)}15` ? `<p class="quiet">The daily job makes today's drafts at ${clock(start)}.</p>` : '<div class="warn"><p>The daily job hasn\'t run today. It runs in T3 Code, so T3 Code has to be open. You can also make a post yourself.</p></div>';
}
export function backupLine(S) {
  const b = S.backup; if (!b || b.unknown) return '<p class="quiet small">Couldn\'t check the GitHub backup.</p>';
  const late = Date.now() - Date.parse(b.saved) > 36 * 36e5 && (b.changed || b.ahead), said = `Last saved to GitHub ${nearDay(local(Date.parse(b.saved), S.config.timezone).date, S).toLowerCase().replace(/^([a-z]{3}) /, m => m[0].toUpperCase() + m.slice(1))} at ${at(b.saved)}.${b.changed ? ` ${b.changed} file${b.changed === 1 ? '' : 's'} changed since.` : ''}`;
  return b.ahead ? `<div class="warn"><p>${b.ahead} save${b.ahead === 1 ? ' hasn\'t' : 's haven\'t'} reached GitHub yet. ${said} The daily job tries again tomorrow.</p></div>` : late ? `<div class="warn"><p>${said}</p></div>` : `<p class="quiet small">${said}</p>`;
}
