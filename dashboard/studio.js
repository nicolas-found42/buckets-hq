import { report } from './creation.js';
// The Studio: list of posts, and the slide editor. The preview uses the same templates as the export.
import { $, $$, esc, href, day, clock, file, api, act, toast, dialog, formData, reload, draw, guard, leaving, live, replaceRoute } from './app.js';
import { ask } from './shell.js';
import { fixWording, makePost, wireMaker } from './writer.js';
import { postCard } from './views.js';
import { approve, datedNote, exported, move, slideStrip, status, toReview } from './plan.js';
import { cleanTags, editorialNotes } from '/studio/editorial.mjs';
import { TEMPLATES, PILLARS, ART_NAMES, slidePosition, CLIP_SHAPES, clipArea, focusOf, slideHtml, toneFor, seriesOf } from '/studio/templates.mjs';
import { KINDS, LOOKS, inkOf, isKind, isOld, kindSlides, lookOf, rankLooks } from '/studio/looks.mjs';
import { plateFile } from '/studio/draw.mjs';
const LABEL = { feet: 'Feet from the rim', made: 'Makes', of: 'Tries', leftName: 'Left name', rightName: 'Right name', headline: 'Headline', big: 'Big word', series: 'Series and subject', to: 'To', from: 'From', message: 'Message', note: 'The fact under the slip', display: 'Screen text', number: 'Number', player: 'Player', context: 'What the number is', punch: 'Punchline', date: 'Date', lines: 'Other stories, one per line', tag: 'Tag', body: 'Text', source: 'Source', rows: 'Rows, one per line, split with |', category: 'Ad category', line: 'Small line', phone: 'Phone number', label: 'What it counts', year: 'Year', name: 'Name', caption: 'Text under the clip', wanted: 'Clip to look for', find: 'Search words for the clip', credit: 'Credit', answer: 'Red handwriting', quote: 'Quote', left: 'Left value', right: 'Right value', };
const LONG = new Set(['headline', 'message', 'body', 'punch', 'note', 'context', 'lines', 'rows', 'caption', 'wanted', 'line', 'display', 'label', 'date', 'quote', 'answer']);
const WRITER = { claude: 'Claude', codex: 'Codex' };
const CHECKS = ['Telephoned', 'Please call', 'Came to see you', 'Will call again', 'Returned your call', 'Urgent'];
const range = (n, l, v, min, max, step) => `<label>${l} <span class="num" data-v="${n}">${v}</span><input type="range" name="${n}" min="${min}" max="${max}" step="${step}" value="${v}"></label>`;

const shelves = { all: 'All posts', later: 'Saved for later', trash: 'Trash' };
function filingButtons(post) {
  if (post.status === 'posted' || post.hosted || post.attempt || post.sending) return '';
  const button = (action, label) => `<button class="plain" data-file="${action}" data-id="${esc(post.id)}">${label}</button>`;
  return `<div class="row filing">${post.shelf ? button('restore', 'Restore draft') : button('later', 'Save for later')}${post.shelf === 'trash' ? '' : button('trash', 'Delete')}</div>`;
}

function wireFiling(el, findPost, editor) {
  $$('[data-file]', el).forEach(button => button.onclick = () => {
    const shelf = button.dataset.file, post = findPost(button.dataset.id);
    const removing = shelf === 'trash', planned = ['queued', 'approved'].includes(post.status);
    const move = async (b, d) => {
      b.disabled = true;
      try {
        await api('shelf', { id: post.id, revision: post.revision, shelf, ...editor?.() });
        d?.close();
        await reload();
        if (editor) {
          guard();
          if (shelf === 'restore') await draw();
          else location.hash = 'studio';
        } else await draw({ keep: true });
        toast(removing ? 'Moved to Trash' : shelf === 'later' ? 'Saved for later' : 'Restored to Studio as a draft', false, removing ? 'recycle' : 'balloon');
      } catch (e) {
        if (d) $('[role="alert"]', d).textContent = e.message;
        else toast(e.message, true);
        b.disabled = false;
      }
    };
    if (!removing && !planned) return move(button);
    dialog(removing ? 'Delete this post?' : 'Save for later?', `
      <p><b>${esc(post.title)}</b></p>
      ${planned ? '<p>This takes the post off the publishing schedule.</p>' : ''}
      <p>${removing ? 'It will move to Trash in Studio. You can restore it as a draft. The original idea and media stay saved.' : 'You can restore it as a draft from Saved for later.'}</p>
      <p role="alert" class="state bad"></p>
      <div class="row"><button id="cancel-file" autofocus>Cancel</button><button id="confirm-file" class="main">${removing ? 'Move to Trash' : 'Save for later'}</button></div>`, d => {
      $('#cancel-file', d).onclick = () => d.close();
      const confirm = $('#confirm-file', d);
      confirm.onclick = () => move(confirm, d);
    });
  });
}

function filedPost(post) {
  return { html: `<p><a href="#studio/${post.shelf}">${shelves[post.shelf]}</a></p><h1>${esc(post.title)}</h1>
    <p class="quiet">Restore this draft to keep editing. It won’t be scheduled automatically.</p>
    ${filingButtons(post)}${post.staleSlides ? '<p>The slides have changed since the last export. Restore the draft to see your edits.</p>' : slideStrip(post)}<p class="pre">${esc(post.fullCaption)}</p>`,
    wire: el => wireFiling(el, () => post, () => ({})) };
}

