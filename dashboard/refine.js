import { choicesFor, genreFor, MEDIA } from '/studio/genres.mjs';
import { $, act, api, esc, formData, href, reload, toast, trackBusy } from './app.js';
import { rememberWriter, savedModel, savedWriter, wireWriterModel } from './writers.js';

const PILLAR_LABELS = {
  meme: 'Meme', news: 'News', spotlight: 'Player spotlight', history: 'This day in history',
  retired: 'Retired player', city: 'Cities and courts', style: 'Sneakers and style',
  music: 'Music', story: 'Stories and people', talk: 'Stats and debates', other: 'Other',
};
const SLOT_LABELS = { meme: 'Meme', news: 'News', third_post: 'History / Player / Debate', culture_feature: 'Culture feature' };
const MEDIA_LABELS = { local_ready: 'Local candidates', partial:'Incomplete coverage', video_lead:'YouTube lead only', video_ready: 'YouTube lead only', cached_ready: 'Photo cached', needs_sourcing: 'Needs photo' };
const META_FIELDS = ['pillar', 'series', 'slot', 'need', 'shelfLife', 'angle', 'mediaReady', 'score'];

function renderEditorialBadges(ed, media) {
  const badges = [];
  if (ed?.series?.choice) badges.push(`<span class="badge badge-info">${esc(ed.series.choice)}</span>`);
  if (ed?.viralReason === 'safety_veto') badges.push('<span class="badge badge-bad">Brand safety veto</span>');
  else if (ed?.viralReason === 'dry_homework') badges.push('<span class="badge badge-warn">Dry angle</span>');
  if (ed?.controversy?.label) {
    const cls = ['PARTY_LINE_BIPOLAR', 'PARTY_LINE_TOSSUP'].includes(ed.controversy.kind)
      ? 'badge-warn'
      : ed.controversy.kind === 'VERIFIABLE_HOOK' ? 'badge-ok' : 'badge-info';
    badges.push(`<span class="badge ${cls}">${esc(ed.controversy.label)}</span>`);
  }
  if (media?.level) {
    const cls = media.level === 'local_ready' ? 'badge-ok' : media.level === 'video_ready' ? 'badge-info' : 'badge-warn';
    badges.push(`<span class="badge ${cls}">${esc(MEDIA_LABELS[media.level] || media.level)}</span>`);
  }
  if (ed?.userNeed?.choice) badges.push(`<span class="badge">${esc(ed.userNeed.choice)}</span>`);
  if (ed?.shelfLife?.choice) badges.push(`<span class="badge">${esc(ed.shelfLife.choice.replace(/_/g, ' '))}</span>`);
  return badges.length ? `<p class="small" style="margin:6px 0">${badges.join('')}</p>` : '';
}

function renderMediaDetails(media) {
  if (!media) return '';
  const parts = [];
  if (media.localPhotos?.length) {
    parts.push(`Local photos: ${media.localPhotos.map(p => esc(p.title || p.file)).join('; ')}`);
  }
  if (media.localClips?.length) {
    parts.push(`Local clips: ${media.localClips.map(c => esc(c.title || c.file)).join('; ')}`);
  }
  if (media.youtubeClips?.length) {
    parts.push(`YouTube clips: ${media.youtubeClips.map(v => v.url ? `<a href="${href(v.url)}" target="_blank" rel="noopener">${esc(v.title)}</a>` : esc(v.title)).join(' · ')}`);
  }
  if (!parts.length && media.cachedPhotos) parts.push(`${media.cachedPhotos} cached photo matches in Photos search.`);
  return parts.length ? `<p class="small quiet"><b>Media:</b> ${parts.join(' · ')}</p>` : '';
}

function extractAppliedMeta(ed, media) {
  const out = {};
  if (ed?.pillar?.choice) out.pillar = ed.pillar.choice;
  if (ed?.series?.choice) out.series = ed.series.choice;
  if (ed?.dailySlot) out.slot = ed.dailySlot;
  if (ed?.userNeed?.choice) out.need = ed.userNeed.choice;
  if (ed?.shelfLife?.choice) out.shelfLife = ed.shelfLife.choice;
  if (ed?.hookArchetype?.choice) out.angle = ed.hookArchetype.choice;
  if (media?.level) out.mediaReady = media.level;
  if (ed) out.score = '';
  return out;
}

