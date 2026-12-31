import { $, api, dialog, draw, esc, formData, live, reload, toast, trackBusy } from './app.js';
import { rememberWriter, savedModel, savedWriter, wireWriterModel } from './writers.js';
import { GENRES, MEDIA, choicesFor, genreFor } from '/studio/genres.mjs';
import { PILLARS } from '/studio/templates.mjs';
import { slots, nextDay } from '/studio/when.mjs';

const options = (entries, selected) => Object.entries(entries).map(([key, f]) =>
  `<option value="${esc(key)}"${selected === key ? ' selected' : ''}>${esc(f.label || f)}</option>`).join('');
const families = Object.entries(PILLARS).flatMap(([pillar, p]) => p.formats.map(series => [series, pillar]));
const seriesFamily = new Map(families);
const familyFor = values => seriesFamily.get(values.series) || genreFor(values.genre)?.pillar || 'other';

function pitch(idea, suggestion, applied = true) {
  const checks = suggestion?.warnings || [];
  let original;
  try { original = JSON.parse(idea.seedNotes || 'null'); } catch { /* Older hand-written idea */ }
  return `<div class="pitch-result">
    <strong>${applied ? 'Saved in Ideas' : 'Needs review · Your saved idea is unchanged'}</strong>
    <h2>${esc(suggestion?.title || idea.title)}</h2>
    <p class="pre">${esc(suggestion?.details || idea.angle || idea.body)}</p>
    ${checks.length ? `<p class="concern">${esc(checks[0])}</p>` : ''}
    <details><summary>Research &amp; notes</summary>
      ${suggestion ? `<p>${esc(suggestion.coverage.map(c => c.name).join(' · ') || 'No matching records')}</p>` : ''}
      ${checks.slice(1).map(w => `<p>${esc(w)}</p>`).join('')}
      <p class="pre">${esc(idea.body)}</p>
      ${original ? `<b>Original notes</b><p class="pre">${esc(original)}</p>` : ''}
    </details></div>`;
}

