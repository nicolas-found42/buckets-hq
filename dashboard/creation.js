import { $, $$, api, esc, href, act, dialog, formData, live, reload, toast } from './app.js';
import { wireWriterModel } from './writers.js';
import { exported, slideStrip } from './plan.js';

const money = (n, digits = 2) => Number.isFinite(n) ? '$' + n.toFixed(digits) : 'Unavailable';
const when = time => new Date(time).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
export function spending(u) {
  return u ? `Jev · ${u.requests} requests · ${money(u.cost, 4)} on OpenRouter · ${u.go} on Go${u.byStage ? ' · ' + Object.entries(u.byStage).map(([k,n]) => k.replaceAll('_',' ') + ' ' + n).join(' · ') : ''}${u.limited ? ' · Limit reached' : ''}${u.failed ? ' · ' + u.failed + ' incomplete' : ''}` : '';
}
function account({ router, go, at }) {
  const metric = (name, value, detail) => `<div><span class="small quiet">${esc(name)}</span><strong>${esc(value)}</strong><span class="small quiet">${esc(detail)}</span></div>`;
  return `<div class="head"><h2>Jev usage</h2><div class="row small quiet">Updated ${esc(when(at))}<button class="plain" id="refresh-usage">Refresh</button></div></div>
    <div class="balances">${metric('OpenRouter', money(router.remaining), Number.isFinite(router.used) ? money(router.used) + ' used by this key' : 'Available credit')}
    ${go.length ? go.map(w => metric('OpenCode Go · ' + w.name, Number(w.left.toFixed(2)) + '% left', w.reset ? 'Resets ' + when(w.reset) : 'Remaining')).join('') : metric('OpenCode Go', 'Unavailable', 'Check KeyDeck')}</div>
    <p class="small quiet">Jev uses OpenRouter first, then Go if credit runs out. Your chosen writer never switches automatically.</p>`;
}
export function generationExtras() {
  const el = $('#usage');
  const refresh = async () => {
    el.textContent = 'Checking Jev balances…';
    try {
      el.innerHTML = account(await api('usage'));
      $('#refresh-usage', el).onclick = refresh;
    } catch { el.innerHTML = 'Balances unavailable. <button class="plain">Try again</button>'; $('button', el).onclick = refresh; }
  };
  refresh();
  $('#limits').onclick = b => act(b.currentTarget, async () => {
    const s = await api('creation-settings');
    dialog('Creation settings', `<form id="limits-form"><div class="row writer-row"><label>Daily writer<select name="dailyWriter"></select></label><label>Daily model<select name="dailyModel"></select></label></div>
      <p>Manual requests always use the writer and model you choose for that draft.</p>
      <label>Maximum Jev requests per draft, recheck or wording fix<input required type="number" min="0" max="100" name="jevRequests" value="${s.jevRequests}"></label>
      <label>Stop after this much OpenRouter spend ($)<input type="number" required min="0" max="10" step=".01" name="jevDollars" value="${s.jevDollars}"></label>
      <p class="small">Limits apply between calls. The last call can cross the dollar amount. Automatic fixes share the draft allowance. Zero turns off Jev for drafts and rechecks. News, refinement and reference grading have separate usage.</p><button class="main">Save settings</button></form>`, d => {
      const form = $('#limits-form', d);
      wireWriterModel(form.elements.dailyWriter, form.elements.dailyModel, {
        initialWriter: s.dailyWriter || '',
        initialModel: s.dailyModel || '',
        includeBlank: true,
        blankLabel: 'Choose before running',
        rememberPerWriter: false,
      });
      form.onsubmit = e => {
        e.preventDefault();
        act($('button', form), async () => {
          const v = formData(form);
          await api('creation-settings', {
            dailyWriter: v.dailyWriter,
            dailyModel: v.dailyWriter ? (v.dailyModel || '') : '',
            jevRequests: +v.jevRequests,
            jevDollars: +v.jevDollars,
          });
          d.close(); toast('Creation settings saved');
        });
      };
    });
  });
  $('#compare').onclick = () => {
    const drafts = live().posts.filter(x => x.status === 'draft' && !x.shelf && !x.hosted && !x.attempt && x.export?.files?.length && !x.staleSlides);
    const pairs = drafts.flatMap((x, i) => drafts.slice(i + 1).filter(y => x.idea && x.idea === y.idea && x.material !== y.material).map(y => [x,y]));
    if (!pairs.length) return dialog('Compare drafts', '<p>Make another execution of the same idea, then return here to compare both versions without seeing their authors. This never starts a request.</p>');
    const compare = i => {
      const pair = [...pairs[i]];
      if (Math.random() < .5) pair.reverse();
      const vote=(field,label)=>`<label>${label}<select data-facet="${field}"><option value="">Skip</option><option value="0">A</option><option value="1">B</option><option value="both">Both</option><option value="neither">Neither</option><option value="tie">Tie</option></select></label>`;
      dialog('Compare drafts', `<p>${i+1} of ${pairs.length} · Which cover would make you stop?</p>
        <div class="blind-covers">${pair.map((x,j)=>{
          const f=x.export.files[0];
          return `<div><h2>Version ${'AB'[j]}</h2><img src="${exported(x,f.poster||f.file)}" alt="Cover ${'AB'[j]}"></div>`;
        }).join('')}</div>
        <div class="row">${vote('cover','Cover')}<button id="see-story">Show full posts</button></div>
        <section id="blind-story" hidden>
        <p>Swipe through both posts. What did you learn or remember before reading the captions?</p>
        ${pair.map((x,j)=>`<h2>Version ${'AB'[j]}</h2>${slideStrip(x)}`).join('')}
        <div class="row">${vote('design','Design')}${vote('sequence','Progression')}${vote('humor','Humor')}</div>
        <button id="see-caption">Reveal captions</button></section>
        <section id="blind-final" hidden>
        ${pair.map((x,j)=>`<h2>Version ${'AB'[j]}</h2><p class="pre">${esc(x.fullCaption)}</p><button data-prefer="${j}">Prefer ${'AB'[j]}</button>`).join('')}
        <div class="row"><button data-prefer="both">Both good</button><button data-prefer="neither">Neither</button><button data-prefer="tie">No meaningful difference</button></div>
        <label>Optional reason<select id="why"><option value="">Skip</option>${live().editorial.reasonsList.map(r=>`<option>${esc(r)}</option>`).join('')}</select></label>
        <p id="result" role="status"></p></section>${pairs.length>1?'<button id="next-pair">Next pair</button>':''}`,d=>{
        for (const [button,panel] of [['see-story','blind-story'],['see-caption','blind-final']]) {
          $('#'+button,d).onclick=()=>{
            $('#'+button,d).hidden=true;
            const el=$('#'+panel,d);
            el.hidden=false;
            el.scrollIntoView({block:'start'});
          };
        }
        $$('[data-prefer]',d).forEach(b => b.onclick = () => act(b, async () => {
          const choice = pair[+b.dataset.prefer], winner = choice || pair[0];
          const facets=Object.fromEntries($$('[data-facet]',d).filter(x=>x.value).map(x=>[x.dataset.facet,pair[+x.value]?.id||x.value]));
          await api('preference', { facets, outcome:choice ? 'preferred' : b.dataset.prefer, reason:$('#why',d).value, id: winner.id, other: pair.find(x => x !== winner).id, versions: Object.fromEntries(pair.map(x => [x.id,x.version])) });
          await reload();
          if (!$('#result',d)) return;
          $('#result',d).textContent = 'Saved. ' + pair.map((x,j) => 'AB'[j] + ' was ' + (x.writer || 'manual')).join(' · ');
          $$('[data-prefer]',d).forEach(x => x.hidden = true);
        }));
        if ($('#next-pair',d)) $('#next-pair',d).onclick = () => compare((i + 1) % pairs.length);
      });
    };
    compare(0);
  };
}