function applyFieldsToForm(form, patch) {
  for (const [k, v] of Object.entries(patch)) {
    const el = form.elements[k];
    if (el && v !== undefined) el.value = v;
  }
}

export function ideaSummary(saved) {
  const { genre, theme, mediaMode } = choicesFor(saved);
  const label = genreFor(genre)?.label;
  const text = [saved.title, saved.body, label, theme, saved.series, saved.need, saved.angle].filter(Boolean).join(' ').toLowerCase();
  const STATUS_LABELS = { new: 'New', developing: 'Working on it', used: 'Used', shelved: 'Shelved' };
  const metaChips = [
    label && `<span class="badge badge-info">${esc(label)}</span>`,
    theme && `<span class="badge">${esc(theme)}</span>`,
    mediaMode !== 'auto' && `<span class="badge">${esc(MEDIA[mediaMode].label)}</span>`,
    saved.series && `<span class="badge badge-info">${esc(saved.series)}</span>`,

    saved.mediaReady === 'local_ready' && '<span class="badge badge-ok">Local media</span>',
    saved.mediaReady === 'video_ready' && '<span class="badge badge-info">YT clip</span>',
    saved.shelfLife && `<span class="badge">${esc(saved.shelfLife.replace(/_/g, ' '))}</span>`,
  ].filter(Boolean).join('');
  const html = `${esc(saved.title)} <span class="quiet" style="font-weight:400">${genre ? '' : esc(PILLAR_LABELS[saved.pillar] || saved.pillar) + ', '}${esc(STATUS_LABELS[saved.status] || saved.status)}${saved.status !== 'used' && saved.problem ? ', last try made no draft' : ''}</span>${metaChips}`;
  return { text, html, genre };
}

function syncSummaryMeta(form, saved) {
  const details = form.closest('details[data-id]');
  if (!details) return;
  const { text, html } = ideaSummary(saved);
  const ideaWrap = details.closest('.idea');
  if (ideaWrap) {
    if (saved.pillar) ideaWrap.dataset.pillar = saved.pillar;
    ideaWrap.dataset.text = text;
  }
  const summary = $('summary', details);
  if (summary) summary.innerHTML = html;
}

function renderFranchiseNotes(franchises) {
  if (!franchises) return '';
  const warn = (franchises.warnings || []).map(w => `<p class="small"><span class="badge badge-warn">Ambiguous franchise</span> ${esc(w)}</p>`).join('');
  const notes = (franchises.notes || []).slice(0, 2).map(n => `<p class="small quiet"><b>Franchise lineage:</b> ${esc(n)}</p>`).join('');
  return warn + notes;
}

function renderSourceCoverage(coverage) {
  if (!Array.isArray(coverage) || !coverage.length) return '';
  const hitSources = coverage.filter(s => s.hits > 0);
  if (!hitSources.length) return '';
  const chips = hitSources.map(s => `<span class="badge">${esc(s.name)} (${s.hits})</span>`).join('');
  return `<p class="small quiet" style="margin:6px 0"><b>Sources consulted:</b> ${chips}</p>`;
}

