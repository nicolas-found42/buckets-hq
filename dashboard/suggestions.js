// Suggestions are not ideas yet. They stay in their own folded panel on the Ideas page, listed once each,
// until the owner saves or dismisses them.
import { $, $$, act, api, esc, href, live, reload, toast } from './app.js';

const SLOTS = { meme: 'Meme', news: 'News', third_post: 'History, player or debate', culture_feature: 'Culture feature' };
const MEDIA = { local_ready: 'Local candidates · check crop', partial: 'Incomplete coverage', video_lead: 'YouTube lead only', video_ready: 'YouTube lead only', cached_ready: 'Photo found', needs_sourcing: 'Needs a photo' };
const isDebate = p => ['PARTY_LINE_BIPOLAR', 'PARTY_LINE_TOSSUP'].includes(p.controversy?.kind);
const KINDS = {
  all: ['All', () => true],
  media: ['Local candidates', p => p.mediaReadiness?.level === 'local_ready'],
  collision: ['News meets archive', p => ['collision', 'bisociation'].includes(p.sourceKind)],
  debate: ['Debates', isDebate],
};
const count = data => data?.pitches?.length || 0;

const payload = p => ({
  title: p.title, body: p.body, pillar: p.pillar || 'talk', series: p.series || p.format || '', slot: p.dailySlot || '',
  need: p.userNeed || '', shelfLife: p.shelfLife || '', angle: p.hookArchetype || '', sourceKind: p.sourceKind || '',
  mediaReady: p.mediaReadiness?.level || '', research: p.story ? { story:p.story, records:p.research?.records, media:p.mediaReadiness?.coverage } : undefined, suggestion: p.id,
});

function row(p, slot) {
  const links = (p.sources || []).filter(x => x.url);
  const about = [p.series || p.format, MEDIA[p.mediaReadiness?.level], isDebate(p) && 'Debate', p.shelfLife?.replace(/_/g, ' ')].filter(Boolean).join(' · ');
  return `<li data-suggestion="${esc(p.id)}" data-kinds="${Object.keys(KINDS).filter(k => KINDS[k][1](p)).join(' ')}"><div>
    <b>${esc(p.title)}</b>${slot ? ` <span class="badge badge-info">Pick for ${esc(SLOTS[slot] || slot)}</span>` : ''}
    <p class="quiet small">${esc(about)}</p>
    ${p.story ? `<p class="small"><b>Investigate</b> · ${esc(p.story.question)}</p>` : ''}
    ${p.mediaReadiness?.coverage?.missing?.length ? `<p class="small">Missing imagery · ${esc(p.mediaReadiness.coverage.missing.join(', '))}</p>` : ''}
    <p class="small">${esc(String(p.body || '').split('\n')[0].slice(0, 220))}</p>
    ${links.length ? `<details class="small"><summary>${links.length} ${links.length === 1 ? 'source' : 'sources'}</summary>${links.map(x => `<a href="${href(x.url)}" target="_blank" rel="noopener">${esc(x.label)}</a>`).join('<br>')}</details>` : ''}
    </div><div class="row"><button type="button" data-save="${esc(JSON.stringify(payload(p)))}" aria-label="Save to your ideas: ${esc(p.title)}">Save</button>
    <button type="button" class="plain" data-dismiss aria-label="Dismiss: ${esc(p.title)}">Dismiss</button></div></li>`;
}

function list(data) {
  if (!count(data)) return `<p class="quiet">${data?.generatedAt ? 'Nothing left to review. Press <b>Suggest ideas</b> for more.' : 'Press <b>Suggest ideas</b> to look through the news, trends, recent games, the archive, your photos and fan comments.'}</p>`;
  const slots = new Map(Object.entries(data.dailyMix || {}).filter(([, p]) => p).map(([slot, p]) => [p.id, slot]));
  const held = data.heldForResearch?.length;
  // The day's picks lead the same list. They used to be repeated in a grid above it.
  const rows = [...data.pitches].sort((a, b) => slots.has(b.id) - slots.has(a.id)).map(p => row(p, slots.get(p.id)));
  return `<div class="row small"><label>Show <select id="suggestion-kind">${Object.entries(KINDS).map(([k, [label, test]]) => `<option value="${k}">${label} (${data.pitches.filter(test).length})</option>`).join('')}</select></label>
    <span class="quiet">Best of ${data.screened} leads${data.jevChecked ? '' : ', unranked because Jev is off'}${held ? `. ${held} held back until there is more reporting` : ''}</span>
    <button type="button" class="plain" id="dismiss-shown">Dismiss all shown</button></div>
    <ul class="list">${rows.join('')}</ul>`;
}

