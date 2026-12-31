import { progressPage, showProgress, tick } from './progress.js';
import { spending, generationExtras } from './creation.js';
// The server owns the generation queue. Closing a view only stops displaying it.
import { $, $$, esc, api, act, toast, dialog, formData, reload, draw, leaving, live, day, isWorking } from './app.js';
import { rememberWriter, retryModelFor, savedModel, savedWriter, wireWriterModel, writerName } from './writers.js';
import { nextDay, slots } from '/studio/when.mjs';
let job = { waiting: [], recent: [] }, checking = Promise.resolve();
export const generationCount = () => job.waiting.length + Number(!!job.running);
const draftLink = id => `<a href="#studio/${esc(id)}">Open the draft</a>`;
const title = j => `${j.fix ? 'Fixing wording · ' : j.from ? 'New version · ' : ''}${esc(j.idea.title)}`;
const about = (j, draft) => j.from === draft || !!j.fix && j.post === draft;
const queueLink = () => `<a href="#generation">Generation queue${job.paused ? ' paused' : ''}${job.waiting.length ? ' · ' + job.waiting.length + ' waiting' : ''}</a>`;

const progressLink = (j, label) => `<a class="progress-link" href="#generation/${esc(j.key)}">${label}</a>`;
function activeCard(queue = false) {
  return `<p><b>${esc(writerName(job.writer))} is ${job.fix ? 'fixing a draft' : 'making a draft'}</b> · <span role="status">${esc(job.step)}</span></p>
    <p>${title(job)}</p><div class="row">${progressLink(job, 'View progress →')}${queue ? queueLink() : ''}
    <button data-stop="${job.key}">Stop</button></div>`;
}

function strip(draft) {
  if (draft && !about(job, draft)) {
    const index = job.waiting.findIndex(j => about(j, draft));
    if (index >= 0) return `<p>${job.waiting[index].fix ? 'Wording fix' : 'Regeneration'} queued · ${index + 1} in line</p>${queueLink()}`;
    return '';
  }
  if (job.running) return activeCard(true);
  if (job.paused && !draft) return queueLink();
  if (!job.endedAt || Date.now() - Date.parse(job.endedAt) > 12 * 36e5) return '';
  return `<p><b>${job.ready ? 'Ready for review' : job.post ? 'Draft saved · Needs attention' : 'No draft'} · ${title(job)}</b></p>${job.note || job.error ? `<p>${esc(job.note || job.error)}</p>` : ''}<div class="row">${job.post ? draftLink(job.post) : ''} ${queueLink()}</div>`;
}

function queueBody() {
  const info = j => `<b>${title(j)}</b><br><span class="quiet small">${esc(writerName(j.writer))} · ${day(j.date)}${j.model ? ' · ' + esc(j.resolvedModel || j.model) : ''}${j.usage ? '<br>' + esc(spending(j.usage)) : ''}</span>`;
  const waiting = job.waiting.map((j, i) => `<li><div>${i + 1}. ${info(j)}</div><div class="row">${i ? `<button data-next="${j.key}">Make next</button>` : ''}${(job.available || []).filter(k => k !== j.writer).map(k => `<button data-switch="${j.key}" data-writer="${esc(k)}">Use ${esc(writerName(k))}</button>`).join('')}<button data-stop="${j.key}">Cancel</button></div></li>`);
  const recent = job.recent.map(j => `<li><div>${info(j)}${j.error || j.note ? `<br>${esc(j.error || j.note)}` : ''}</div><div class="row">${j.hasProgress ? progressLink(j, 'View activity') : ''}${j.post ? draftLink(j.post) : `<button data-retry="${j.key}">Try again</button>`}</div></li>`);
  return `<div class="head"><h1>Generation queue</h1><button id="pause-writing">${job.paused ? 'Resume generation' : 'Pause generation'}</button></div>
    <p class="quiet">${job.paused ? 'Paused. The current draft can finish. Waiting requests will start when you resume.' : 'Drafts are made one at a time. You can keep adding ideas.'} Nothing here publishes to Instagram.</p>
    ${job.running ? `<div class="maker">${activeCard()}</div>` : ''}
    <h2>Waiting · ${waiting.length}</h2>${waiting.length ? `<ol class="list">${waiting.join('')}</ol>` : '<p>No drafts waiting. <a href="#ideas">Choose an idea</a></p>'}
    ${recent.length ? `<h2>Recent requests</h2><ul class="list">${recent.join('')}</ul>` : ''}`;
}