export function compose({ draft = false, saved, manual } = {}) {
  const S = live();
  const planned = slots(S.posts, S.config, Date.now() + 36e5, 14).find(s => !s.post)?.date || nextDay(S.today);
  const open = S.ideas.filter(i => ['new', 'developing'].includes(i.status));
  const writer = savedWriter();
  const model = savedModel(writer);
  const initial = choicesFor(saved);
  const series = [...seriesFamily.keys()];
  if (initial.series && !seriesFamily.has(initial.series)) series.push(initial.series);
  const media = Object.fromEntries(Object.entries(MEDIA).filter(([key]) => key !== 'include' || initial.mediaMode === 'include'));
  const buttons = saved
    ? '<button class="main" value="draft">Make draft</button><button value="refine">Regenerate idea</button>'
    : `<button class="main" value="${draft ? 'draft' : 'refine'}">${draft ? 'Make draft' : 'Develop idea'}</button><button value="${draft ? 'refine' : 'draft'}">${draft ? 'Develop idea only' : 'Make draft'}</button><button value="save">Save only</button>`;
  const d = dialog(draft ? 'Make a post' : saved ? 'Edit the pitch' : 'New idea', `
    <form id="compose">
      <div class="compose-top">
        <img src="/dashboard/art/idea-new.svg" alt="">
        <div><b>Idea → Draft → Your review → Instagram</b>
        <p>Only you can approve a post and choose when it goes out.</p></div>
      </div>
      <fieldset>
        ${saved ? '' : '<label>What’s the story?<textarea name="title" placeholder="How did the defense lose Curry before he even got the ball?" autofocus rows="2" required maxlength="500"></textarea></label>'}
        <div class="row"><label>Genre<select name="genre" required><option value="" disabled${initial.genre ? '' : ' selected'}>Choose a genre</option>${options(GENRES, initial.genre)}</select></label>
          <label>Writer<select name="writer"></select></label>
          <label>Model<select name="model"></select></label></div>
        <p class="quiet" id="direction"></p>
        <div id="pitch">${saved ? pitch(saved) : ''}</div>
        <label id="change" ${saved ? '' : 'hidden'}>What should change? <span class="quiet">(optional)</span>
          <textarea name="ask" maxlength="1000" rows="2" placeholder="Show the weak-side defender’s mistake first."></textarea></label>
        <details><summary>Theme, series, media &amp; date</summary>
          <div class="row"><label>Theme (optional)<input name="theme" maxlength="100" placeholder="e.g. Sneakers" value="${esc(initial.theme)}"></label>
            <label>Series<select name="series"><option value="">Auto</option>${options(Object.fromEntries(series.map(s => [s, s])), initial.series)}</select></label></div>
          <div class="row"><label>Media<select name="mediaMode">${options(media, initial.mediaMode)}</select></label>
            <label>Plan for<input name="date" type="date" min="${S.today}" value="${planned}" required></label></div>
          <p class="quiet" id="media-hint"></p>
          ${saved ? '' : '<button type="button" id="manual">Enter details manually</button>'}
        </details>
        <div class="row" id="compose-actions">${buttons}</div>
      </fieldset>
      <p id="compose-note" role="status" aria-live="polite"></p>
    </form>
    ${!saved && open.length ? `<details id="resume"><summary>Use a saved idea (${open.length})</summary>
      <select aria-label="Saved idea">${open.map(i => `<option value="${esc(i.id)}">${esc(i.title)}</option>`).join('')}</select>
      <button type="button">Continue</button></details>` : ''}`);
  const form = $('#compose', d), fields = $('fieldset', form), status = $('#compose-note', form);
  const { genre, mediaMode, ask, title } = form.elements;
  let idea = saved, changed = false, needsResearch = false;
  wireWriterModel(form.elements.writer, form.elements.model, { initialWriter: writer, initialModel: model });
  function update() {
    $('#direction', form).textContent = genreFor(genre.value)?.hint || 'Pick the angle. HQ will find photos, clips or both.';
    $('#media-hint', form).textContent = MEDIA[mediaMode.value].brief;
    const refine = $('button[value=refine]', form);
    if (idea && refine) refine.textContent = ask.value.trim() ? 'Apply edit' : 'Regenerate idea';
    const make = $('button[value=draft]', form);
    if (make) make.textContent = ask.value.trim() ? 'Edit and make draft' : 'Make draft';
  }
  form.oninput = update;
  update();
  if (!saved) {
    $('#manual', form).onclick = () => {
      const values = formData(form);
      manual(title.value, familyFor(values), values);
    };
    const resume = $('#resume', d);
    if (resume) $('button', resume).onclick = () => compose({ saved: open.find(i => i.id === $('select', resume).value) });
  }
  d.addEventListener('close', () => {
    if (changed && location.hash.startsWith('#ideas')) draw({ keep: true });
  }, { once: true });
  form.onsubmit = async e => {
    e.preventDefault();
    if (fields.disabled) return;
    const action = e.submitter?.value || 'refine', values = formData(form);
    if (!idea && !values.title.trim()) { status.textContent = 'Enter a sentence first.'; title.focus(); return; }
    const choices = { genre: values.genre, theme: values.theme.trim(), mediaMode: values.mediaMode, series: values.series };
    fields.disabled = true;
    rememberWriter(values.writer, values.model || '');
    try {
      if (!idea) {
        status.textContent = 'Saving the idea…';
        idea = await api('ideas', { title: values.title, seed: values.title, treatment: choices.genre, theme: choices.theme, series: choices.series, mediaMode: choices.mediaMode, pillar: familyFor(values) });
        changed = true;
        title.readOnly = true;
        $('#manual', form).remove();
        $('#resume', d)?.remove();
        $('button[value=save]', form).remove();
        $('#change', form).hidden = false;
        update();
        if (action === 'save') {
          await reload();
          if (form.isConnected) d.close();
          toast('Saved in Ideas');
          return;
        }
      }
      const make = action === 'draft';
      const request = { id: idea.id, date: values.date, writer: values.writer, ...(values.model && { model: values.model }) };
      let job;
      const prior = choicesFor(idea);
      const unchanged = Object.keys(choices).every(k => prior[k] === choices[k]);
      if (make && !needsResearch && idea.angle && unchanged && !values.ask.trim()) {
        status.textContent = 'Sending the saved pitch to Generation…';
        job = await trackBusy(() => api('write', { ...request, expectedUpdate: idea.updated }));
      } else {
        needsResearch = true;
        status.textContent = 'Idea saved. Checking sources and media, then writing the pitch…';
        const result = await trackBusy(() => api('ideas/develop', { ...request, updated: idea.updated, ask: values.ask, ...choices, draft: make }));
        idea = result.idea;
        changed ||= result.applied;
        needsResearch = !result.applied;
        $('#pitch', form).innerHTML = pitch(idea, result.suggestion, result.applied);
        if (result.applied) ask.value = '';
        if (form.isConnected) $('#pitch', form).scrollIntoView({ block: 'nearest' });
        status.textContent = result.problem || (result.applied ? '' : 'Review the suggestion or try a different angle. No draft was started.');
        job = result.job;
        update();
      }
      await reload();
      if (job && form.isConnected) { d.close(); location.hash = 'generation/' + job.key; }
      else if (job) toast('Draft requested. Follow it in Generation.');
      else if (!form.isConnected && location.hash.startsWith('#ideas')) await draw({ keep: true });
    } catch (error) {
      status.textContent = (idea ? 'Your idea is saved. ' : '') + error.message;
      if (idea) await reload().catch(() => {});
      if (!form.isConnected) toast(status.textContent, true);
    } finally { fields.disabled = false; }
  };
}
