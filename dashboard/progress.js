import { $, $$, api, dialog, esc, href, live, toast } from './app.js';
import { writerName } from './writers.js';
import { exported, status as postStatus } from './plan.js';
import { TEMPLATES } from '/studio/templates.mjs';

const clock = (start, stop) => {
  const seconds = Math.max(0, Math.floor((stop - start) / 1000));
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
};
export function tick() {
  if (document.hidden) return;
  for (const t of $$('#progress time[data-start]')) {
    const end = +t.dataset.end || Date.now();
    t.textContent = clock(+t.dataset.start, end);
    if (t.closest('.since')) t.previousElementSibling.textContent = end - t.dataset.start >= 120000 ? 'No new activity for' : 'Since last update';
  }
}
const timer = (start, end) => `<time data-start="${start}" data-end="${end || ''}"></time>`;
const phases = ['Research', 'Story plan', 'Design & copy', 'Final review'];
const verdict = {
  supports: 'Supported', supported: 'Supported', opinion: 'No factual claim',
  contradicts: 'Conflict', conflict: 'Conflict', says_nothing: 'No evidence',
  unchecked: 'Unchecked', insufficient: 'Needs evidence', uncertain: 'Uncertain', ambiguous: 'Needs review',
};
const passed = value => ['supports', 'supported', 'opinion'].includes(value);
function badge(value) {
  const ok = passed(value);
  return `<b class="${ok ? 'approved' : 'concern'}">${ok ? '✓' : '!'} ${esc(verdict[value] || 'Check manually')}</b>`;
}
function scoreboard(job, detail, start, end) {
  const { events, pass, rendered, preview, claims } = detail;
  const last = events.at(-1), current = events.findLast(e => !e.end);
  const now = job.running && (current || last);
  const stamp = detail.updated || last?.end || last?.start || start;
  const headline = job.running ? current?.label || job.step :
    job.stopped ? (job.post ? 'Stopped · Draft saved' : 'Stopped · No draft saved') :
    job.ready ? 'Draft passed generation checks' : job.post ? 'Draft saved · Needs attention' : 'No draft saved';
  const track = phases.map((phase, i) => {
    const rows = events.filter(e => e.phase === i + 1);
    const active = now?.phase === i + 1 || (job.running && rows.some(e => !e.end));
    const n = rows.length;
    const label = active ? (current ? 'Now' : 'Latest') : n ? n + (n === 1 ? ' step' : ' steps') : end ? 'No activity' : 'Waiting';
    return `<li class="${active ? 'current' : n ? 'visited' : ''}">
      <span class="quarter-number">Q${i + 1}</span><div><span>${label}</span><strong>${phase}</strong></div></li>`;
  }).join('');
  const stats = [
    [detail.reads ?? events.filter(e => e.result === 'Page opened').length, 'Page reads'],
    [claims ? claims.filter(x => x.verdict === 'supports').length + '/' + claims.length : '–', 'Last fact check'],
    [preview?.export.files.length ?? rendered ?? 0, preview ? 'Slides exported' : 'Slides rendered'],
    [job.usage?.requests || 0, 'Jev requests'],
  ];
  const usage = job.usage;
  const failed = usage?.failed || 0;
  const issues = detail.checks?.filter(c => !passed(c.result)).map(c => c.where) || [];
  const alert = issues.length ? 'Check the wording on ' + issues.join(', ') + '.' : '';
  return `<div class="score ${job.running ? '' : job.ready ? 'ready' : 'attention'}">
    <svg class="court" viewBox="0 0 320 150" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">
      <path d="M8 0v150M8 41a34 34 0 0 1 0 68M320 27H208v96h112M320 5H186a104 104 0 0 0 0 140h134M296 57v36"/>
      <circle cx="208" cy="75" r="36"/><circle cx="290" cy="75" r="6"/>
    </svg>
    <div class="scoreline"><div><span class="live-label">${job.running ? '● In progress' : 'Generation finished'}</span> ${esc(writerName(job.writer))}${job.resolvedModel || job.model ? ' · ' + esc(job.resolvedModel || job.model) : ''}${job.fix ? ' · Fixing wording' : job.from ? ' · New version' : ''}${pass ? ' · Pass ' + pass : ''}</div>
      <div>Elapsed ${timer(start, end)}</div></div>
    <h1>${esc(job.idea.title)}</h1>
    <div class="score-now"><strong>${esc(headline)}</strong>${job.running ? `<span class="since"><span>Since last update</span> ${timer(stamp)}</span>` : ''}</div>
    </div>
    ${alert ? `<p class="outcome concern">${esc(alert)}</p>` : ''}
    ${job.note || job.error ? `<p class="outcome">${esc(job.note || job.error)}</p>` : ''}
    <ol class="quarters" aria-label="Generation stages">${track}</ol>
    <div class="score-stats">${stats.map(([value, name]) => `<div><strong>${value}</strong>${name}</div>`).join('')}</div>
    ${usage ? `<p class="small quiet" id="run-cost">OpenRouter $${usage.cost.toFixed(4)} · ${usage.go} requests on Go${usage.limited ? ' · Jev limit reached' : ''}
      ${failed ? ` · ${failed} Jev request${failed === 1 ? '' : 's'} incomplete. ${detail.checks?.length && !issues.length ? 'Final wording checks passed.' : 'See individual checks below.'}` : ''}</p>` : ''}`;
}