const kept = 'suggestions-open';
let pendingGenerate = null;
export const suggestionsPanel = data => `<details class="suggestions"${localStorage.getItem(kept) === 'yes' ? ' open' : ''}>
  <summary>Suggestions · <span id="suggestion-count">${count(data)}</span> to review</summary>
  <p class="small">These aren't in your ideas. Save the ones you want and dismiss the rest. Each run brings ideas you haven't been shown.</p>
  <div class="row"><label>Look in <select id="suggestion-focus">
    <option value="all">All sources</option><option value="live">News, trends and games</option><option value="warehouse">Archive</option>
    <option value="collisions">News meets archive</option><option value="media">Photos and clips</option><option value="debates">Debates</option>
  </select></label><button type="button" class="main" id="suggest">Suggest ideas</button></div>
  <div id="suggestion-list" aria-live="polite">${list(data)}</div></details>`;

/** `onSaved` shows the new idea in the owner's list. It answers false when it can't redraw the page right now. */
export function wireSuggestions(el, onSaved) {
  const panel = $('.suggestions', el), out = $('#suggestion-list', el);
  const shown = () => $$('[data-suggestion]:not([hidden])', out);
  const filter = () => {
    const kind = $('#suggestion-kind', out)?.value || 'all';
    $$('[data-suggestion]', out).forEach(li => { li.hidden = !li.dataset.kinds.split(' ').includes(kind); });
  };
  // The page state holds the only copy of the list, so nothing already handled can come back.
  const refresh = async at => {
    const kind = $('#suggestion-kind', out)?.value;
    await reload();
    const data = live().generatedIdeas;
    out.innerHTML = list(data);
    $('#suggestion-count', el).textContent = count(data);
    if (kind && $('#suggestion-kind', out)) { $('#suggestion-kind', out).value = kind; filter(); }
    if (at === undefined) return;
    const rows = shown();
    (rows.length ? $('button', rows[Math.min(at, rows.length - 1)]) : $('#suggest', el)).focus({ preventScroll: true });
  };
  panel.ontoggle = () => localStorage.setItem(kept, panel.open ? 'yes' : 'no');
  out.onchange = e => { if (e.target.id === 'suggestion-kind') filter(); };
  out.onclick = async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const li = b.closest('[data-suggestion]'), at = Math.max(0, shown().indexOf(li));
    if (b.dataset.save) {
      if (!await act(b, () => api('ideas', JSON.parse(b.dataset.save)), 'Saved to your ideas')) return;
      if (!await onSaved()) await refresh(at);
      return;
    }
    const ids = (li ? [li] : shown()).map(x => x.dataset.suggestion);
    if (await act(b, () => api('ideas/generated/dismiss', { ids }))) await refresh(at);
  };
  const suggestBtn = $('#suggest', el);
  const followGenerating = () => {
    if (!suggestBtn?.isConnected || suggestBtn.disabled) return;
    const was = suggestBtn.textContent;
    suggestBtn.disabled = true;
    suggestBtn.textContent = 'Working';
    const poll = async () => {
      if (!suggestBtn.isConnected) return;
      try {
        const status = await api(`ideas/generated?day=${encodeURIComponent(live().today)}`);
        if (!suggestBtn.isConnected) return;
        if (status?.generating) { setTimeout(poll, 2000); return; }
        suggestBtn.disabled = false;
        suggestBtn.textContent = was;
        await refresh();
      } catch {
        if (suggestBtn.isConnected) setTimeout(poll, 3000);
      }
    };
    setTimeout(poll, 1500);
  };
  if (pendingGenerate || live().generatedIdeas?.generating) followGenerating();
  suggestBtn.onclick = async e => {
    const focus = $('#suggestion-focus', el).value;
    const req = act(e.target, () => api('ideas/generate', { day: live().today, focus, limit: 12 }));
    pendingGenerate = req;
    const data = await req.finally(() => { if (pendingGenerate === req) pendingGenerate = null; });
    if (!data) return;
    const n = data.nothingNew ? 0 : count(data);
    toast(n ? `${n} new ${n === 1 ? 'suggestion' : 'suggestions'}` : 'Nothing new yet. Pull fresh data on News wire or look in another source.');
    if (out.isConnected) await refresh();
    else await reload().catch(() => {});
  };
}