const kinds = {
  quote: 'Quote & attribution', measurement: 'Listed size', calculation: 'Calculation',
  codes: 'Location & codes', identity: 'Player background', statistic: 'Statistic', fact: 'Reported fact',
  mixed: 'Factual premise', prompt: 'Reader prompt', prediction: 'Prediction', scenario: 'Hypothetical', opinion: 'Opinion',
};
const actions = {
  insufficient: ['Needs a source', 'Add a record for this detail or remove the unsupported part.'],
  conflict: ['Contradiction', 'Compare the wording with the records and correct the mismatch.'],
  ambiguous: ['Needs judgment', 'The evidence check was inconclusive. Verify the premise or make the fictional setup clearer.'],
  uncertain: ['Earlier review', 'Recheck to separate factual premises from creative copy.'],
  unchecked: ['Not checked', 'Retry the check or verify this wording manually.'],
};
const guidance = {
  quote: 'Compare the speaker, exact words and context with the original interview.',
  statistic: 'Check the game or career record in NBA Warehouse first. Use Basketball-Reference for missing fields.',
  measurement: 'Compare the measurement and units with the player’s listed profile.',
  codes: 'Check the country and its dialing code together.',
  calculation: 'Verify both inputs in the records, then recalculate in the same units.',
  identity: 'Confirm the player’s team, country or league in a roster or profile.',
};
function records(item) {
  const sources = item.evidence || (item.url ? [item] : []);
  if (!sources.length) return '';
  return `<details class="records"><summary>Records consulted (${sources.length})</summary>
    ${sources.map(({url, title, authority, excerpt}, i) => {
      const label = esc(authority || title || url || 'Record ' + (i + 1));
      return `<details><summary>${label}</summary>${url ? `<a target="_blank" rel="noopener" href="${href(url)}">Open record</a>` : ''}<p>${esc(excerpt)}</p></details>`;
    }).join('')}</details>`;
}

