// Four photo-led editorial layouts built from photographs, type and drawn rules.
import { art, at, figure, photo, words } from './draw.mjs';

const WIDTH = 1080;
const HEIGHT = 1350;
const fullColor = ['photo', 'cutout'];
const block = (x, y, w, h, color, style = '', inside = '') =>
  `<div class="abs" style="${at(x, y, w, h)}background:${color};${style}">${inside}</div>`;
const line = (x, y, w, h = 2, color = 'var(--hot)') => block(x, y, w, h, color);
const image = (d, c, x, y, w, h, style = '') => {
  if (!d.cutout) return photo(d, c, x, y, w, h, 'plain', { style }) || art(d.art, at(x, y, w, h));
  return block(x, y, w, h, 'var(--cool)', style, figure(d, c, 0, 0, w, h));
};
const hasImage = d => !!(d.photo || d.cutout || d.art);
const type = (x, y, w, h, value, max, min, cls, opts = {}) =>
  words(x, y, w, h, value, max, min, { cls: `ph-type ${cls}`, ...opts });
const head = (value, x, y, w, h, max, min, opts) => type(x, y, w, h, value, max, min, 'ph-title', opts);
const body = (value, x, y, w, h, opts) => type(x, y, w, h, value, 42, 31, 'ph-body', opts);
const detail = (value, x, y, w, h = 52, opts) => type(x, y, w, h, value, 30, 22, 'ph-small', { v: 'center', ...opts });
const label = (c, d) => d.tag || c.series;
const chip = (value, x, y, w, h, max, min, cls, ink, paper, opts = {}) =>
  type(x, y, w, h, value, max, min, `${cls} ph-chip`, { ...opts, style: `--chip-ink:${ink};--chip-paper:${paper};${opts.style || ''}` });
const photoEdge = (d, c, x, y, w, h) => image(d, c, x, y, w, h, 'clip-path:polygon(0 0,100% 0,100% 90%,0 100%)');

const css = `
.look .ph-type{line-height:1.06}
.look .ph-small{font:700 26px/1.12 Mono,monospace;letter-spacing:-.018em}
.look .ph-title{font-family:var(--headline);font-weight:var(--weight);letter-spacing:var(--tracking);text-wrap:balance}
.look .ph-body{font-weight:500;line-height:1.2}
.look .ph-number{font:400 160px/.97 Anton,sans-serif;letter-spacing:-.023em;font-variant-numeric:tabular-nums}
.look .ph-name{font-weight:780;font-stretch:86%}
.look .ph-chip{line-height:1.12;color:var(--chip-ink)}
.look .ph-chip span{display:inline;padding:.02em .16em .065em;background:var(--chip-paper);color:var(--chip-ink);box-decoration-break:clone;-webkit-box-decoration-break:clone}
.look .ph-corner{--chip-ink:#fff;--chip-paper:#18191b}
.look .bar-bg{background:var(--ink);opacity:.16}
.look .bar{background:var(--ink)}
.look .bar-hot,.look .dot.on,.look .pip.on{background:var(--hot)}
.look .dot,.look .pip{border:5px solid var(--ink);border-radius:50%}
`;

const credit = (k, d, c) => {
  const byline = k.credit(d);
  const handle = `@${c.handle}`;
  const combined = byline ? `${byline}   ·   ${handle}` : handle;
  if (c.look === 'reaction') return chip(combined, 46, 1246, 988, 71, 24, 20, 'ph-small', '#fff', '#151416', { v: 'end', h: 'right' });
  if (c.look === 'dispatch') return chip(combined, 46, 1268, 982, 51, 23, 20, 'ph-small', '#fff', '#161827', { v: 'center' });
  if (c.look === 'matchup') return chip(combined, 52, 1260, 976, 60, 23, 20, 'ph-small', 'var(--ink)', 'var(--paper)', { v: 'center' });
  return detail(combined, 55, 1262, 970, 52, { h: 'right' });
};

