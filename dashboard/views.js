import { creative } from './creative-library.js';
import { handles, newsLeads, socialLead, sourceLabel } from './leads.js';
import { $, $$, esc, href, fmt, day, shortDay, clock, file, api, act, toast, dialog, formData, reload, draw, live } from './app.js';
import { wireMaker, makePost } from './writer.js';
import { suggestionsPanel, wireSuggestions } from './suggestions.js';
import { line as outgoing, past, wireLine, wirePast } from './queue.js';
import { backupLine, dailyLine, exported, missingKeys, nearDay, notices, status } from './plan.js';
import { GENRES } from '/studio/genres.mjs';
import { compose } from './compose.js';
import { ideaSummary, wireRefinement } from './refine.js';
const PILLAR = { meme: 'Meme', news: 'News', spotlight: 'Player spotlight', history: 'This day in history', retired: 'Retired player', city: 'Cities and courts', style: 'Sneakers and style', music: 'Music', story: 'Stories and people', talk: 'Stats and debates', other: 'Other' };
const SERIES_LIST = ['While You Were Out', 'Wrong Number', 'The 411', 'White Pages', 'Yellow Pages', 'Unlisted', 'Collect Call', 'Busy Signal', 'Party Line', 'Long Distance', 'The Operator', 'Area Codes', 'Shoe Phone', 'Dress Code', 'Hold Music', 'Lost and Found', 'Toll Free'];
export const pillarOptions = sel => Object.entries(PILLAR).map(([k, v]) => `<option value="${k}"${k === sel ? ' selected' : ''}>${v}</option>`).join('');
export const seriesOptions = sel => `<option value="">Series (auto)</option>${SERIES_LIST.map(s => `<option value="${esc(s)}"${s === sel ? ' selected' : ''}>${esc(s)}</option>`).join('')}`;
const ideaMetaInputs = (i = {}) => ['treatment', 'theme', 'mediaMode', 'slot', 'need', 'shelfLife', 'angle', 'mediaReady', 'score']
  .map(k => `<input type="hidden" name="${k}" value="${esc(i[k] || '')}">`).join('');
const cover = x => { const f = x.export?.files?.[0]; return f ? `<img src="${exported(x, f.poster || f.file)}" alt="Cover of ${esc(x.title)}" loading="lazy">` : '<div class="thumb"></div>'; };
// What the scored reference posts have in common. Only questions with a plain name here are shown.
const WORKS = { feel_reaction: 'Makes a fan laugh, wince or remember', fit_ad: 'Has nothing to sell', fit_culture: 'Fits a page about basketball culture', cover_specific: 'Cover names a real player, team, number or object', act_share: 'Something you would send to a friend', nba_beyond_score: 'Goes past the score or stat line', feel_wit: 'Has wordplay or irony', act_argue: 'Starts an argument', nba_insider: 'Has a detail only real fans know', nba_lingo: 'Talks like a fan', trust_detail: 'Has a small human detail', cover_curiosity: 'Cover makes you want the answer', idea_pov: 'Takes a side', nba_character: 'Shows what a player is like as a person', feel_retell: 'Has a line you would repeat out loud', idea_lasting: 'Still good months later', nba_fan_feeling: 'Captures a feeling fans know' };
function patterns(L) {
  if (!L.engagement) return '';
  const { rubric, visual } = L.engagement;
  const signals = rubric.filter(c => c.weight).sort((a, b) => b.weight - a.weight);
  return `<details class="patterns"><summary>What worked in carousels · ${signals.length} patterns</summary>
    <p>We compared ${L.engagement.posts.toLocaleString()} carousels with visible likes within each page and year. ${visual.toLocaleString()} also had visual grades. The percentages show the difference in typical likes when a check passed. Other factors may explain the difference.</p>
    ${L.engagement.validation?.pairs ? `<p>On ${fmt(L.engagement.validation.pairs)} comparisons set aside for testing, the updated score picked the more-liked carousel ${(L.engagement.validation.after * 100).toFixed(1)}% of the time. The earlier score got ${(L.engagement.validation.before * 100).toFixed(1)}%.</p>` : ''}
    ${['editorial', 'visual'].map(kind => {
      const items = signals.filter(c => c.kind === kind);
      return `<h3>${kind === 'visual' ? 'Design' : 'Story and copy'}</h3>${items.length ? items.map(c =>
        `<div><b>+${Math.round((c.ratio - 1) * 100)}%</b><span>${esc(c.question)}${c.avoid ? ' Aim for no.' : ''}</span><small>${c.positive} of ${c.pages} pages</small></div>`).join('') : '<p>No consistent pattern yet.</p>'}`;
    }).join('')}
    <details><summary>Explore all ${rubric.length} checks</summary>
    <p>Each comparison needs five examples on both sides within a page and year. A blank means there isn’t enough evidence. Checks marked “avoid” pass when the answer is no.</p>
    <div class="scroll"><table><thead><tr><th>Check</th><th>Pages</th><th>Like difference</th><th>Weight</th></tr></thead>
    <tbody>${rubric.map(c => `<tr><td>${esc(c.question)}${c.avoid ? ' (avoid)' : ''}</td><td>${c.pages}</td><td>${c.ratio == null ? '—' : Math.round((c.ratio - 1) * 100) + '%'}</td><td>${c.weight || '—'}</td></tr>`).join('')}</tbody></table></div></details></details>`;
}
function gradeLine(g) {
  if (!g) return '';
  return `<p><b>Story ${g.editorial}/100</b>${g.visual == null ? '' : ' · Design ' + g.visual + '/100'}${g.weighted == null ? '' : ' · Match with successful patterns ' + g.weighted + '%'}</p>`;
}
const works = L => { const rows = L.carousels.filter(x => WORKS[x.id] && x.lift >= 1.05 && x.z > 4).sort((a, b) => b.lift - a.lift), max = Math.max(...rows.map(x => x.lift - 1)); return `<details><summary>Editorial grades for ${L.posts.toLocaleString()} posts</summary><p>Jev checked ${L.posts.toLocaleString()} posts against 100 editorial questions. ${L.visualPosts ? L.visualPosts.toLocaleString() + ' also have design grades.' : ''} ${L.top.toLocaleString()} reached the top grade and ${L.good.toLocaleString()} were good. The bars show how engagement differed for a carousel when it did each thing, next to other carousels on the same page. We use comments when likes are unavailable.</p><div class="bars" style="grid-template-columns:minmax(0,1fr) minmax(0,1.3fr)">${rows.map(x => `<span style="white-space:normal">${esc(WORKS[x.id])}</span><div><i style="width:${Math.round((x.lift - 1) / max * 60)}%"></i>+${Math.round((x.lift - 1) * 100)}%</div>`).join('')}</div>
  <h2>Best scored posts</h2><div class="wall">${L.best.filter(x => x.pic).slice(0, 20).map(x => `<a href="https://www.instagram.com/p/${encodeURIComponent(x.code)}/" target="_blank" rel="noopener"><img loading="lazy" src="/research/meme-pages/${encodeURIComponent(x.handle)}/${esc(x.pic)}" alt="${esc((x.caption || 'Post without a caption').slice(0, 120))}"><b>${x.met} of 100</b><br>@${esc(x.handle)}</a>`).join('')}</div></details>`; };
export const postCard = (x, { actions = '' } = {}) => `<li class="card"><a href="#studio/${x.id}">${cover(x)}<h3>${esc(x.title)}</h3></a><p>${clock(x.time)}, ${esc(x.format)}</p><p>${status(x)}</p>${actions}</li>`;
const missing = posts => posts.filter(x => x.status !== 'skipped' && x.status !== 'posted').flatMap(x => x.slides.map((s, i) => ({ x, s, i })).filter(({ s }) => s.type === 'clip' && !s.file));
const ideaButton = (title, body, pillar) => `<button class="plain" data-idea="${esc(JSON.stringify({ title, body, pillar }))}">Save as idea</button>`;
const wireIdeas = el => $$('[data-idea]', el).forEach(b => b.onclick = async () => { if (await act(b, () => api('ideas', JSON.parse(b.dataset.idea)))) { b.replaceWith('Saved'); toast('Saved to Ideas'); reload(); } });
function wireStory(i, topic) {
  const social = socialLead(i);
  const origin = sourceLabel(i);
  const when = (i.via ? 'Cited by ' + i.via + ' ' : i.manual ? 'Added ' : '') + ago(i.published);
  const meta = [origin, i.team && !i.source.startsWith(i.team) ? i.team : i.section, when,
    i.approximate && 'Estimated time and views', social ? 'Unverified lead' : i.speculative ? 'Trade rumor' : topic, i.topicBy === 'jev' && 'Jev'];
  const note = [social && 'Social lead. Verify independently.', i.speculative && 'Possible move. Verify before posting.',
    origin, i.via && 'Headline from ' + i.via, i.summary, i.linked, i.url].filter(Boolean).join('\n');
  const captions = i.section === 'Video' || (i.section === 'Podcasts' && i.track);
  return `<li><span><a href="${href(i.url)}" target="_blank" rel="noopener"><b>${esc(i.via ? i.via + ' headline · ' + i.title : i.title)}</b></a><br>
    <span class="quiet small">${esc(meta.filter(Boolean).join(' · '))}</span>
    ${i.linked ? ` · <a href="${href(i.linked)}" target="_blank" rel="noopener">Linked report</a>` : ''}
    ${captions ? `<button class="plain" data-transcript="${esc(i.url)}">Transcript</button>` : ''}</span>
    ${ideaButton(i.title, note, 'news')}</li>`;
}

function submitWireForm(form, work) {
  const status = $('[role=alert]', form);
  status.textContent = '';
  return act($('button', form), async () => {
    try { await work(); }
    catch (e) { status.textContent = e.message; }
  });
}

function supplyTranscript(item, message) {
  const video = item.section === 'Video';
  dialog('Add a transcript', `<p><b>${esc(item.title)}</b></p><p>${esc(message)}</p>
    <p><a target="_blank" rel="noopener noreferrer" href="${href(item.url)}">${video ? 'Open on YouTube' : 'Open episode'}</a>${video ? ' and look for <b>Show transcript</b> in the description.' : ''}</p>
    <form id="captions"><label>Paste timestamped text<textarea rows="5" placeholder="0:12 First passage"></textarea></label>
    <label>Or choose a caption file<input type="file" accept=".srt,.vtt,.txt"></label>
    <p class="quiet small">Use text you have permission to use. Up to 1 MiB. Only passages saved to Ideas are kept.</p>
    <div role="alert"></div><button>Search transcript</button></form>`, d => {
    $('#captions', d).onsubmit = e => {
      e.preventDefault();
      const form = e.currentTarget;
      submitWireForm(form, async () => {
        const file = $('input', form).files[0];
        if (file?.size > 1024 * 1024) throw Error('Choose a file up to 1 MiB.');
        const captions = file ? await file.text() : $('textarea', form).value;
        const result = await api('transcript', { url: item.url, captions });
        if (form.isConnected && d.open) showTranscript(result);
      });
    };
  });
}