function show() {
  const count = $('#nav a[href="#generation"] span');
  if (count) count.textContent = generationCount() || '';
  const detail = $('#progress');
  if (detail && job.selectionKey === detail.dataset.key) showProgress(detail, job);
  const page = $('#generation'), box = page || $('#maker');
  if (!box) return;
  const html = page ? queueBody() : strip(box.dataset.draft);
  if (box.rendered === html) return;
  box.rendered = html;
  box.innerHTML = html;
  box.hidden = !html;
  if (!page) box.className = job.running ? 'maker' : 'maker done';
  const control = (b, path, body) => act(b, async () => { await api('write/' + path, body); await check(); });
  $$('[data-stop]', box).forEach(b => b.onclick = () => control(b, 'stop', { key: b.dataset.stop }));
  $$('[data-switch]', box).forEach(b => b.onclick = () => control(b, 'writer', { key: b.dataset.switch, writer: b.dataset.writer }));
  $$('[data-next]', box).forEach(b => b.onclick = () => control(b, 'next', { key: b.dataset.next }));
  const pause = $('#pause-writing', box);
  if (pause) {
    const paused = !job.paused;
    pause.onclick = () => control(pause, 'pause', { paused });
  }
  $$('[data-retry]', box).forEach(b => b.onclick = () => retry(b.dataset.retry));
}

function retry(key) {
  const j = job.recent.find(x => x.key === key);
  if (!j) return toast('This request is no longer in the queue.', true);
  if (j.fix) return fixWording(live().posts.find(x => x.id === j.post)).catch(e => toast(e.message, true));
  const post = j.from && live().posts.find(x => x.id === j.from);
  if (j.from && !post) return toast('The original draft is missing.', true);
  makePost(j.idea, j.date, post, j);
}

export const generationView = (_, [key]) => key ? progressPage(key, check, retry) : ({ html: '<section id="generation"></section><section id="usage" aria-live="polite"></section><div class="row"><button id="limits">Creation settings</button><button id="compare">Compare drafts</button></div>', wire() { show(); check(); generationExtras(); } });
const editing = () => $$('#ideas input, #ideas textarea, #new input, #new textarea').some(x => x.value !== x.defaultValue);
async function refresh() {
  const last = job.recent[0]?.key, known = !!job.available;
  const key = $('#progress')?.dataset.key;
  job = await api(key ? 'write?key=' + encodeURIComponent(key) : 'write');
  job.selectionKey = key;
  const latest = job.recent[0];
  if (known && latest && latest.key !== last) {
    await reload();
    const on = location.hash.slice(1).split('/')[0];
    if (['ideas', 'studio', 'history', 'today', ''].includes(on) && !isWorking() && !$('#dlg').open && leaving(true) && !editing()) await draw({ keep: true });
    if (latest.key !== key) toast(latest.post ? `${latest.ready ? 'Ready for review' : 'Draft needs attention'}: ${live().posts.find(x => x.id === latest.post)?.title || latest.idea.title}` : `No draft from “${latest.idea.title}”. See Generation for details.`, !latest.post);
  }
  show();
}
function check() {
  checking = checking.then(refresh).catch(() => {
    const warning = $('#progress-warning');
    if (warning) warning.hidden = false;
  });
  return checking;
}
export function followWriter() {
  let ticks = 0;
  function poll() {
    const active = generationCount() || $('#generation') || $('#progress:not([data-ended])');
    if ((!document.hidden && (++ticks % 5 === 0 || active)) || (document.hidden && generationCount() && ++ticks % 3 === 0)) check();
  }
  document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  check();
  setInterval(poll, 3000);
  setInterval(tick, 1000);
}