function timeline(job, { events, count }, start) {
  const rows = events.slice().reverse().map(e => {
    const active = job.running && !e.end;
    const status = active ? timer(e.start) : !e.end ? 'Interrupted' : e.failed ? 'Failed' : e.end - e.start < 1000 ? '&lt;1s' : clock(e.start, e.end);
    return `<li class="${active ? 'in-flight' : ''}"><time>${clock(start, e.start)}</time>
      <div><strong>${active ? 'Live · ' : ''}${esc(e.label)}</strong><div class="quiet small">${esc([e.pass && 'Pass ' + e.pass, e.info, e.result].filter(Boolean).join(' · '))}</div></div>
      <span class="${e.failed ? 'concern' : ''}">${status}</span></li>`;
  });
  return `<h2>Play-by-play</h2><p class="small quiet">Newest first · Start time on the left, duration on the right</p>
    <ol class="activity">${rows.join('')}${count > events.length ? '<li>Showing the last 160 steps</li>' : '<li><time>00:00</time><strong>Generation started</strong></li>'}</ol>`;
}

function review(label, rows, flagged, content) {
  if (!rows.length) return '';
  const issues = rows.filter(flagged);
  const ordered = [...issues, ...rows.filter(x => !flagged(x))];
  return `<details class="draft-review" data-review="${label}" ${issues.length ? 'open' : ''}>
    <summary>${label} · ${issues.length ? issues.length + ' to review' : rows.length + ' passed'}</summary>
    ${ordered.map(content).join('')}</details>`;
}

function work({ plan = [], preview, desk, checks = [], claims = [], notes = [] }) {
  const files = preview?.export.files || [];
  const slides = files.length ? files.map(f => {
    const name = 'Slide ' + (f.slide + 1), check = checks.find(c => c.where === name);
    return `<figure><button aria-label="Enlarge ${name}" data-slide="${f.slide + 1}">
      <img src="${esc(exported(preview, f.poster || f.file))}" alt="${name}"></button>
      <figcaption>${name} ${check ? badge(check.result) : ''}</figcaption></figure>`;
  }) : plan.map((line, i) => {
    const text = line.replace(/^(\w+)\. /, (match, type) => Object.hasOwn(TEMPLATES, type) ? TEMPLATES[type].name + ' · ' : match);
    return `<div class="planned"><b>${i + 1}</b><span>${esc(text)}</span></div>`;
  });
  return `<h2>${files.length ? 'Slide preview' : 'Slide plan'}</h2>
    ${slides.length ? `<div class="${files.length ? 'previews' : 'plans'}">${slides.join('')}</div>` : '<p class="quiet">No slides planned yet.</p>'}
    ${desk ? `<details data-review="desk" class="draft-review"><summary>Editorial estimate · ${esc(desk.total)}/100</summary>
      ${desk.sections.map(s => `<div class="check-row">${esc(s.name)} · ${esc(s.weight)}%<b>${esc(s.points)}/4</b></div>`).join('')}
      <p class="quiet">Based on the exported copy and sampled slides. Check the full sequence before approval.</p></details>` : ''}
    ${review('Final wording', checks, c => !passed(c.result), c => `<div class="check-row">${esc(c.where)} ${badge(c.result)}</div>${c.claims?.length ? c.claims.map(x => `<p>${badge(x.result)} · ${esc(x.kind || 'Unchecked')} · ${esc(x.text)}</p>`).join('') : c.wording ? `<p>${esc(c.wording)}</p>` : ''}`)}
    ${review('Latest fact check', claims, c => !passed(c.verdict), c => `<div class="claim">${esc(c.claim)}<div class="check-row">${badge(c.verdict)} <span class="quiet">${esc(c.source)}</span></div></div>`)}
    ${notes.length ? `<h2>Suggestions</h2>${notes.map(s => `<p>${esc(s)}</p>`).join('')}` : ''}`;
}

