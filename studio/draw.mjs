// Shared drawing tools for the looks: type that fits, photo treatments, drawings and diagrams.
// Pure functions. Everything measured here is drawn to scale from the numbers on the slide.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// A short hyphenated word such as thirty-three stays on one line. A long name may still break at its hyphen.
const whole = s => String(s ?? '').replace(/\S*[^\s-]-(?=[^\s-])\S*/g, w => w.length > 13 ? w : w.replace(/-/g, '-\u2060'));
export const br = s => esc(whole(s)).replace(/\n/g, '<br>');
export const fit = (max, min) => `data-fit="${max},${min}"`;
export const at = (x, y, w, h) => `left:${x}px;top:${y}px;width:${w}px;height:${h}px;`;

/** Words in a box: starts at `max`, shrinks to `min`, then reports that they don't fit. */
export function words(x, y, w, h, value, max, min, { cls = 'mid', v = 'start', h: side = 'left', style = '' } = {}) {
  if (!String(value ?? '').trim()) return '';
  const main = { left: 'start', center: 'center', right: 'end' }[side];
  return `<div class="abs box ${cls}" style="${at(x, y, w, h)}display:flex;align-items:safe ${v};justify-content:safe ${main};text-align:${side};${style}" ${fit(max, min)}><span>${br(value)}</span></div>`;
}

/** Breaks a headline into lines of even length. The writer's own line breaks win. */
export function lines(value, most = 4, { w = 920, h = 600, max = 420, wide = .56 } = {}) {
  const text = String(value ?? '').trim();
  if (/\n/.test(text)) return text.split(/\n+/).map(l => l.trim()).filter(Boolean);
  const all = text.split(/\s+/).filter(Boolean);
  if (!all.length || all.length > 16) return text ? [text] : [];
  // Set every sensible number of lines and keep the one that covers the most of the box.
  const size = set => { const each = set.map(l => Math.min(max, w / (l.length * wide))), k = Math.min(1, h / each.reduce((a, b) => a + b, 0)); return set.reduce((n, l, i) => n + (each[i] * k) ** 2 * l.length, 0); };
  return Array.from({ length: Math.min(most, all.length) }, (_, i) => even(all, text, i + 1)).reduce((a, b) => size(b) > size(a) * 1.04 ? b : a);
}
function even(all, text, count) {
  let best = null;
  const walk = (from, left, made) => {
    if (left === 1) {
      const out = [...made, all.slice(from).join(' ')], mean = text.length / count;
      const cost = out.reduce((n, l) => n + (l.length - mean) ** 2, 0);
      if (!best || cost < best.cost) best = { cost, out };
      return;
    }
    for (let to = from + 1; to <= all.length - left + 1; to++) walk(to, left - 1, [...made, all.slice(from, to).join(' ')]);
  };
  walk(0, count, []);
  return best.out;
}
/** Wood type: every line is set to the full width of the box. */
export const rack = (x, y, w, h, value, { max = 420, min = 60, cls = '', style = '', most = 4, line = '', h: side = 'left', wide = .56 } = {}) => {
  const set = lines(value, most, { w, h, max, wide });
  return set.length ? `<div class="abs rack ${cls}" style="${at(x, y, w, h)}text-align:${side};${style}" data-rack="${max},${min}">${set.map((l, i) => `<div class="ln"${line ? ` style="${typeof line === 'function' ? line(i) : line}"` : ''}><span>${esc(l)}</span></div>`).join('')}</div>` : '';
};