function essay(d, c, role) {
  const title = d.headline, copy = d.body;
  if (!hasImage(d)) return detail(label(c, d), 75, 98, 840) +
    head(title, 68, 253, 944, 690, 172, 58, { v: 'center' }) +
    body(copy, 105, 959, 835, 243);
  if (role === 'cover') return image(d, c, 0, 0, WIDTH, 1095) +
    block(0, 824, WIDTH, 526, 'var(--paper)', 'clip-path:polygon(0 0,100% 24%,100% 100%,0 100%)') +
    detail(label(c, d), 80, 935, 730) +
    head(title, 72, 995, 932, 235, 145, 57);
  if (role === 'finale') return image(d, c, 126, 0, 954, 890) +
    block(0, 638, 790, 375, 'var(--paper)', 'clip-path:polygon(0 0,93% 0,100% 100%,0 100%)') +
    head(title, 65, 674, 649, 324, 109, 51, { v: 'center' }) +
    body(copy, 71, 1036, 808, 174);
  if (c.turn % 2) return image(d, c, 534, 0, 546, 1205) +
    line(55, 91, 104, 6) +
    detail(label(c, d), 55, 118, 428, 129) +
    head(title, 50, 285, 439, 457, 114, 51, { v: 'center' }) +
    body(copy, 58, 814, 409, 363);
  return image(d, c, 0, 0, WIDTH, copy ? 746 : 1060) +
    block(51, copy ? 663 : 807, copy ? 950 : 788, copy ? 558 : 413, 'var(--paper)') +
    detail(label(c, d), 80, copy ? 686 : 832, 890) +
    head(title, 73, copy ? 745 : 897, copy ? 896 : 737, copy ? 233 : 276, 112, 49, { v: 'center' }) +
    body(copy, 83, 1002, 825, 202);
}

function reactionFrame(d, c, role) {
  if (!hasImage(d)) return line(50, 127, 144, 13) +
    detail(label(c, d), 56, 158, 890) +
    head(d.headline, 54, 291, 971, 587, 171, 58, { v: 'center' }) +
    body(d.body, 58, 953, 891, 239);
  const above = role === 'cover' || (role === 'story' && c.turn % 2);
  const copy = d.body;
  const titleY = above ? 144 : copy ? 776 : 891;
  const titleH = above ? 284 : copy ? 218 : 278;
  const photo = above ?
    image(d, c, 0, 136, WIDTH, HEIGHT - 136) :
    image(d, c, 0, 0, WIDTH, copy ? 1018 : HEIGHT);
  return photo +
    (above ? block(0, 0, WIDTH, 136, 'var(--paper)') : '') +
    (copy ? block(0, above ? 1025 : 1005, WIDTH, above ? 325 : 345, 'var(--paper)', above ? 'clip-path:polygon(0 8%,100% 0,100% 100%,0 100%)' : 'clip-path:polygon(0 0,100% 8%,100% 100%,0 100%)') : '') +
    chip(label(c, d), 52, above ? 30 : titleY - 73, 881, 71, 32, 22, 'ph-small', 'var(--paper)', 'var(--ink)', { v: 'center' }) +
    chip(d.headline, 54, titleY, 966, titleH, 133, 51, 'ph-title', 'var(--ink)', 'var(--paper)', { v: above ? 'start' : 'end' }) +
    body(copy, 56, 1088, 952, 151);
}

function matchupFrame(d, c, role) {
  if (!hasImage(d)) return detail(label(c, d), 74, 101, 898) +
    line(70, 184, 934, 8) +
    head(d.headline, 66, 258, 943, 533, 181, 62, { v: 'center' }) +
    body(d.body, 72, 871, 896, 323);
  if (role === 'cover') return image(d, c, 257, 0, 823, HEIGHT) +
    block(0, 0, 614, HEIGHT, 'var(--paper)', 'clip-path:polygon(0 0,100% 0,66% 100%,0 100%)') +
    block(404, 0, 240, HEIGHT, 'var(--hot)', 'clip-path:polygon(85% 0,92% 0,7% 100%,0 100%)') +
    detail(label(c, d), 52, 161, 416, 140) +
    head(d.headline, 46, 352, 397, 738, 168, 60, { v: 'center' });
  return photoEdge(d, c, 0, 0, WIDTH, 939) +
    block(0, 719, WIDTH, 631, 'var(--paper)', 'clip-path:polygon(0 33%,100% 0,100% 100%,0 100%)') +
    block(67, 923, 11, 265, 'var(--hot)', 'transform:skew(-16deg)') +
    chip(label(c, d), 102, 850, 885, 76, 30, 22, 'ph-small', 'var(--ink)', 'var(--paper)', { v: 'center' }) +
    head(d.headline, 100, 930, 900, d.body ? 150 : 272, 126, 55, { v: 'center' }) +
    body(d.body, 105, 1100, 870, 132);
}