export function showProgress(box, queue) {
  const job = queue.selected ?? (queue.key === box.dataset.key ? queue : queue.recent.find(j => j.key === box.dataset.key)) ?? null;
  $('#progress-warning', box).hidden = true;
  const next = queue.running && queue.key !== job?.key ? `<a href="#generation/${esc(queue.key)}">View current generation →</a>` :
    queue.paused && queue.waiting.length ? `<a href="#generation">Queue paused · ${queue.waiting.length} waiting</a>` : '';
  const handoff = $('#handoff', box);
  if (handoff.innerHTML !== next) handoff.innerHTML = next;
  const post = job?.post && !job.running && live().posts.find(p => p.id === job.post);
  const state = post ? postStatus(post) : '';
  const snapshot = JSON.stringify([job || [queue.paused, queue.waiting], state, post?.permalink]);
  if (box.snapshot === snapshot) return;
  box.snapshot = snapshot;
  const position = queue.waiting.findIndex(j => j.key === box.dataset.key);
  if (!job && position >= 0) {
    const waiting = queue.waiting[position];
    $('#score', box).innerHTML = `<h1>${queue.paused ? 'Generation paused' : 'Waiting for a writer'}</h1><p>${esc(waiting.idea.title)} · ${position + 1} in line</p>`;
    $('#play', box).replaceChildren();
    $('#work', box).replaceChildren();
    $('#stop-progress', box).hidden = false;
    return;
  }
  if (!job) {
    $('#score', box).innerHTML = '<h1>Activity unavailable</h1><p>This request is no longer in the recent queue.</p>';
    $('#play', box).replaceChildren();
    $('#work', box).replaceChildren();
    $('#actions', box).replaceChildren();
    box.dataset.ended = '';
    return;
  }
  const start = Date.parse(job.startedAt || job.queuedAt), end = Date.parse(job.endedAt);
  const detail = job.detail || { events: [] };
  $('#score', box).innerHTML = scoreboard(job, detail, start, end);
  $('#play', box).innerHTML = timeline(job, detail, start);
  const panel = $('#work', box), html = work(detail);
  if (panel.rendered !== html) {
    const open = $$('details[open]', panel).map(d => d.dataset.review);
    const focused = panel.contains(document.activeElement) && document.activeElement.closest('[data-slide],details');
    panel.innerHTML = html;
    panel.rendered = html;
    for (const d of $$('details', panel)) if (open.includes(d.dataset.review)) d.open = true;
    if (focused) {
      const { slide, review } = focused.dataset;
      $(slide ? `[data-slide="${slide}"]` : `[data-review="${review}"] summary`, panel)?.focus({ preventScroll: true });
    }
  }
  const status = job.running ? job.step : job.ready ? 'Ready for review' : job.note || job.error;
  if ($('#activity-status', box).textContent !== status) $('#activity-status', box).textContent = status;
  if (!job.running) {
    box.dataset.ended = '';
    const instagram = post?.status === 'posted' && post.permalink
      ? `<a href="${href(post.permalink)}" target="_blank" rel="noopener">View on Instagram</a>` : '';
    $('#actions', box).innerHTML = job.post
      ? `<div class="row">${state}${instagram}<a class="btn" href="#studio/${esc(job.post)}">${post?.status === 'draft' ? 'Review in Studio' : 'Open in Studio'} →</a></div>`
      : '<button data-again>Try again</button>';
  } else $('#stop-progress', box).hidden = false;
  tick();
}

export function progressPage(key, check, retry) {
  return { html: `<section id="progress" data-key="${esc(key)}">
    <div class="head"><a href="#generation">← Generation queue</a><span id="handoff"></span><div id="actions"><button id="stop-progress" hidden>Stop generation</button></div></div>
    <p id="progress-warning" role="alert" class="concern" hidden>Updates interrupted. Showing the last known activity while we reconnect…</p>
    <span id="activity-status" role="status"></span>
    <div id="score"><h1>Generation progress</h1></div>
    <div class="progress-body"><section id="play"></section><section id="work"></section></div></section>`,
    wire() {
      const stop = $('#stop-progress');
      stop.onclick = async () => {
        stop.disabled = true;
        stop.textContent = 'Stopping…';
        try { await api('write/stop', { key }); }
        catch (error) { toast(error.message, true); stop.disabled = false; stop.textContent = 'Stop generation'; }
        await check();
      };
      $('#actions').onclick = e => { if (e.target.closest('[data-again]')) retry(key); };
      $('#work').onclick = e => {
        const button = e.target.closest('[data-slide]');
        if (button) dialog('Slide ' + button.dataset.slide, `<img class="slide-zoom" alt="Slide preview" src="${esc($('img', button).src)}">`);
      };
      check();
    } };
}