/** Checks a draft again with every page found for it. If lines are still open, its writer goes back to settle them. */
export async function fixWording(post) {
  if (!post) return toast('That draft is missing.', true);
  if (!job.available) await check();
  await api('review', { id: post.id, version: post.revision });
  await reload();
  const now = live().posts.find(x => x.id === post.id);
  if (!now?.reviewIssue) return toast('Every line is settled');
  const can = job.available || [], writer = can.includes(post.writer) ? post.writer : can[0];
  if (!writer) return toast('Install Codex, Claude, Antigravity or OpenCode Go to fix this draft.', true);
  const request = await api('write', { fix: post.id, writer });
  await check();
  toast(job.running && job.key === request.key ? `${writerName(writer)} is fixing the open lines` : 'Added to generation queue');
}

export async function makePost(idea, date, post, retry) {
  if (!job.available) await check();
  const S = live(), can = job.available || [];
  const pick = savedWriter(retry?.writer || post?.writer, can);
  const initialModel = retryModelFor(retry, pick) || savedModel(pick);
  const planned = date ? (date < S.today ? S.today : date) : slots(S.posts, S.config, Date.now() + 36e5, 14).find(s => !s.post)?.date || nextDay(S.today);
  const help = post ? `Your current draft stays in Studio. Leave the feedback blank to start fresh from ${post.idea || post.originalIdea ? 'the original idea' : 'this draft’s title and subject'}. Nothing is posted.` : 'It looks up the facts, finds a photo and makes the slides. You get a draft in Studio. Nothing is posted.';
  const feedback = `<textarea name="note" rows="3" maxlength="1000" ${post ? 'autofocus' : ''} placeholder="${post ? 'The cover gives away the ending. Save the reveal for the last slide.' : 'Make it funnier. Use a clip.'}">${esc(retry?.feedback)}</textarea>`;
  dialog(post ? 'Regenerate draft' : 'Make a post', `<p><b>${esc(post?.title || idea.title)}</b></p><p class="quiet">${help}</p>
    <form id="mk">${post ? `<label>What should change? (optional)${feedback}</label>` : ''}
    <div class="row writer-row"><label>Writer<select name="writer" required></select></label><label>Model<select name="model"></select></label></div>
    <label style="max-width:200px">Post date<input type="date" name="date" value="${planned}" min="${S.today}" required></label>
    ${post ? '' : `<label>Anything it should know? (optional)${feedback}</label>`}
    ${job.paused || generationCount() ? `<p>${job.paused ? 'Generation is paused.' : 'A draft is in progress.'} This request will join the end of the generation queue.</p>` : ''}
    <p role="alert" class="state bad"></p>
    <button class="main"${can.length ? '' : ' disabled'}>${job.paused || generationCount() ? 'Add to generation queue' : post ? 'Regenerate' : 'Make the draft'}</button></form>`, d => {
    const form = $('#mk', d);
    wireWriterModel(form.elements.writer, form.elements.model, { initialWriter: pick, initialModel, available: can, disableMissing: true });
    form.onsubmit = async e => {
      e.preventDefault();
      const b = formData(form), submit = $('button', form);
      submit.disabled = true;
      try {
        const payload = { ...b, ...(post ? { from: post.id } : { id: idea.id }) };
        if (!payload.model) delete payload.model;
        const request = await api('write', payload);
        rememberWriter(b.writer, b.model || '');
        if (form.isConnected) d.close();
        await check();
        const index = job.waiting.findIndex(j => j.key === request.key);
        if (index >= 0) toast(`Added to generation queue · ${index + 1} in line`);
        else if (job.running && job.key === request.key) toast(`${writerName(b.writer)} started your draft.`);
      } catch (err) { $('[role="alert"]', form).textContent = err.message; submit.disabled = false; }
    };
  });
}
/** Stars and the progress box, on the Ideas page. */
export function wireMaker(el) {
  $$('[data-star]', el).forEach(b => b.onclick = async () => {
    const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on);
    try { await api('idea', { id: b.dataset.star, starred: on ? 'yes' : '' }); await reload(); const c = $('[data-s=starred]', el); if (c) c.textContent = `Starred ${live().ideas.filter(i => i.starred && i.status !== 'used' && i.status !== 'shelved').length}`; }
    catch (e) { b.setAttribute('aria-pressed', !on); toast(e.message, true); }
  });
  show(); check();
}