function socialDialog(show) {
  const accounts = handles.map(h => `<a href="https://x.com/${h}" target="_blank" rel="noopener noreferrer">@${h}</a>`).join(' · ');
  dialog('Add a social link', `<p>Open <a href="https://www.reddit.com/r/nba/new/" target="_blank" rel="noopener noreferrer">r/nba</a> or a reporter on X and copy the link to a post.</p>
    <p>${accounts}</p><form id="social-link">
    <label>Post link<input name="url" type="url" required></label>
    <label>Your description<input name="title" maxlength="240" required></label>
    <p class="quiet small">HQ saves the link and your description as an unverified lead. It stays out of Top leads.</p>
    <div role="alert"></div><button>Add to News wire</button></form>`, d => {
    $('#social-link', d).onsubmit = e => {
      e.preventDefault();
      const form = e.currentTarget;
      submitWireForm(form, async () => {
        const r = await api('wire/link', formData(form));
        await reload();
        if (!form.isConnected || !d.open) return;
        d.close();
        show('all', r.section, r.source);
        await draw({ keep: true });
        toast(r.duplicate ? 'Already on the wire' : 'Added to News wire');
      });
    };
  });
}

function showTranscript({ title, source, url, video, lines, supplied }) {
  dialog('Transcript', `<p><b>${esc(title)}</b></p><p class="quiet small">${esc(source)} · ${supplied ? 'Imported transcript.' : 'Captions may be automatic.'} Check the recording before quoting.</p>
    <label>Find in transcript <input type="search" placeholder="Name or phrase"></label>
    <p class="quiet small" role="status"></p><ul class="list"></ul><button class="plain" data-more>Show more</button>`, el => {
    const search = $('input', el), more = $('[data-more]', el), list = $('ul', el);
    let limit = 30;
    const render = () => {
      const q = search.value.trim().toLowerCase();
      const matches = lines.filter(l => l.text.toLowerCase().includes(q));
      $('[role=status]', el).textContent = matches.length ? `Showing ${Math.min(matches.length, limit)} of ${matches.length} passages` : 'No matches';
      more.hidden = limit >= matches.length;
      list.innerHTML = matches.slice(0, limit).map(({ seconds, text }) => {
        const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
        const link = video ? url + (url.includes('?') ? '&' : '?') + 't=' + seconds + 's' : url;
        return `<li><span><a href="${href(link)}" target="_blank" rel="noopener">${time}</a> ${esc(text)}</span>
          ${ideaButton(title + ' · ' + time, [source, 'Check recording at ' + time + ' before quoting.', text, link].join('\n'), 'story')}</li>`;
      }).join('');
      wireIdeas(list);
    };
    search.oninput = () => { limit = 30; render(); };
    more.onclick = () => { limit += 30; render(); };
    render();
  });
}

const pull = el => { const b = $('#pull', el); if (b) b.onclick = () => act(b, async () => { const r = await api('ingest', {}); await reload(); await draw({ keep: true }); toast(r.errors?.length ? `Updated with ${r.errors.length} source issues. See News wire and Trends for details.` : 'Everything is up to date', !!r.errors?.length); }); };
const ago = t => { if (!t) return 'never'; const m = Math.round((Date.now() - Date.parse(t)) / 6e4); return m < 2 ? 'just now' : m < 60 ? `${m} minutes ago` : m < 90 ? '1 hour ago' : m < 1440 ? `${Math.round(m / 60)} hours ago` : shortDay(t); };
const pullButton = S => `<div class="row"><span class="quiet small">Updated ${ago(S.news.fetchedAt)}</span><button id="pull">Pull fresh data</button></div>`;