function renderPlayerProfiles(profiles) {
  if (!Array.isArray(profiles) || !profiles.length) return '';
  const cards = profiles.map(p => {
    const meta = [p.span, p.position, p.height, p.hallOfFame || p.draft].filter(Boolean).join(' · ');
    const links = [
      `<a href="#vault/player/${encodeURIComponent(p.name)}">Full profile</a>`,
      p.brefUrl && `<a href="${href(p.brefUrl)}" target="_blank" rel="noopener noreferrer">BRef</a>`,
      p.wikipediaUrl && `<a href="${href(p.wikipediaUrl)}" target="_blank" rel="noopener noreferrer">Wikipedia</a>`,
    ].filter(Boolean).join(' · ');
    const newsHtml = p.topNews?.length
      ? `<p class="small" style="margin:4px 0"><b>News &amp; Web (${p.newsCount}):</b> ${p.topNews.map(n => n.url ? `<a href="${href(n.url)}" target="_blank" rel="noopener noreferrer">${esc(n.title)}</a> <span class="quiet">(${esc(n.source)})</span>` : esc(n.title)).join(' · ')}</p>`
      : '';
    const histHtml = p.topHistory?.length
      ? `<p class="small" style="margin:4px 0"><b>History (${p.historyCount}):</b> ${p.topHistory.map(h => `${esc(h.date)}: ${esc(h.text)}`).join(' · ')}</p>`
      : '';
    const trendHtml = p.trendsSummary?.length
      ? `<p class="small quiet" style="margin:4px 0"><b>Trends:</b> ${esc(p.trendsSummary.join(' · '))}</p>`
      : '';
    return `<div style="padding:8px 0;border-top:1px solid #d6d2c2">
      <div class="row small" style="margin:0;justify-content:space-between"><b>${esc(p.name)}</b><span>${links}</span></div>
      ${meta ? `<p class="small quiet" style="margin:2px 0">${esc(meta)}</p>` : ''}
      ${p.careerLine ? `<p class="small" style="margin:2px 0">${esc(p.careerLine)}${p.accolades?.length ? ` · ${esc(p.accolades.slice(0, 4).join(', '))}` : ''}</p>` : ''}
      ${p.bioSummary ? `<p class="small quiet" style="margin:4px 0">${esc(p.bioSummary)}</p>` : ''}
      ${newsHtml}${histHtml}${trendHtml}
    </div>`;
  }).join('');
  return `<details style="margin:8px 0"><summary>Player profiles consulted (${profiles.length}: ${esc(profiles.map(p => p.name).join(', '))})</summary>${cards}</details>`;
}

function researchLeads(leads) {
  if (!leads?.length) return '';
  const labels = { strong: 'Strong', weak: 'Weak', unrated: 'Unrated' };
  return `<details open><summary>Research leads (${leads.length})</summary>
    <p class="quiet small">Jev rates relevance to your idea. Check these leads before citing them.</p>
    ${leads.map(({ strength, kind, title, url, text }) => {
      const host = title && url && URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '';
      const label = esc(title || kind);
      const target = url ? `<a href="${href(url)}" target="_blank" rel="noopener noreferrer">${label}</a>` : label;
      const detail = title ? host : text;
      return `<p class="small"><span class="badge ${strength === 'strong' ? 'badge-info' : 'badge-warn'}">${labels[strength]}</span> ${target}${detail ? ` <span class="quiet">· ${esc(detail)}</span>` : ''}</p>`;
    }).join('')}</details>`;
}

function preview({ title, details, sources, leads, warnings, reviewed, editorial, mediaReadiness, franchises, profiles, sourceCoverage }, name) {
  const count = reviewed === null ? 'Jev unavailable' : reviewed ? 'Jev screened ' + reviewed + (reviewed === 1 ? ' record' : ' records') : 'No matching records';
  return `<div class="row small"><b>${name} suggestion</b><span class="quiet">${count}</span></div>
    ${renderEditorialBadges(editorial, mediaReadiness)}
    <h2>${esc(title)}</h2><p class="pitch">${esc(details)}</p>
    ${researchLeads(leads)}
    ${renderFranchiseNotes(franchises)}
    ${renderMediaDetails(mediaReadiness)}
    ${renderSourceCoverage(sourceCoverage?.map(s => s.name === 'Web Search' ? { ...s, name: 'Web reporting' } : s))}
    ${renderPlayerProfiles(profiles)}
    ${warnings.filter(w => !details.startsWith('Needs review — ' + w)).map(w => `<p class="small"><b>${esc(w)}</b></p>`).join('')}
    ${sources.length ? `<details><summary>Sources (${sources.length})</summary>${sources.map(({ kind, text, url }, i) =>
      `<p class="small">[${i + 1}] ${url ? `<a href="${href(url)}" target="_blank" rel="noopener noreferrer">${esc(kind)}</a>` : esc(kind)} · ${esc(text)}</p>`).join('')}</details>` : ''}
    <div class="row"><button type="button" class="main">Use suggestion</button><button type="button" class="plain">Dismiss</button></div>`;
}

