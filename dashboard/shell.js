// The Windows XP parts around the pages: the welcome screen, window, taskbar, menus and message boxes.
import { initSounds, sound, soundSettings } from './sounds.js';
import { decorate } from './xp-assets.js';
import { esc, dialog } from './app.js'; // only used later: app.js loads this file first
const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];

decorate();
initSounds();

const GROUPS = [['Posts', ['today', 'ideas', 'generation', 'studio', 'queue']], ['Research', ['history', 'wire', 'trends', 'vault', 'pages', 'creative']], ['Library', ['photos', 'clips', 'analytics', 'notes']]];
const ICON = { history: 'on-this-day', wire: 'news', pages: 'reference', creative: 'photos' };
const icon = k => `<img src="/dashboard/art/nav-${ICON[k] || k}.png" alt="">`;
const root = document.documentElement, desktop = $('#desktop');

/** Draws every list of pages. `pages` has [key, label, count]. */
export function drawPages(pages, now) {
  const by = Object.fromEntries(pages.map(p => [p[0], p])), current = k => k === now ? ' aria-current="page"' : '';
  const shut = $('#nav details') ? $$('#nav details:not([open])').map(d => d.dataset.group) : ['Research', 'Library'], focused = $('#nav').contains(document.activeElement) && document.activeElement.getAttribute('href');
  $('#nav').innerHTML = GROUPS.map(([name, keys]) => `<details data-group="${name}"${shut.includes(name) && !keys.includes(now) ? '' : ' open'}><summary>${name}</summary><ul>${keys.map(k => `<li><a href="#${k}"${current(k)}>${icon(k)}${by[k][1]}${by[k][2] || k === 'generation' ? ` <span>${by[k][2] || ''}</span>` : ''}</a></li>`).join('')}</ul></details>`).join('');
  if (focused) $(`#nav a[href="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  if ($('#address').options.length) { $('#address').value = by[now] ? now : 'today'; return; }
  // These never change, so they are only drawn once. Redrawing would close an open menu.
  const links = keys => keys.map(k => `<a href="#${k}">${icon(k)}${by[k][1]}</a>`).join('');
  $('#address').innerHTML = pages.map(([k, l]) => `<option value="${k}"${k === now ? ' selected' : ''}>Buckets HQ\\${l}</option>`).join('');
  $('#menu-pages').innerHTML = links(pages.map(p => p[0]));
  $('#icons').innerHTML = `<li><a href="#today"><i class="computer"></i><span>My Computer</span></a></li>${pages.map(([k, l]) => `<li><a href="#${k}">${icon(k)}<span>${l}</span></a></li>`).join('')}<li><a href="#studio/trash"><i id="recycle-bin"></i><span>Recycle Bin</span></a></li>`;
  $('#start-menu').innerHTML = `<div class="start-user"><img src="/dashboard/art/logo.png" alt=""><b></b></div><div class="start-lists"><div>${links([...GROUPS[0][1], 'photos', 'clips'])}</div><div>${links([...GROUPS[1][1], 'analytics', 'notes'])}</div></div><div class="start-foot"><button type="button" data-do="logoff"><img src="/dashboard/art/logoff.svg" alt="">Log Off</button><button class="power" type="button" data-do="power">Turn Off Computer</button></div>`;
}
/** Names, counts and the queue in the status bar, tray and welcome screen. */
export function drawStatus(S) {
  const drafts = S.posts.filter(x => x.status === 'draft').length, queued = S.posts.filter(x => x.status === 'queued').length, waiting = `${drafts || 'No'} draft${drafts === 1 ? '' : 's'} waiting`, who = `@${S.config.handle}`;
  $('#who').textContent = $('#whose').textContent = $('.start-user b').textContent = $('#account-name').textContent = who;
  $('#recycle-bin').classList.toggle('full', S.posts.some(x => x.shelf === 'trash'));
  $('#count').textContent = waiting; if (!$('#account').disabled) $('#account-note').textContent = waiting;
  const line = S.queue.paused ? 'The queue is paused' : `${queued || 'No'} post${queued === 1 ? '' : 's'} in the queue`, tray = $('#tray-queue'); tray.title = line; tray.setAttribute('aria-label', line); tray.classList.toggle('paused', !!S.queue.paused);
}
export const caption = title => { $('#caption').textContent = `${title} - Buckets HQ`; $('#task span').textContent = `${title} - Buckets HQ`; };

/** An XP message box. Resolves to true for the first button. `careful` makes the second one the default. */
export function ask(text, { title = 'Buckets HQ', yes = 'Yes', no = 'No', careful = false } = {}) {
  const d = $('#ask');
  d.innerHTML = `<form method="dialog"><h1 id="ask-title">${esc(title)}</h1><button class="x" value="no" aria-label="Close"></button><p id="ask-text">${esc(text)}</p><div class="row"><button value="yes"${careful ? '' : ' class="main" autofocus'}>${esc(yes)}</button><button value="no"${careful ? ' class="main" autofocus' : ''}>${esc(no)}</button></div></form>`;
  sound(careful ? 'exclamation' : 'ding');
  d.returnValue = 'no'; d.showModal();
  return new Promise(done => d.addEventListener('close', () => done(d.returnValue === 'yes'), { once: true }));
}

/* ---------- Welcome screen ---------- */
// The session ends with the tab or the Mac app, so each start asks again. Reloading the page does not.
const session = { get: () => { try { return sessionStorage.getItem('hq-session'); } catch { return null; } }, set: on => { try { on ? sessionStorage.setItem('hq-session', 'on') : sessionStorage.removeItem('hq-session'); } catch { /* only this page */ } } };
let entered; const inside = new Promise(done => { entered = done; });
const welcome = $('#welcome'), account = $('#account'), step = $('#password-step'), enter = $('#enter');
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const pause = ms => new Promise(resolve => setTimeout(resolve, reduced() ? 0 : ms));
let bootTimer;
function stage(name, message = '') {
  clearTimeout(bootTimer);
  welcome.dataset.stage = name;
  $('#session-message').textContent = message;
  step.hidden = name !== 'password';
  $('#prompt').textContent = step.hidden ? 'To begin, click your user name' : 'To log on, click the arrow or press Enter';
  account.setAttribute('aria-expanded', !step.hidden);
  $('#hint').setAttribute('aria-expanded', 'false');
  $('#password-hint').hidden = true;
}
function choose() {
  stage('choose');
  account.disabled = false;
  $('#account-note').textContent = $('#count').textContent;
  account.focus();
}
function boot() {
  stage('boot');
  $('#boot-note').textContent = 'Starting Buckets HQ';
  $('#boot').setAttribute('aria-label','Skip startup');
  $('#boot').focus();
  bootTimer = setTimeout(choose, reduced() ? 0 : 1450);
}
function open() {
  root.classList.add('on');
  desktop.inert = false;
  raise();
  session.set(true);
  entered();
}
export function logOn(ready) {
  let startup = !session.get();
  $('#boot').onclick = () => {
    if (welcome.dataset.stage === 'off') { startup = false; sound('startup'); boot(); }
    else choose();
  };
  account.onclick = () => {
    if (!step.hidden) return enter.click();
    stage('password');
    sound(startup ? 'startup' : 'start');
    startup = false;
    enter.focus();
  };
  $('#hint').onclick = e => {
    const hint = $('#password-hint');
    hint.hidden = !hint.hidden;
    e.currentTarget.setAttribute('aria-expanded', !hint.hidden);
    if (!hint.hidden) sound('balloon');
  };
  // WebKit can move focus to the document when the hint is clicked.
  document.addEventListener('keydown', e => {
    if (step.hidden || $('#power-box').open || e.defaultPrevented) return;
    if (e.key === 'Escape') choose();
    if (e.key === 'Enter' && e.target === document.body) enter.click();
  });
  enter.onclick = async () => {
    if (step.hidden) return;
    stage('loading');
    account.disabled = true;
    $('#account-note').textContent = 'Loading your personal settings…';
    await Promise.allSettled([ready,pause(650)]);
    stage('message','welcome');
    sound('logon');
    await pause(780);
    open();
    $('#main').focus({ preventScroll:true });
  };
  if (session.get()) open(); else boot();
  return inside;
}
async function logOff(action = 'logoff') {
  session.set(false);
  desktop.inert = true;
  root.classList.remove('on');
  const off = action === 'off' || action === 'restart';
  stage('message', off ? 'Windows is shutting down…' : 'Saving your settings…');
  sound(off ? 'shutdown' : 'logoff');
  await pause(850);
  if (action === 'restart') { sound('startup'); boot(); }
  else if (action === 'off') {
    stage('off');
    $('#boot-note').textContent = 'Click to start Buckets HQ';
    $('#boot').setAttribute('aria-label','Start Buckets HQ');
    $('#boot').focus();
  } else choose();
}
function power() {
  const box = $('#power-box');
  box.returnValue = 'cancel';
  box.showModal();
  box.addEventListener('close', () => {
    if (box.returnValue !== 'cancel') logOff(box.returnValue);
  }, { once:true });
}
$('#welcome-power').onclick = power;

/* ---------- Window and taskbar ---------- */
const kept = 'hq-maximized', task = $('#task');
const show = state => {
  const old = desktop.dataset.window;
  if (old && state !== old) sound(state === 'open' ? 'restore' : 'minimize');
  desktop.dataset.window = state; const up = state === 'open'; task.setAttribute('aria-pressed', up); task.hidden = state === 'closed'; };
const maximize = on => { desktop.classList.toggle('maximized', on); $('.caption-buttons [data-window="max"]').setAttribute('aria-label', on ? 'Restore' : 'Maximize'); };
try { maximize(localStorage.getItem(kept) === 'on'); } catch { /* starts restored */ }
show('open');
/** Brings the window back, for example after a link on the desktop. */
export const raise = () => show('open');
const toggle = () => { const on = !desktop.classList.contains('maximized'); sound(on ? 'restore' : 'minimize'); maximize(on); try { localStorage.setItem(kept, on ? 'on' : 'off'); } catch { /* only this page */ } };
task.onclick = () => { const up = desktop.dataset.window === 'open'; show(up ? 'min' : 'open'); if (!up) $('#main').focus({ preventScroll: true }); };
const titleBar = $('.title-bar'), frame = $('#window');
titleBar.ondblclick = e => { if (!e.target.closest('button')) toggle(); };
// Keep the whole window reachable, including the taskbar below it.
titleBar.onpointerdown = e => {
  if (e.button || e.target.closest('button') || desktop.classList.contains('maximized')) return;
  const rect = frame.getBoundingClientRect(), bottom = $('#taskbar').getBoundingClientRect().top;
  const startX = e.clientX - rect.left, startY = e.clientY - rect.top;
  titleBar.setPointerCapture(e.pointerId);
  titleBar.onpointermove = move => {
    const x = Math.max(0, Math.min(innerWidth - rect.width, move.clientX - startX));
    const y = Math.max(0, Math.min(bottom - rect.height, move.clientY - startY));
    frame.style.translate = `${x - frame.offsetLeft}px ${y - frame.offsetTop}px`;
  };
};
titleBar.onlostpointercapture = () => { titleBar.onpointermove = null; };
addEventListener('resize', () => { frame.style.translate = ''; });
$('#address').onchange = e => { location.hash = e.target.value; };

const box = async make => { raise(); (await import('./views.js')).newIdea(make); };
// The desktop settings are local to this browser. Neither the clock nor
// Display Properties changes the host computer.
const wallpaper = { Stretch:'100% 100%', Center:'auto', Fit:'contain', Fill:'cover' };
function setIcons(visible) {
  $('#icons').hidden = !visible;
  $('[data-do=icons]').setAttribute('aria-pressed',visible);
  try { localStorage.setItem('hq-icons',visible ? 'on' : 'off'); } catch { /* this tab */ }
}
function position(value) {
  if (!Object.hasOwn(wallpaper,value)) return;
  document.body.style.backgroundSize = wallpaper[value];
  try { localStorage.setItem('hq-wallpaper',value); } catch { /* this tab */ }
}
try {
  position(localStorage.getItem('hq-wallpaper'));
  setIcons(localStorage.getItem('hq-icons') !== 'off');
} catch { /* default layout */ }
function display() {
  dialog('Display Properties', `<fieldset><legend>Desktop</legend>
    <div id="monitor"><div></div></div>
    <label>Bliss · Position<select id="position">${Object.keys(wallpaper).map(k=>'<option>'+k+'</option>').join('')}</select></label>
    <label><input type="checkbox" id="icons-on">Show Desktop Icons</label></fieldset>
    <form method="dialog" class="row"><button class="main" value="ok">OK</button><button value="cancel">Cancel</button></form>`, d => {
    const select = $('#position',d), icons = $('#icons-on',d);
    icons.checked = !$('#icons').hidden;
    select.value = Object.keys(wallpaper).find(k => wallpaper[k] === document.body.style.backgroundSize) || 'Stretch';
    select.onchange = () => { $('#monitor div',d).style.backgroundSize = wallpaper[select.value]; };
    select.onchange();
    $('form.row',d).onsubmit = e => {
      if (e.submitter?.value === 'ok') { position(select.value); setIcons(icons.checked); }
    };
  });
}
desktop.addEventListener('contextmenu', e => {
  if (e.target !== desktop && e.target !== $('#icons')) return;
  e.preventDefault();
  const menu = $('#desktop-menu');
  menu.showPopover();
  menu.style.left = Math.max(0,Math.min(e.clientX, innerWidth-menu.offsetWidth))+'px';
  menu.style.top = Math.max(0,Math.min(e.clientY, innerHeight-menu.offsetHeight))+'px';
  $('button', menu).focus();
});
function calendar() {
  const today = new Date(), date = new Date(today.getFullYear(),today.getMonth(),1);
  dialog('Date and Time', `<fieldset><legend>Date</legend>
    <div class="month"><button aria-label="Previous month">◀</button><b></b><button aria-label="Next month">▶</button></div>
    <div id="calendar"></div></fieldset><fieldset><legend>Local time</legend><p id="local-time"></p></fieldset>
    <form method="dialog" class="row"><button class="main">OK</button></form>`, d => {
    function draw(offset) {
      date.setMonth(date.getMonth()+offset);
      $('.month b',d).textContent = date.toLocaleDateString('en-US',{month:'long',year:'numeric'});
      const current = today.getMonth() === date.getMonth() && today.getFullYear() === date.getFullYear();
      const days = new Date(date.getFullYear(),date.getMonth()+1,0).getDate();
      $('#calendar',d).innerHTML = [...'SMTWTFS'].map(x=>'<b>'+x+'</b>').join('') +
        '<span></span>'.repeat(date.getDay()) + Array.from({length:days},(_,i) =>
          '<span'+(current && i+1 === today.getDate() ? ' aria-current="date"' : '')+'>'+(i+1)+'</span>').join('');
    }
    draw(0);
    $$('.month button',d).forEach((b,i)=>b.onclick=()=>draw(i ? 1 : -1));
    const clock = $('#local-time',d);
    const tick = () => { clock.textContent = new Date().toLocaleTimeString('en-US',{timeZoneName:'short'}); };
    tick();
    const timer = setInterval(tick,1000);
    d.addEventListener('close',()=>clearInterval(timer),{once:true});
  });
}

const DO = {
  calendar, display, icons: () => setIcons($('#icons').hidden),
  power, sounds: () => soundSettings(dialog),
  desktop: () => { if (task.hidden) return; task.click(); },
  folders: () => {
    const hidden = desktop.classList.toggle('no-folders');
    $('.tool-bar [data-do="folders"]').setAttribute('aria-pressed', !hidden);
  },
  back: () => history.back(), forward: () => history.forward(), idea: () => box(false), post: () => box(true), logoff: logOff,
  about: () => dialog('About Buckets HQ', `<div class="about"><img src="/dashboard/art/logo.png" alt=""><div><p class="wordmark"><span>Buckets<sup>HQ</sup></span></p><p>${esc($('#who').textContent)}</p><p class="quiet">Plans NBA coverage, makes drafts and publishes the posts you approve.</p></div></div>`),
};
desktop.addEventListener('click', e => {
  const b = e.target.closest('[data-do],[data-window]:not(#desktop)'), menu = e.target.closest('[popover]'), link = e.target.closest('a[href^="#"]:not(.skip)');
  if (menu && (b || link)) menu.hidePopover();
  if (link) raise(); // the page itself changes with the address
  if (!b) return;
  if (b.dataset.do) return DO[b.dataset.do]();
  if (b.dataset.window === 'max') { raise(); toggle(); } else { show(b.dataset.window === 'close' ? 'closed' : 'min'); (task.hidden ? $('#start') : task).focus(); }
});

/* ---------- Menus and clock ---------- */
for (const m of $$('.menu')) {
  const b = $(`[popovertarget="${m.id}"]`);
  m.addEventListener('beforetoggle', e => { if (e.newState === 'open') { const r = b.getBoundingClientRect(); m.style.left = `${r.left}px`; m.style.top = `${r.bottom}px`; } });
  b.onpointerenter = () => { if ($('.menu:popover-open') && !m.matches(':popover-open')) m.showPopover(); }; // slide along an open menu bar
}
for (const m of $$('[popover]:not(#desktop-menu)')) {
  const b = $(`[popovertarget="${m.id}"]`);
  m.addEventListener('toggle', e => b.classList.toggle('down', e.newState === 'open'));
  // The button keeps the focus when a menu opens, so the arrow keys work from there too.
  if (m.id === 'volume-box') continue;
  for (const el of [b, m]) el.addEventListener('keydown', e => {
    if (!['ArrowDown', 'ArrowUp'].includes(e.key) || !m.matches(':popover-open')) return; e.preventDefault();
    const all = $$('a,button', m), at = all.indexOf(document.activeElement); all.at((at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1)) % all.length).focus();
  });
}
function time() { const now = new Date(), c = $('#clock'); c.textContent = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); c.title = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }); setTimeout(time, 6e4 - now % 6e4); }
time();