function bracket(x, y, size = 78, right = false) {
  const style = right ? 'border-top:8px solid var(--hot);border-right:8px solid var(--hot)' : 'border-top:8px solid var(--hot);border-left:8px solid var(--hot)';
  return block(x, y, size, size, 'transparent', style);
}
function dispatchFrame(d, c, role) {
  if (!hasImage(d)) return bracket(42, 51) + detail(label(c, d), 78, 124, 870) +
    head(d.headline, 70, 268, 943, 520, 167, 57, { v: 'center' }) +
    body(d.body, 76, 875, 874, 320);
  const cover = role === 'cover', left = role === 'finale' || c.turn % 2;
  if (cover) return image(d, c, 0, 0, WIDTH, 1050) + bracket(37, 43) +
    block(0, 887, WIDTH, 463, 'var(--paper)', 'clip-path:polygon(0 13%,68% 13%,68% 0,100% 0,100% 100%,0 100%)') +
    chip(label(c, d), 41, 824, 727, 74, 32, 22, 'ph-small', 'var(--paper)', 'var(--ink)', { v: 'end' }) +
    head(d.headline, 39, 949, 987, 287, 145, 57, { v: 'center' }) +
    line(48, 1229, 984, 5, 'var(--ink)');
  const photoLeft = left ? 0 : 398, textLeft = left ? 669 : 47, textWidth = left ? 358 : 353;
  return image(d, c, photoLeft, 0, 682, 1084) +
    block(left ? 638 : 0, 0, left ? 442 : 424, 1084, 'var(--paper)', left ? 'clip-path:polygon(7% 0,100% 0,100% 100%,0 100%)' : 'clip-path:polygon(0 0,100% 0,95% 100%,0 100%)') +
    bracket(textLeft, 80, 65, left) +
    detail(label(c, d), textLeft, 190, textWidth, 127) +
    head(d.headline, textLeft, 319, textWidth, 676, 118, 46, { v: 'center' }) +
    line(47, 1084, 986, 7, 'var(--ink)') +
    body(d.body, 47, 1114, 965, 125);
}

function stat(d, c) {
  const pictured = hasImage(d);
  return (pictured ? image(d, c, 388, 0, 692, 1076) : '') +
    (pictured ? block(0, 0, 430, 1077, 'var(--paper)', 'clip-path:polygon(0 0,100% 0,89% 100%,0 100%)') : '') +
    detail(label(c, d), 51, 99, pictured ? 348 : 934, 88) +
    type(50, pictured ? 233 : 211, pictured ? 316 : 974, pictured ? 407 : 564, d.number, pictured ? 226 : 402, 47, 'ph-number', { v: 'center' }) +
    type(53, pictured ? 683 : 799, pictured ? 295 : 955, pictured ? 301 : 250, d.label, pictured ? 78 : 113, 38, 'ph-title') +
    line(51, 1076, 980, 5) +
    body(d.body, 53, 1105, 950, 132);
}

const equalType = (group, ...args) => type(...args).replace(' data-fit=', ` data-even="${group}" data-fit=`);
function versus(d, c) {
  const pictured = hasImage(d), y = pictured ? 703 : 414;
  const col = (x, value, name) => equalType('versus-value', x, y + 29, 439, pictured ? 207 : 372, value, pictured ? 187 : 238, 51, 'ph-number', { v: 'center' }) +
    equalType('versus-name', x, 964, 439, 112, name, 54, 33, 'ph-name', { v: 'center' });
  return (pictured ? image(d, c, 0, 0, WIDTH, 664) : '') +
    (pictured ? chip(d.headline, 48, 466, 981, 184, 107, 48, 'ph-title', 'var(--ink)', 'var(--paper)', { v: 'end' }) :
      head(d.headline, 48, 124, 981, 249, 124, 50, { v: 'center' })) +
    detail(d.tag, 57, y - 6, 950) +
    line(538, y + 37, 3, 1066 - (y + 37), 'var(--hot)') +
    col(57, d.left, d.leftName) + col(569, d.right, d.rightName) +
    line(55, 1092, 971, 5) + body(d.body, 56, 1120, 956, 119);
}

function quote(d, c) {
  const pictured = hasImage(d);
  return (pictured ? image(d, c, 0, 0, WIDTH, 794) : '') +
    (pictured ? block(0, 625, 1024, 500, 'var(--paper)', 'clip-path:polygon(0 0,92% 0,100% 100%,0 100%)') : '') +
    head(`“${d.quote}”`, 62, pictured ? 665 : 160, 861, pictured ? 329 : 734, 117, 49, { v: 'center' }) +
    type(65, 1004, 948, 92, d.name, 56, 33, 'ph-name', { v: 'center' }) +
    body(d.body, 65, 1111, 949, 126);
}