export function wireRefinement(form) {
  const save = $('button', form), { title, body } = form.elements;
  if (save.parentElement === form) {
    const row = document.createElement('div');
    row.className = 'row';
    save.replaceWith(row);
    row.append(save);
  }
  const button = document.createElement('button'), triageBtn = document.createElement('button'), panel = document.createElement('section');
  button.type = 'button';
  triageBtn.type = 'button';
  const select = document.createElement('select');
  select.setAttribute('aria-label', 'Idea writer');
  select.style.width = 'auto';
  const modelSelect = document.createElement('select');
  modelSelect.setAttribute('aria-label', 'Idea model');
  modelSelect.className = 'model-select';
  const initialWriter = savedWriter();
  wireWriterModel(select, modelSelect, { initialWriter, initialModel: savedModel(initialWriter) });
  button.textContent = 'Refine idea';
  triageBtn.textContent = 'Quick check (Jev)';
  save.after(select, modelSelect, button, triageBtn);
  panel.className = 'refinement';
  panel.setAttribute('aria-live', 'polite');
  panel.hidden = true;
  form.append(panel);
  const clear = () => { panel.hidden = true; panel.replaceChildren(); };
  const set = (idea, rows, metaPatch = null) => {
    title.value = idea.title;
    body.value = idea.body;
    body.rows = rows;
    if (metaPatch) applyFieldsToForm(form, metaPatch);
  };
  form.addEventListener('input', () => { if (!button.disabled && !triageBtn.disabled) clear(); });
  triageBtn.onclick = async () => {
    const original = formData(form);
    panel.hidden = false;
    if (!original.title.trim() && !original.body.trim()) {
      panel.textContent = 'Write an idea or a few details first.';
      title.focus();
      return;
    }
    triageBtn.disabled = button.disabled = true;
    panel.textContent = 'Jev is consulting player profiles, News, History, Trends, Wikipedia, Web & NBA Warehouse / BRef…';
    try {
      const id = form.closest('details[data-id]')?.dataset.id || '';
      const r = await trackBusy(() => api('ideas/triage', { ...original, ...(id && { id }) }));
      if (!form.isConnected) return;
      const pillLabel = r.pillar?.choice ? (PILLAR_LABELS[r.pillar.choice] || r.pillar.choice) : '';
      const applyMeta = extractAppliedMeta(r, r.mediaReadiness);
      const canApply = Object.keys(applyMeta).length > 0;
      const pill = r.pillar?.choice
        ? `Suggested series family: <b>${esc(pillLabel)}</b> (${Math.round((r.pillar.confidence || 0) * 100)}%)${r.series?.choice ? ` · Series: <b>${esc(r.series.choice)}</b> (${Math.round((r.series.confidence || 0) * 100)}%)` : ''}${r.dailySlot ? ` · Slot: <b>${esc(SLOT_LABELS[r.dailySlot] || r.dailySlot)}</b>` : ''}${canApply ? ` <button type="button" class="plain" data-apply-triage>${id ? 'Apply & save' : 'Apply'}</button>` : ''}`
        : '';
      const badges = renderEditorialBadges(r, r.mediaReadiness);
      const mediaLine = renderMediaDetails(r.mediaReadiness);
      const franchiseLine = renderFranchiseNotes(r.franchises);
      const gaps = r.coachingGaps?.length
        ? `<p class="small quiet"><b>Hook tips:</b> ${r.coachingGaps.map(esc).join(' ')}</p>`
        : '';
      const dups = !r.jevChecked
        ? '<p class="small quiet">Jev unavailable — duplicate & Viral DNA checks were skipped.</p>'
        : r.duplicates?.length
          ? `<p class="small"><b>Overlap radar:</b> ${r.duplicates.map(d => `${esc(d.title)} (${d.level}, ${Math.round(d.score * 100)}%)`).join(' · ')}</p>`
          : '<p class="small quiet">No close duplicates in open ideas or recent posts.</p>';
      const stat = r.statCheck
        ? `<p class="small"><b>Stat check:</b> <span class="badge ${r.statCheck.verdict === 'confirmed' ? 'badge-ok' : r.statCheck.verdict === 'debunked' ? 'badge-bad' : 'badge-warn'}">${esc(r.statCheck.verdict)}</span>${r.statCheck.confidence ? ` (${Math.round(r.statCheck.confidence * 100)}%)` : ''}</p>${(r.statCheck.evidence || []).map(e => `<p class="small">${e.url ? `<a href="${href(e.url)}" target="_blank" rel="noopener">${esc(e.kind)}</a>` : esc(e.kind)} · ${esc(e.text)}</p>`).join('')}`
        : '';
      panel.innerHTML = `<div class="row small"><b>Jev quick check</b><span class="quiet">${esc(r.recommendation || '')}</span></div>${badges}${pill ? `<p class="small">${pill}</p>` : ''}${franchiseLine}${mediaLine}${renderSourceCoverage(r.sourceCoverage)}${renderPlayerProfiles(r.profiles)}${gaps}${dups}${stat}<div class="row"><button type="button" class="plain" data-close-triage>Dismiss</button></div>`;
      const apply = $('[data-apply-triage]', panel);
      if (apply) {
        apply.onclick = async () => {
          applyFieldsToForm(form, applyMeta);
          if (id) {
            const saved = await act(apply, () => api('idea', { id, ...formData(form) }), 'Applied & saved');
            if (!saved) return;
            syncSummaryMeta(form, saved);
            apply.replaceWith('Applied & saved');
            reload();
          } else {
            apply.replaceWith('Applied');
            toast('Applied to form');
          }
        };
      }
      $('[data-close-triage]', panel).onclick = () => { clear(); triageBtn.focus(); };
    } catch (e) { panel.textContent = e.message; }
    finally { triageBtn.disabled = button.disabled = false; }
  };
  button.onclick = async () => {
    const original = formData(form), rows = body.rows;
    panel.hidden = false;
    if (!original.title.trim() && !original.body.trim()) {
      panel.textContent = 'Write an idea or a few details first.';
      title.focus();
      return;
    }
    button.disabled = select.disabled = modelSelect.disabled = true;
    const writer = select.value, model = modelSelect.value, name = select.selectedOptions[0]?.text || writer;
    rememberWriter(writer, model);
    panel.textContent = `Jev and ${name} are consulting player profiles, News, History, Trends, Wikipedia, Web & Warehouse/BRef…`;
    try {
      const result = await trackBusy(() => api('ideas/refine', { ...original, writer, ...(model && { model }) }));
      if (!form.isConnected) return;
      if (JSON.stringify(original) !== JSON.stringify(formData(form))) {
        panel.textContent = 'Your idea changed. Refine again to include your edits.';
        return;
      }
      panel.innerHTML = preview(result, name);
      $('.plain', panel).onclick = () => { clear(); button.focus(); };
      $('.main', panel).onclick = () => {
        const appliedMeta = extractAppliedMeta(result.editorial, result.mediaReadiness);
        const origMeta = Object.fromEntries(META_FIELDS.map(k => [k, original[k] ?? '']));
        set(result, 9, appliedMeta);
        panel.innerHTML = 'Suggestion & taxonomy applied. Edit or click Save changes when ready. <button type="button" class="plain">Undo</button>';
        const undo = $('button', panel);
        undo.onclick = () => { set(original, rows, origMeta); clear(); title.focus(); };
        undo.focus();
      };
    } catch (e) { panel.textContent = e.message; }
    finally { button.disabled = select.disabled = false; modelSelect.disabled = !select.value; }
  };
}
