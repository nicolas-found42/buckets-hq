// The one look where the picture's own colour is the design: a full colour photo on the flat colour of its box.
import { at, bright, esc, figure, fit, hasPicture, photo, prop, rack, words } from './draw.mjs';

export const shoebox = {
  name: 'Shoe box', fonts: [], colour: ['photo', 'cutout'],
  about: 'Full-color photo on one loud flat color, a giant word across it and the end label off a shoe box. Nothing is tinted. Best for sneakers, jerseys, style and any story where the thing itself or its color is the point.',
  // The cover has room for one giant word, and its colour comes from the first photo.
  bigWord: true, inkFromPhoto: true,
  inks: { orange: ['#ff7d1a', '#17110b', '#ffffff'], red: ['#d81f26', '#ffffff', '#ffd23d'], yellow: ['#ffc81e', '#15130c', '#ffffff'], green: ['#14784a', '#ffffff', '#ffd23d'], blue: ['#1f56e0', '#ffffff', '#ffd23d'], purple: ['#5a2fc2', '#ffffff', '#ffb52e'], pink: ['#ff79b4', '#1b0f16', '#ffffff'], bone: ['#e9e4d8', '#15130f', '#d81f26'] },
  css: `.s{background:var(--paper);color:var(--ink)}.dsp,.num{font-family:Archivo;font-weight:900;font-stretch:72%;letter-spacing:-.02em;word-spacing:.09em}.dsp{line-height:.98;text-transform:uppercase}.txt{font-weight:560;line-height:1.26}.look{--hot-text:var(--ink)}
    .giant{overflow:visible!important}.over{paint-order:stroke fill;-webkit-text-stroke:30px var(--paper);stroke-linejoin:round}.over .ln{line-height:.86}
    .end{position:absolute;background:#fbfaf5;color:#14110c;display:flex;align-items:center;gap:20px;padding:0 20px;height:76px;box-shadow:0 5px 12px #0003}
    .bars{width:92px;height:48px;background:repeating-linear-gradient(90deg,#14110c 0 4px,#0000 4px 7px,#14110c 7px 9px,#0000 9px 15px,#14110c 15px 22px,#0000 22px 26px)}
    .bar-bg{background:#0002}.bar{background:var(--ink)}.bar-hot{background:var(--hot)}.dot{background:var(--ink)}.dot.on{background:var(--hot)}.pip{background:#0002}.pip.on{background:var(--ink)}.plate{background:var(--ink);color:var(--paper)}`,
  draw(k) {
    const label = c => `<div class="end" style="left:56px;top:48px;max-width:840px"><b class="dsp" style="font-size:42px;line-height:1">Buckets</b><i style="width:3px;height:44px;background:#14110c"></i><b class="box" style="max-width:500px;font-size:32px;white-space:nowrap" ${fit(32, 22)}>${esc(c.series)}</b><i class="bars"></i></div>`;
    const tag = (y, t) => t ? words(64, y, 952, 56, t, 44, 28, { v: 'center', style: 'font-weight:750;white-space:nowrap;' }) : '';
    // A drawing has no colour of its own, so it is moulded in the ink of the box.
    const media = (d, c, x, y, w, h) => d.cutout ? figure(d, c, x, y, w, h, 'plain', d.big ? { edge: 'var(--paper)' } : {}) : d.photo ? photo(d, c, 0, 0, 1080, y + h) : prop(d, c, x + w * .1, y + 90, w * .8, h - 120, 'solid', { ink: '#120e0a', paper: bright(k.paper(c)) > .4 ? '#ffffff' : '#ffe9b8', edge: 'var(--ink)' });
    const block = (y, h) => `<i class="abs" style="${at(0, y, 1080, h)}background:var(--paper)"></i>`;
    return {
      cover: (d, c) => k.page(d, c, hasPicture(d) ? d.big
        // A cut-out stands in front of the word. A whole photo sits behind it.
        ? d.cutout ? `${rack(40, 150, 1000, 460, d.big, { cls: 'dsp giant', max: 620, most: 1, wide: .5, h: 'center' })}${media(d, c, 60, 250, 960, 620)}${label(c)}${tag(884, d.tag)}${words(64, d.tag ? 944 : 890, 952, d.tag ? 262 : 316, d.headline, 124, 56, { cls: 'dsp', v: 'center' })}`
          : `${media(d, c, 40, 0, 1000, 690)}${label(c)}${rack(40, 560, 1000, 340, d.big, { cls: 'dsp giant over', max: 480, most: 1, wide: .5, h: 'center' })}${tag(906, d.tag)}${words(64, d.tag ? 964 : 916, 952, d.tag ? 242 : 290, d.headline, 120, 56, { cls: 'dsp', v: 'center' })}`
        : `${d.photo && !d.cutout ? media(d, c, 0, 0, 1080, 770) : media(d, c, 40, d.cutout ? 140 : 70, 1000, d.cutout ? 652 : 700)}${d.photo && !d.cutout ? '' : block(800, 550)}${label(c)}${tag(804, d.tag)}${words(64, d.tag ? 866 : 812, 952, d.tag ? 340 : 394, d.headline, 210, 62, { cls: 'dsp', v: 'center' })}`
        : `${label(c)}${d.big ? rack(40, 160, 1000, 480, d.big, { cls: 'dsp giant', max: 620, most: 1, wide: .5, h: 'center' }) : ''}${tag(d.big ? 660 : 160, d.tag)}${words(64, d.big ? 730 : 226, 952, d.big ? 470 : 976, d.headline, d.big ? 200 : 330, 70, { cls: 'dsp', v: 'center' })}`),
      story: (d, c) => k.page(d, c, hasPicture(d) ? `${media(d, c, 60, 0, 960, 620)}${d.photo && !d.cutout ? '' : block(626, 724)}${tag(644, d.tag)}${words(64, d.tag ? 704 : 652, 952, d.body ? 236 : 540, d.headline, 140, 54, { cls: 'dsp', v: 'center' })}${words(64, 952, 952, 254, d.body, 56, 36, { cls: 'txt' })}`
        : `${label(c)}${tag(156, d.tag)}${words(64, 220, 952, d.body ? 540 : 980, d.headline, 250, 62, { cls: 'dsp', v: 'center' })}<i class="abs" style="${at(64, 786, 952, 10)}background:var(--ink)"></i>${words(64, 820, 952, 386, d.body, 66, 38, { cls: 'txt' })}`),
      number: (d, c) => k.page(d, c, `${c.turn % 2 ? `<i class="abs" style="${at(0, 0, 1080, 720)}background:var(--ink)"></i>` : ''}${label(c)}${rack(40, 146, 1000, 560, d.number, { cls: 'dsp giant', max: 680, most: 1, wide: .5, h: 'center', style: c.turn % 2 ? 'color:var(--paper);' : '' })}${tag(736, d.tag)}${words(64, d.tag ? 796 : 744, 952, d.tag ? 180 : 230, d.label, 112, 50, { cls: 'dsp', v: 'center' })}${words(64, 990, 952, 216, d.body, 56, 36, { cls: 'txt' })}`),
      versus: (d, c) => k.page(d, c, `${label(c)}${words(64, 146, 952, 190, d.headline, 120, 52, { cls: 'dsp', v: 'center' })}${[[d.left, d.leftName, 0, 'var(--ink)', 'var(--paper)'], [d.right, d.rightName, 540, '#fbfaf5', '#14110c']].map(([v, n, x, bg, fg]) => `<div class="abs" style="${at(x, 360, 540, 570)}background:${bg};color:${fg}">${rack(36, 40, 468, 340, v, { cls: 'dsp', max: 330, most: 1, wide: .5, h: 'center' })}${words(36, 400, 468, 140, n, 64, 32, { cls: 'dsp', v: 'center', h: 'center' })}</div>`).join('')}${words(64, 960, 952, 246, d.body, 56, 36, { cls: 'txt', v: 'center' })}`),
      words: (d, c) => k.page(d, c, `${d.photo ? photo(d, c, 0, 0, 1080, 520) : ''}${label(c)}${words(64, d.photo ? 550 : 150, 952, d.photo ? 420 : 780, `“${d.quote || ''}”`, d.photo ? 110 : 160, 48, { cls: 'dsp', v: 'center', style: 'text-transform:none;line-height:1.04;' })}<i class="abs" style="${at(64, d.photo ? 990 : 952, 952, 10)}background:var(--ink)"></i>${tag(d.photo ? 1012 : 978, d.name)}${words(64, d.photo ? 1074 : 1044, 952, d.photo ? 132 : 162, d.body, 48, 34, { cls: 'txt' })}`),
      finale: (d, c) => k.page(d, c, `${hasPicture(d) ? media(d, c, 90, 0, 900, 620) : ''}<i class="abs" style="${at(0, hasPicture(d) ? 640 : 0, 1080, 1350)}background:var(--ink)"></i>${words(64, hasPicture(d) ? 670 : 120, 952, (hasPicture(d) ? 330 : 760) + (d.body ? 0 : 200), d.headline, hasPicture(d) ? 190 : 300, 62, { cls: 'dsp', v: 'center', style: 'color:var(--paper);' })}${words(64, hasPicture(d) ? 1016 : 900, 952, hasPicture(d) ? 190 : 300, d.body, 62, 36, { cls: 'txt', style: 'color:var(--paper);' })}`, { on: 'var(--paper)' }),
      panel: (d, c, diagram) => k.page(d, c, `${label(c)}${words(64, 146, 952, d.tag ? 176 : 210, d.headline, 120, 50, { cls: 'dsp', v: 'center' })}${tag(328, d.tag)}<div class="abs" style="${at(64, 400, 952, d.body ? 640 : 800)}">${diagram(952, d.body ? 640 : 800)}</div>${words(64, 1062, 952, 144, d.body, 48, 36, { cls: 'txt' })}`),
    };
  },
};
