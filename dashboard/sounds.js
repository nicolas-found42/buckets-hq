import { asset } from './xp-assets.js';

// One mixer for desktop effects. Media previews and system volume are independent.
const effects = ['start','menu-command','minimize','restore','default','balloon','ding','error','critical-stop','exclamation','recycle'];
const sessions = { logon:'Log On', logoff:'Log Off', shutdown:'Exit Windows', startup:'Start Windows' };
const labels = { ...sessions, start:'Start Navigation', 'menu-command':'Menu Command', minimize:'Minimize',
  restore:'Restore', default:'Default Beep', balloon:'System Notification', ding:'Question', error:'Error',
  'critical-stop':'Critical Stop', exclamation:'Exclamation', recycle:'Recycle' };
const buffers = new Map(), custom = new Set();
let context, master, volume = 38, muted = false;
try {
  const saved = localStorage.getItem('hq-volume');
  if (saved !== null && +saved >= 0 && +saved <= 100) volume = +saved;
  muted = localStorage.getItem('hq-muted') === 'on';
} catch { /* private browsing */ }

function apply() {
  if (master) master.gain.value = muted ? 0 : volume / 100;
  document.querySelector('#speaker').classList.toggle('silent', muted || !volume);
}
function unlock(resume = true) {
  if (!window.AudioContext) return;
  if (!context) {
    context = new AudioContext();
    master = context.createGain();
    master.connect(context.destination);
    apply();
  }
  if (resume && context.state !== 'running') context.resume().catch(() => {});
}
async function load(name) {
  try {
    const cache = await globalThis.caches?.open('hq-session-sounds').catch(() => null);
    const saved = await cache?.match('/'+name+'.wav');
    const blob = saved || (!Object.hasOwn(sessions,name) && await asset(name));
    if (blob) {
      const buffer = await context.decodeAudioData(await blob.arrayBuffer());
      buffers.set(name,buffer);
      if (saved) custom.add(name);
    }
  } catch { /* system sounds are optional */ }
}

// A short glassy sweep for session transitions and a soft click when offline.
// No operating-system startup or shutdown music is distributed with HQ.
function sweep(name) {
  const session = Object.hasOwn(sessions,name), up = name === 'logon' || name === 'startup' || name === 'restore';
  const time = context.currentTime, length = session ? 1.18 : name === 'start' || name === 'menu-command' ? .035 : .19;
  const base = name === 'startup' || name === 'shutdown' ? 325 : 510;
  for (const partial of session ? [1,2.01,3.94,5.36] : [1]) {
    const osc = context.createOscillator(), env = context.createGain();
    const pitch = base * partial;
    osc.frequency.setValueAtTime(pitch * (up ? .72 : 1.18), time);
    osc.frequency.exponentialRampToValueAtTime(pitch * (up ? 1.2 : .8),time+length*.16);
    env.gain.setValueAtTime(0,time);
    env.gain.linearRampToValueAtTime(.14 / partial,time+length*.03);
    env.gain.exponentialRampToValueAtTime(.0001,time+length/Math.sqrt(partial));
    osc.connect(env).connect(master);
    osc.start(); osc.stop(time+length);
  }
}
export function sound(name) {
  if (muted || !volume || !master) return;
  if (!buffers.has(name)) return sweep(name);
  const node = context.createBufferSource();
  node.buffer = buffers.get(name);
  node.connect(master);
  node.start();
}

export function initSounds() {
  const slider = document.querySelector('#volume'), mute = document.querySelector('#mute');
  slider.value = volume;
  mute.checked = muted;
  apply();
  let started = false;
  // Preload on the welcome screen. Playback still requires a user gesture.
  effects.forEach(asset);
  function start(event) {
    try { unlock(!!event); } catch { return; }
    if (!context || started) return;
    started = true;
    Object.keys(labels).forEach(load);
  }
  start();
  for (const event of ['pointerdown','keydown','click']) document.addEventListener(event, start, true);
  function save() {
    volume = +slider.value;
    muted = mute.checked;
    apply();
    try {
      localStorage.setItem('hq-volume',volume);
      localStorage.setItem('hq-muted',muted ? 'on' : 'off');
    } catch { /* page only */ }
  }
  slider.oninput = save;
  mute.onchange = () => { save(); sound('ding'); };
  slider.onchange = () => sound('ding');
  document.addEventListener('click', e => {
    if (e.target.closest('a[href^="#"], [data-jump], #address')) sound('start');
    else if (e.target.closest('[popovertarget], .menu button, summary, .chips button, [data-choice]')) sound('menu-command');
  },true);
}

export function soundSettings(dialog) {
  const options = Object.entries(labels).map(([key,label]) => '<option value="'+key+'">'+label+'</option>').join('');
  dialog('Sounds and Audio Devices Properties', `<fieldset><legend>Sound events</legend>
    <label>Program event<select id="sound-event">${options}</select></label>
    <p id="sound-state" role="status"></p>
    <div class="row"><button id="preview-sound">Play</button><button id="browse-sound">Browse…</button>
      <input hidden id="local-sound" type="file" accept=".wav"><button id="reset-sound">Use default</button></div>
    </fieldset><p>Choose a WAV file up to 4 MB. It stays in this browser on this device. Use the taskbar speaker to change the volume.</p>`, d => {
    const el = id => d.querySelector('#'+id), select = el('sound-event'), field = el('local-sound');
    const status = text => { const p=el('sound-state'); if (p) p.textContent=text; };
    function show() { status(custom.has(select.value) ? 'Custom WAV' : 'Default sound'); }
    select.onchange = show;
    show();
    el('preview-sound').onclick = () => sound(select.value);
    el('browse-sound').onclick = () => field.click();
    async function change(file) {
      const key = select.value;
      try {
        const cache = await caches.open('hq-session-sounds'), path = '/'+key+'.wav';
        if (file) {
          if (file.size > 4194304 || !/\.wav$/i.test(file.name)) return status('Choose a WAV file up to 4 MB.');
          const audio = await context.decodeAudioData(await file.arrayBuffer());
          await cache.put(path,new Response(file));
          custom.add(key);
          buffers.set(key,audio);
        } else {
          await cache.delete(path);
          custom.delete(key);
          buffers.delete(key);
          await load(key);
        }
        show();
      } catch { status('Could not save this sound. Check the file and browser storage.'); }
    }
    field.onchange = () => { if (field.files.length) change(field.files[0]); field.value=''; };
    el('reset-sound').onclick = () => change(null);
  });
}