export function studio(S, [id, n]) {
  if (id && !Object.hasOwn(shelves, id)) {
    const post = S.posts.find(x => x.id === id);
    if (!post) throw new Error('That post is gone.');
    return post.shelf ? filedPost(post) : editor(S, structuredClone(post), +n || 0);
  }
  const tab = id || 'all', inTab = key => S.posts.filter(x => (x.shelf || 'all') === key);
  const posts = inTab(tab), days = [...new Set(posts.map(x => x.date))];
  const tabs = Object.entries(shelves).map(([key, label]) => `<a href="#studio${key === 'all' ? '' : '/' + key}"${key === tab ? ' aria-current="page"' : ''}>${label} · ${inTab(key).length}</a>`).join('');
  const card = x => postCard(x, { actions: filingButtons(x) });
  return { html: `<div class="head"><h1>Studio</h1><button class="main" id="new">New post</button></div>
    <div class="row shelves">${tabs}</div>
    ${days.map(d => `<h2>${d === S.today ? 'Today' : day(d)}</h2><ul class="grid" style="list-style:none">${posts.filter(x => x.date === d).map(card).join('')}</ul>`).join('') || '<div class="empty"><p>No posts here.</p></div>'}`,
    wire: el => { wireFiling(el, id => posts.find(x => x.id === id)); $('#new', el).onclick = () => dialog('New post', `<form id="f"><label>What is it about?<input name="title" required autofocus></label><label>Series family<select name="pillar">${Object.entries(PILLARS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</select></label><div class="row" style="margin-bottom:16px"><label>Date<input type="date" name="date" value="${S.today}" required></label><label>Time<input type="time" name="time" value="12:00"></label></div><button class="main">Create</button></form>`, d => { $('#f', d).onsubmit = async e => { e.preventDefault(); const r = await act($('button', e.target), () => api('new-post', formData(e.target))); if (r) { d.close(); await reload(); location.hash = `studio/${r.id}`; } }; }); } };
}

// Asks once, shows exactly what goes out, then follows the upload.
function confirmPublish(id) {
  const S = live(), x = S.posts.find(q => q.id === id), files = x.export?.files || [], bad = [...x.check.problems, ...(x.hosted ? ['Take this post out of the hosted schedule before publishing it now.'] : []), ...(x.attempt ? ['The last try may have gone through. The dashboard is checking with Instagram.'] : []), ...(x.status === 'skipped' ? ['This post is skipped. Bring it back as a draft first.'] : []), ...(S.connected ? [] : ['Instagram isn\'t connected.']), ...(S.config.metaAppLive ? [] : ['The Meta app isn\'t switched to Live, so only you would see the post. See "Connect Instagram" in README.md.'])];
  dialog('Publish to Instagram', `<p>This posts to <b>@${esc(S.config.handle)}</b> right now, for everyone to see. ${files.length} slides.</p>${slideStrip(x)}
    <p class="pre">${esc(x.fullCaption)}</p>${datedNote(x, S.today)}${x.check.notes.map(n => `<p class="quiet">${esc(n)}</p>`).join('')}${bad.length ? `<div class="warn">${bad.map(p => `<p>${esc(p)}</p>`).join('')}</div>` : ''}
    <p class="row" style="margin-top:18px"><button class="main" id="go"${bad.length ? ' disabled' : ''}>Publish now</button></p><p id="step" role="status" class="quiet"></p>`, d => {
    $('#go', d).onclick = async () => { show({ id, step: 'Checking the post' }); try { const p = await api('publish', { id, version: x.version }); show(p); if (p.step) follow(); else await finish(p); } catch (err) { await finish({ id, error: err.message }); } };
    api('publish').then(p => { if (p.step) { show(p); follow(); } }).catch(() => { });
  });
}
let timer = null, asking = false;
function show(p) { // in the dialog, when it's open
  const step = $('#step'), go = $('#go'); if (!step || !go) return;
  const running = !!p.step; go.disabled = running; go.textContent = running ? 'Publishing' : 'Publish now';
  step.textContent = p.error || (running ? `${p.step.replace(/\.$/, '')}. You can close this box.` : '');
}
async function finish(p) {
  clearInterval(timer); timer = null; show(p); await reload();
  // Once Instagram has it, or may have it, the button must not stay there to be pressed again.
  const x = live().posts.find(q => q.id === p.id), up = p.done || x?.status === 'posted'; if ($('#go') && (up || x?.attempt)) $('#dlg').close();
  if (up || p.error) toast(up ? 'Posted to Instagram' : p.error, !up);
  const again = () => { if (location.hash.includes(p.id) && leaving(true)) return draw({ keep: true }); }; if ($('#go')) $('#dlg').addEventListener('close', again, { once: true }); else await again();
}
/** Follows a running publish, also after the dialog is closed or the page is reloaded. */
export function follow() { timer ||= setInterval(async () => { if (asking) return; asking = true; try { const p = await api('publish'); if (p.step) show(p); else await finish(p); } catch { /* the next check tries again */ } finally { asking = false; } }, 2000); }