function panel(d, c, draw) {
  const pictured = hasImage(d), y = pictured ? 609 : 341, h = d.body ? 1092 - y : 1245 - y;
  return (pictured ? image(d, c, 0, 0, WIDTH, 567) : '') +
    (pictured ? chip(d.headline, 48, 366, 975, 177, 104, 49, 'ph-title', 'var(--ink)', 'var(--paper)', { v: 'end' }) :
      head(d.headline, 48, 129, 975, 187, 107, 49, { v: 'center' })) +
    (pictured ? chip(d.tag, 52, 46, 928, 73, 31, 22, 'ph-small', 'var(--paper)', 'var(--ink)', { v: 'center' }) :
      detail(d.tag, 52, 47, 928, 73)) +
    line(50, y - 19, 980, 6) +
    block(50, y, 980, h, 'var(--paper)', '', draw(980, h)) +
    body(d.body, 53, 1115, 965, 122);
}

function photoLook(name, about, inks, fonts, titleStyle, frame, { quiet = false } = {}) {
  return {
    name, about, inks, fonts, quiet, colour: fullColor, dataPhoto: true,
    css: css + `.look{--headline:${titleStyle[0]};--weight:${titleStyle[1]};--tracking:${titleStyle[2]}}`,
    draw(k) {
      const show = (d, c, view) => k.page(d, c, view + credit(k, d, c), { foot: false });
      return {
        cover: (d, c) => show(d, c, frame(d, c, 'cover')),
        story: (d, c) => show(d, c, frame(d, c, 'story')),
        finale: (d, c) => show(d, c, frame(d, c, 'finale')),
        number: (d, c) => show(d, c, stat(d, c)),
        versus: (d, c) => show(d, c, versus(d, c)),
        words: (d, c) => show(d, c, quote(d, c)),
        panel: (d, c, draw) => show(d, c, panel(d, c, draw)),
      };
    },
  };
}

export const photoessay = photoLook('Photo essay', 'Use full-bleed and asymmetrical photo crops with serif display type. Give the photographer’s framing room.', {
  linen: ['#eee5d1', '#211c17', '#6a3a2b', '#49392a', '#a97362'],
  ivory: ['#f8f4e9', '#171c21', '#465763', '#2c3945', '#779293'],
  spruce: ['#182921', '#f0ebdd', '#efb887', '#d6e3d4', '#98b1a0'],
}, ['News', 'Mono', 'Anton'], ['News,serif', 560, '-.052em'], essay, { quiet: true });

export const reaction = photoLook('Reaction', 'Keep the real expression visible and set the punch line in large, fitted type that follows the photo.', {
  chalk: ['#fffef5', '#161313', '#a22c21', '#441e2f', '#dc7e63'],
  citrus: ['#f7e842', '#201e0f', '#a73520', '#5f3e20', '#9b6428'],
  ice: ['#d1eff0', '#20223a', '#33509c', '#47264d', '#3f7ba4'],
}, ['Mono', 'Anton', 'Race'], ['Race,Archivo,sans-serif', 400, '-.024em'], reactionFrame);

export const matchup = photoLook('Matchup', 'Use diagonal photo crops and score-sized type. Give two players or teams the same space and measurement scale.', {
  night: ['#0d1120', '#fcfbeb', '#d6fa65', '#d6e5ed', '#c0d7ff'],
  oak: ['#e9d4ac', '#2c1e18', '#8a3826', '#44362e', '#944d36'],
  asphalt: ['#252421', '#fff2dd', '#fbb264', '#e8d5bb', '#f7d07e'],
}, ['Mono', 'Anton'], ['Anton,sans-serif', 400, '-.025em'], matchupFrame);

export const dispatch = photoLook('Dispatch', 'Show the actual news event, report one strong line, then use a split layout to add concrete detail.', {
  broadcast: ['#1633d2', '#fffef5', '#e0f856', '#feffed', '#bbc7fa'],
  wire: ['#18243d', '#faf2e2', '#94d7fb', '#dbe9ff', '#a8d3e4'],
  field: ['#166148', '#fdf9e8', '#ffe29a', '#d9f2dc', '#86d5aa'],
}, ['Mono', 'Anton'], ['Archivo,sans-serif', 900, '-.059em'], dispatchFrame);