/* ---------- photos ---------- */
const focusFor = d => d.focus || '50% 20%';
// Black turns into `ink` and white into `paper`, so one photo takes on the colours of its look.
const inked = (ink, paper) => `<i class="abs all" style="background:${ink};mix-blend-mode:lighten"></i><i class="abs all" style="background:${paper};mix-blend-mode:multiply"></i>`;
const TREAT = {
  plain: () => '',
  duo: (pic, ink, paper, flip) => `${pic(`filter:grayscale(1) contrast(1.22) brightness(1.06)${flip ? ' invert(1)' : ''}`)}${flip ? inked(paper, ink) : inked(ink, paper)}`,
  dots: (pic, ink, paper) => `<div class="abs all" style="filter:contrast(9);background:#fff;overflow:hidden">${pic('filter:grayscale(1) contrast(1.05) brightness(1.12) blur(.7px)')}<i class="abs" style="inset:-300px;transform:rotate(28deg);background:radial-gradient(#111 8%,#fff 82%) 0 0/10px 10px;mix-blend-mode:overlay"></i></div>${inked(ink, paper)}`,
  copy: (pic, ink, paper, flip) => `<div class="abs all" style="background:#fff;overflow:hidden">${pic(`filter:grayscale(1) contrast(2.5) brightness(1.22)${flip ? ' invert(1)' : ''}`)}<i class="abs all" style="background:repeating-linear-gradient(0deg,#0002 0 2px,transparent 2px 7px);mix-blend-mode:multiply"></i></div>${flip ? inked(paper, ink) : inked(ink, paper)}`,
  led: pic => `${pic('filter:saturate(1.35) contrast(1.2) brightness(1.2)')}<i class="abs all" style="background:radial-gradient(transparent 42%,#050507 66%) 0 0/9px 9px"></i>`,
};
// A finish is a print of the picture made ahead of time with real ink filters (lib/craft.mjs). Without one, the nearest browser treatment stands in.
const STAND_IN = { pen: 'copy', etch: 'copy', conte: 'duo', cut: 'duo', relief: 'duo', solid: 'duo', oil: 'plain' };
/** Every finish a picture can be printed in, and the file each print is kept in. */
export const FINISH_NAMES = ['dots', 'pen', 'etch', 'conte', 'cut', 'relief', 'oil'];
export const plateFile = (file, finish) => `photos/plates/${String(file).replace(/^photos\//, '').replace(/[^a-z0-9]+/gi, '-')}.${finish}.webp`;
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255);
export const bright = hex => { const [r, g, b] = rgb(hex); return .2126 * r + .7152 * g + .0722 * b; };
// Cut paper: four flat greys become the four colours of the look, darkest first.
const sheets = tones => { const set = [...tones].sort((a, b) => bright(a) - bright(b)).map(rgb), id = 'cut' + tones.join('').replace(/#/g, ''); return { id, svg: `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="${id}" color-interpolation-filters="sRGB"><feComponentTransfer>${['R', 'G', 'B'].map((k, i) => `<feFunc${k} type="discrete" tableValues="${set.map(t => t[i].toFixed(3)).join(' ')}"/>`).join('')}</feComponentTransfer></filter></svg>` }; };
// `flip` is for light ink on dark paper.
function print(file, c, treat, place, { ink, paper, tones, flip }) {
  const layer = url => extra => `<div class="abs all" style="background:${url} ${place};${extra}"></div>`, link = f => `url('${esc(c.asset(f))}')`;
  const ready = treat === 'solid' ? '' : FINISH_NAMES.includes(treat) && c.plate?.(file, treat);
  if (!ready) { const css = STAND_IN[treat] || treat; return css === 'plain' ? layer(link(file))('') : TREAT[css](layer(link(file)), ink, paper, flip); }
  const pic = layer(link(ready));
  if (treat === 'oil') return pic('');
  if (treat === 'cut' && tones) { const { id, svg } = sheets(tones); return svg + pic(`filter:url(#${id})`); }
  return pic(`filter:${flip ? 'invert(1)' : ''}${treat === 'relief' ? 'contrast(1.7) brightness(1.3)' : ''}`) + (flip ? inked(paper, ink) : inked(ink, paper));
}
export function photo(d, c, x, y, w, h, treat = 'plain', { ink = '#111', paper = '#fff', tones, flip, style = '' } = {}) {
  if (!d.photo) return '';
  return `<div class="abs" style="${at(x, y, w, h)}overflow:hidden;isolation:isolate;${style}">${print(d.photo, c, treat, `${esc(focusFor(d))}/cover no-repeat`, { ink, paper, tones, flip })}</div>`;
}
const ring = (edge, n = 7) => edge ? `filter:${[[n, 0], [-n, 0], [0, n], [0, -n]].map(([a, b]) => `drop-shadow(${a}px ${b}px 0 ${edge})`).join(' ')};` : '';
/** One object on its own, standing on the bottom edge of its area. `under` prints a flat colour behind it, slightly out of register. */
function standing(file, c, x, y, w, h, treat, { ink = '#111', paper = '#fff', tones, flip, style = '', edge = '', under = '', foot = '100%' }) {
  const place = `50% ${foot}/contain no-repeat`, mask = `-webkit-mask:url('${esc(c.asset(file))}') ${place};mask:url('${esc(c.asset(file))}') ${place};`;
  return `<div class="abs" style="${at(x, y, w, h)}${ring(edge)}${style}">${under ? `<i class="abs all" style="background:${under};transform:translate(18px,14px);${mask}"></i>` : ''}<div class="abs all" style="isolation:isolate;${treat === 'plain' ? '' : mask}">${print(file, c, treat, place, { ink, paper, tones, flip })}</div></div>`;
}
export const hasPicture = d => !!(d.cutout || d.photo || d.art);
/** The subject without its background. */
export const figure = (d, c, x, y, w, h, treat = 'plain', o = {}) => d.cutout ? standing(d.cutout, c, x, y, w, h, treat, o) : '';
/** A solid object printed in one of the prop finishes: solid, pen, conte or dots. */
export const prop = (d, c, x, y, w, h, finish = 'solid', o = {}) => Object.hasOwn(ART, d.art) ? standing(`brand/props/${d.art}.${finish}.webp`, c, x, y, w, h, 'solid', { foot: '50%', ...o }) : '';

/* ---------- drawings ---------- */
const ribs = '<path d="M165 240h270M300 105v270M208 142q86 98 0 196M392 142q-86 98 0 196"/>';
export const ART = {
  cup: '<path class="w" d="M150 170h270v120c0 80-50 130-135 130s-135-50-135-130z"/><path d="M420 200h30c45 0 60 30 60 60s-20 65-70 65h-28"/><ellipse class="f" cx="285" cy="170" rx="135" ry="34"/><path d="M90 452h390"/><path d="M225 100c-26-26 24-40 0-72M290 100c-26-26 24-40 0-72M355 100c-26-26 24-40 0-72"/>',
  flops: '<path class="f" d="M120 90c60-46 130-14 134 70 3 66-18 96-14 160 4 74-28 122-78 122s-84-44-82-118c2-70-34-168 40-234z"/><path d="M172 96c-4 60-46 84-78 98M172 96c10 60 44 80 78 88"/><path class="f" d="M480 90c-60-46-130-14-134 70-3 66 18 96 14 160-4 74 28 122 78 122s84-44 82-118c-2-70 34-168-40-234z"/><path d="M428 96c4 60 46 84 78 98M428 96c-10 60-44 80-78 88"/>',
  rack: '<path d="M200 460V40M110 460h180"/>' + Array.from({ length: 11 }, (_, i) => `<path ${i % 2 ? '' : 'stroke="var(--ac,#ffd21f)"'} d="M200 ${46 + i * 25}h${190}"/>`).join('') + '<path d="M470 440V110M430 156l40-48 40 48"/>',
  boat: '<path class="w" d="M70 320h460c-14 70-60 110-120 110H190c-66 0-108-40-120-110z"/><path d="M300 320V40"/><path class="f" d="M325 60c90 60 130 140 140 215H325zM275 110c-50 50-90 110-110 165h110z"/><path d="M20 462c40-26 70-26 110 0s70 26 110 0 70-26 110 0 70 26 110 0 70-26 120 0"/>',
  accordion: '<path class="f" d="M60 90h120v300H60z"/><path class="w" d="M180 90l30 26 30-26 30 26 30-26 30 26 30-26 30 26 30-26v300l-30-26-30 26-30-26-30 26-30-26-30 26-30-26-30 26z"/><path class="f" d="M420 90h120v300H420z"/><path d="M210 116v248M240 90v300M270 116v248M300 90v300M330 116v248M360 90v300M390 116v248M90 130h0M90 180h0M90 230h0M90 280h0M90 330h0M145 155h0M145 205h0M145 255h0M145 305h0"/><path d="M450 130h60M450 175h60M450 220h60M450 265h60M450 310h60"/>',
  bus: '<path class="w" d="M40 120c0-26 14-40 40-40h420c40 0 60 40 60 90v210H40z"/><path class="f" d="M80 130h92v92H80zM200 130h92v92h-92zM320 130h92v92h-92zM440 130h70c20 0 30 40 30 92H440z"/><path d="M40 290h520"/><circle class="b" cx="160" cy="385" r="48"/><circle class="b" cx="440" cy="385" r="48"/>',
  plane: '<path class="w" d="M40 250c60-44 150-60 250-60h170c60 0 100 26 100 56s-40 54-100 54H150c-60 0-100-20-110-50z"/><path class="f" d="M270 268l-110 170h64l170-170zM300 190L230 70h52l120 120zM60 236L30 130h44l66 80z"/><path d="M250 236h0M310 236h0M370 236h0M430 236h0"/>',
  ball: `<circle class="f" cx="300" cy="240" r="200"/><g transform="translate(300 240) scale(1.48) rotate(-24) translate(-300 -240)" stroke-width="9">${ribs}</g>`,
  hoop: '<path class="w" d="M110 30h380v240H110z"/><path d="M225 125h150v110H225z"/><path class="f" d="M190 270h220v26H190z"/><path d="M205 300l34 150M395 300l-34 150M250 300l72 150M350 300l-72 150M300 300l-46 100M300 300l46 100M222 374h156M239 450h122"/>',
  sneaker: '<path class="f" d="M70 118c40 20 84 18 118-16l110 128c40 40 100 52 172 62 50 8 72 34 72 78H62c-14-80-14-170 8-252z"/><path class="w" d="M56 370h492v24c0 26-16 42-44 42H100c-30 0-44-16-44-42z"/><path d="M212 178l48-34M246 218l48-34M282 252l46-34M70 230c60 10 120 60 130 140M400 278c-20 30-24 60-20 92"/>',
  trophy: '<path class="f" d="M180 60h240v110c0 90-50 140-120 140s-120-50-120-140z"/><path d="M180 96H96c0 90 34 130 98 134M420 96h84c0 90-34 130-98 134M300 310v66"/><path class="w" d="M200 376h200v64H200z"/><path d="M160 440h280"/>',
  whistle: '<path class="f" d="M70 130h330c100 10 140 80 140 150 0 90-70 150-150 150-86 0-150-60-150-146v-34H70z"/><circle class="w" cx="390" cy="284" r="66"/><path d="M240 130V84h70v46M120 60l-30-40M190 60V20"/>',
  jersey: '<path class="f" d="M190 40c14 70 40 104 110 104S396 110 410 40l70 22c-6 80 14 120 50 150v238H70V212c36-30 56-70 50-150z"/><path d="M160 60c4 90 50 134 140 134s136-44 140-134" opacity=".55"/><path d="M70 420h460"/>',
  clock: '<circle class="w" cx="300" cy="244" r="196"/><path d="M300 244V120M300 244l92 60"/><path d="M300 72v26M300 390v26M128 244h26M446 244h26"/><circle class="f" cx="300" cy="244" r="20"/>',
  record: '<circle class="b" cx="300" cy="240" r="206"/><circle cx="300" cy="240" r="160" stroke-width="5"/><circle cx="300" cy="240" r="128" stroke-width="5"/><circle class="f" cx="300" cy="240" r="82"/><circle class="b" cx="300" cy="240" r="14"/>',
  phone: '<path class="f" d="M110 200h380l40 240H70z"/><path class="w" d="M60 60c150-60 330-60 480 0l10 90-110 16-20-60c-80-20-160-20-240 0l-20 60L50 150z"/><circle class="w" cx="300" cy="320" r="80"/><path d="M300 270h0M340 290h0M352 326h0M332 362h0M268 362h0M248 326h0M260 290h0"/>',
  mic: '<rect class="f" x="220" y="30" width="160" height="250" rx="80"/><path d="M160 210c0 100 50 150 140 150s140-50 140-150M300 360v80M210 446h180M220 130h160M220 190h160"/>',
  suitcase: '<path class="f" d="M60 140h480v290H60z"/><path d="M220 140V70h160v70M160 140v290M440 140v290"/><path class="w" d="M250 250h100v60H250z"/>',
  banner: '<path d="M60 50h480"/><path class="f" d="M130 50h340v380l-170-70-170 70z"/><path class="w" d="M300 120l26 56 62 7-46 42 13 61-55-31-55 31 13-61-46-42 62-7z"/>',
  bell: '<path class="f" d="M300 60c90 0 130 70 140 180 6 70 30 110 70 140H90c40-30 64-70 70-140C170 130 210 60 300 60z"/><path d="M280 60V30h40v30M90 380h420"/><path class="b" d="M260 390a40 40 0 0 0 80 0z"/>',
  lamp: '<path d="M300 20v120"/><path class="f" d="M240 140h120l130 200H110z"/><path class="w" d="M250 344a50 50 0 0 0 100 0z"/><path d="M150 410l-30 40M300 420v40M450 410l30 40"/>',
  coin: '<circle class="f" cx="300" cy="240" r="200"/><circle cx="300" cy="240" r="160"/><path class="w" d="M300 140l30 66 72 8-54 48 16 70-64-36-64 36 16-70-54-48 72-8z"/>',
  ring: '<circle cx="300" cy="310" r="140"/><circle cx="300" cy="310" r="96"/><path class="f" d="M200 60h200l50 70-150 110-150-110z"/><path d="M150 130h300M250 60l-20 70 70 110 70-110-20-70"/>',
  ticket: '<path class="w" d="M50 130h500v70a40 40 0 0 0 0 80v70H50v-70a40 40 0 0 0 0-80z"/><path class="f" d="M100 175h250v130H100z"/><path d="M400 140v200" stroke-dasharray="4 26"/><path d="M455 180v120M485 180v120M510 180v120"/>',
  chair: '<path d="M170 40l60 400M430 40l-60 400M430 280L150 440M170 280l280 160"/><path class="f" d="M176 60h248l-16 120H192z"/><path class="w" d="M140 262h320v34H140z"/>',
  key: '<circle class="f" cx="170" cy="240" r="116"/><circle class="b" cx="140" cy="240" r="36"/><path class="f" d="M280 210h270v60h-30v56h-46v-56h-40v40h-46v-40H280z"/>',
  cassette: '<path class="f" d="M50 80h500v330H50z"/><path class="w" d="M90 116h420v170H90z"/><circle class="b" cx="200" cy="206" r="44"/><circle class="b" cx="400" cy="206" r="44"/><path d="M262 206h76M120 140h360"/><path class="w" d="M150 410l30-76h240l30 76z"/>',
  bottle: '<path class="w" d="M250 100h100c0 50 50 60 50 120v200c0 26-14 40-40 40H240c-26 0-40-14-40-40V220c0-60 50-70 50-120z"/><path class="f" d="M200 250h200v110H200z"/><path class="b" d="M244 30h112v64H244z"/><path d="M230 410h140"/>',
  megaphone: '<path class="f" d="M170 170L480 50v330L170 270z"/><path class="w" d="M60 170h110v100H60z"/><path class="b" d="M100 276h70l34 150h-70z"/><path d="M520 150c30 40 30 90 0 130M480 50v330"/>',
  car: '<path class="f" d="M30 270c0-40 40-50 100-60l80-100c14-18 30-24 60-24h110c30 0 44 8 60 28l70 86c40 6 60 26 60 60v90H30z"/><path class="w" d="M180 210l62-78h48v78zM316 132h64l62 78H316z"/><circle class="b" cx="160" cy="356" r="58"/><circle class="b" cx="444" cy="356" r="58"/><circle class="w" cx="160" cy="356" r="24"/><circle class="w" cx="444" cy="356" r="24"/>',
  tv: '<path d="M300 110L200 20M300 110l110-90M150 410l-20 50M450 410l20 50"/><path class="f" d="M50 110h500v300H50z"/><path class="w" d="M90 146h320v228H90z"/><path d="M480 180h0M480 230h0M456 300h50M456 336h50"/>',
  newspaper: '<path class="w" d="M70 50h390v380H70z"/><path class="f" d="M460 130h70v260c0 26-14 40-35 40s-35-14-35-40z"/><path class="b" d="M110 90h310v54H110z"/><path class="f" d="M110 180h140v120H110z"/><path d="M290 190h130M290 230h130M290 270h130M110 340h310M110 380h310"/>',
  scissors: '<path class="w" d="M240 262L528 66c22 20 18 44-6 58L262 300zM240 218l288 196c22-20 18-44-6-58L262 180z"/><circle class="f" cx="160" cy="140" r="86"/><circle class="f" cx="160" cy="340" r="86"/><circle class="b" cx="160" cy="140" r="46"/><circle class="b" cx="160" cy="340" r="46"/><circle class="b" cx="282" cy="240" r="14"/>',
  letter: '<path class="w" d="M50 90h500v310H50z"/><path d="M50 400l190-170M550 400L360 230"/><path class="f" d="M50 90h500L300 290z"/>',
  cap: '<path class="f" d="M110 300c0-130 80-210 190-210s180 80 180 210z"/><path class="b" d="M100 300h390c50 10 80 40 80 76-120-30-310-30-470 0z"/><path d="M300 90v200M210 116c-24 50-30 110-30 180M390 116c20 50 28 110 28 180"/><circle class="w" cx="300" cy="84" r="18"/>',
};
export const ART_NAMES = Object.keys(ART);
export const art = (name, style) => ART[name] ? `<svg class="art" viewBox="0 0 600 480" style="${style}" aria-hidden="true">${ART[name]}</svg>` : '';

/* ---------- diagrams, always to scale ---------- */
// Feet from the baseline and the left sideline of a 50 foot wide court.
const HOOP = [25, 5.25];
const SPOTS = { rim: HOOP, 'left corner': [2, 5], 'right corner': [48, 5], 'left wing': [6.5, 21.5], 'right wing': [43.5, 21.5], top: [25, 31],
  'left elbow': [17, 19], 'right elbow': [33, 19], 'free throw line': [25, 19], 'left block': [16, 8], 'right block': [34, 8], paint: [25, 11.5], 'half court': [25, 45], inbounds: [38, -1.5] };
export const SPOT_NAMES = Object.keys(SPOTS), MOVES = ['pass', 'cut', 'dribble', 'screen', 'shot'];
const f1 = n => Math.round(n * 10) / 10;
function court(k, deep) {
  const X = n => f1(n * k), corner = Math.sqrt(23.75 ** 2 - 22 ** 2) + HOOP[1];
  return `<g fill="none" stroke="var(--line)" stroke-width="5"><path d="M0 0H${X(50)}V${X(deep)}H0z"/>
    <path d="M${X(17)} 0V${X(19)}H${X(33)}V0M${X(3)} 0V${X(corner)}A${X(23.75)} ${X(23.75)} 0 0 0 ${X(47)} ${X(corner)}V0"/>
    <path d="M${X(19)} ${X(19)}A${X(6)} ${X(6)} 0 0 0 ${X(31)} ${X(19)}"/><path stroke-dasharray="14 12" d="M${X(19)} ${X(19)}A${X(6)} ${X(6)} 0 0 1 ${X(31)} ${X(19)}"/>
    <path d="M${X(21)} ${X(4)}V${X(5.25)}A${X(4)} ${X(4)} 0 0 0 ${X(29)} ${X(5.25)}V${X(4)}M${X(22)} ${X(4)}H${X(28)}"/>
    ${deep >= 47 ? `<path d="M0 ${X(47)}H${X(50)}"/>${deep > 47 ? `<circle cx="${X(25)}" cy="${X(47)}" r="${X(6)}"/>` : `<path d="M${X(19)} ${X(47)}A${X(6)} ${X(6)} 0 0 1 ${X(31)} ${X(47)}"/>`}` : ''}
    ${deep > 60 ? `<path d="M${X(17)} ${X(94)}V${X(75)}H${X(33)}V${X(94)}M${X(3)} ${X(94)}V${X(94 - corner)}A${X(23.75)} ${X(23.75)} 0 0 1 ${X(47)} ${X(94 - corner)}V${X(94)}"/>` : ''}</g>
    <circle cx="${X(25)}" cy="${X(HOOP[1])}" r="${X(.9)}" fill="none" stroke="var(--hot)" stroke-width="8"/>`;
}
const canvas = (w, h, vw, vh, inner) => `<svg class="abs" style="left:0;top:0;width:${w}px;height:${h}px;overflow:visible" viewBox="${vw} ${vh}" aria-hidden="true">${inner}</svg>`;

export const feetOf = s => { const m = String(s ?? '').match(/(\d+(?:\.\d+)?)/); return m ? +m[1] : NaN; };
export const tall = s => { const m = String(s ?? '').trim().match(/^(\d)\s*(?:-|'|’|ft\.?|feet)\s*(\d{1,2}(?:\.\d+)?|½)?/i); return m ? +m[1] + (+m[2] || 0) / 12 : NaN; };
const amount = s => { const m = String(s ?? '').trim().match(/^([^\d.-]{0,3})(\d[\d,]*(?:\.\d+)?|\.\d+)(.*)$/); return m ? { n: +m[2].replace(/,/g, ''), unit: (m[1] + '|' + m[3]).replace(/\s+/g, ' ').trim().toLowerCase() } : null; };
// Bars only when every row counts the same thing. Years, ranks and mixed units make a plain table.
export function comparable(rows) {
  const all = (rows || []).map(r => amount(r?.[1]));
  if ((rows || []).every(r => /^\s*(?:19|20)\d\d(?![\d,.%])(?!\s+(?:points?|pts|rebounds?|boards|assists?|steals?|blocks?|threes|games?|minutes?|wins?|losses|shots|makes|people|fans|seats|miles|dollars)\b)/i.test(r?.[1]))) return null;
  return all.length > 1 && all.every(a => a && a.unit === all[0].unit && a.n >= 0) && !/[#'’‘′]|^no\b|\|(?:st|nd|rd|th)\b|[-–/:]/.test(all[0].unit) && all.some(a => a.n > 0) ? all.map(a => a.n) : null;
}
export const quarters = row => String(row?.[1] ?? '').trim().split(/[\s,]+/).filter(Boolean).map(Number);

export const DIAGRAMS = {
  ranking(d, w, h) {
    const rows = d.rows || [], n = rows.length, size = comparable(rows), top = size && Math.max(...size), each = Math.min(h / n, size ? 170 : 236);
    return rows.map(([a, b], i) => {
      const y = i * each, hot = size ? size[i] === top : false;
      return size ? `<div class="abs" style="${at(0, y, w, each)}">
          <div class="abs box mid lab" style="${at(0, 4, w * .66, each * .52)}display:flex;align-items:safe end;white-space:nowrap;line-height:1.05" ${fit(Math.min(62, each * .44), 26)}><span>${esc(a)}</span></div>
          <div class="abs box num" style="${at(w * .68, 0, w * .32, each * .56)}display:flex;align-items:safe end;justify-content:safe end;white-space:nowrap;line-height:1.05" ${fit(Math.min(82, each * .5), 28)}><span>${esc(b)}</span></div>
          <i class="abs bar-bg" style="${at(0, each * .62, w, each * .22)}"></i><i class="abs ${hot ? 'bar-hot' : 'bar'}" style="${at(0, each * .62, f1(w * size[i] / top), each * .22)}"></i></div>`
        : `<div class="abs" style="${at(0, y, w, each)}border-top:4px solid var(--line)">
          <div class="abs box mid lab" style="${at(0, 6, w * .56, each - 14)}display:flex;align-items:safe center" ${fit(Math.min(76, each * .4), 26)}><span>${esc(a)}</span></div>
          <div class="abs box mid lab" style="${at(w * .58, 6, w * .42, each - 14)}display:flex;align-items:safe center;justify-content:safe end;text-align:right" ${fit(Math.min(70, each * .38), 26)}><span>${esc(b)}</span></div></div>`;
    }).join('');
  },
  timeline(d, w, h) {
    const rows = d.rows || [], each = Math.min(h / rows.length, 230);
    return `<i class="abs" style="${at(20, 26, 8, each * (rows.length - 1) + 10)}background:var(--line)"></i>` + rows.map(([a, b], i) => `<div class="abs" style="${at(0, i * each, w, each)}">
      <i class="abs dot${i === rows.length - 1 ? ' on' : ''}" style="${at(0, 8, 48, 48)}"></i>
      <div class="abs box num" style="${at(80, 0, w - 80, Math.min(66, each * .4))}display:flex;align-items:center;white-space:nowrap;line-height:1" ${fit(Math.min(64, each * .36), 28)}><span>${esc(a)}</span></div>
      <div class="abs box txt lab" style="${at(80, Math.min(70, each * .42), w - 80, each - Math.min(96, each * .54))}line-height:1.12" ${fit(48, 30)}>${br(b)}</div></div>`).join('');
  },
  shot(d, w, h) {
    const feet = feetOf(d.feet), deep = [47, 60].find(n => feet + HOOP[1] + 1.5 <= n) || 94, k = Math.min(w / 50, (h - 24) / deep), X = n => f1(n * k), left = (w - 50 * k) / 2;
    if (!Number.isFinite(feet)) return '';
    // The distance is known, the exact spot usually isn't. Draw every spot that far from the rim.
    const r = feet, half = Math.min(25, r), end = HOOP[1] + Math.sqrt(Math.max(0, r * r - half * half)), y = HOOP[1] + r;
    return `<div class="abs" style="${at(left, 0, 50 * k, deep * k)}">${canvas(50 * k, deep * k, '0 0', `${X(50)} ${X(deep)}`, `${court(k, deep)}
      <path d="M${X(25 - half)} ${X(end)}A${X(r)} ${X(r)} 0 0 0 ${X(25 + half)} ${X(end)}" fill="none" stroke="var(--hot)" stroke-width="14" stroke-dasharray="4 26" stroke-linecap="round"/>
      <path d="M${X(25)} ${X(HOOP[1] + 1.4)}V${X(y)}" stroke="var(--hot)" stroke-width="8"/><circle cx="${X(25)}" cy="${X(y)}" r="22" fill="var(--hot)"/>`)}
      <div class="abs num plate" style="left:50%;top:${X(HOOP[1] + r * .56)}px;transform:translate(-50%,-50%);padding:6px 26px;font-size:${Math.min(120, k * 6.4)}px;line-height:1.1;white-space:nowrap">${esc(d.feet)} ft</div></div>`;
  },
  heights(d, w, h) {
    const rows = d.rows || [], k = (h - 96) / 10.6, floor = h - 92, each = w / rows.length;
    return `<i class="abs" style="${at(0, floor, w, 7)}background:var(--line)"></i><i class="abs" style="${at(0, floor - 10 * k, w, 0)}border-top:7px dashed var(--hot)"></i>
      <div class="abs mid lab" style="right:0;top:${floor - 10 * k + 14}px;font-size:36px;line-height:1">Rim, 10 ft</div>` + rows.map(([a, b], i) => {
      const t = tall(b) * k, x = each * i + each / 2, head = t * .135, wide = Math.min(each * .5, t * .27);
      return Number.isFinite(t) ? `<svg class="abs" style="left:${f1(x - wide / 2)}px;top:${f1(floor - t)}px;width:${f1(wide)}px;height:${f1(t)}px" viewBox="0 0 100 ${f1(t / wide * 100)}" preserveAspectRatio="none" aria-hidden="true"><g fill="${i % 2 ? 'var(--alt,var(--cool))' : 'var(--hot)'}"><ellipse cx="50" cy="${f1(head / wide * 50)}" rx="${f1(Math.min(30, head / wide * 42))}" ry="${f1(head / wide * 50)}"/><path d="M14 ${f1(t / wide * 100)}V${f1(head / wide * 100 + 30)}Q14 ${f1(head / wide * 100 + 6)} 40 ${f1(head / wide * 100 + 6)}H60Q86 ${f1(head / wide * 100 + 6)} 86 ${f1(head / wide * 100 + 30)}V${f1(t / wide * 100)}H56V${f1(t / wide * 58)}H44V${f1(t / wide * 100)}z"/></g></svg>
        <div class="abs num box" style="${at(each * i + 6, floor - t - 82, each - 12, 74)}display:flex;align-items:end;justify-content:center;white-space:nowrap;line-height:1.05" ${fit(68, 34)}><span>${esc(b)}</span></div>
        <div class="abs mid lab box" style="${at(each * i + 6, floor + 14, each - 12, 78)}text-align:center;line-height:1" ${fit(42, 24)}>${br(a)}</div>` : '';
    }).join('');
  },
  tally(d, w, h) {
    const of = Math.round(+d.of) || 0, made = Math.round(+d.made) || 0;
    if (!(of > 0 && of <= 100)) return '';
    let cols = 1, cell = 0;
    for (let n = 1; n <= of; n++) { const s = Math.min(w / n, h / Math.ceil(of / n)); if (s > cell + .01) { cell = s; cols = n; } }
    if (of >= 10) for (const n of [10, 5]) if (of % n === 0 && Math.min(w / n, h / (of / n)) > cell * .82) { cols = n; cell = Math.min(w / n, h / (of / n)); break; }
    cell = Math.min(cell, 210); const g = cell * .1, left = (w - cols * cell) / 2, top = (h - Math.ceil(of / cols) * cell) / 2;
    return Array.from({ length: of }, (_, i) => `<i class="abs pip${i < made ? ' on' : ''}" style="${at(f1(left + (i % cols) * cell + g), f1(top + Math.floor(i / cols) * cell + g), f1(cell - g * 2), f1(cell - g * 2))}"></i>`).join('');
  },
  quarters(d, w, h) {
    const rows = (d.rows || []).slice(0, 2), sets = rows.map(quarters), n = Math.max(...sets.map(s => s.length), 1), name = w * .28, total = w * .2, each = (w - name - total) / n, hi = h / 2.6;
    // Every score and every heading gets one size, so four overtimes still read as a row.
    const digits = Math.max(...sets.flat().map(v => String(v).length), 1), score = each * .78 / (digits * .62), head = f1(Math.min(40, n > 4 ? each * .8 / ((n > 5 ? 3 : 2) * .62) : 40));
    const sum = sets.map(s => s.reduce((a, b) => a + b, 0)), cell = (x, y, cw, ch, v, hot, most) => `<div class="abs num box"${hot === null ? ' data-even' : ''} style="${at(f1(x + cw * .11), f1(y), f1(cw * .78), f1(ch))}line-height:1;display:flex;align-items:center;justify-content:center;white-space:nowrap;${hot ? 'color:var(--hot-text,var(--hot))' : ''}" ${fit(f1(Math.min(150, most)), 26)}><span>${esc(v)}</span></div>`;
    return Array.from({ length: n }, (_, i) => `<div class="abs mid lab" style="${at(f1(name + i * each), 0, f1(each), 60)}text-align:center;font-size:${head}px;line-height:60px">${i < 4 ? i + 1 : n > 5 ? 'OT' + (i - 3) : 'OT'}</div>`).join('') + `<div class="abs mid lab" style="${at(w - total, 0, total, 60)}text-align:center;font-size:${head}px;line-height:60px">Final</div>`
      + rows.map(([a], r) => { const y = 70 + r * hi; return `<i class="abs" style="${at(0, y, w, 5)}background:var(--line)"></i><div class="abs mid lab box" style="${at(0, y + 8, name - 14, hi - 12)}display:flex;align-items:safe center" ${fit(64, 28)}><span>${br(a)}</span></div>${sets[r].map((v, i) => cell(name + i * each, y + 6, each, hi - 8, v, null, Math.min((hi - 8) * .46, score))).join('')}${cell(w - total, y + 6, total, hi - 8, sum[r], sum[r] === Math.max(...sum), (hi - 8) * .6)}`; }).join('');
  },
  play(d, w, h) {
    const k = Math.min(w / 50, h / 37), X = n => f1(n * k), left = (w - 50 * k) / 2, marks = [];
    const drawn = (d.rows || []).map(([how, way], i) => {
      const step = parseMove(how, way); if (!step) return '';
      const [from, to] = [SPOTS[step.from], SPOTS[step.to]].map(q => q.map(v => v * k)), dx = to[0] - from[0], dy = to[1] - from[1], len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
      const a = [from[0] + ux * 34, from[1] + uy * 34], b = [to[0] - ux * 40, to[1] - uy * 40], bend = step.move === 'shot' ? .22 : .1, m = [(a[0] + b[0]) / 2 - uy * len * bend, (a[1] + b[1]) / 2 + ux * len * bend];
      marks.push([from, i]);
      const ends = step.move === 'screen' ? `<path d="M${f1(b[0] - uy * 26)} ${f1(b[1] + ux * 26)}L${f1(b[0] + uy * 26)} ${f1(b[1] - ux * 26)}" stroke-width="13"/>`
        : (() => { const ax = b[0] - m[0], ay = b[1] - m[1], l = Math.hypot(ax, ay) || 1, p = ax / l, q = ay / l; return `<path fill="var(--hot)" stroke="none" d="M${f1(b[0] + p * 22)} ${f1(b[1] + q * 22)}L${f1(b[0] - p * 14 - q * 20)} ${f1(b[1] - q * 14 + p * 20)}L${f1(b[0] - p * 14 + q * 20)} ${f1(b[1] - q * 14 - p * 20)}z"/>`; })();
      let line = `M${f1(a[0])} ${f1(a[1])}Q${f1(m[0])} ${f1(m[1])} ${f1(b[0])} ${f1(b[1])}`;
      if (step.move === 'dribble') { const n = Math.max(4, Math.round(len / 34)); line = `M${f1(a[0])} ${f1(a[1])}` + Array.from({ length: n }, (_, j) => { const t = (j + 1) / n, s = (j % 2 ? -1 : 1) * 16; return `L${f1(a[0] + (b[0] - a[0]) * t - uy * (j === n - 1 ? 0 : s))} ${f1(a[1] + (b[1] - a[1]) * t + ux * (j === n - 1 ? 0 : s))}`; }).join(''); }
      return `<g fill="none" stroke="var(--hot)" stroke-width="10" stroke-linecap="round" stroke-linejoin="round"><path d="${line}"${step.move === 'pass' ? ' stroke-dasharray="22 20"' : ''}/>${ends}</g>`;
    }).join('');
    // Two moves can start from the same place. Fan their numbers out so each stays readable.
    const seen = {}, tags = marks.map(([[x, y], i]) => { const key = x + '/' + y, n = seen[key] = (seen[key] ?? -1) + 1; return `<div class="abs num step" style="${at(f1(x - 34 + n * 60), f1(y - 34 + 2 * k), 68, 68)}">${i + 1}</div>`; }).join('');
    return `<div class="abs" style="${at(left, 0, 50 * k, 37 * k)}">${canvas(50 * k, 37 * k, '0 -' + X(2), `${X(50)} ${X(37)}`, court(k, 35) + drawn)}${tags}</div>`;
  },
};
export function parseMove(how, way) {
  const move = MOVES.find(m => new RegExp(`\\b${m}`, 'i').test(how || '')), [from, to] = String(way || '').toLowerCase().split(/\s*(?:>|→|\bto\b)\s*/).map(s => s.trim());
  return move && Object.hasOwn(SPOTS, from) && Object.hasOwn(SPOTS, to) && from !== to ? { move, from, to } : null;
}