function editor(S, post, at) {
  let dirty = false, slides = post.slides, look = lookOf(post); at = Math.min(at, slides.length - 1); const tone = toneFor(post), ctx = i => ({ handle: S.config.handle, tone, series: seriesOf(post), ...look, ...slidePosition(slides, i), asset: file, plate: (photo, finish) => { const print = plateFile(photo, finish); return S.plates.includes(print) ? print : ''; }, fonts: '/brand/fonts', hole: !!slides[i].file });
  const cover = !post.staleSlides && post.export?.cover;
  const craftPath = rel => file(`posts/${post.id.slice(0, 10)}/${post.id.slice(11)}/${rel}`);
  const frame = (i, original = false) => {
    const s = slides[i];
    if (!original && !dirty && i === 0 && cover?.selected)
      return `<div class="frame"><img width="100%" alt="Exported DesignCraft cover" src="${esc(exported(post, post.export.files[0].file))}"></div>`;
    let h; try { h = slideHtml(s, ctx(i)); } catch (e) { h = esc(e.message); } return `<div class="frame">${s.type === 'clip' && s.file ? `<video src="${file(s.file)}#t=${+s.start || 0}" muted playsinline preload="metadata" style="top:${clipArea(s).y / 13.5}%;height:${clipArea(s).h / 13.5}%;object-position:${(s.cropX ?? .5) * 100}% ${(s.cropY ?? .5) * 100}%"></video>` : ''}<iframe title="Slide ${i + 1}" tabindex="-1" srcdoc="${esc(h)}"></iframe></div>`; };
  const scale = el => $$('.frame iframe', el).forEach(f => { f.style.transform = `scale(${f.parentElement.clientWidth / 1080})`; });
  const locked = post.status === 'posted', hosted = !!post.hosted, readOnly = locked || hosted;
  const hostedBusy = ['sending', 'checking'].includes(post.hosted?.state);
  const planned = hosted || ['approved', 'queued'].includes(post.status), review = toReview(S), spot = review.findIndex(x => x.id === post.id), before = review[spot < 0 ? -1 : spot - 1], after = review[spot + 1] || (spot < 0 ? review[0] : null), onward = review.find((x, i) => i > spot && x.id !== post.id) || review.find(x => x.id !== post.id);
  const coverPicker = !readOnly && post.status === 'draft' && !post.shelf && !post.attempt &&
    slides[0]?.type === 'cover' && slides[0].photo && slides[0].credit
    ? `<details id="cover-picker"><summary>${cover ? 'Compare covers · ' + (cover.selected ? 'DesignCraft' : 'Studio') + ' selected' : 'Try an editable DesignCraft cover'}</summary>
      ${cover ? `<div class="cover-pair">
        <div>${frame(0, true)}<button data-cover="studio"${!cover.selected ? ' disabled' : ''}>${!cover.selected ? 'Studio selected' : 'Use Studio'}</button></div>
        <div><div class="frame"><img width="100%" alt="DesignCraft version" src="${esc(craftPath(cover.jpg))}"></div>
        <button data-cover="craft"${cover.selected ? ' disabled' : ''}>${cover.selected ? 'DesignCraft selected' : 'Use DesignCraft'}</button></div>
      </div><p><a href="${esc(craftPath(cover.project))}" download>Editable project</a> · <a href="${esc(craftPath(cover.proof))}" download>PDF proof</a></p>
      <p class="quiet">Changing the slides or look returns the cover to Studio. The editable project stays in the post folder.</p>`
       : '<p>Use the same photo, headline and credit. Compare both versions before choosing. Requires DesignCraft on this Mac.</p><button data-cover="build">Make another cover</button>'}
      </details>` : '';
  const fields = s => TEMPLATES[s.type].fields.map(k => {
    if (k === 'art') return `<label>Drawing<select name="art"><option value="">None</option>${ART_NAMES.map(a => `<option value="${a}"${s.art === a ? ' selected' : ''}>${a}</option>`).join('')}</select></label>`;
    if (k === 'cutout') return s.photo ? `<label style="font-weight:400"><input type="checkbox" name="cutout"${s.cutout ? ' checked' : ''}${s.photo.startsWith('photos/') ? '' : ' disabled'}>Cut the subject out of its background</label>` : '';
    if (k === 'checks') return `<fieldset><legend>Boxes ticked</legend>${CHECKS.map(c => `<label><input type="checkbox" name="checks" value="${c}"${(s.checks || []).includes(c) ? ' checked' : ''}>${c}</label>`).join('')}</fieldset>`;
    if (k === 'photo') return `<label>Photo<select name="photo"><option value="">No photo</option>${S.assets.filter(a => a.kind === 'photo').map(a => `<option value="${esc(a.file)}"${a.file === s.photo ? ' selected' : ''}>${esc(a.title)}</option>`).join('')}</select></label>`;
    if (k === 'focus') { const [x, y] = String(focusOf(s)).split(' ').map(parseFloat); return s.photo ? range('fx', 'Photo left to right', x, 0, 100, 1) + range('fy', 'Photo up and down', y, 0, 100, 1) + (readOnly ? '' : '<p><button type="button" id="autofocus">Auto-focus face (Jev)</button></p>') : ''; }
    const v = k === 'rows' ? (s.rows || []).map(r => r.join(' | ')).join('\n') : k === 'lines' ? (s.lines || []).join('\n') : s[k] ?? '';
    return `<label>${LABEL[k] || k}${LONG.has(k) ? `<textarea name="${k}" rows="${k === 'rows' ? 7 : 2}">${esc(v)}</textarea>` : `<input name="${k}" value="${esc(v)}">`}</label>`;
  }).join('') + (s.type === 'clip' ? `<label>Clip<select name="file"><option value="">None yet</option>${S.assets.filter(a => a.kind === 'video').map(a => `<option value="${esc(a.file)}"${a.file === s.file ? ' selected' : ''}>${esc(a.title)}</option>`).join('')}</select></label>${s.file || hosted ? '' : `<p><a class="btn" href="#clips/for/${esc(post.id)}/${slides.indexOf(s)}">Find this clip</a></p>`}<label>Shape<select name="shape">${Object.entries(CLIP_SHAPES).map(([k, x]) => `<option value="${k}"${k === (s.shape || 'standard') ? ' selected' : ''}>${x.name}</option>`).join('')}</select></label>${s.file ? range('start', 'Start, in seconds', s.start || 0, 0, Math.max(0, Math.floor((S.assets.find(a => a.file === s.file)?.duration || 60) - 1)), .5) + range('duration', 'Length, in seconds', s.duration || 12, 2, 60, 1) + range('cropX', 'Crop left to right', s.cropX ?? .5, 0, 1, .01) + range('cropY', 'Crop up and down', s.cropY ?? .5, 0, 1, .01) + `<label style="font-weight:400"><input type="checkbox" name="mute"${s.mute ? ' checked' : ''}>No sound</label><p><button type="button" id="play">Play this part</button></p>` : ''}` : '');
  // Suggested looks first, then the rest. An older draft moves over when a look is picked.
  const others = S.posts.filter(x => x.id !== post.id && x.status !== 'skipped'), ideas = rankLooks({ ...post, recent: others }).slice(0, 3).map(x => x.look);
  const looks = () => { const option = k => `<option value="${k}"${k === look.look ? ' selected' : ''}>${esc(LOOKS[k].name)}</option>`, old = !slides.some(s => isKind(s.type));
    return `<div class="row" id="looks"><label>Look<select name="look">${look.look ? '' : `<option value="">${old ? 'Original design' : 'Choose a look'}</option>`}<optgroup label="Suggested">${ideas.map(option).join('')}</optgroup><optgroup label="All looks">${Object.keys(LOOKS).filter(k => !ideas.includes(k)).map(option).join('')}</optgroup></select></label>${look.look ? `<label>Colors<select name="ink">${Object.keys(LOOKS[look.look].inks).map(k => `<option value="${k}"${k === look.ink ? ' selected' : ''}>${esc(k[0].toUpperCase() + k.slice(1))}</option>`).join('')}</select></label>` : ''}</div>`; };
  const confirmLink = `<form class="row" id="done"><input name="permalink" type="url" placeholder="Link to the post" aria-label="Link to the post" required><button>Mark as posted</button></form>`;
  const posting = () => {
    if (locked) {
      const found = { dashboard: ' Published from here.', schedule: ' Went out on schedule.', queue: ' Went out from the queue.', caption: ' Found on Instagram by its caption.', cover: ' Found on Instagram by its cover.' };
      return `<p>Posted ${post.permalink ? `<a href="${href(post.permalink)}" target="_blank" rel="noopener">on Instagram</a>` : 'on Instagram'}.${found[post.foundBy] || ''}</p><button id="undo">Move back to draft</button>`;
    }
    if (hosted) {
      if (post.hosted.state === 'pending') return '<p>Keep Buckets HQ open until the hosted scheduler confirms this post.</p>';
      if (post.hosted.state === 'sending') return '<p>The hosted scheduler is sending this post to Instagram.</p>';
      if (post.hosted.state === 'checking') return `<p>The hosted scheduler is checking whether Instagram published this post. If you see it on Instagram, paste its link here.</p>${confirmLink}`;
      return '<p>This Mac can sleep. Take the post out of the hosted schedule before editing it, changing its time or publishing it yourself.</p>';
    }
    return `<p>Press <b>Approve</b> to put it in the queue or pick a time, or <b>Publish now</b>. You can also post it by hand from your phone. The dashboard then finds it on Instagram within a few minutes.</p><details><summary>It wasn't found</summary><p class="quiet">That can happen when both the caption and the cover were changed.</p>${confirmLink}</details>`;
  };
  const html = `<div class="head"><div class="row small"><a href="#studio">All posts</a>${before ? `<a href="#studio/${esc(before.id)}">Previous draft</a>` : ''}${after ? `<a href="#studio/${esc(after.id)}">Next draft</a>` : ''}${spot >= 0 ? `<span class="quiet">Draft ${spot + 1} of ${review.length}</span>` : ''}</div>${filingButtons(post)}</div>
    <div class="head"><h1>${esc(post.title)}</h1><div class="row"><button id="folder">Open files</button>${readOnly ? '' : `<button id="jev-gate">Check visuals & copy (Jev)</button><button class="plain" id="skip">${post.status === 'skipped' ? 'Bring back as a draft' : 'Skip this post'}</button>${post.status === 'draft' && !post.attempt ? '<button id="regen">Regenerate</button>' : ''}<button id="save">Save and export</button><button id="pub">Publish now</button>${post.status === 'skipped' ? '' : `<button class="main" id="ok">${planned ? 'Change when' : 'Approve'}</button>`}`}</div></div>
    <div id="gate-out" aria-live="polite"></div>
    <p>${locked ? '' : planned ? '' : `Planned for ${day(post.date)}, ${clock(post.time)}. `}${esc(post.format)}. <span id="st">${status(post)}</span>${planned && !hostedBusy ? ` <button class="plain" id="unplan">${post.status === 'queued' ? 'Take it out of the queue' : 'Take it off the schedule'}</button>` : readOnly ? '' : ' <button class="plain" id="move">Move</button>'}</p>${post.idea ? `<p class="quiet">Made${WRITER[post.writer] ? ` by ${WRITER[post.writer]}` : ''} from the idea <a href="#ideas/all/${esc(post.idea)}">${esc(S.ideas.find(i => i.id === post.idea)?.title || post.idea)}</a>.</p>` : ''}
    ${post.regeneratedFrom ? `<p><a href="#studio/${esc(post.regeneratedFrom)}">View original draft</a></p>` : ''}
    ${hosted && post.status === 'draft' ? '' : report(post)}
    <div id="maker" data-draft="${esc(post.id)}" hidden></div>
    ${post.missed && post.status === 'draft' ? `<div class="warn"><p>It didn't go out. ${esc(post.missed.why)}</p></div>` : ''}${planned && post.lastError ? `<div class="warn"><p>${hosted ? esc(post.lastError) : `The last try failed. ${esc(post.lastError)} It tries again in a few minutes.`}</p></div>` : ''}${post.attempt && !readOnly && !post.sending ? `<div class="warn"><p>Instagram didn't confirm the last try. ${post.attempt.live ? 'It did go up. This page finds its link by itself.' : 'The dashboard keeps checking, and won\'t send it again until it knows.'}</p><p><button id="nope">It isn't on Instagram</button></p></div>` : ''}
    ${post.check.problems.length ? `<div class="warn">${post.check.problems.map(x => `<p>${esc(x)}</p>`).join('')}</div>` : ''}${post.check.notes.map(x => `<p class="quiet">${esc(x)}</p>`).join('')}${post.note ? `<p class="quiet">${esc(post.note)}</p>` : ''}
    ${readOnly ? '' : `<form id="look" autocomplete="off">${looks()}<p class="small quiet" id="look-about">${look.look ? esc(LOOKS[look.look].about) : ''}</p></form>`}
    ${coverPicker}
    <div class="studio"><div class="strip" id="strip"></div><div class="big" id="big"></div><form id="f" autocomplete="off"></form></div>
    <div class="cols"><section><h2>Caption</h2><label>Text<textarea id="cap" rows="6"${readOnly ? ' disabled' : ''}>${esc(post.caption)}</textarea></label><label>Hashtags, up to 5<input id="tags" value="${esc((post.hashtags || []).join(' '))}"${readOnly ? ' disabled' : ''}></label><div class="row"><button id="copy">Copy caption</button>${readOnly ? '' : '<button id="savecap">Save caption</button>'}</div>${readOnly ? '' : '<div id="edit-tips" class="small quiet" style="margin-top:14px" aria-live="polite"></div>'}</section>
    <section><h2>Sources</h2>${post.sources?.length ? `<ul class="list">${post.sources.map(s => `<li><a href="${href(s.url)}" target="_blank" rel="noopener">${esc(s.label)}</a></li>`).join('')}</ul>` : '<p class="quiet">None listed.</p>'}${readOnly ? '' : '<details><summary>Add a source</summary><form id="src"><label>Name<input name="label" required></label><label>Link<input name="url" type="url" required></label><button>Add source</button></form></details>'}
    <h2>Posting</h2>${posting()}</section></div>`;
  return { html, wire: el => {
    const strip = $('#strip', el), big = $('#big', el), form = $('#f', el); let wait;
    const hash = () => replaceRoute(`#studio/${post.id}/${at}`);
    const paintStrip = () => { const had = strip.contains(document.activeElement); strip.innerHTML = slides.map((s, i) => `<button data-i="${i}" aria-current="${i === at}" aria-label="Slide ${i + 1}, ${TEMPLATES[s.type].name}">${frame(i)}<span class="n">${i + 1}</span></button>`).join('') + (readOnly ? '' : '<button id="plus">Add</button>'); scale(strip); $$('[data-i]', strip).forEach(b => b.onclick = () => { at = +b.dataset.i; hash(); paint(); }); if (had) $(`[data-i="${at}"]`, strip)?.focus(); const plus = $('#plus', strip); if (plus) plus.onclick = add; };
    const paintBig = () => { big.innerHTML = frame(at); scale(big); };
    const paintForm = () => { const s = slides[at]; form.innerHTML = `<h3 style="margin-bottom:14px">${at + 1}. ${TEMPLATES[s.type].name}</h3>${fields(s)}${readOnly ? '' : `<div class="row"><button type="button" data-m="-1"${at ? '' : ' disabled'}>Move earlier</button><button type="button" data-m="1"${at < slides.length - 1 ? '' : ' disabled'}>Move later</button><button type="button" class="plain" id="rm"${slides.length > 1 ? '' : ' disabled'}>Remove slide</button></div>`}`; if (readOnly) $$('input,textarea,select', form).forEach(i => { i.disabled = true; });
      $$('[data-m]', form).forEach(b => b.onclick = () => { const to = at + +b.dataset.m; [slides[at], slides[to]] = [slides[to], slides[at]]; at = to; touch(); paint(); ($(`[data-m="${b.dataset.m}"]:not(:disabled)`, form) || $('[data-m]:not(:disabled)', form))?.focus(); }); const rm = $('#rm', form); if (rm) rm.onclick = () => { const [gone] = slides.splice(at, 1), was = at; at = Math.min(at, slides.length - 1); touch(); paint(); $(`[data-i="${at}"]`, strip)?.focus(); toast(`Slide ${was + 1} removed. It is only final once you save.`); };
      const af = $('#autofocus', form);
      if (af) af.onclick = () => {
        const targetSlide = slides[at], origPhoto = targetSlide?.photo;
        if (!origPhoto) return;
        return act(af, async () => {
          const res = await api('photos/focus', { file: origPhoto, subject: post.subject || post.title });
          if (!slides.includes(targetSlide) || targetSlide.photo !== origPhoto) {
            toast('Slide changed before auto-focus finished — ignored.');
            return;
          }
          targetSlide.focus = res.focus;
          touch();
          if (slides[at] === targetSlide && af.isConnected) {
            const [nx, ny] = res.focus.split(' ').map(parseFloat);
            if ($('[name=fx]', form)) { $('[name=fx]', form).value = nx; $('[data-v="fx"]', form).textContent = nx; }
            if ($('[name=fy]', form)) { $('[name=fy]', form).value = ny; $('[data-v="fy"]', form).textContent = ny; }
            paintBig();
          }
          toast(res.found ? `Focused to ${res.focus}` : 'Defaulted to 50% 25% (no clear subject box)');
        });
      };
      const play = $('#play', form); if (play) play.onclick = () => { const v = $('video', big); if (!v.paused) return v.pause(); v.currentTime = +slides[at].start || 0; v.muted = !!slides[at].mute; v.ontimeupdate = () => { if (v.currentTime >= (+slides[at].start || 0) + (+slides[at].duration || 12)) v.pause(); }; v.play(); }; };
    const clearGate = () => { const g = $('#gate-out', el); if (g) g.innerHTML = ''; };
    const paint = () => { paintStrip(); paintBig(); paintForm(); }, touch = () => { dirty = true; clearGate(); queueMicrotask(review); };
    const add = () => dialog('Add a slide', `<form id="p"><label>Kind of slide<select name="type"><optgroup label="For any look">${Object.keys(KINDS).map(k => `<option value="${k}"${k === 'story' ? ' selected' : ''}>${KINDS[k].name}</option>`).join('')}<option value="clip">${TEMPLATES.clip.name}</option></optgroup><optgroup label="Phone props">${Object.entries(TEMPLATES).filter(([k, t]) => !t.kind && !t.print && !t.video && !isOld(k)).map(([k, t]) => `<option value="${k}">${t.name}</option>`).join('')}</optgroup><optgroup label="Older layouts">${Object.entries(TEMPLATES).filter(([k, t]) => t.print || isOld(k)).map(([k, t]) => `<option value="${k}">${t.name}</option>`).join('')}</optgroup></select></label><p class="small quiet" id="kind-about">${KINDS.story.about}</p><button class="main">Add</button></form>`, d => { $('#p', d).type.onchange = e => { $('#kind-about', d).textContent = KINDS[e.target.value]?.about || ''; }; $('#p', d).onsubmit = e => { e.preventDefault(); const type = $('#p', d).type.value; slides.splice(at + 1, 0, { type, ...(TEMPLATES[type].fields.includes('headline') && { headline: '' }) }); at++; touch(); d.close(); paint(); }; });
    // The shoe box takes the strongest colour in the first photo. `keep` is an ink to leave alone unless a cutout vanishes on it.
    const match = keep => {
      const pictures = () => ({ file: slides.find(s => s.photo)?.photo, cutouts: slides.map(s => s.cutout).filter(Boolean) }), asked = pictures(), was = JSON.stringify(asked), picked = look; if (!LOOKS[look.look]?.inkFromPhoto || !asked.file?.startsWith('photos/')) return;
      const next = rankLooks({ ...post, slides, recent: others }).find(x => x.look === look.look)?.inks;
      api('photos/ink', { ...asked, keep, next }).then(({ ink }) => {
        if (look !== picked || JSON.stringify(pictures()) !== was || ink === look.ink) return;
        look = { ...look, ink }; $('#look', el).elements.ink.value = ink; touch(); paint();
      }, () => {});
    };
    // A cutout is made once and kept beside its photo. The tick only comes on when it worked.
    const cut = async (s, box) => {
      if (!box.checked) { delete s.cutout; paintBig(); return; }
      const from = s.photo; box.disabled = true;
      try {
        const made = await api('photos/cutout', { file: from });
        if (!slides.includes(s) || s.photo !== from) return;
        s.cutout = made.file; paint(); match(look.ink); toast(made.concerns[0] || 'Cut out. Check the edges.', !!made.concerns.length);
      } catch (e) { box.checked = false; toast(e.message, true); } finally { box.disabled = false; }
    };
    const picker = $('#look', el);
    if (picker) { picker.onsubmit = e => e.preventDefault(); picker.onchange = e => {
      if (e.target.name === 'look') {
        if (!e.target.value) return;
        if (!look.look) slides = kindSlides(slides);
        look = { look: e.target.value, ink: ideas.includes(e.target.value) && rankLooks({ ...post, recent: others }).find(x => x.look === e.target.value).ink || inkOf(e.target.value) };
        match();
      } else look = { ...look, ink: e.target.value };
      const name = e.target.name; $('#looks', picker).outerHTML = looks(); $('#look-about', picker).textContent = LOOKS[look.look].about; picker.elements[name]?.focus();
      touch(); paint();
    }; }
    form.onsubmit = e => e.preventDefault();
    form.oninput = e => { const s = slides[at], t = e.target, k = t.name; if (readOnly || !k) return; touch();
      if (k === 'checks') s.checks = $$('[name=checks]:checked', form).map(x => x.value); else if (k === 'mute') s.mute = t.checked; else if (k === 'cutout') return cut(s, t); else if (k === 'rows') s.rows = t.value.split('\n').filter(x => x.trim()).map(r => { const [a, ...b] = r.split('|'); return [a.trim(), b.join('|').trim()]; }); else if (k === 'lines') s.lines = t.value.split('\n').filter(x => x.trim());
      else if (k === 'fx' || k === 'fy') s.focus = `${$('[name=fx]', form).value}% ${$('[name=fy]', form).value}%`; else if (t.type === 'range') s[k] = +t.value; else s[k] = t.value; const out = $(`[data-v="${k}"]`, form); if (out) out.textContent = t.value;
      const either = isKind(s.type) || ['dispatch', 'printStory'].includes(s.type);
      if (either && k === 'art' && t.value) { delete s.photo; delete s.cutout; delete s.credit; paintForm(); }
      if (either && k === 'photo' && t.value) delete s.art;
      if (k === 'photo') { delete s.cutout; delete s.archivePhoto; }
      if (k === 'photo' || k === 'file') { const a = S.assets.find(x => x.file === t.value); s.credit = ['free', 'unlicensed'].includes(a?.rights) ? a.credit : ''; if (k === 'file' && !t.value) delete s.file; paintForm(); form.elements[k]?.focus(); if (k === 'file') paintStrip(); }
      if (['cropX', 'cropY', 'start'].includes(k)) { const v = $('video', big); if (v) { v.style.objectPosition = `${(s.cropX ?? .5) * 100}% ${(s.cropY ?? .5) * 100}%`; if (k === 'start') v.currentTime = s.start; } return; }
      clearTimeout(wait); wait = setTimeout(() => { paintBig(); const b = $(`[data-i="${at}"]`, strip); if (b) { b.innerHTML = `${frame(at)}<span class="n">${at + 1}</span>`; scale(b); } }, 200); };
    const again = async () => { dirty = false; await reload(); guard(); hash(); await draw({ keep: true }); };
    const caption = () => ({ caption: $('#cap', el).value, hashtags: $('#tags', el).value.split(/[\s,]+/).filter(Boolean) }), changed = () => $('#cap', el).value !== (post.caption || '') || $('#tags', el).value !== (post.hashtags || []).join(' ');
    const review = () => {
      if (readOnly) return;
      const panel = $('.draft-review', el);
      if (panel) {
        const unsaved = dirty || changed();
        $('.review-status', panel).hidden = $('.saved-review', panel).hidden = unsaved;
        $('.unsaved', panel).hidden = !unsaved;
      }
      const tips = editorialNotes({ ...caption(), subject: post.subject, slides });
      $('#edit-tips', el).innerHTML = tips.length ? '<b>Editing suggestions</b>' + tips.map(t => `<p>${esc(t)}</p>`).join('') : '';
    };
    if (!readOnly) {
      $('#cap', el).oninput = $('#tags', el).oninput = () => { clearGate(); review(); };
      review();
    }
    const save = async () => { if (changed()) await api('post', { id: post.id, ...caption() }); if (dirty) await api('slides', { id: post.id, slides, ...look }); };
    const on = (sel, fn) => { const b = $(sel, el); if (b) b.onclick = () => fn(b); };
    for (const selector of ['#recheck','#verified']) on(selector, b => act(b, async () => {
      if (dirty || changed()) return toast('Save your edits before checking facts.', true);
      const confirm = selector === '#verified';
      if (confirm && !await ask('Confirm that you checked the final slides and caption against the sources. This clears the fact check for this version only.', { title: 'Check facts', yes: 'OK', no: 'Cancel' })) return;
      await api('review', { id: post.id, version: post.revision, confirm });
      if (el.contains(b) && !dirty && !changed()) {
        await again();
        const panel = $('.draft-review', el);
        if (panel) { panel.open = true; panel.scrollIntoView({ block: 'start' }); }
      }
      else toast('The saved version was checked. Save any new edits to check those too.');
    }));
    for (const selector of ['#record-feedback','#keep-execution']) on(selector,b => act(b,async () => {
      if (dirty || changed()) return toast('Save edits before recording feedback.',true);
      const keep = selector === '#keep-execution', reason = $('#feedback',el).value;
      if (!keep && !reason) return toast('Choose a reason first.',true);
      await api('editorial-feedback',{id:post.id,version:post.version,reason,keep});
      toast(keep ? 'Idea used' : 'Feedback saved');
      await reload();
    }));
    $$('[data-recover]', el).forEach(b => b.onclick = () => act(b, async () => {
      if (dirty || changed()) return toast('Save your edits before copying a version.', true);
      const copy = await api('recover-execution', {id:post.id,ref:b.dataset.recover,version:post.version});
      await reload();
      location.hash = '#studio/' + copy.id;
    }));
    on('#fix-wording', b => act(b, async () => {
      if (dirty || changed()) return toast('Save your edits before fixing the wording.', true);
      await fixWording(post);
      if (el.contains(b) && !dirty && !changed()) await again();
    }));
    const choicePanel = $('#cover-picker', el);
    if (choicePanel) {
      choicePanel.ontoggle = () => { if (choicePanel.open) scale(choicePanel); };
      for (const button of $$('[data-cover]', choicePanel)) button.onclick = () => act(button, async () => {
        if (dirty || changed()) return toast('Save your edits before comparing covers.', true);
        const choice = button.dataset.cover;
        const draft = await api('cover', { id: post.id, revision: post.revision, mode: choice });
        if (!button.isConnected || dirty || changed()) return toast('Cover prepared. Reopen the draft to compare it.', true);
        await again();
        const next = $('#cover-picker');
        if (next) next.open = true;
        if (choice !== 'build') toast(draft.export.cover?.selected ? 'DesignCraft cover exported' : 'Studio cover exported');
      });
    }
    on('#save', b => act(b, async () => { await save(); if (!dirty) await api('render', { id: post.id }); await again(); toast(planned ? 'Saved. It won\'t go out until you approve it again.' : 'Saved and exported'); }));
    // Saves first, so the box shows exactly what was just written. If saving fails, nothing is scheduled.
    on('#ok', async b => { const ok = !(changed() || dirty) || await act(b, async () => { await save(); await again(); return true; }); if (ok) approve(post.id, async () => { if (onward && !planned) location.hash = `studio/${onward.id}`; else await draw({ keep: true }); }); });
    wireMaker(el);
    wireFiling(el, () => post, () => ({ ...(changed() && caption()), ...(dirty && { slides, ...look }) }));
    on('#regen', () => {
      if (changed() || dirty) return toast('Save your changes before regenerating.', true);
      makePost(null, post.date, post);
    });
    on('#move', () => { if (changed() || dirty) return toast('Save your changes first.', true); move(post.id); });
    on('#unplan', b => act(b, async () => {
      if (hosted) await api('queue/remove', { id: post.id, key: post.hosted.key });
      else {
        await save();
        await api('post', { id: post.id, status: 'draft' });
      }
      await again();
    }, 'It is a draft again. It won\'t go out.'));
    on('#savecap', b => act(b, async () => {
      const tags = $('#tags', el), submitted = tags.value;
      const saved = await api('post', { id: post.id, ...caption() });
      post.caption = saved.caption; post.hashtags = saved.hashtags; post.revision = saved.revision;
      if (tags.value === submitted) tags.value = saved.hashtags.join(' ');
      review();
      if ((post.production || planned) && !dirty && !changed()) await again(); else await reload(); }, planned ? 'Caption saved. Approve it again to send it out.' : 'Caption saved'));
    on('#copy', b => act(b, () => navigator.clipboard.writeText([$('#cap', el).value.trim(), cleanTags(caption().hashtags).map(h => `#${h.replace(/^#/, '')}`).join(' ')].filter(Boolean).join('\n\n')), 'Caption copied'));
    on('#folder', b => act(b, () => api('open', { id: post.id })));
    on('#jev-gate', b => act(b, async () => {
      if (dirty || changed()) return toast('Save and export your edits before running the Jev visual & copy gate.', true);
      const rev = post.revision; let out = $('#gate-out', el);
      const r = await api('studio/check', { id: post.id });
      if (!b.isConnected || !out?.isConnected || dirty || changed() || post.revision !== rev) return;
      if (r.saved) {
        await again();
        if (!location.hash.includes(post.id) || !(out = $('#gate-out'))) return;
      }
      const badgeText = r.ready ? 'Ready for owner review' : r.staleExport ? 'Needs export' : 'Needs attention';
      const visText = r.staleExport ? 'Visuals not checked (export outdated)' : `Visuals ${r.visualChecked}/${r.visualExpected}${r.art ? ` · Art ${r.art.met}/${r.art.of}` : ''}`;
      out.innerHTML = `<section class="refinement" style="margin:12px 0"><div class="row small"><b>Jev Studio Gate</b> <span class="badge ${r.ready ? 'badge-ok' : 'badge-warn'}">${badgeText}</span><span class="quiet">Quality ${r.copy.qualityScore}/3 · Hook ${Math.round(r.copy.coverHook * 100)}% · Voice ${Math.round(r.copy.voiceFit * 100)}% · Payoff ${Math.round(r.copy.payoff * 100)}% · ${visText}</span></div>
        ${r.notes?.length ? `<ul class="list">${r.notes.map(n => `<li class="small">${esc(n)}</li>`).join('')}</ul>` : '<p class="small">All copy and rendered slide checks passed.</p>'}
      </section>`;
    })); on('#skip', b => act(b, async () => { await save(); const bring = post.status === 'skipped'; await api('post', { id: post.id, status: bring ? 'draft' : 'skipped' }); await again(); toast(bring ? 'Back as a draft' : 'Skipped. You can bring it back any time.'); })); on('#undo', b => act(b, async () => { await api('post', { id: post.id, status: 'draft' }); await again(); }));
    on('#nope', b => act(b, async () => { await api('did-not-post', { id: post.id }); await again(); }, 'OK. You can send it again.'));
    on('#pub', b => act(b, async () => { if (changed() || dirty) { await save(); await again(); } confirmPublish(post.id); }));
    const done = $('#done', el); if (done) done.onsubmit = e => { e.preventDefault(); act($('button', done), async () => { await save(); await api('post', { id: post.id, status: 'posted', key: post.hosted?.key, permalink: done.permalink.value }); await again(); }, 'Marked as posted'); };
    const src = $('#src', el); if (src) src.onsubmit = e => { e.preventDefault(); act($('button', src), async () => { await save(); await api('post', { id: post.id, sources: [...(post.sources || []), formData(src)] }); await again(); }, 'Source added'); };
    guard(() => !(dirty || changed())); new ResizeObserver(() => scale(el)).observe(big); paint();
  } };
}