function reviewGroup(label, rows, tone, open) {
  if (!rows.length) return '';
  const sections = new Map();
  for (const { item, claim } of rows) {
    if (!sections.has(item)) sections.set(item, []);
    sections.get(item).push(claim);
  }
  return `<details class="review-group ${tone}" ${open ? 'open' : ''}><summary>${label} (${rows.length})</summary>
    ${[...sections].map(([item, claims]) => `<section><h3>${esc(item.where)}</h3><div>
      ${claims.map(c => {
        const action = tone === 'attention' && (actions[c.result] || actions.unchecked);
        const advice = c.result !== 'unchecked' && guidance[c.kind];
        return `<div class="review-line"><b>${esc(kinds[c.kind] || 'Wording')}</b><div>
          ${action ? `<strong class="${c.result === 'conflict' ? 'state bad' : 'caution'}">${esc(action[0])}</strong> ` : ''}${esc(c.text)}
          ${action ? `<p>${esc(advice || action[1])}</p>` : ''}
          ${(c.conversions || []).map(x => `<p class="quiet">${esc(x)}</p>`).join('')}
          </div></div>`;
      }).join('')}
      ${tone === 'creative' ? '' : records(item)}
    </div></section>`).join('')}</details>`;
}

export function report(post) {
  const v = post.reviewCurrent === false ? null : post.verification, p = post.production;
  if (!p) return '';
  const revisions = p.revisions || [], latest = post.readiness?.current === false ? null : post.readiness?.studio ? p.studioReview : revisions.at(-1);
  const rows = (v?.items || []).flatMap(item => (item.claims || [item]).map(claim => ({ item, claim })));
  const facts = rows.filter(r => r.claim.result === 'supported');
  const creative = rows.filter(r => r.claim.result === 'opinion');
  const flagged = rows.filter(r => !['supported','opinion'].includes(r.claim.result));
  const notes = [...new Set([...(latest?.creative?.genre?.feedback || []), ...(latest?.creative?.phone?.feedback || []), ...(latest?.art?.feedback || latest?.visual || []), ...(latest?.editorial || []), ...(latest?.rubric?.feedback || [])])];
  const earlier = v?.items?.some(i => !i.claims);
  const summary = post.readiness?.label || (post.reviewIssue ? 'Needs attention' : v?.owner ? 'Reviewed by you' : 'Wording checked');
  return `<details class="draft-review"><summary>Draft review · <span class="review-status">${summary}</span><span class="unsaved" hidden>Save changes to review this version</span></summary>
    <div class="saved-review">
    ${post.status === 'draft' && !post.attempt && !post.hosted ? `<div class="row"><label>Editorial feedback<select id="feedback"><option value="">Optional reason</option>${live().editorial.reasonsList.map(r => `<option>${esc(r)}</option>`).join('')}</select></label><button id="record-feedback">Record feedback</button>${post.idea ? '<button id="keep-execution">Mark idea used</button>' : ''}</div>` : ''}
    ${p.commission ? `<details open><summary>Editorial brief</summary><dl>${['intent','discovery','promise','reveal','proof','visual','objection','ending','failure'].filter(k => p.commission[k]).map(k => `<dt><b>${esc(k[0].toUpperCase() + k.slice(1))}</b></dt><dd>${esc(p.commission[k])}</dd>`).join('')}</dl></details>` : ''}
    ${post.readiness ? `<p>${esc(post.readiness.facts)} · Promise ${esc(post.readiness.promise)} · Export ${post.readiness.exported ? 'current' : 'needed'}</p><ul>${post.readiness.issues.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
    ${post.reviewIssue && !post.readiness ? `<p class="warn">${esc(post.reviewIssue)}</p>` : ''}
    ${earlier ? '<p>Previous slide-level review. Check facts again for a breakdown by claim.</p>' : ''}
    ${v?.owner ? '<p>You confirmed this version. Earlier findings are shown for reference.</p>' : ''}
    ${!earlier && facts.length ? '<p>For lines that mix fact and fiction, the check covers only the labeled detail.</p>' : ''}
    ${reviewGroup('Needs attention', flagged, 'attention', !earlier && !v?.owner)}
    ${reviewGroup('Supported facts', facts, 'verified', !flagged.length && !earlier)}
    ${reviewGroup('No source needed', creative, 'creative', !facts.length && !flagged.length)}
    ${v?.sourceUse?.sites?.length ? `<p class="small"><b>Reporting used</b> · ${esc(v.sourceUse.sites.join(' · '))}</p>` : ''}
    </div>
    ${notes.length ? `<details><summary>Visual and editorial notes from generation (${notes.length})</summary><ul>${notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''}
    <details><summary>Review history · ${revisions.length} ${revisions.length === 1 ? 'review' : 'reviews'}</summary>
      ${revisions.filter(r => r.snapshot).map((r,i) => `<details><summary>Version ${i+1} · ${r.snapshot.ref === p.bestVersion ? 'Best checks' : esc(r.repair || 'Saved')}</summary>
        ${slideStrip({...post, archiveVersion:r.snapshot.version, export:r.snapshot})}
        <p class="pre">${esc(r.snapshot.caption)}</p><p>${esc(r.decision || r.repair || '')}</p>
        ${post.status === 'draft' ? `<button data-recover="${esc(r.snapshot.ref)}">Copy to a new draft</button>` : ''}</details>`).join('')}
      <p>${esc(p.board?.direction)}</p><p>${esc(p.model)} · ${esc(spending(p.usage))}</p>
      ${(p.rechecks || []).map(r => `<p class="small">${esc(when(r.at))} · ${r.owner ? 'Owner review' : esc(spending(r))}</p>`).join('')}
    </details>
    ${post.status === 'draft' ? `<div class="row">${post.reviewIssue ? '<button id="fix-wording" class="main">Fix open lines</button>' : ''}<button id="recheck">Check facts again</button><button id="verified" class="plain">I verified the facts myself</button></div>` : ''}</details>`;
}