// Shared by the Photos and Clips pages.
const addFiles = accept => `<input type="file" id="up" multiple accept="${accept}" hidden><button class="main" id="add">Add files</button>`;
const savedGrid = (S, list, slide = null) => list.length ? `<ul class="grid" style="list-style:none">${list.map((a, i) => `<li class="card"><button class="pic" data-a="${i}">${a.kind === 'video' ? `<video class="thumb" src="${file(a.file)}#t=2" preload="metadata" muted></video>${a.duration ? `<span class="len">${mmss(a.duration)}</span>` : ''}` : `<img src="${file(a.file)}" alt="" loading="lazy">`}<h3>${esc(a.title)}</h3></button><p>${esc(S.rights[a.rights])}</p>${typeof slide === 'number' ? `<p style="margin-top:8px"><button data-use="${esc(a.file)}" aria-label="Use ${esc(a.title)} on slide ${slide + 1}">Use on slide ${slide + 1}</button></p>` : ''}</li>`).join('')}</ul>` : '<div class="empty"><p>Nothing saved yet.</p></div>';
function wireSaved(el, S, list) {
      const up = $('#up', el), send = async files => { let n = 0; for (const f of files) { toast(`Adding ${f.name}`); const r = await fetch(`/api/upload?name=${encodeURIComponent(f.name)}`, { method: 'PUT', body: f }); if (r.ok) n++; else toast((await r.json()).error, true); } if (n) { await reload(); await draw({ keep: true }); toast(`Added ${n}`); } };
      $('#add', el).onclick = () => up.click(); up.onchange = () => send(up.files);
      el.ondragover = e => e.preventDefault(); el.ondrop = e => { if (!$('#up', el)) return; e.preventDefault(); send(e.dataTransfer.files); };
      $$('[data-a]', el).forEach(b => b.onclick = () => { const a = list[b.dataset.a]; dialog(a.title, `${a.kind === 'video' ? `<video controls src="${file(a.file)}" style="max-height:46vh;max-width:100%;display:block;margin-bottom:16px"></video>` : `<img src="${file(a.file)}" alt="" style="max-height:46vh;max-width:100%;display:block;margin-bottom:16px;border-radius:6px">`}<form id="f"><label>Name<input name="title" value="${esc(a.title)}"></label><label>Licence<select name="rights">${Object.entries(S.rights).map(([k, v]) => `<option value="${k}"${k === a.rights ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select></label><label>Credit shown on the slide<input name="credit" value="${esc(a.credit)}"></label><label>Where it came from<input name="source" value="${esc(a.source)}" placeholder="Link or a short note"></label><button class="main">Save</button></form>`, d => { $('#f', d).onsubmit = async e => { e.preventDefault(); if (await act($('button', e.target), () => api('asset', { file: a.file, ...formData(e.target) }), 'Saved')) { d.close(); await reload(); draw({ keep: true }); } }; }); });
}
const mmss = s => { s = Math.round(s); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const seconds = t => { const m = /^\s*(?:(\d+):)?(?:(\d+):)?(\d+(?:\.\d+)?)\s*$/.exec(t || ''); return m ? (m[2] != null ? +m[1] * 3600 + +m[2] * 60 : +(m[1] || 0) * 60) + +m[3] : NaN; };
const stamp = s => { s = Math.round(s * 10) / 10; return `${Math.floor(s / 60)}:${(s % 60 < 10 ? '0' : '') + +(s % 60).toFixed(1)}`; };
/** Watch a found clip, mark a start and an end, and save that part. */
async function cutter(x, done, use) {
  const yt = x.from !== 'ESPN', hint = use?.part && use.part[0] < (x.seconds || Infinity) ? use.part : null, end = hint ? hint[1] : Math.min(x.seconds || 15, x.seconds && x.seconds <= 60 ? 60 : 15);
  dialog(x.name, `${yt ? `<iframe class="player" title="Video player" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(x.id.slice(3))}?enablejsapi=1&playsinline=1&rel=0&origin=${encodeURIComponent(location.origin)}"></iframe>` : '<video class="player" controls playsinline></video>'}
    <form id="cut"><div class="cut"><label>Start<input name="start" value="${stamp(hint ? hint[0] : 0)}" inputmode="decimal" required></label><button type="button" data-now="start">Start here</button><label>End<input name="end" value="${stamp(end)}" inputmode="decimal" required></label><button type="button" data-now="end">End here</button><button type="button" id="try">Play this part</button></div>
    <p class="quiet" id="span" role="status" style="margin:14px 0"></p><div class="row"><button class="main">${use ? `Save and use on slide ${use.slide + 1}` : 'Save clip'}</button><a class="btn" href="${href(x.page)}" target="_blank" rel="noopener">Open on ${yt ? 'YouTube' : 'ESPN'}</a></div></form>`, d => {
    const f = $('#cut', d), player = $('.player', d), YT = 'https://www.youtube-nocookie.com'; let now = 0, stop = null;
    const tell = m => player.contentWindow?.postMessage(JSON.stringify(m), YT), pause = () => yt ? tell({ event: 'command', func: 'pauseVideo', args: [] }) : player.pause();
    const tick = t => { now = t; if (stop != null && t >= stop) { stop = null; pause(); } };
    if (yt) {
      const hear = e => { if (!player.isConnected) return removeEventListener('message', hear); if (e.origin !== YT || e.source !== player.contentWindow) return; try { const t = JSON.parse(e.data).info?.currentTime; if (typeof t === 'number') tick(t); } catch { /* not a player message */ } };
      addEventListener('message', hear); player.onload = () => tell({ event: 'listening', id: 1, channel: 'widget' });
    } else { player.ontimeupdate = () => tick(player.currentTime); api('clips/preview', { id: x.id }).then(r => { player.src = r.play; }).catch(e => toast(e.message, true)); }
    const read = () => [seconds(f.start.value), seconds(f.end.value)], check = () => { const [a, b] = read(), n = b - a, bad = !(n > 0) ? 'The end has to be after the start.' : n > 60 ? `That's ${Math.round(n)} seconds. Instagram allows 60 for a video in a carousel.` : ''; $('#span', d).textContent = bad || `${+n.toFixed(1)} seconds.`; $('button.main', f).disabled = !!bad; return !bad; };
    f.oninput = check; check();
    $$('[data-now]', f).forEach(b => b.onclick = () => { f[b.dataset.now].value = stamp(now); check(); });
    $('#try', f).onclick = () => { if (!check()) return; const [a, b] = read(); if (yt) { tell({ event: 'command', func: 'seekTo', args: [a, true] }); tell({ event: 'command', func: 'playVideo', args: [] }); } else { player.currentTime = a; player.play().catch(() => toast('The clip is still loading. Try again in a second.')); } setTimeout(() => { stop = b; }, 700); };
    f.onsubmit = async e => { e.preventDefault(); if (!check()) return; const [start, stopAt] = read(), b = $('button.main', f); $('#span', d).textContent = 'Saving. This takes about 5 to 30 seconds.'; const r = await act(b, () => api('clips/save', { id: x.id, start, end: stopAt }), 'Clip saved'); if (b.isConnected) check(); if (!r) return; await reload(); done(); if (use) await use.go(r.file, b); if (f.isConnected) d.close(); };
  });
}

const cards = (list, S) => `<ul class="grid" style="list-style:none">${list.map(x => postCard(x).replace('<p>', `<p>${nearDay(x.date, S)}, `)).join('')}</ul>`;
/** Write an idea down from anywhere, and turn it into a post right away if you want. */
function ideaBox(make, onSaved) {
  compose({ draft: make, manual: (title, pillar, choices) => dialog('Enter idea details', `
    <form id="new-idea"><label>Idea<input name="title" required autocomplete="off" autofocus value="${esc(title)}"></label><label>Details, if you have any<textarea name="body"></textarea></label><div class="row"><label style="flex:1;min-width:160px">Series family<select name="pillar">${pillarOptions(pillar)}</select></label><label style="flex:1;min-width:160px">Series<select name="series">${seriesOptions(choices.series)}</select></label></div>${ideaMetaInputs({ ...choices, treatment: choices.genre })}<button class="main">Save idea</button></form>`, d => {
    wireRefinement($('#new-idea', d));
    $('#new-idea', d).onsubmit = async e => { e.preventDefault(); const i = await act($('button', e.target), () => api('ideas', formData(e.target)), 'Idea saved'); if (!i) return; await reload(); d.close(); await onSaved?.(i); };
  }) });
}
/** The same box from the menus. */
export const newIdea = make => ideaBox(make, () => { if (/^#ideas/.test(location.hash)) return draw({ keep: true }); });

export const views = {
  creative,
  today(S) {
    const live = S.posts.filter(x => x.status !== 'skipped'), left = S.posts.filter(x => x.status === 'draft' && x.date < S.today), mine = live.filter(x => x.date === S.today).sort((a, b) => (a.time || '').localeCompare(b.time || '')), next = live.filter(x => x.date > S.today).reverse(), want = missing(S.posts.filter(x => x.date >= S.today || x.status === 'draft')), g = S.games[0];
    return { html: `<div class="head"><h1>${day(S.today)}</h1><div class="row"><button id="idea">New idea</button><button class="main" id="make">Make a post</button></div></div>
      ${notices(S)}${dailyLine(S)}<div id="maker" hidden></div>${outgoing(S, 6)}
      <h2>Today's posts</h2>${mine.length ? `<ul class="grid" style="list-style:none">${mine.map(x => postCard(x)).join('')}</ul>` : '<p class="quiet">None yet.</p>'}
      ${left.length ? `<h2>Left over</h2><p class="quiet">Drafts from earlier days that didn\'t go out. Schedule them, or skip the ones you don\'t want.</p>${cards(left, S)}` : ''}
      ${want.length ? `<h2>Clips to find</h2><p class="quiet">These slides stay out until they have a clip. Check the media requirements in Studio.</p><ul class="list">${want.map(({ x, s, i }) => `<li><span><b>${esc(s.headline)}</b>, slide ${i + 1} of <a href="#studio/${esc(x.id)}/${i}">${esc(x.title)}</a>, ${nearDay(x.date, S).replace(/^T|^Y/, m => m.toLowerCase())}<br><span class="quiet">${esc(s.wanted)}</span></span><a class="btn" href="#clips/for/${esc(x.id)}/${i}">Find this clip</a></li>`).join('')}</ul>` : ''}
      ${next.length ? `<h2>Coming up</h2>${cards(next, S)}` : ''}
      <details class="inspiration"><summary>Find a story in history, game logs and trends</summary><div class="head"><h2>On this day in NBA history</h2><a class="btn" href="#history">See all ${S.history.events?.length || 0}</a></div>${past(S.history, 4)}
      <div class="head" style="margin-top:44px"><h2 style="margin:0">For ideas</h2>${pullButton(S)}</div>
      <div class="cols"><section><h2>Best lines from ${g ? day(g.date) : 'last night'}</h2>${g?.fuel?.length ? `<ul class="list">${g.fuel.slice(0, 10).map(f => `<li><span><b>${esc(f.player)}</b>, ${esc(f.team)}<br><span class="quiet">${esc(f.line)}${f.warehouse ? ` · Career high ${f.warehouse.careerHighPts} PTS (${f.warehouse.careerPpg} PPG)` : ''}</span></span>${ideaButton(`${f.player}: ${f.line}`, [f.game, f.warehouse?.brefUrl].filter(Boolean).join('\n'), 'meme')}</li>`).join('')}</ul>` : '<p class="quiet">No games saved.</p>'}</section>
      <section><h2>What people are talking about</h2>${trendBars(S.trends.topics.slice(0, 8))}</section></div></details>${backupLine(S)}`, wire: el => { pull(el); wireIdeas(el); wireMaker(el); wireLine(el); wirePast(el, S.history, S.today); $('#idea', el).onclick = () => ideaBox(false); $('#make', el).onclick = () => ideaBox(true); } };
  },
  wire(S, [topic = 'all', section = '', source = '']) {
    const news = S.news, all = news.items || [], feeds = news.feeds || [];
    const sections = [...new Set(all.map(i => i.section).filter(Boolean))].sort();
    const within = section ? all.filter(i => i.section === section) : all;
    const items = source ? within.filter(i => i.source === source) : within;
    const labels = new Map(feeds.filter(f => f.team && !f.source.startsWith(f.team)).map(f => [f.source, f.team + ' · ' + f.source]));
    const sources = [...new Set(within.map(i => i.source))].sort((a, b) => (labels.get(a) || a).localeCompare(labels.get(b) || b));
    const options = (values, selected) => values.map(v => `<option value="${esc(v)}"${selected === v ? ' selected' : ''}>${esc(labels.get(v) || v)}</option>`).join('');
    const recovered = feeds.filter(f => f.fallback).length;
    const quiet = feeds.filter(f => f.quiet && (!section || section === f.section) && (!source || source === f.source));
    const inactive = quiet.length ? `<details><summary>${quiet.length} ${quiet.length === 1 ? 'source' : 'sources'} with no new items in seven days</summary>
      <ul class="list">${quiet.map(({ source, quiet: q }) => `<li><span><b>${esc(source)}</b> · ${q.approximate ? 'About ' : ''}${esc(shortDay(q.published))}<br>
        <a href="${href(q.url)}" target="_blank" rel="noopener noreferrer">${esc(q.title)}</a></span></li>`).join('')}</ul></details>` : '';
    const reviewed = all.filter(i => i.review).length;
    const filter = `<div class="row outlets">
      <select id="section" aria-label="Coverage"><option value="">All coverage</option>${options(sections, section)}</select>
      <select id="source" aria-label="Source"><option value="">All sources (${sources.length})</option>${options(sources, source)}</select>
      <button class="plain" id="add-social">Add social link</button>
      ${feeds.length ? `<span class="quiet small">${feeds.filter(f => !f.error).length} of ${feeds.length} feeds reached${recovered ? ' · ' + recovered + ' via channel ' + (recovered === 1 ? 'page' : 'pages') : ''}${news.jev?.status === 'unavailable' ? ` · Jev paused, ${news.jev.pending} pending` : news.jev?.status === 'off' ? ' · Rules only' : reviewed ? ` · Jev reviewed ${fmt(reviewed)}` : ''}</span>` : ''}
      </div>`;
    const names = { trades: 'Trades', rumors: 'Trade rumors', injuries: 'Injuries', previews: 'Previews', results: 'Results',
      analysis: 'Analysis', milestones: 'Milestones', drama: 'Drama', business: 'Business', staff: 'Staff', culture: 'Culture', draft: 'Draft', fantasy: 'Fantasy & betting', other: 'Other' };
    const leads = newsLeads(items);
    const matching = k => k === 'leads' ? leads : items.filter(i => k === 'rumors' ? i.speculative : i.topic === k);
    const tab = (k, l) => `<button data-t="${k}" aria-pressed="${topic === k}">${l}</button>`, list = topic === 'all' ? items : matching(topic);
    const topics = Object.entries(names).map(([k, label]) => {
      const count = matching(k).length;
      if (count) return tab(k, `${label} ${count}`);
      // The league reports are independent of the selected news feeds.
      return k === topic || k === 'injuries' || k === 'trades' ? tab(k, label) : '';
    }).join('');
    const head = `<div class="head"><h1>News wire</h1>${pullButton(S)}</div>${topic === 'scores' ? '' : filter}
      <div class="chips">${tab('all', `All ${items.length}`)}${tab('leads', `Top leads ${leads.length}`)}${topics}${tab('scores', 'Scores')}</div>`;
    const wire = el => {
      pull(el); wireIdeas(el);
      const show = (t, group, outlet) => { location.hash = [ 'wire', t, group, outlet ].map(encodeURIComponent).join('/'); };
      $$('[data-t]', el).forEach(b => b.onclick = () => show(b.dataset.t, section, source));
      if (topic === 'scores') return;
      $('#add-social', el).onclick = () => socialDialog(show);
      $$('[data-transcript]', el).forEach(b => b.onclick = () => act(b, async () => {
        const url = b.dataset.transcript;
        const item = all.find(i => i.url === url);
        let result;
        try { result = await api('transcript', { url }); }
        catch (error) {
          if (error.down) throw error;
          if (b.isConnected && !$('#dlg').open) supplyTranscript(item, error.message);
          return;
        }
        if (b.isConnected && !$('#dlg').open) showTranscript(result);
      }));
      $('#section', el).onchange = e => show('all', e.target.value, '');
      $('#source', el).onchange = e => show('all', section, e.target.value);
    };
    if (topic === 'scores') return { html: head + (S.games.map(g => `<h2>${day(g.date)}</h2><ul class="list">${g.games.map(x => `<li><span><b>${esc(x.away.name)} ${x.away.score ?? ''}, ${esc(x.home.name)} ${x.home.score ?? ''}</b><br><span class="quiet">${esc(x.recap || x.status)}</span></span>${x.url ? `<a href="${href(x.url)}" target="_blank" rel="noopener">Box score</a>` : ''}</li>`).join('')}</ul>`).join('') || '<p>No scores saved yet.</p>'), wire };
    const inj = topic === 'injuries' ? `<h2>Injury report</h2><div class="scroll"><table><tr><th>Player</th><th>Team</th><th>Status</th><th>Note</th></tr>${S.league.injuries.slice(0, 60).map(i => `<tr><td><b>${esc(i.player)}</b></td><td>${esc(i.team)}</td><td>${esc(i.status)}</td><td>${esc(i.note)}</td></tr>`).join('')}</table></div>` : '';
    const mov = topic === 'trades' ? `<h2>Moves</h2><div class="scroll"><table><tr><th>Date</th><th>Team</th><th>Move</th></tr>${S.league.moves.slice(0, 40).map(m => `<tr><td style="white-space:nowrap">${shortDay(m.date)}</td><td><b>${esc(m.team)}</b></td><td>${esc(m.what)}</td></tr>`).join('')}</table></div>` : '';
    const note = topic === 'leads' ? `<p class="quiet">Direct reports from the past 24 hours. Similar headlines may be grouped. Verify each story at its source.
      ${news.jev?.leads?.pending ? esc(news.jev.leads.pending) + ' awaiting a second review.' : ''}</p>` : '';
    return { html: `${head}${note}${inactive}${news.errors?.length ? `<details><summary>${news.errors.length} feed issues · showing saved stories where available</summary>${esc(news.errors.join(', '))}</details>` : ''}<ul class="list">${list.map(i => wireStory(i, names[i.topic])).join('') || '<li>No stories here right now.</li>'}</ul>${inj}${mov}`, wire };
  },
  trends(S, [view = 'coverage']) {
    const t = S.trends, { topics = [], searches = [], videos = [], podcasts = [], podcastTopics = [], wikipedia = [], wikiPlayers = [], social = [] } = t;
    const gnews = t.googleNews || { topics: [], stories: [] };
    const tabs = {
      coverage: 'News coverage',
      searches: 'Google searches',
      gnews: 'Google News',
      video: 'YouTube',
      podcasts: 'Podcasts',
      wiki: 'Wikipedia',
      social: 'Social',
    };
    const link = (url, title) => url ? `<a href="${href(url)}" target="_blank" rel="noopener">${esc(title)}</a>` : esc(title);
    const list = rows => rows.length ? `<ul class="list">${rows.join('')}</ul>` : '<p class="quiet">No matches in this pull.</p>';
    const row = (title, url, detail, pillar) => `<li><span><b>${link(url, title)}</b><br><span class="quiet">${esc(detail)}</span></span>
      ${ideaButton(title, [detail, url].filter(Boolean).join('\n'), pillar)}</li>`;
    const move = x => x.before == null ? '–' : x.stories > x.before ? `Up from ${x.before}` : x.stories < x.before ? `Down from ${x.before}` : 'Unchanged';
    const changes = n => n == null ? '–' : (n > 0 ? '+' : '') + n + '%';
    const panels = {
      coverage: () => `<p class="quiet">${fmt(t.stories || 0)} stories${t.outlets ? ` across ${t.outlets} outlets` : ''} in the last 24 hours. Ranked by reporting sources. Repeated credits count once per name.</p>
        ${trendBars(topics.slice(0, 15), true)}
        <h2>The stories behind it</h2><div class="scroll"><table><tr><th>Name</th><th class="r">Stories</th><th>Outlets</th><th>vs. yesterday</th><th>Example</th><th></th></tr>
        ${topics.map(x => `<tr><td><b>${esc(x.name)}</b></td><td class="r">${x.stories}</td><td><details><summary>${x.sources.length}</summary>${esc(x.sources.join(', '))}</details></td>
          <td>${move(x)}</td><td>${link(x.url, x.sample)}</td><td>${ideaButton(x.name, `${x.sample}\n${x.url}`, 'meme')}</td></tr>`).join('')}</table></div>`,
      searches: () => `<p class="quiet">${t.pageMarkets?.length
        ? `NBA matches in Google’s 24-hour trending lists (${esc(t.pageMarkets.join(', '))}) and live feeds across checked markets.`
        : 'NBA matches in Google’s trending searches.'} Traffic is approximate.${t.markets ? ' Markets checked · ' + esc(t.markets.join(', ')) : ''}</p>
        ${list(searches.map(q => row(q.term || q.name || q.title || String(q), q.url, [q.market || 'US', q.traffic, q.about].filter(Boolean).join(' · '), 'news')))}`,
      gnews: () => `<p class="quiet">NBA stories surfacing across Google News in the last 24 hours, independent of our RSS source list.</p>
        ${gnews.topics?.length ? `<h2>Top names in Google News</h2>${trendBars(gnews.topics.slice(0, 10), true)}` : ''}
        <h2>Top headlines</h2>
        ${list((gnews.stories || []).map(s => row(s.title, s.url, [s.source, s.published && ago(s.published)].filter(Boolean).join(' · '), 'news')))}`,
      video: () => `<p class="quiet">Most viewed among recent uploads in the last seven days. Channel page dates and views are estimates.</p>
        ${list(videos.map(v => row(v.title, v.url, `${v.source} · ${v.approximate ? '≈' : ''}${fmt(v.views)} views · ${ago(v.published)}`, 'meme')))}`,
      podcasts: () => `<p class="quiet">Topics and latest episodes across tracked NBA podcasts over the last seven days.</p>
        ${podcastTopics.length ? `<h2>Most discussed on NBA podcasts</h2>${trendBars(podcastTopics.slice(0, 10), true)}` : ''}
        <h2>Recent episodes</h2>
        ${list(podcasts.map(p => row(p.title, p.url, [p.source, p.published && ago(p.published), p.summary].filter(Boolean).join(' · '), 'talk')))}`,
      wiki: () => `<p class="quiet">Daily English Wikipedia readership: NBA players spiking into Wikipedia’s overall Top 1,000, plus 30 NBA team pages compared against their 7-day average. Data can lag by a day or two.</p>
        ${wikiPlayers.length ? `<h2>Trending NBA players in Wikipedia’s Top 1,000</h2>
          ${list(wikiPlayers.map(w => row(w.name, w.url, [w.rank != null ? `#${w.rank} overall on Wikipedia` : '', `${fmt(w.views)} views`, w.date && shortDay(w.date)].filter(Boolean).join(' · '), 'spotlight')))}` : ''}
        <h2>Team page readership</h2>
        ${list(wikipedia.map(w => row(w.team, w.url, `${changes(w.change)} · ${shortDay(w.date)} · ${fmt(w.views)} views · ${fmt(w.average)} daily average`, 'talk')))}`,
      social: () => `<p class="quiet">Accounts mentioning each name across recent English NBA discussion on Bluesky (latest #NBA and top NBA posts), Mastodon (#nba) and Lemmy (c/nba). Each account counts once per name on each platform.</p>
        <div class="cols">${social.map(s => `<section><h2>${esc(s.site)} · ${s.accounts} accounts</h2>
          ${list(s.names.map(n => row(n.name, '', `${n.accounts} of ${s.accounts} ${s.site} accounts`, 'meme')))}</section>`).join('') || 'No samples in this pull.'}</div>`,
    };
    const errors = [...(t.errors || []), ...(t.error ? [t.error] : []), ...(S.news.errors || [])];
    return { html: `<div class="head"><h1>Trends</h1>${pullButton(S)}</div>
      <div class="chips">${Object.entries(tabs).map(([k, l]) => `<button data-view="${k}" aria-pressed="${k === view}">${l}</button>`).join('')}</div>
      ${errors.length ? `<details><summary>${errors.length} source issues</summary>${esc(errors.join(', '))}</details>` : ''}
      ${Object.hasOwn(panels, view) ? panels[view]() : panels.coverage()}`,
    wire: el => {
      pull(el); wireIdeas(el);
      $$('[data-view]', el).forEach(b => b.onclick = () => { location.hash = 'trends/' + b.dataset.view; });
    } };
  },
  async pages(S, [handle = '']) {
    const { pages, rubric, rules, lessons } = await api('pages'), picked = pages.filter(x => x.picked), saved = picked.reduce((n, x) => n + x.posts, 0), left = picked.filter(x => !x.done), one = picked.find(x => x.handle === handle), mix = x => { const n = x.mix && x.mix.photo + x.mix.carousel + x.mix.video; return n ? ['carousel', 'photo', 'video'].filter(k => x.mix[k]).map(k => `${Math.round(x.mix[k] / n * 100)}% ${k}`).join(', ') : '–'; };
    const q = { sort: 'times', kind: '', type: '', q: '', year: '', offset: 0 };
    const html = `<div class="head"><h1>${one ? `@${esc(one.handle)}` : 'Reference pages'}</h1>${one ? '<a class="btn" href="#pages">All pages</a>' : ''}</div>
      <p class="quiet">${one ? `${fmt(one.followers)} followers. ${one.posts.toLocaleString()} posts saved${one.oldest ? `, back to ${shortDay(one.oldest)}` : ''}. ${esc(one.note || '')}` : `${saved.toLocaleString()} posts saved from ${picked.length} NBA pages: ${picked.filter(x => x.kind === 'culture').length} culture, ${picked.filter(x => x.kind !== 'culture').length} memes.${left.length ? ` ${left.length} pages are still downloading or paused.` : ''}`} Look, don't copy: these belong to other people and can't be added to our posts.</p>
      ${!one && lessons ? patterns(lessons) + works(lessons) : ''}
      <form class="row" id="filter" style="margin:18px 0 20px">${lessons?.librarySize != null ? `<select name="collection" aria-label="Collection"><option value="">All saved posts</option><option value="standouts">Top performers · 2× normal</option></select>` : ''}<input type="search" name="q" placeholder="Search captions" aria-label="Words in the caption">${one ? '' : '<select name="kind" aria-label="Kind of page"><option value="">Culture and memes</option><option value="culture">Culture pages</option><option value="meme">Meme pages</option></select>'}<select name="sort" aria-label="Sort by"><option value="times">Biggest for that page</option><option value="likes">Most likes</option><option value="comments">Most comments</option><option value="new">Newest</option></select><select name="type" aria-label="Type"><option value="">All types</option><option value="carousel">Carousels</option><option value="photo">Photos</option><option value="video">Videos</option></select><select name="year" aria-label="Year"><option value="">Any year</option>${Array.from({ length: 12 }, (_, i) => +S.today.slice(0, 4) - i).map(y => `<option>${y}</option>`).join('')}</select><span class="quiet small" id="found"></span></form>
      <p class="quiet" id="top-note" hidden>Graded posts with at least twice the page’s usual likes that year, or comments when likes are hidden. The match score shows how many weighted patterns a carousel meets. It doesn’t predict reach.</p>
      <div class="wall" id="wall"></div><p><button id="more" hidden>Show more</button></p>
      ${one ? '' : `<h2>How the pages were picked</h2><p>Jev scored ${pages.length} pages from 0 to 100. Meme pages had to be mostly about the NBA and mostly jokes. Culture pages had to be mostly about the NBA and cover life around the game: style, sneakers, history, people. ${esc(rules?.second || '')}</p><ul class="note" style="padding-left:20px;margin-bottom:16px">${Object.values(rubric).map(v => `<li>${esc(v)}</li>`).join('')}</ul>
      <div class="scroll"><table><tr><th>Page</th><th>Kind</th><th class="r">Score</th><th class="r">Usual post, of 100</th><th class="r">Followers</th><th class="r">Posts saved</th><th class="r">Usual likes</th><th>Recent mix</th><th>Picked</th></tr>${pages.map(x => `<tr><td>${x.picked ? `<a href="#pages/${encodeURIComponent(x.handle)}"><b>${esc(x.handle)}</b></a>` : esc(x.handle)}</td><td>${x.kind === 'culture' ? 'Culture' : 'Meme'}</td><td class="r">${Math.round(x.score * 100)}</td><td class="r">${x.met ?? '–'}</td><td class="r">${fmt(x.followers)}</td><td class="r">${x.posts ? x.posts.toLocaleString() : '–'}</td><td class="r">${x.picked ? (x.hidden > .9 ? 'Hidden' : fmt(x.likes)) : '–'}</td><td>${x.picked ? mix(x) : '–'}</td><td>${x.picked ? 'Yes' : 'No'}${x.note ? `. ${esc(x.note)}` : ''}</td></tr>`).join('')}</table></div>
      <h2>Swipe file</h2>${S.swipe.length ? `<ul class="list">${S.swipe.map(w => `<li><span><b>${esc(w.why)}</b><br><span class="quiet">${esc([w.account && `@${w.account}`, w.format].filter(Boolean).join(', '))}</span></span>${w.url ? `<a href="${href(w.url)}" target="_blank" rel="noopener">See post</a>` : ''}</li>`).join('')}</ul>` : '<p class="quiet">Open any post above and save why it works. It lands here.</p>'}`}`;
    const wire = el => {
      const wall = $('#wall', el), more = $('#more', el), form = $('#filter', el); let shown = [], turn = 0;
      const load = async add => {
        $('#top-note', el).hidden = q.collection !== 'standouts';
        const my = ++turn; if (!add) { q.offset = 0; shown = []; } let r; try { r = await api(`page-posts?${new URLSearchParams({ ...q, handle: one?.handle || '' })}`); } catch (e) { return toast(e.message, true); } if (my !== turn) return;
        const html = r.posts.map((x, i) => `<button data-i="${shown.length + i}">${x.pics?.[0] ? `<img loading="lazy" src="/research/meme-pages/${x.handle}/${x.pics[0]}" alt="${esc((x.caption || 'Post without a caption').slice(0, 120))}">` : ''}<b>${x.times ? `${x.times >= 10 ? Math.round(x.times) : x.times.toFixed(1)}× normal` : shortDay(x.at)}</b><br>${one ? '' : `@${esc(x.handle)}, `}${x.likes == null ? `${fmt(x.comments)} comments` : `${fmt(x.likes)} likes`}${x.grade?.weighted == null ? '' : `<br>Pattern match ${x.grade.weighted}%`}</button>`).join('');
        add ? wall.insertAdjacentHTML('beforeend', html) : wall.innerHTML = html || '<p>No posts match.</p>'; shown.push(...r.posts); $('#found', el).textContent = `${r.total.toLocaleString()} posts`; more.hidden = shown.length >= r.total;
      };
      let wait; form.oninput = () => { clearTimeout(wait); wait = setTimeout(() => { Object.assign(q, formData(form)); load(); }, 250); }; form.onsubmit = e => e.preventDefault();
      more.onclick = () => { q.offset = shown.length; load(true); }; load();
      wall.onclick = e => { const b = e.target.closest('[data-i]'); if (!b) return; const x = shown[b.dataset.i];
        dialog(`@${x.handle}, ${shortDay(x.at)}`, `${gradeLine(x.grade)}<div class="slides">${(x.pics || []).map((f, i) => `<img src="/research/meme-pages/${x.handle}/${f}" alt="Slide ${i + 1}">`).join('') || '<p>No picture saved.</p>'}</div><p class="pre">${esc(x.caption) || 'No caption.'}</p><p class="quiet">${x.likes == null ? 'Likes hidden' : `${x.likes.toLocaleString()} likes`}, ${fmt(x.comments)} comments${x.plays ? `, ${fmt(x.plays)} plays` : ''}. ${x.times ? `${x.times}× this page's normal that year.` : ''} <a href="${href(x.url)}" target="_blank" rel="noopener">Open on Instagram</a></p>
          <form id="swipe"><label>Why does it work?<input name="why" required placeholder="One joke per slide, no explaining"></label><button class="main">Save to swipe file</button></form>`, d => { $('#swipe', d).onsubmit = async ev => { ev.preventDefault(); if (await act($('button', ev.target), () => api('swipe', { url: x.url, account: x.handle, format: x.type, why: ev.target.why.value }), 'Saved to the swipe file')) { d.close(); await reload(); } }; }); };
    };
    return { html, wire };
  },
  photos(S) {
    const list = S.assets.filter(a => a.kind === 'photo');
    return { html: `<div class="head"><h1>Photos</h1>${addFiles('image/jpeg,image/png,image/webp')}</div>
      <h2>Find a photo</h2><p class="quiet">Searches Wikimedia Commons, Openverse, the Library of Congress, Flickr and the web. Add a team, a year or a word like "dunk" to move closer matches up.</p><form class="row" id="find"><input type="search" name="q" required placeholder="Player, team or moment" aria-label="Search photos"><button>Search</button><button type="button" id="scout" hidden>Scout top picks (Jev)</button></form>${S.missingKeys.length ? `<div class="warn"><p>${esc(missingKeys(S))}</p></div>` : ''}<p class="quiet small" id="found" role="status" style="margin-top:14px"></p><div id="scout-out" aria-live="polite"></div><div class="chips" id="from" hidden></div><ul class="grid" id="hits" style="list-style:none"></ul><button id="more" hidden style="margin-top:22px">Show more</button>
      <h2>Saved</h2>${savedGrid(S, list)}`, wire: el => {
      wireSaved(el, S, list);
      const hits = $('#hits', el), chips = $('#from', el), more = $('#more', el), found = $('#found', el), saved = new Set(S.assets.flatMap(a => [a.image, a.source]).filter(Boolean)), isSaved = x => saved.has(x.image) || x.from !== 'Web' && saved.has(x.page), GROUPS = { All: () => true, 'Free licence': x => x.free };
      for (const s of ['Wikimedia Commons', 'Openverse', 'Library of Congress', 'Flickr', 'Web']) GROUPS[s] = x => x.from === s;
      let all = [], failed = [], pick = 'All', shown = 24;
      const count = () => {
        chips.hidden = !all.length; chips.innerHTML = Object.entries(GROUPS).map(([k, f]) => [k, all.filter(f).length]).filter(([, n]) => n).map(([k, n]) => `<button data-g="${k}" aria-pressed="${k === pick}">${k} ${n}</button>`).join('');
        found.textContent = `${all.length ? `${all.length} photo${all.length === 1 ? '' : 's'}.` : 'No photos found. Try fewer words.'}${failed.length ? ` No answer from ${failed.join(', ')}. Search again in a minute to include ${failed.length > 1 ? 'them' : 'it'}.` : ''}`;
      };
      const show = () => {
        const list = all.filter(GROUPS[pick]); count(); more.hidden = list.length <= shown;
        hits.innerHTML = list.slice(0, shown).map(x => `<li class="card"><a href="${href(x.page)}" target="_blank" rel="noopener noreferrer"><img src="${href(x.image)}" alt="${esc(x.name || x.about)}" loading="lazy" referrerpolicy="no-referrer"></a><h3 class="two">${esc(x.name || x.about)}</h3><p style="margin-bottom:8px">${esc(x.credit)}${x.width ? `<br>${x.width} × ${x.height}` : ''}</p><button data-s="${esc(x.id)}"${isSaved(x) ? ' disabled>Saved' : '>Save photo'}</button></li>`).join('');
        // Some sites don't let their pictures load on other pages, so those cards are hidden.
        $$('li', hits).forEach(li => { $('img', li).onerror = () => { const id = $('button', li).dataset.s; all = all.filter(x => x.id !== id); li.hidden = true; count(); }; });
        $$('[data-s]', hits).forEach(b => b.onclick = async () => { const x = all.find(y => y.id === b.dataset.s); if (await act(b, () => api('photos/save', { id: x.id }), 'Photo saved')) { saved.add(x.image); b.disabled = true; b.textContent = 'Saved'; reload(); } });
      };
      chips.onclick = e => { const g = e.target.closest('[data-g]')?.dataset.g; if (!g) return; pick = g; shown = 24; show(); $(`[data-g="${g}"]`, chips)?.focus(); }; more.onclick = () => { shown += 24; show(); };
      let lastQuery = '';
      $('#scout', el).onclick = e => act(e.target, async () => {
        const r = await api('photos/scout', { q: lastQuery, items: all.slice(0, 12) });
        const out = $('#scout-out', el);
        out.innerHTML = `<section class="refinement" style="margin-bottom:14px"><div class="row small"><b>Jev Photo Scout</b><span class="quiet">${esc(r.eraContext || 'Visual watermark, subject & auto-focus scan')}</span></div>${r.picks?.length ? `<ul class="list">${r.picks.map(p => `<li><span><b>${esc(p.name)}</b> <span class="badge badge-ok">Focus ${esc(p.focus || '50% 25%')}</span><br><span class="quiet small">Authentic ${Math.round(p.authentic * 100)}% · Era ${Math.round(p.eraMatch * 100)}%${p.subjectMatch != null ? ` · Subject ${Math.round(p.subjectMatch * 100)}% · Watermark ${Math.round((p.watermark || 0) * 100)}%` : ''}</span></span><button type="button" data-scout-save="${esc(p.id)}">Save pick</button></li>`).join('')}</ul>` : '<p class="small">No clean picks passed visual screening.</p>'}</section>`;
        $$('[data-scout-save]', out).forEach(b => b.onclick = async () => { if (await act(b, () => api('photos/save', { id: b.dataset.scoutSave }), 'Photo saved')) { b.disabled = true; b.textContent = 'Saved'; reload(); } });
      });
      $('#find', el).onsubmit = async e => { e.preventDefault(); lastQuery = e.target.q.value; $('#scout-out', el).innerHTML = ''; found.textContent = 'Searching four places. This takes about 10 seconds.'; const r = await act($('button', e.target), () => api('photos/search', { q: lastQuery })); if (!r) { found.textContent = ''; return; } all = r.results; failed = r.failed; pick = 'All'; shown = 24; $('#scout', el).hidden = !all.length; show(); };
    } };
  },
  clips(S, [mode, id, n]) {
    // Opened from a slide that needs a clip: search for it right away, and put the chosen part in that slide.
    const post = mode === 'for' ? S.posts.find(x => x.id === id) : null, slot = post?.slides[+n], want = slot?.type === 'clip' && !slot.file ? slot : null, back = `#studio/${id}/${+n}`;
    const times = want && /(\d+:\d\d(?:\.\d)?)\s*(?:to|-|–|until)\s*(\d+:\d\d(?:\.\d)?)/.exec(want.wanted || ''), part = times && seconds(times[2]) > seconds(times[1]) && seconds(times[2]) - seconds(times[1]) <= 60 ? [seconds(times[1]), seconds(times[2])] : null;
    const first = want && (/https?:\/\/\S*(?:youtube|youtu\.be|espn)\S*/.exec(want.wanted || '')?.[0].replace(/[.,;)]+$/, '') || want.find || `${post.subject || post.title} ${want.headline || ''}`.trim());
    const go = async (file, btn) => { const r = await act(btn, () => api('use-clip', { id, slide: +n, file }), `The clip is on slide ${+n + 1}`); if (r) { await reload(); location.hash = back.slice(1); } }, use = want && { slide: +n, part, go };
    const list = S.assets.filter(a => a.kind === 'video'), saved = new Set(list.map(a => a.source).filter(Boolean)), ytPage = x => `https://www.youtube.com/watch?v=${x.id.slice(3)}`, isSaved = x => saved.has(x.from === 'ESPN' ? x.page : ytPage(x));
    return { html: `<div class="head"><h1>Clips</h1><div class="row">${addFiles('video/*')}<button id="folder">Open clips folder</button></div></div>
      ${want ? `<div class="empty"><p><b>For slide ${+n + 1} of <a href="${esc(back)}">${esc(post.title)}</a></b></p><p>${esc(want.wanted) || 'Any clip that fits.'}</p></div>` : ''}<h2>Find a clip</h2><p class="quiet">Searches ESPN and YouTube, or paste a link to one video. Any shape works: wide, square or vertical. Watch a clip, pick the part you want, and save up to 60 seconds of it.</p><form class="row" id="find"><input type="search" name="q" required value="${esc(first || '')}" placeholder="Player, play or game, or a link" aria-label="Search clips"><button>Search</button><button type="button" id="scout-clips" hidden>Scout top picks (Jev)</button></form><p class="quiet small" id="found" role="status" style="margin-top:14px"></p><div id="scout-clips-out" aria-live="polite"></div><div class="chips" id="from" hidden></div><ul class="grid wide" id="hits" style="list-style:none"></ul><button id="more" hidden style="margin-top:22px">Show more</button>
      <h2>Saved</h2><p class="quiet">You can also drop your own videos here or into footage/clips. Pick the shape and crop in the Studio.</p>${savedGrid(S, list, want && +n)}`, wire: el => {
      wireSaved(el, S, list); $$('[data-use]', el).forEach(b => b.onclick = () => go(b.dataset.use, b)); $('#folder', el).onclick = e => act(e.target, () => api('open', {}));
      const hits = $('#hits', el), chips = $('#from', el), more = $('#more', el), found = $('#found', el), GROUPS = { All: () => true, ESPN: x => x.from === 'ESPN', YouTube: x => x.from === 'YouTube', 'YouTube Shorts': x => x.from === 'Shorts', 'Under a minute': x => x.seconds && x.seconds <= 60 };
      let all = [], pick = 'All', shown = 24;
      const show = () => {
        const now = all.filter(GROUPS[pick]); more.hidden = now.length <= shown; chips.hidden = !all.length;
        chips.innerHTML = Object.entries(GROUPS).map(([k, f]) => [k, all.filter(f).length]).filter(([, n]) => n).map(([k, n]) => `<button data-g="${k}" aria-pressed="${k === pick}">${k} ${n}</button>`).join('');
        hits.innerHTML = now.slice(0, shown).map(x => `<li class="card"><button class="pic" data-c="${esc(x.id)}"><img src="${href(x.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">${x.seconds ? `<span class="len">${mmss(x.seconds)}</span>` : ''}<h3 class="two">${esc(x.name)}</h3></button><p>${esc([x.by, x.date && shortDay(x.date), x.views != null && `${fmt(x.views)} views`].filter(Boolean).join(', '))}${isSaved(x) ? '. <b>Saved</b>' : ''}</p></li>`).join('');
        $$('[data-c]', hits).forEach(b => b.onclick = () => { const x = all.find(y => y.id === b.dataset.c); cutter(x, () => { saved.add(x.from === 'ESPN' ? x.page : ytPage(x)); show(); }, use); });
      };
      chips.onclick = e => { const g = e.target.closest('[data-g]')?.dataset.g; if (!g) return; pick = g; shown = 24; show(); $(`[data-g="${g}"]`, chips)?.focus(); }; more.onclick = () => { shown += 24; show(); };
      let lastClipQ = '';
      $('#scout-clips', el).onclick = e => act(e.target, async () => {
        const r = await api('clips/scout', { q: lastClipQ, items: all.slice(0, 12) });
        const out = $('#scout-clips-out', el);
        out.innerHTML = `<section class="refinement" style="margin-bottom:14px"><div class="row small"><b>Jev Clip Scout</b><span class="quiet">${esc(r.eraContext || 'Filters out podcasts, NBA 2K & off-era clips')}</span></div>${r.picks?.length ? `<ul class="list">${r.picks.map(p => `<li><span><b>${esc(p.name)}</b><br><span class="quiet small">${esc(p.from)} · Real footage ${Math.round(p.authentic * 100)}% · Era match ${Math.round(p.eraMatch * 100)}%</span></span><button type="button" data-scout-clip="${esc(p.id)}">Open cutter</button></li>`).join('')}</ul>` : '<p class="small">No clean highlight clips passed screening.</p>'}</section>`;
        $$('[data-scout-clip]', out).forEach(b => b.onclick = () => { const x = all.find(y => y.id === b.dataset.scoutClip); if (x) cutter(x, () => { saved.add(x.from === 'ESPN' ? x.page : ytPage(x)); show(); }, use); });
      });
      $('#find', el).onsubmit = async e => { e.preventDefault(); lastClipQ = e.target.q.value; $('#scout-clips-out', el).innerHTML = ''; found.textContent = 'Searching ESPN and YouTube. This takes about 5 seconds.'; let why = ''; const r = await act($('button', e.target), () => api('clips/search', { q: lastClipQ }).catch(err => { why = err.message; })); if (!found.isConnected) return; if (!r) { found.textContent = why; return; } all = r.results; pick = 'All'; shown = 24; $('#scout-clips', el).hidden = !all.length; show(); found.textContent = r.linked ? 'The video from your link.' : `${all.length ? `${all.length} clip${all.length === 1 ? '' : 's'}.` : 'No clips found. Try fewer words.'}${r.failed.length ? ` No answer from ${r.failed.join(', ')}.` : ''}`; };
      if (want) $('#find', el).requestSubmit();
    } };
  },
  ideas(S, [show = 'open', one]) {
    const EDITABLE_STATUSES = { new: 'New', developing: 'Working on it', shelved: 'Shelved' };
    const isOpen = i => i.status === 'new' || i.status === 'developing';
    const sets = { open: S.ideas.filter(isOpen).sort((a, b) => !!b.starred - !!a.starred), starred: S.ideas.filter(i => isOpen(i) && i.starred), used: S.ideas.filter(i => i.status === 'used'), shelved: S.ideas.filter(i => i.status === 'shelved'), all: S.ideas };
    const tab = Object.hasOwn(sets, show) ? show : 'open', list = sets[tab];
    const canShelve = i => isOpen(i) && (tab === 'open' || tab === 'starred' || tab === 'all');
    const linkedPosts = i => {
      const out = [];
      if (i.post) { const p = S.posts.find(x => x.id === i.post); if (p) out.push(p); }
      for (const p of S.posts) if (p.idea === i.id && !out.some(x => x.id === p.id)) out.push(p);
      return out;
    };
    const row = i => {
      const used = i.status === 'used', posts = linkedPosts(i), primary = posts.find(p => !p.shelf) || posts[0];
      const postLinks = posts.length ? `<p>Made into ${posts.map(p => `<a href="#studio/${esc(p.id)}">${esc(p.title)}</a>`).join(', ')}.</p>` : used ? '<p class="quiet">No linked post recorded.</p>' : '';
      const summary = ideaSummary(i);
      const body = used
        ? `${postLinks}${i.body ? `<p class="pre">${esc(i.body)}</p>` : ''}`
        : `${postLinks}${i.problem ? `<p class="warn">${esc(i.problem)}</p>` : ''}<form><label>Idea<input name="title" value="${esc(i.title)}"></label><label>Details<textarea name="body" rows="4">${esc(i.body)}</textarea></label>${ideaMetaInputs(i)}<div class="row"><select name="status" aria-label="Status">${Object.entries(EDITABLE_STATUSES).map(([k, l]) => `<option value="${k}"${k === i.status ? ' selected' : ''}>${l}</option>`).join('')}</select><select name="pillar" aria-label="Series family">${pillarOptions(i.pillar)}</select><select name="series" aria-label="Series">${seriesOptions(i.series || '')}</select><button>Save changes</button></div></form>`;
      const actions = used
        ? (primary ? `<div class="idea-actions"><a class="btn" href="#studio/${esc(primary.id)}" aria-label="View post: ${esc(primary.title)}">View post</a></div>` : '')
        : isOpen(i)
          ? `<div class="idea-actions">${canShelve(i) ? `<button type="button" data-shelve="${esc(i.id)}" aria-label="Move to shelved: ${esc(i.title)}">Move to shelved</button>` : ''}<button type="button" data-develop="${esc(i.id)}">Develop</button><button type="button" data-make="${esc(i.id)}" aria-label="Make a post: ${esc(i.title)}">Make a post</button></div>`
          : i.status === 'shelved'
            ? `<div class="idea-actions"><button type="button" class="danger" data-delete-idea="${esc(i.id)}" aria-label="Delete: ${esc(i.title)}">Delete</button></div>`
            : '';
      return `<div class="idea" data-pillar="${esc(i.pillar || 'other')}" data-genre="${summary.genre}" data-text="${esc(summary.text)}">${isOpen(i) ? `<button type="button" class="star" data-star="${esc(i.id)}" aria-pressed="${!!i.starred}" aria-label="Star: ${esc(i.title)}"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.3L12 17.4l-5.6 3 1.1-6.3L3 9.7l6.2-.9z"/></svg></button>` : '<span></span>'}<details data-id="${esc(i.id)}"${i.id === one ? ' open' : ''}><summary>${summary.html}</summary>${body}</details>${actions}</div>`;
    };
    return { html: `<div class="head"><h1>Ideas</h1><button type="button" class="main" id="create-idea">Create new idea</button></div><p class="quiet">Shelve ideas that don't work out to keep them out of the way until you restore or delete them. Star the ones you want next: the daily drafts use those first.</p>
      ${suggestionsPanel(S.generatedIdeas)}
      <div id="maker" hidden></div>
      <h2 class="your-ideas">Your ideas</h2>
      <div class="row" style="margin:0 0 14px"><div class="chips" style="margin:0">${Object.entries({ open: 'Open', starred: 'Starred', used: 'Used', shelved: 'Shelved', all: 'All' }).map(([k, l]) => `<button type="button" data-s="${k}" aria-pressed="${tab === k}">${l} ${sets[k].length}</button>`).join('')}</div><button type="button" class="danger" id="delete-shelved"${sets.shelved.length ? '' : ' disabled'}>Delete all shelved</button><select id="pillar-filter" aria-label="Filter by genre or series family" style="width:auto"><option value="">All ideas</option><optgroup label="Genre">${Object.entries(GENRES).map(([key, g]) => `<option value="genre:${key}">${esc(g.label)}</option>`).join('')}</optgroup><optgroup label="Series family">${pillarOptions('')}</optgroup></select><input type="search" id="q" placeholder="Search ideas" aria-label="Search ideas"></div>
      <div id="ideas">${list.map(row).join('') || '<p style="padding:14px 16px;margin:0">None here.</p>'}</div>`, wire: el => {
      wireMaker(el); if (one) requestAnimationFrame(() => $('details[open]', el)?.scrollIntoView({ block: 'center' }));
      wireSuggestions(el, async () => {
        // Show the new idea in the list below, unless that would throw away an open edit.
        if (!['open', 'all'].includes(tab) || $$('#ideas input, #ideas textarea', el).some(x => x.value !== x.defaultValue)) return false;
        await reload();
        await draw({ keep: true });
        return true;
      });
      $$('#ideas details form', el).forEach(wireRefinement);
      $$('[data-develop], [data-make]', el).forEach(b => b.onclick = () => {
        const form = $('form', b.closest('.idea'));
        const changed = Array.from(form.elements).some(f => f.tagName === 'SELECT'
          ? f.value !== (Array.from(f.options).find(o => o.defaultSelected) || f.options[0])?.value
          : 'defaultValue' in f && f.value !== f.defaultValue);
        if (changed)
          return toast('Save your edits before developing this idea.', true);
        const id = b.dataset.develop || b.dataset.make;
        compose({ saved: live().ideas.find(i => i.id === id), draft: !!b.dataset.make });
      });
      $('#create-idea', el).onclick = () => ideaBox(false, () => { if (tab === 'open' || tab === 'all') return draw({ keep: true }); location.hash = 'ideas'; });
      $$('[data-s]', el).forEach(b => b.onclick = () => { location.hash = `ideas/${b.dataset.s}`; });
      const applyBacklogFilter = () => {
        const qv = ($('#q', el)?.value || '').toLowerCase();
        const pv = $('#pillar-filter', el)?.value || '';
        $$('.idea', el).forEach(d => {
          const matches = pv.startsWith('genre:') ? d.dataset.genre === pv.slice(6) : !pv || d.dataset.pillar === pv;
          d.hidden = !matches || !d.dataset.text.includes(qv);
        });
      };
      $('#q', el).oninput = applyBacklogFilter;
      $('#pillar-filter', el).onchange = applyBacklogFilter;
      const redrawAfter = async (query, focusId) => {
        await reload();
        await draw({ keep: true });
        const main = $('#main'), search = $('#q', main);
        if (query && search) { search.value = query; search.dispatchEvent(new Event('input')); }
        const focusTarget = (focusId && $(`#ideas details[data-id="${CSS.escape(focusId)}"] > summary`, main)) || $(`[data-s="${CSS.escape(tab)}"]`, main);
        focusTarget?.focus({ preventScroll: true });
      };
      $$('[data-shelve]', el).forEach(b => b.onclick = async () => {
        const id = b.dataset.shelve, rows = $$('.idea:not([hidden])', el), idx = rows.indexOf(b.closest('.idea'));
        const nextId = tab === 'all' ? id : rows[idx + 1]?.querySelector('details')?.dataset.id || rows[idx - 1]?.querySelector('details')?.dataset.id;
        const query = $('#q', el)?.value || '';
        if (await act(b, () => api('idea', { id, status: 'shelved', starred: '' }), 'Moved to shelved')) await redrawAfter(query, nextId);
      });
      $$('[data-delete-idea]', el).forEach(b => b.onclick = () => {
        const id = b.dataset.deleteIdea, idea = S.ideas.find(i => i.id === id);
        if (!idea) return;
        const rows = $$('.idea:not([hidden])', el), idx = rows.indexOf(b.closest('.idea'));
        const nextId = rows[idx + 1]?.querySelector('details')?.dataset.id || rows[idx - 1]?.querySelector('details')?.dataset.id;
        const query = $('#q', el)?.value || '';
        dialog('Delete this idea?', `<p><b>${esc(idea.title)}</b></p><p>This permanently deletes the shelved idea and cannot be undone.</p><div class="row"><button type="button" id="cancel-del" autofocus>Cancel</button><button type="button" class="danger" id="confirm-del">Delete idea</button></div>`, d => {
          $('#cancel-del', d).onclick = () => d.close();
          $('#confirm-del', d).onclick = async e => {
            if (await act(e.target, () => api('idea/delete', { id }), 'Idea deleted')) { d.close(); await redrawAfter(query, nextId); }
          };
        });
      });
      const delAll = $('#delete-shelved', el);
      if (delAll) delAll.onclick = () => {
        const n = sets.shelved.length;
        if (!n) return;
        const query = $('#q', el)?.value || '';
        dialog('Delete all shelved ideas?', `<p>This permanently deletes all <b>${n}</b> shelved ${n === 1 ? 'idea' : 'ideas'} and cannot be undone. Open and used ideas stay untouched.</p><div class="row"><button type="button" id="cancel-del" autofocus>Cancel</button><button type="button" class="danger" id="confirm-del">Delete all shelved</button></div>`, d => {
          $('#cancel-del', d).onclick = () => d.close();
          $('#confirm-del', d).onclick = async e => {
            const r = await act(e.target, () => api('ideas/delete-shelved', {}));
            if (r) { d.close(); toast(`Deleted ${r.deleted} shelved ${r.deleted === 1 ? 'idea' : 'ideas'}`); await redrawAfter(query, null); }
          };
        });
      };
      $$('details form', el).forEach(f => f.onsubmit = async e => { e.preventDefault(); if (await act($('button', f), () => api('idea', { id: f.parentElement.dataset.id, ...formData(f) }), 'Saved')) { await reload(); draw({ keep: true }); } });
    } };
  },
  analytics(S) {
    const COLS = [['views', 'Views'], ['reach', 'Reach'], ['likes', 'Likes'], ['comments', 'Comments'], ['saves', 'Saves'], ['shares', 'Shares'], ['follows', 'Follows'], ['profileVisits', 'Profile visits'], ...(S.analytics.posts.some(x => x.kind === 'reel') ? [['avgWatchMs', 'Watched', v => `${(v / 1000).toFixed(1)} s`], ['skipRate', 'Skipped', v => `${Math.round(v)}%`]] : [])];
    const A = S.analytics, T = A.totals, pct = v => v == null ? '–' : `${(v * 100).toFixed(1)}%`, one = v => v == null ? '–' : v.toFixed(1), posted = S.posts.filter(x => x.status === 'posted'), acc = S.account.filter(x => x.followers != null), last = acc.at(-1);
    return { html: `<div class="head"><h1>Analytics</h1>${S.connected ? `<div class="row"><span class="quiet small">${S.watch.error ? `Instagram didn't answer: ${esc(S.watch.error)}` : `Synced ${ago(S.sync.lastSync)}`}</span><button id="sync">Sync Instagram</button></div>` : ''}</div>
      ${S.connected ? '' : '<div class="empty"><p><b>Instagram isn\'t connected yet.</b> Until it is, type numbers in below. To connect, follow "Connect Instagram" in README.md. It needs a professional account and a Facebook login.</p></div>'}${(S.sync.warnings || []).length ? `<div class="warn">${S.sync.warnings.map(w => `<p>${esc(w)}</p>`).join('')}</div>` : ''}
      ${last || T.posts ? `<div class="scroll" style="margin-top:20px"><table><tr><th class="r">Followers</th><th class="r">Posts measured</th><th class="r">Views</th><th class="r">Likes</th><th class="r">Comments</th><th class="r">Saves</th><th class="r">Shares</th><th class="r">Follows</th></tr><tr style="font-size:24px;font-weight:800"><td class="r">${last ? last.followers.toLocaleString() : '–'}</td>${['posts', 'views', 'likes', 'comments', 'saves', 'shares', 'follows'].map(k => `<td class="r">${fmt(T[k])}</td>`).join('')}</tr></table></div>` : ''}
      <h2>Followers</h2>${acc.length > 1 ? line(acc.map(x => ({ x: Date.parse(x.at), y: x.followers })), 'followers') : '<p class="quiet">A line appears here after two follower counts.</p>'}
      <h2>Who you reach</h2>${(R => R ? `<p>${R.others == null ? `${fmt(R.reach)} people in seven days, up to ${shortDay(R.at)}. Instagram didn't split them by followers.` : `In the seven days up to ${shortDay(R.at)}, <b>${fmt(R.others)}</b> of the ${fmt(R.reach)} people you reached don't follow you${R.reach ? `, ${Math.round(R.others / R.reach * 100)}%` : ''}.`}</p>${S.reach.length > 1 ? `<details><summary>Earlier weeks</summary><div class="scroll"><table><tr><th>Seven days up to</th><th class="r">Reached</th><th class="r">Not followers</th></tr>${S.reach.slice(-60).reverse().filter((_, i) => i % 7 === 0).map(x => `<tr><td>${shortDay(x.at)}</td><td class="r">${fmt(x.reach)}</td><td class="r">${fmt(x.others)}</td></tr>`).join('')}</table></div></details>` : ''}` : '<p class="quiet">Shows how many people who don\'t follow you saw your posts, once there are posts. Instagram gives this for the whole page, not for each post.</p>')(S.reach.at(-1))}
      <h2>Editorial decisions</h2><p>${S.editorial.samples} reviewed versions or pairs · Observations only</p>
      ${[['Reasons',S.editorial.reasons],['Changes',S.editorial.edits],['Blind choices',S.editorial.outcomes]].map(([k,rows]) => rows.length ? `<p><b>${k}</b> · ${rows.map(([r,n]) => esc(r)+' ('+n+')').join(' · ')}</p>` : '').join('')}
      <h2>Creative choices at day seven</h2><p class="quiet">Per 1,000 reached. Each metric needs five comparable posts. A dash means insufficient data.</p>
      ${A.segments.length ? `<div class="scroll"><table><tr><th>Choice</th><th>Posts</th><th>Shares</th><th>Saves</th><th>Comments</th><th>Follows</th></tr>${A.segments.map(s => `<tr><td>${esc(s.field)} · ${esc(s.label)}</td><td>${s.n}</td>${Object.values(s.metrics).map(v => `<td>${v == null ? '—' : one(v)}</td>`).join('')}</tr>`).join('')}</table></div>` : '<p>Waiting for comparable results.</p>'}
      <h2>Which formats work</h2><p class="quiet">Every post counts with its numbers from day seven, so new and old posts compare fairly. A format gets a ranking after ${A.enough} posts.</p>${A.formats.length ? `<div class="scroll"><table><tr><th>Format</th><th class="r">Posts</th><th class="r">Seven days old</th><th class="r">Average views</th><th class="r">Shares per 1,000 reached</th><th class="r">Saves per 1,000 reached</th><th class="r">Follows per 1,000 reached</th><th class="r">Engagement</th></tr>${A.formats.map(f => `<tr><td><b>${esc(f.format)}</b>${f.enough ? '' : '<br><span class="quiet small">Too few to rank</span>'}</td><td class="r">${f.posts}</td><td class="r">${f.measured}</td><td class="r">${fmt(f.avgViews)}</td><td class="r">${one(f.sendsPerK)}</td><td class="r">${one(f.savesPerK)}</td><td class="r">${one(f.followsPerK)}</td><td class="r">${pct(f.rate)}</td></tr>`).join('')}</table></div>` : '<p class="quiet">Nothing measured yet.</p>'}
      ${A.posts.length ? `<h2>Every post</h2><p class="quiet">The latest numbers. A dash means Instagram didn't give that number.</p><div class="scroll"><table><tr><th>Post</th><th>Date</th>${COLS.map(([, l]) => `<th class="r">${l}</th>`).join('')}</tr>${A.posts.map(x => `<tr><td><b>${esc(x.title)}</b></td><td style="white-space:nowrap">${shortDay(x.date)}</td>${COLS.map(([k, , f]) => `<td class="r">${x[k] == null ? '–' : (f || fmt)(x[k])}</td>`).join('')}</tr>`).join('')}</table></div>` : ''}
      <h2>Type numbers in</h2><div class="cols"><form id="stats"><label>Post<select name="postId" required>${posted.length ? posted.map(x => `<option value="${x.id}">${esc(x.title)}</option>`).join('') : '<option value="">Nothing posted yet</option>'}</select></label><div class="row" style="align-items:end">${['views', 'reach', 'likes', 'comments', 'saves', 'shares', 'follows'].map(k => `<label style="width:92px">${k[0].toUpperCase() + k.slice(1)}<input name="${k}" inputmode="numeric"></label>`).join('')}</div><p style="margin-top:12px"><button${posted.length ? '' : ' disabled'}>Save numbers</button></p></form><form id="fol"><label>Followers today<input name="followers" inputmode="numeric" required></label><button>Save count</button></form></div>
      <div class="head" style="margin-top:34px"><h2 style="margin:0">Comments</h2>${S.comments.length ? '<button id="mine-comments">Mine ideas & corrections (Jev)</button>' : ''}</div>
      <div id="mined-comments" aria-live="polite">${S.minedComments?.leads?.length ? `<section class="refinement" style="margin-bottom:14px"><b>Mined fan leads (${S.minedComments.leads.length})</b><ul class="list">${S.minedComments.leads.map(l => `<li><span><b>${esc(l.kind)}</b> · @${esc(l.user)}: "${esc(l.text)}"${l.warehouseFact ? `<br><span class="quiet small">${esc(l.warehouseFact)}</span>` : ''}</span>${ideaButton(l.suggestedTitle, l.suggestedBody, 'talk')}</li>`).join('')}</ul></section>` : ''}</div>
      ${S.comments.length ? `<ul class="list">${S.comments.map(c => `<li><span>${esc(c.text)}<br><span class="quiet small">@${esc(c.username)}, ${ago(c.timestamp)}</span></span>${c.permalink ? `<a href="${href(c.permalink)}" target="_blank" rel="noopener">Reply</a>` : ''}</li>`).join('')}</ul>` : '<p class="quiet">Comments show up here once Instagram is connected.</p>'}`, wire: el => {
      const go = (id, done) => { const f = $(id, el); f.onsubmit = async e => { e.preventDefault(); if (await act($('button', f), () => api('stats', formData(f)), done)) { await reload(); draw({ keep: true }); } }; }; go('#stats', 'Numbers saved'); go('#fol', 'Count saved');
      wireIdeas(el);
      const mc = $('#mine-comments', el);
      if (mc) mc.onclick = () => act(mc, async () => {
        const r = await api('comments/mine', { limit: 30 });
        const box = $('#mined-comments', el);
        box.innerHTML = `<section class="refinement" style="margin-bottom:14px"><div class="row small"><b>Jev Comment Miner</b><span class="quiet">Screened ${r.screened} comments</span></div>${r.leads?.length ? `<ul class="list">${r.leads.map(l => `<li><span><b>${esc(l.kind)}</b> <span class="badge ${l.accuracy === 'inaccurate' ? 'badge-bad' : 'badge-ok'}">${esc(l.accuracy || 'lead')}</span> · @${esc(l.user)}: "${esc(l.text)}"${l.warehouseFact ? `<br><span class="quiet small">${esc(l.warehouseFact)}</span>` : ''}</span>${ideaButton(l.suggestedTitle, l.suggestedBody, 'talk')}</li>`).join('')}</ul>` : '<p class="small">No substantive follow-up ideas found in recent comments.</p>'}</section>`;
        wireIdeas(box);
      }, 'Comments mined');
      const b = $('#sync', el); if (b) b.onclick = () => act(b, async () => { const r = await api('sync', {}); await reload(); await draw({ keep: true }); toast(`Synced ${r.posts} posts`); }); hoverLine(el);
    } };
  },
  notes(S) {
    return { html: `<h1>Notes and decisions</h1><h2>Research notes</h2>${S.research.map((r, i) => `<details${i ? '' : ' open'}><summary>${esc(r.title)}</summary><div class="note">${md(r.body)}</div></details>`).join('')}
      <details><summary>Write a note</summary><form id="note" style="max-width:640px"><label>Title<input name="title" required></label><label>Note<textarea name="body" rows="7"></textarea></label><button class="main">Save note</button></form></details>
      <h2>Decisions made with Jev</h2><p class="quiet">Every judgement call on the account, what the choices were, and how sure Jev was.</p><div class="scroll"><table><tr><th>Date</th><th>Question</th><th>Picked</th><th class="r">Sure</th><th>Scores</th></tr>${S.decisions.map(d => `<tr><td style="white-space:nowrap">${shortDay(d.at)}</td><td>${esc(d.question)}${d.note ? `<br><span class="quiet">${esc(d.note)}</span>` : ''}</td><td><b>${esc(d.picked)}</b></td><td class="r">${d.confidence == null ? '–' : `${Math.round(d.confidence * 100)}%`}</td><td class="quiet small">${d.scores ? Object.entries(d.scores).slice(0, 8).map(([k, v]) => `${esc(k)} ${Math.round(v * 100)}`).join(', ') : esc((d.options || []).join(', '))}</td></tr>`).join('')}</table></div>`, wire: el => { $('#note', el).onsubmit = async e => { e.preventDefault(); if (await act($('button', e.target), () => api('research', formData(e.target)), 'Note saved')) { await reload(); draw(); } }; } };
  },
};
function trendBars(list, outlets = false) { const metric = x => outlets ? x.sources.length : x.stories; if (!list.length) return '<p class="quiet">Nothing counted yet.</p>'; const max = Math.max(...list.map(metric)); return `<div class="bars">${list.map(x => `<span title="${esc(x.name)}">${esc(x.name)}</span><div title="${x.stories} stories from ${x.sources.length} outlets"><i style="width:${metric(x) / max * 78}%"></i>${metric(x)}</div>`).join('')}</div>`; }
function line(pts, unit) {
  const W = 900, H = 240, l = 64, b = 30, t = 12, r = 20, xs = pts.map(p => p.x), ys = pts.map(p => p.y), x0 = Math.min(...xs), x1 = Math.max(...xs), lo = Math.min(...ys), hi = Math.max(...ys), pad = (hi - lo || hi || 1) * .1, y0 = Math.max(0, Math.floor(lo - pad)), y1 = y0 + 2 * Math.ceil((hi + pad - y0) / 2), X = v => l + (v - x0) / (x1 - x0 || 1) * (W - l - r), Y = v => H - b - (v - y0) / (y1 - y0) * (H - b - t);
  const poly = pts.map(p => `${X(p.x)},${Y(p.y)}`).join(' ');
  return `<svg class="line" viewBox="0 0 ${W} ${H}" style="max-width:900px;width:100%;overflow:visible" role="img" aria-label="${esc(unit)} from ${ys[0]} to ${ys.at(-1)}" data-pts="${esc(JSON.stringify(pts.map(p => [X(p.x), Y(p.y), `${p.y.toLocaleString()} ${unit}, ${shortDay(new Date(p.x).toISOString())}`])))}"><rect x="${l}" y="${t}" width="${W - l - r}" height="${H - b - t}" fill="#c0c0c0" stroke="#808080"/>${[y0, (y0 + y1) / 2, y1].map(v => `<line x1="${l}" x2="${W - r}" y1="${Y(v)}" y2="${Y(v)}" stroke="#000"/><text x="${l - 10}" y="${Y(v) + 5}" text-anchor="end" font-size="13" fill="#000">${fmt(v)}</text>`).join('')}<text x="${l}" y="${H - 6}" font-size="13" fill="#000">${shortDay(new Date(x0).toISOString())}</text><text x="${W - r}" y="${H - 6}" text-anchor="end" font-size="13" fill="#000">${shortDay(new Date(x1).toISOString())}</text><polyline fill="none" stroke="#000080" stroke-width="2.5" stroke-linejoin="round" points="${poly}"/><circle r="5.5" fill="#000080" stroke="#fff" stroke-width="2.5" cx="${X(pts.at(-1).x)}" cy="${Y(ys.at(-1))}"/></svg><p class="quiet small" data-read>${ys.at(-1).toLocaleString()} ${esc(unit)}, ${shortDay(new Date(xs.at(-1)).toISOString())}</p>`;
}
function hoverLine(el) { $$('svg.line', el).forEach(s => { const pts = JSON.parse(s.dataset.pts), dot = $('circle', s), out = s.nextElementSibling; s.onpointermove = e => { const r = s.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * 900, p = pts.reduce((a, c) => Math.abs(c[0] - x) < Math.abs(a[0] - x) ? c : a); dot.setAttribute('cx', p[0]); dot.setAttribute('cy', p[1]); out.textContent = p[2]; }; }); }
// Small, safe subset of Markdown: everything is escaped first.
function md(t) {
  const inline = s => esc(s).replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`(.+?)`/g, '<code>$1</code>');
  return t.split(/\n{2,}/).map(b => { const L = b.split('\n').filter(Boolean); if (!L.length) return ''; if (/^#{2,4} /.test(L[0])) return `<h3>${inline(L[0].replace(/^#+ /, ''))}</h3>${L.length > 1 ? md(L.slice(1).join('\n')) : ''}`;
    if (L.every(l => /^\|/.test(l))) { const rows = L.filter(l => !/^\|[\s:|-]+\|$/.test(l)).map(l => l.slice(1, -1).split('|').map(c => c.trim())); return `<div class="scroll"><table>${rows.map((r, i) => `<tr>${r.map(c => i ? `<td>${inline(c)}</td>` : `<th>${inline(c)}</th>`).join('')}</tr>`).join('')}</table></div>`; }
    if (L.every(l => /^([-*]|\d+\.) /.test(l))) return `<ul>${L.map(l => `<li>${inline(l.replace(/^([-*]|\d+\.) /, ''))}</li>`).join('')}</ul>`; return `<p>${inline(L.join(' '))}</p>`; }).join('');
}
