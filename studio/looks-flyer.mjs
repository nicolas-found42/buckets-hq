// Cut-paper covers. Only the offset print is tinted. Keep the original pixels
// on the foreground, particularly when the subject is a product.
import { figure, photo, words } from './draw.mjs';
import { matchup } from './looks-photo.mjs';

const drawing = content => `<svg class="abs" style="left:0;top:0" width="1080" height="1350" viewBox="0 0 1080 1350" aria-hidden="true">${content}</svg>`;
const sheet = (color, top) => `<i class="abs all" style="background:${color};clip-path:polygon(${top},100% 100%,0 100%)"></i>`;
const title = (value, x, y, w, h, size, cls = 'fly-title', style = '', align = 'center') =>
  words(x, y, w, h, value, size, 40, { cls, h: align, v: 'center', style });
const tag = (d, y, style = '') => words(55, y, 970, 60, d.tag, 35, 22,
  { cls: 'fly-label', h: 'center', v: 'center', style });

function portrait(d, c, paper, ink) {
  const tear = '0px 943px, 91px 932px, 138px 937px, 236px 929px, 244px 924px, 385px 922px, 449px 916px, 462px 920px, 484px 918px, 630px 922px, 745px 911px, 780px 915px, 842px 905px, 862px 909px, 1080px 892px';
  return figure(d, c, -230, 0, 1230, 1540, 'dots', { ink, paper, style: 'opacity:.22' }) +
    title(d.big, 23, 73, 1034, 493, 486) +
    figure(d, c, 80, 219, 920, 773, 'plain', { under: ink, edge: '#fff1c8' }) +
    sheet('#fff1c8', tear) + sheet(ink, '0px 976px, 196px 968px, 262px 957px, 338px 962px, 711px 949px, 731px 944px, 801px 950px, 1080px 912px') +
    tag(d, 968, 'color:var(--paper)') +
    title(d.headline, 56, d.tag ? 1034 : 980, 968, d.tag ? 222 : 276, 130, 'fly-serif', 'color:#fff1c8');
}

function product(d, c, ink) {
  return drawing(`<path fill="#ef491c" d="M0 456L1080 279V1350H0Z"/>
    <g fill="#fff5d4"><path d="M0 700L1080 320V530L0 796Z"/><path d="M0 818L1080 566V633L0 850Z"/></g>
    <ellipse cx="558" cy="937" rx="394" ry="19" fill="${ink}" opacity=".6"/>`) +
    title(d.big, 68, 77, 944, 427, 430, 'fly-title', 'transform:skew(-11deg) rotate(-5deg)') +
    figure(d, c, 42, 287, 996, 605, 'plain', { style: 'transform:rotate(-7deg);filter:drop-shadow(10px 19px 0 #49150e59)' }) +
    tag(d, 965, 'color:var(--ink)') +
    title(d.headline, 48, d.tag ? 1030 : 976, 984, d.tag ? 221 : 275, 126, 'fly-race');
}

function play(d, c, hot) {
  return drawing(`<g fill="none" stroke="${hot}" stroke-width="5" opacity=".28">
      <circle cx="901" cy="777" r="486"/><path d="M1080 548H780a230 230 0 0 0 0 460H1080M780 548V1008"/>
    </g><g fill="none" stroke="${hot}" stroke-width="9" stroke-linecap="round">
      <path d="M127 1191Q185 1078 411 1092" stroke-dasharray="17 25"/><path d="M371 1051l59 42-61 32M61 1163l57 76m-65-13 76-56"/>
    </g>`) +
    title(d.big, 33, 85, 1014, 386, 395) +
    figure(d, c, 395, 220, 745, 1070, 'plain', { under: hot }) +
    title(d.headline, 48, 479, 323, 456, 134, 'fly-title', '', 'left') +
    words(50, 950, 320, 100, d.tag, 35, 22, { cls: 'fly-label' }) + sheet('var(--ink)', '0 1260px, 100% 1260px');
}

function action(d, c, paper, ink) {
  return figure(d, c, -400, -170, 1670, 1460, 'dots', { ink, paper, style: 'opacity:.25' }) +
    title(d.big, 37, 129, 1006, 392, 407, 'fly-title', 'transform:rotate(-8deg)') +
    figure(d, c, -13, 243, 1106, 797, 'plain', { under: ink }) +
    sheet(ink, '0px 1002px, 1080px 900px') +
    title(d.headline, 50, 976, 980, d.tag ? 192 : 251, 125, 'fly-title', 'transform:rotate(-5deg);color:var(--paper)') +
    tag(d, 1190, 'transform:rotate(-5deg);color:#fff');
}

function poster(kit, d, c) {
  const [paper, ink, hot] = flyer.inks[c.ink];
  const cut = d.cutout && d.big;
  const court = cut && c.ink === 'pool' && d.headline.length <= 41 && (d.tag || '').length <= 35;
  const dark = court || (cut && ['royal', 'acid'].includes(c.ink));
  let art;
  if (court) art = play(d, c, hot);
  else if (cut && c.ink === 'royal') art = portrait(d, c, paper, ink);
  else if (cut && c.ink === 'mango') art = product(d, c, ink);
  else if (cut && c.ink === 'acid') art = action(d, c, paper, ink);
  else {
    // Without a reliable silhouette, leave the full photograph unobstructed.
    const y = d.big ? 407 : 106;
    art = title(d.big, 42, 90, 996, 303, 312) + photo(d, c, 0, y, 1080, 914 - y) +
      tag(d, 930) + title(d.headline, 53, d.tag ? 994 : 940, 974, d.tag ? 251 : 305, 143);
  }
  return kit.page(d, c, art +
    words(48, 21, 978, 68, c.series, 42, 26, { cls: 'fly-race' }) +
    words(44, 1269, 992, 62, [kit.credit(d), '@' + c.handle].filter(Boolean).join('   /   '),
      24, 19, { cls: 'fly-micro', h: 'center', v: 'center', style: dark ? 'color:#fff' : '' }), { foot: false });
}

export const flyer = {
  ...matchup,
  name: 'Flyer', bigWord: true,
  about: 'Printed sports posters. Use a short big word and a cutout. Mango for sneakers, royal for portraits, pool for a play, acid for action.',
  fonts: ['Race', 'Anton', 'Mono', 'Serif'],
  wear: [['paper', 'multiply', .58], ['wear', 'screen', .22]],
  inks: {
    mango: ['#ffb32e', '#1b100c', '#7c1a07', '#371912', '#ffe2ae'],
    pool: ['#a9ebe3', '#09193d', '#183e90', '#193358', '#d2fff9'],
    acid: ['#dbf35a', '#201433', '#501c89', '#2d174b', '#edf798'],
    royal: ['#ffc338', '#291348', '#4d2488', '#381f5e', '#fff1c8'],
  },
  css: matchup.css + `
    .look .fly-title{font:400 100px/1.04 Anton,sans-serif;letter-spacing:-.034em;text-transform:uppercase;text-wrap:balance}
    .look .fly-micro{font-family:Mono,monospace;line-height:1.12}
    .look .fly-race{font:400 100px/1 Race,sans-serif;letter-spacing:-.035em;text-wrap:balance}
    .look .fly-serif{font:italic 400 100px/.98 Serif,serif;letter-spacing:-.04em;text-wrap:balance}
    .look .fly-label{font-weight:850;letter-spacing:-.021em;color:var(--hot);line-height:1.04}
  `,
  draw(kit) {
    const inside = matchup.draw(kit);
    return { ...inside, cover: (d, c) => d.photo ? poster(kit, d, c) : inside.cover(d, c) };
  },
};
