// Looks that borrow from printed paper: a fight bill, a tabloid, a photocopied zine and a two-ink print.
import { at, br, esc, figure, fit, hasPicture, photo, prop, rack, words } from './draw.mjs';

const stars = n => `<svg viewBox="0 0 ${n * 60} 50" height="1em" fill="currentColor" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<path transform="translate(${i * 60 + 5})" d="M25 0l7 17 18 1-14 12 5 18-16-10-16 10 5-18L0 18l18-1z"/>`).join('')}</svg>`;

export const bout = {
  name: 'Fight bill', fonts: ['Slab'], wear: [['wear', 'screen', .8], ['paper', 'multiply', 1]],
  about: 'Letterpress boxing poster. Every line of type fills the sheet. Best for debates, rivalries, duels and big claims.',
  inks: { red: ['#f3e4c1', '#1b1512', '#c0241a', '#1c3d86'], blue: ['#efe6cf', '#141a2a', '#1b4aa0', '#b3261c'], green: ['#f1e6c4', '#16211a', '#14603f', '#b8461b'] },
  css: `.dsp{font-family:Slab,Archivo;font-weight:400;text-transform:uppercase;line-height:.98}.s{background:var(--paper);color:var(--ink)}
    .edge2{position:absolute;inset:30px;border:9px solid var(--ink)}.edge2:after{content:"";position:absolute;inset:8px;border:3px solid var(--ink)}
    .rays{position:absolute;background:repeating-conic-gradient(from 4deg at 50% 62%,var(--hot) 0 8deg,transparent 8deg 16deg);opacity:.92}
    .bar{position:absolute;background:var(--ink);color:var(--paper)}.txt{font-weight:650;z-index:1}.lab{font-weight:800}
    .bar-bg{background:#0002}.bar{background:var(--ink)}.bar-hot{background:var(--hot)}.dot{background:var(--paper);border:8px solid var(--ink);border-radius:50%}.dot.on{background:var(--hot)}
    .pip{border:6px solid var(--ink);border-radius:50%}.pip.on{background:var(--hot)}`,
  draw(k) {
    const page = (d, c, inner, o) => k.page(d, c, `<div class="edge2"></div><div class="abs dsp" style="${at(70, 60, 940, 54)}line-height:1.3;display:flex;align-items:center;justify-content:space-between;font-size:32px"><span>Buckets</span><span style="color:var(--hot);height:34px;font-size:30px">${stars(5)}</span><span class="box ser" style="max-width:480px;white-space:nowrap" ${fit(32, 20)}>${esc(c.series)}</span></div>${inner}`, { inset: 70, ...o });
    const band = (y, text, bg = 'var(--hot)') => text ? `<div class="bar" style="${at(70, y, 940, 68)}background:${bg}">${words(20, 0, 900, 68, text, 44, 24, { cls: 'dsp', v: 'center', h: 'center', style: 'white-space:nowrap;color:var(--paper);' })}</div>` : '';
    const media = (d, c, y, h) => `<div class="rays" style="${at(70, y, 940, h)}"></div>` + (d.cutout ? figure(d, c, 90, y + 14, 900, h - 14, 'conte', { ink: 'var(--ink)', paper: 'var(--paper)', edge: 'var(--paper)' })
      : d.photo ? photo(d, c, 150, y + 26, 780, h - 26, 'dots', { ink: 'var(--ink)', paper: 'var(--paper)', style: 'border:9px solid var(--ink);' })
      : prop(d, c, 170, y + 34, 740, h - 60, 'pen', { ink: 'var(--ink)', paper: 'var(--paper)', edge: 'var(--paper)' })) + `<i class="abs" style="${at(70, y + h, 940, 9)}background:var(--ink)"></i>`;
    const two = i => `color:var(${i % 2 ? '--hot' : '--ink'})`;
    return {
      cover: (d, c) => page(d, c, hasPicture(d) ? `${media(d, c, 130, 610)}${band(749, d.tag)}${rack(80, d.tag ? 836 : 768, 920, d.tag ? 356 : 424, d.headline, { cls: 'dsp', line: two, most: 3, h: 'center', wide: .78 })}`
        : `${band(140, d.tag)}${rack(80, d.tag ? 228 : 150, 920, d.tag ? 960 : 1040, d.headline, { cls: 'dsp', line: two, h: 'center', wide: .78 })}`),
      story: (d, c) => page(d, c, hasPicture(d) ? `${media(d, c, 130, 480)}${band(619, d.tag)}${rack(80, 706, 920, d.body ? 220 : 480, d.headline, { cls: 'dsp', max: 190, most: 2, h: 'center', wide: .78 })}${words(80, 946, 920, 242, d.body, 52, 34, { cls: 'txt', v: 'center', h: 'center' })}`
        : `${band(140, d.tag)}${rack(80, d.tag ? 236 : 160, 920, d.body ? 540 : 940, d.headline, { cls: 'dsp', line: two, h: 'center', wide: .78 })}<div class="abs" style="${at(70, 806, 940, 26)}border-block:6px solid var(--ink)"></div>${words(80, 850, 920, 336, d.body, 62, 36, { cls: 'txt', v: 'center', h: 'center' })}`),
      number: (d, c) => page(d, c, `${band(140, d.tag, c.turn % 2 ? 'var(--cool)' : 'var(--hot)')}
        ${rack(80, 236, 920, 420, d.number, { cls: 'dsp', max: 520, most: 1, h: 'center', style: `color:var(${c.turn % 2 ? '--cool' : '--hot'});filter:drop-shadow(9px 9px 0 var(--ink));` })}
        ${rack(80, 690, 920, d.body ? 230 : 460, d.label, { cls: 'dsp', max: 150, most: 3, h: 'center', wide: .78 })}<div class="abs" style="${at(70, 940, 940, 26)}border-block:6px solid var(--ink);${d.body ? '' : 'display:none'}"></div>
        ${words(80, 978, 920, 208, d.body, 54, 34, { cls: 'txt', v: 'center', h: 'center' })}`),
      versus: (d, c) => page(d, c, `${rack(80, 136, 920, 170, d.headline, { cls: 'dsp', max: 120, most: 2, h: 'center', wide: .78 })}
        ${[[d.left, d.leftName, '--hot', 324], [d.right, d.rightName, '--cool', 664]].map(([a, b, ink, y], i) => `<div class="abs" style="${at(70, y, 940, 330)}background:var(${ink});color:var(--paper)">
          ${rack(30, i ? 70 : 14, 880, 178, a, { cls: 'dsp', max: 220, most: 1, h: 'center' })}${words(30, i ? 252 : 194, 880, 64, b, 56, 28, { cls: 'dsp', v: 'center', h: 'center', style: 'white-space:nowrap;' })}</div>`).join('')}
        <div class="abs dsp" style="${at(478, 597, 124, 124)}border-radius:50%;background:var(--ink);color:var(--paper);display:grid;place-items:center;font-size:60px;border:8px solid var(--paper)">vs</div>
        ${words(80, 1006, 920, 182, d.body, 50, 34, { cls: 'txt', v: 'center', h: 'center' })}`),
      words: (d, c) => page(d, c, `${d.photo ? media({ ...d, art: '' }, c, 130, 420) : `<div class="abs dsp" style="${at(80, 130, 900, 200)}font-size:360px;line-height:1;color:var(--hot);height:240px;overflow:hidden">“</div>`}
        ${words(90, d.photo ? 580 : 330, 900, (d.photo ? 390 : 640) - (d.body ? 0 : -110), d.quote, d.photo ? 100 : 124, 42, { cls: 'dsp', v: 'center', h: 'center', style: 'text-transform:none;line-height:1.08;' })}
        ${band(d.body ? 984 : 1100, d.name, 'var(--ink)')}${words(90, 1064, 900, 124, d.body, 44, 34, { cls: 'txt', v: 'center', h: 'center' })}`),
      finale: (d, c) => page(d, c, `<div class="abs" style="${at(70, 130, 940, 1064)}background:var(--hot)"></div>${hasPicture(d) ? media(d, c, 130, 560) : ''}
        ${rack(100, hasPicture(d) ? 716 : 170, 880, (hasPicture(d) ? 300 : 700) + (d.body ? 0 : hasPicture(d) ? 160 : 270), d.headline, { cls: 'dsp', h: 'center', wide: .78, style: 'color:var(--paper);' })}
        ${words(100, hasPicture(d) ? 1030 : 900, 880, hasPicture(d) ? 150 : 270, d.body, 58, 34, { cls: 'txt', v: 'center', h: 'center', style: 'color:var(--paper);' })}`),
      panel: (d, c, diagram) => page(d, c, `${band(140, d.tag)}${rack(80, d.tag ? 224 : 144, 920, d.tag ? 150 : 220, d.headline, { cls: 'dsp', max: 150, most: 2, h: 'center', wide: .78 })}
        <div class="abs" style="${at(90, 404, 900, d.body ? 640 : 780)}">${diagram(900, d.body ? 640 : 780)}</div>${words(90, 1060, 900, 128, d.body, 44, 34, { cls: 'txt', v: 'center', h: 'center' })}`),
    };
  },
};

export const backpage = {
  name: 'Back page', fonts: ['Anton', 'News'], colour: ['photo', 'cutout'], wear: [['paper', 'multiply', .9]],
  about: 'Tabloid sports page. Halftone photos, stacked headline slabs and newspaper columns. Best for news, trades, scandals and game reports.',
  inks: { red: ['#efece2', '#141312', '#d3170f', '#1b4fa3'], blue: ['#f0eee6', '#101318', '#0b49c4', '#d3170f'], yellow: ['#f2efe4', '#141312', '#a83200', '#ffd400'] },
  css: `.dsp{font-family:Anton,Archivo;font-weight:400;text-transform:uppercase;line-height:1.1}.s{background:var(--paper);color:var(--ink)}
    .txt{font-family:News,serif;font-weight:500;line-height:1.22}.mast{position:absolute;left:0;top:0;width:1080px;height:140px;background:var(--hot);color:#fff}
    .slab .ln{line-height:1.12}.slab .ln span{background:var(--ink);color:#fff;padding:0 .12em}.slab .ln:nth-child(even) span{background:var(--hot)}
    .drop:first-letter{font-family:Anton;font-size:3.05em;float:left;line-height:.94;padding:.06em .1em 0 0;color:var(--hot)}
    .bar-bg{background:#0001}.bar{background:var(--ink)}.bar-hot{background:var(--hot)}.dot{background:var(--ink)}.dot.on{background:var(--hot)}.lab{font-weight:750}
    .pip{border:5px solid var(--ink)}.pip.on{background:var(--ink)}`,
  draw(k) {
    const mast = c => `<div class="mast"><b class="abs dsp" style="left:56px;top:0;font-size:104px;line-height:140px;letter-spacing:.01em">Buckets</b>${words(c.page === 1 ? 430 : 500, 0, 524, 140, c.series, 44, 26, { v: 'center', h: 'right' })}</div>`;
    const head = c => `<div class="abs" style="${at(56, 50, 968, 66)}border-bottom:9px solid var(--ink);display:flex;justify-content:space-between;align-items:center"><b class="dsp" style="font-size:44px">Buckets</b><b class="box ser" style="max-width:640px;white-space:nowrap" ${fit(34, 24)}>${esc(c.series)}</b></div>`;
    const flag = (x, y, text, w = 900) => text ? `<div class="abs box dsp" style="left:${x}px;top:${y}px;max-width:${w}px;height:64px;line-height:64px;padding:0 20px;background:var(--hot);color:#fff;white-space:nowrap" ${fit(40, 24)}>${esc(text)}</div>` : '';
    const shot = (d, c, x, y, w, h, treat = 'dots') => d.photo ? photo(d, c, x, y, w, h, treat, { ink: '#121110', paper: 'var(--paper)' }) : d.art ? `<div class="abs" style="${at(x, y, w, h)}background:var(--cool);overflow:hidden"><i class="abs all" style="background:radial-gradient(#0003 26%,transparent 30%) 0 0/18px 18px"></i>${prop(d, c, w * .1, h * .07, w * .8, h * .86, 'dots', { ink: '#121110', paper: '#fff', edge: '#fff' })}</div>` : '';
    return {
      cover: (d, c) => k.page(d, c, hasPicture(d) ? `${d.cutout ? `<div class="abs" style="${at(0, 140, 1080, 730)}background:var(--cool)"><i class="abs all" style="background:radial-gradient(#0004 24%,transparent 28%) 0 0/16px 16px"></i></div>${figure(d, c, 60, 168, 960, 702, 'plain', { edge: '#fff' })}` : shot(d, c, 0, 140, 1080, 730, 'plain')}${mast(c)}
          ${flag(56, 176, d.tag, 620)}${rack(56, 800, 968, 414, d.headline, { cls: 'dsp slab', max: 300, most: 3, wide: .5 })}`
        : `${mast(c)}${flag(56, 190, d.tag)}${rack(56, 282, 968, 920, d.headline, { cls: 'dsp', max: 460, wide: .46, line: i => i % 2 ? 'color:var(--hot)' : '' })}`),
      story: (d, c) => { const y = hasPicture(d) ? 610 : 140; return k.page(d, c, `${head(c)}${hasPicture(d) ? `${shot(d, c, 56, 140, 968, 450)}` : ''}${flag(56, y + (hasPicture(d) ? -42 : 14), d.tag)}
          ${words(56, y + (hasPicture(d) ? 34 : 98), 968, hasPicture(d) ? (d.body ? 246 : 540) : d.body ? 520 : 960, d.headline, hasPicture(d) ? 150 : 250, 62, { cls: 'dsp', v: hasPicture(d) ? 'start' : 'center' })}
          ${d.body ? `<div class="abs" style="${at(56, hasPicture(d) ? 906 : 776, 968, 5)}background:var(--ink)"></div><div class="abs box txt${d.body.length > 70 ? ' drop' : ''}" style="${at(56, hasPicture(d) ? 930 : 804, 968, hasPicture(d) ? 276 : 400)}" ${fit(hasPicture(d) ? 52 : 62, 36)}>${br(d.body)}</div>` : ''}`); },
      number: (d, c) => k.page(d, c, c.turn % 2 ? `<div class="abs" style="${at(0, 0, 1080, 640)}background:var(--ink)"></div>${rack(56, 60, 968, 540, d.number, { cls: 'dsp', max: 620, most: 1, style: 'color:#fff;' })}${flag(56, 608, d.tag)}
          ${words(56, 700, 968, 250, d.label, 108, 48, { cls: 'dsp' })}${words(56, 962, 968, 250, d.body, 58, 36, { cls: 'txt' })}`
        : `${head(c)}${flag(56, 154, d.tag)}${rack(56, 232, 968, 470, d.number, { cls: 'dsp', max: 640, most: 1, style: 'color:var(--hot);' })}<div class="abs" style="${at(56, 718, 968, 9)}background:var(--ink)"></div>
          ${words(56, 744, 968, 220, d.label, 104, 48, { cls: 'dsp' })}${words(56, 976, 968, 236, d.body, 58, 36, { cls: 'txt' })}`),
      versus: (d, c) => k.page(d, c, `${head(c)}${words(56, 140, 968, 230, d.headline, 150, 60, { cls: 'dsp', v: 'center', h: 'center' })}<i class="abs" style="${at(536, 400, 8, 560)}background:var(--ink)"></i>
          ${[[d.left, d.leftName, 56], [d.right, d.rightName, 566]].map(([a, b, x], i) => `<div class="abs" style="${at(x, 400, 458, 350)}background:${i ? 'var(--ink)' : 'var(--hot)'};color:#fff">${rack(26, 24, 406, 302, a, { cls: 'dsp', max: 330, most: 1, h: 'center' })}</div>${words(x, 770, 458, 190, b, 82, 36, { cls: 'dsp', h: 'center' })}`).join('')}
          <div class="abs" style="${at(56, 984, 968, 5)}background:var(--ink)"></div>${words(56, 1004, 968, 206, d.body, 56, 36, { cls: 'txt', v: 'center' })}`),
      words: (d, c) => k.page(d, c, `${head(c)}${d.photo ? shot(d, c, 56, 140, 968, 420) : ''}<i class="abs" style="${at(56, d.photo ? 600 : 180, 18, d.photo ? 390 : 740)}background:var(--hot)"></i>
          ${words(110, d.photo ? 600 : 180, 914, d.photo ? 390 : 740, `“${d.quote || ''}”`, d.photo ? 98 : 140, 46, { cls: 'txt', v: 'center', style: 'font-style:normal;font-weight:700;line-height:1.08;letter-spacing:-.02em;' })}
          ${words(110, d.photo ? 1006 : 940, 914, 70, d.name, 54, 30, { cls: 'dsp', v: 'center', style: 'color:var(--hot);' })}${words(110, d.photo ? 1080 : 1020, 914, d.photo ? 130 : 180, d.body, 48, 34, { cls: 'txt' })}`),
      finale: (d, c) => k.page(d, c, `<div class="abs all" style="background:var(--ink)"></div>${hasPicture(d) ? shot(d, c, 0, 0, 1080, 640) : ''}
          ${rack(56, hasPicture(d) ? 676 : 90, 968, (hasPicture(d) ? 330 : 780) + (d.body ? 0 : 190), d.headline, { cls: 'dsp', max: 420, wide: .46, line: i => i % 2 ? 'color:#fff' : 'color:var(--flash,#ffd400)' })}
          ${words(56, hasPicture(d) ? 1022 : 890, 968, hasPicture(d) ? 180 : 310, d.body, 62, 36, { cls: 'txt', style: 'color:#fff;' })}`, { on: '#fff' }),
      panel: (d, c, diagram) => k.page(d, c, `${head(c)}${flag(56, 146, d.tag)}${words(56, d.tag ? 220 : 146, 968, d.tag ? 160 : 230, d.headline, 118, 54, { cls: 'dsp', v: 'center' })}
          <div class="abs" style="${at(56, 410, 968, d.body ? 640 : 790)}">${diagram(968, d.body ? 640 : 790)}</div>${words(56, 1072, 968, 136, d.body, 46, 34, { cls: 'txt' })}`),
    };
  },
};

// Same words always tear the same way.
const rnd = seed => { let n = 0; for (const ch of String(seed)) n = (n * 31 + ch.charCodeAt(0)) >>> 0; return () => ((n = (n * 1664525 + 1013904223) >>> 0) / 2 ** 32); };
const torn = seed => { const r = rnd(seed), p = []; for (let i = 0; i <= 24; i++) p.push([i / 24 * 100, r() * 1.8]); for (let i = 1; i < 30; i++) p.push([100 - r() * 1.6, i / 30 * 100]); for (let i = 24; i >= 0; i--) p.push([i / 24 * 100, 100 - r() * 1.8]); for (let i = 29; i > 0; i--) p.push([r() * 1.6, i / 30 * 100]); return `clip-path:polygon(${p.map(([x, y]) => `${x.toFixed(2)}% ${y.toFixed(2)}%`).join(',')});`; };
export const zine = {
  name: 'Photocopy zine', fonts: ['Type', 'Anton'], wear: [['toner', 'multiply', .3]],
  about: 'Cut, taped and photocopied. Ransom-note headlines on one loud colour. Best for jokes, fan culture, streetball, beef and weird history.',
  ground: 'hot',
  inks: { acid: ['#fdfcf5', '#111', '#e4ff1a', '#ff3d8b'], pink: ['#fdfcf7', '#111', '#ff5fa8', '#fff04a'], orange: ['#fdfcf5', '#111', '#ff7a1c', '#8ef0ff'] },
  css: `.look{--hot-text:var(--ink)}.plate{color:#111}.s{background:var(--hot);color:var(--ink)}.dsp{font-family:Archivo;font-weight:900;font-stretch:112%;letter-spacing:-.04em;line-height:1;filter:url(#rough)}.txt{font-family:Type,monospace;font-weight:400;line-height:1.28}
    .scraps span{display:inline-block}.scraps b{display:inline-block;font-weight:400;padding:.04em .2em;margin:.05em .04em;line-height:1.12;box-shadow:.05em .06em 0 #0004}
    .scraps b:nth-child(5n+1){font-weight:900;font-stretch:125%;letter-spacing:-.05em;background:#111;color:#fff;transform:rotate(-3deg)}.scraps b:nth-child(5n+2){font-family:Anton;background:#fff;transform:rotate(2deg);text-transform:uppercase}
    .scraps b:nth-child(5n+3){font-family:Type;background:#fff;transform:rotate(-1.5deg);color:#111}.scraps b.hit{background:var(--cool);color:#111}.scraps b:nth-child(5n+4){font-family:Archivo;font-weight:900;font-stretch:120%;background:#fff;transform:rotate(3deg);text-transform:lowercase;font-size:.86em}
    .scraps b:nth-child(5n+5){font-family:Anton;background:#fff;transform:rotate(-2deg);text-transform:uppercase}
    .sheet{position:absolute;filter:drop-shadow(10px 12px 0 #0003)}.sheet>i{position:absolute;inset:0;background:var(--paper)}
    .tape{position:absolute;width:190px;height:56px;background:#e9e2b8d9;box-shadow:0 3px 6px #0002;clip-path:polygon(0 0,4% 20%,0 40%,4% 60%,0 80%,3% 100%,97% 100%,100% 80%,96% 60%,100% 40%,96% 20%,100% 0)}
    .bar-bg{background:#0001}.bar{background:#111}.bar-hot{background:var(--cool);outline:5px solid #111}.dot{background:#111;border-radius:50%}.dot.on{background:var(--cool);outline:6px solid #111}.lab{font-weight:800}
    .num{font-weight:900;font-stretch:112%}.pip{border:6px solid #111;border-radius:50%}.pip.on{background:#111}`,
  draw(k) {
    const cutUp = (x, y, w, h, text, max, min = 54, style = '') => `<div class="abs box scraps" style="${at(x, y, w, h)}display:flex;align-items:safe center;${style}" ${fit(max, min)}><span>${lines2(text)}</span></div>`;
    // The longest word gets the colour, so one scrap leads.
    const lines2 = t => { const all = String(t || '').split(/\s+/).filter(Boolean), hit = all.reduce((best, w, i) => w.length > all[best].length ? i : best, 0); return all.map((w, i) => `<b${i === hit ? ' class="hit"' : ''}>${esc(w)}</b>`).join(' '); };
    const sheet = (x, y, w, h, seed, tilt, inner) => `<div class="sheet" style="${at(x, y, w, h)}transform:rotate(${tilt}deg)"><i style="${torn(seed)}"></i>${inner}</div>`;
    const tape = (x, y, r) => `<div class="tape" style="left:${x}px;top:${y}px;transform:rotate(${r}deg)"></div>`;
    const media = (d, c, x, y, w, h, tilt) => d.cutout ? `<div class="abs" style="${at(x, y, w, h)}transform:rotate(${tilt}deg)"><div class="abs" style="${at(w * .08, h * .1, w * .84, h * .84)}background:var(--cool);border-radius:50%"></div>${figure(d, c, 0, 0, w, h, 'pen', { ink: '#111', paper: '#fff', edge: '#fff' })}</div>`
      : `<div class="abs" style="${at(x, y, w, h)}filter:drop-shadow(12px 14px 0 #0003);transform:rotate(${tilt}deg)"><div class="abs all" style="${torn(d.headline || d.quote || c.page)}background:#fff">${d.photo ? photo(d, c, 0, 0, w, h, 'pen', { ink: '#111', paper: '#fff' }) : prop(d, c, w * .1, h * .08, w * .8, h * .84, 'pen', { ink: '#111', paper: '#fff', under: 'var(--cool)' })}</div></div>`;
    const mark = c => `<div class="abs" style="${at(56, 44, 968, 60)}display:flex;justify-content:space-between;align-items:center"><b class="dsp" style="font-size:48px;background:#111;color:#fff;padding:4px 18px;transform:rotate(-2deg)">buckets</b><span class="txt box ser" style="background:#fff;padding:8px 16px;max-width:620px;white-space:nowrap;transform:rotate(1deg)" ${fit(34, 24)}>${esc(c.series)}</span></div>`;
    const label = (x, y, text) => text ? `<div class="abs box txt" style="left:${x}px;top:${y}px;max-width:900px;height:62px;line-height:62px;padding:0 20px;background:#111;color:#fff;white-space:nowrap;transform:rotate(-1.4deg)" ${fit(38, 26)}>${esc(text)}</div>` : '';
    return {
      cover: (d, c) => k.page(d, c, hasPicture(d) ? `${media(d, c, 70, 120, 940, 690, -1.6)}${d.cutout ? '' : tape(80, 118, -24) + tape(800, 116, 18)}${mark(c)}${label(80, 776, d.tag)}${cutUp(50, d.tag ? 842 : 800, 980, d.tag ? 370 : 412, d.headline, 200)}`
        : `${mark(c)}${label(80, 150, d.tag)}${cutUp(50, d.tag ? 226 : 150, 980, d.tag ? 980 : 1050, d.headline, 340)}`),
      story: (d, c) => k.page(d, c, hasPicture(d) ? `${mark(c)}${media(d, c, 90, 130, 900, 500, c.page % 2 ? 1.4 : -1.4)}${cutUp(50, 606, 980, d.body ? 240 : 560, d.headline, d.body ? 128 : 190, 48)}
          ${d.body ? sheet(60, 868, 960, 340, d.body, -.6, `${words(50, d.tag ? 70 : 34, 860, d.tag ? 246 : 280, d.body, 52, 34, { cls: 'txt', v: 'center' })}`) : ''}${label(90, d.body ? 852 : 140, d.tag)}`
        : `${mark(c)}${label(80, 150, d.tag)}${cutUp(50, 220, 980, d.body ? 510 : 980, d.headline, 230)}${d.body ? sheet(60, 756, 960, 446, d.body, .8, words(56, 40, 850, 366, d.body, 62, 36, { cls: 'txt', v: 'center' })) + tape(430, 730, -4) : ''}`),
      number: (d, c) => k.page(d, c, `${mark(c)}${sheet(60, 140, 960, 500, d.number, c.turn % 2 ? 1.6 : -1.6, rack(50, 50, 860, 400, d.number, { cls: 'dsp', max: 520, most: 1 }))}${tape(120, 118, -14)}${tape(780, 610, -10)}${label(90, 650, d.tag)}
          ${cutUp(50, d.tag ? 722 : 668, 980, d.body ? 236 : 480, d.label, 110, 46)}${d.body ? sheet(60, 972, 960, 236, d.body, .5, words(46, 26, 868, 184, d.body, 48, 34, { cls: 'txt', v: 'center' })) : ''}`),
      versus: (d, c) => k.page(d, c, `${mark(c)}${cutUp(50, 122, 980, 210, d.headline, 118, 46)}
          ${[[d.left, d.leftName, 50, 350, -2.2, '#fff', '#111'], [d.right, d.rightName, 520, 560, 1.8, '#111', '#fff']].map(([a, b, x, y, r, bg, fg]) => `<div class="abs" style="${at(x, y, 510, 400)}filter:drop-shadow(10px 12px 0 #0003);transform:rotate(${r}deg)"><div class="abs all" style="${torn(a + b)}background:${bg};color:${fg}">${rack(40, 40, 430, 220, a, { cls: 'dsp', max: 300, most: 1 })}${words(40, 270, 430, 100, b, 58, 30, { cls: 'txt', v: 'center', h: 'center' })}</div></div>`).join('')}
          <div class="abs dsp" style="left:${620}px;top:372px;font-size:150px;transform:rotate(-8deg);line-height:1">vs.</div>${d.body ? sheet(60, 990, 960, 220, d.body, -.5, words(46, 24, 868, 172, d.body, 48, 34, { cls: 'txt', v: 'center' })) : ''}`),
      words: (d, c) => k.page(d, c, `${mark(c)}${d.photo ? media({ ...d, art: '' }, c, 120, 130, 840, 420, 1.2) : ''}${sheet(56, d.photo ? 530 : 150, 968, d.photo ? 480 : 820, d.quote, -.8, `${words(60, 40, 850, d.photo ? 400 : 740, `“${d.quote || ''}”`, d.photo ? 92 : 128, 44, { cls: 'txt', v: 'center' })}`)}${tape(440, d.photo ? 506 : 126, 3)}
          ${label(90, d.photo ? 1020 : 984, d.name)}${words(80, d.photo ? 1092 : 1060, 920, d.photo ? 118 : 146, d.body, 44, 34, { cls: 'txt' })}`),
      finale: (d, c) => k.page(d, c, `<div class="abs all" style="background:#111"></div>${d.photo || d.art ? media(d, c, 120, 70, 840, 560, -1.5) : ''}${cutUp(50, hasPicture(d) ? 640 : 90, 980, (hasPicture(d) ? 370 : 830) + (d.body ? 0 : 180), d.headline, hasPicture(d) ? 200 : 300)}
          ${words(70, hasPicture(d) ? 1030 : 940, 940, hasPicture(d) ? 176 : 260, d.body, 58, 34, { cls: 'txt', style: 'color:#fff;' })}`, { on: '#fff' }),
      panel: (d, c, diagram) => k.page(d, c, `${mark(c)}${cutUp(50, 118, 980, 220, d.headline, 118, 46)}${sheet(46, 356, 988, d.body ? 696 : 850, d.headline, .4, `<div class="abs" style="${at(50, 60, 888, d.body ? 590 : 740)}">${diagram(888, d.body ? 590 : 740)}</div>`)}${label(90, 332, d.tag)}
          ${words(76, 1074, 930, 136, d.body, 44, 34, { cls: 'txt', v: 'center' })}`),
    };
  },
};

export const riso = {
  name: 'Two-ink print', fonts: ['Unbounded'], wear: [['wear', 'screen', .55], ['paper', 'multiply', .8]],
  about: 'Risograph print. Two overlapping inks, big court shapes and slightly loose registration. Best for cities, courts, style and pure love of the game.',
  inks: { 'pink and blue': ['#f6f0e3', '#1b2c80', '#ff6b98', '#1b2c80'], 'orange and teal': ['#f5efe2', '#083f48', '#ff8450', '#083f48'], 'yellow and violet': ['#f7f1e1', '#5a2a94', '#ffc21f', '#5a2a94'] },
  css: `.s{background:var(--paper);color:var(--ink)}.dsp{font-family:Unbounded,Archivo;font-weight:850;line-height:1.02;letter-spacing:-.045em}.txt{font-weight:600;line-height:1.24}
    .off{text-shadow:7px 6px 0 var(--hot)}.sp{position:absolute;mix-blend-mode:multiply}.gr{position:absolute;inset:0;pointer-events:none;mix-blend-mode:screen;opacity:.5}
    .bar-bg{background:#0000;border-bottom:4px solid var(--ink)}.bar{background:var(--ink)}.bar-hot{background:var(--hot)}.dot{background:var(--ink);border-radius:50%}.dot.on{background:var(--hot)}.num,.lab{letter-spacing:-.03em}.look{--hot-text:var(--ink)}.plate{color:var(--ink)}
    .pip{border-radius:50%;background:radial-gradient(var(--ink) 18%,transparent 22%) 0 0/14px 14px}.pip.on{background:var(--hot)}`,
  draw(k) {
    const dots = (x, y, w, h, shape) => `<i class="sp" style="${at(x, y, w, h)}${shape}background:radial-gradient(var(--ink) 30%,transparent 34%) 0 0/16px 16px"></i>`;
    const blob = (x, y, w, h, shape, ink = '--hot') => `<i class="sp" style="${at(x, y, w, h)}${shape}background:var(${ink})"></i>`;
    const mark = c => `<div class="abs" style="${at(64, 52, 952, 52)}display:flex;justify-content:space-between;align-items:center"><b class="dsp" style="font-size:42px">buckets</b><b class="box ser" style="max-width:600px;white-space:nowrap" ${fit(34, 24)}>${esc(c.series)}</b></div>`;
    const tag = (y, t) => t ? words(64, y, 952, 56, t, 42, 26, { v: 'center', style: 'white-space:nowrap;' }) : '';
    const media = (d, c, x, y, w, h) => d.cutout ? figure(d, c, x, y, w, h, 'dots', { ink: 'var(--ink)', paper: 'var(--paper)', style: 'mix-blend-mode:multiply;' }) : d.photo ? `<div class="sp" style="${at(x, y, w, h)}">${photo(d, c, 0, 0, w, h, 'dots', { ink: 'var(--ink)', paper: 'var(--paper)' })}</div>` : prop(d, c, x + w * .08, y + h * .05, w * .84, h * .9, 'dots', { ink: 'var(--ink)', paper: 'var(--paper)', style: 'mix-blend-mode:multiply;' });
    return {
      cover: (d, c) => k.page(d, c, hasPicture(d) ? `${blob(230, 150, 760, 760, 'border-radius:50%;')}${media(d, c, d.cutout ? 40 : 64, 130, d.cutout ? 1000 : 780, 690)}${mark(c)}${tag(836, d.tag)}${words(64, d.tag ? 896 : 850, 952, d.tag ? 312 : 356, d.headline, 150, 60, { cls: 'dsp off', v: 'center' })}`
        : `${blob(-260, 330, 1000, 1000, 'border-radius:50%;')}${dots(420, 110, 900, 900, 'border-radius:50%;')}${mark(c)}${tag(140, d.tag)}<div class="abs" style="${at(0, 420, 1080, 0)}"></div>${words(64, 210, 952, 990, d.headline, 232, 70, { cls: 'dsp', v: 'end', style: 'paint-order:stroke fill;-webkit-text-stroke:22px var(--paper);' })}`),
      story: (d, c) => k.page(d, c, hasPicture(d) ? `${c.page % 2 ? blob(520, 120, 640, 560, 'border-radius:300px 0 0 300px;') : blob(-80, 120, 640, 560, 'border-radius:0 300px 300px 0;')}${media(d, c, c.page % 2 ? 64 : 216, 130, 800, 520)}${mark(c)}${tag(676, d.tag)}${words(64, d.tag ? 736 : 684, 952, d.body ? 226 : 440, d.headline, 108, 48, { cls: 'dsp' })}${words(64, 972, 952, 236, d.body, 54, 34, { cls: 'txt' })}`
        : `${blob(0, 760, 1080, 590, 'border-radius:540px 540px 0 0/420px 420px 0 0;')}${mark(c)}${tag(140, d.tag)}${words(64, 206, 952, d.body ? 540 : 940, d.headline, 168, 58, { cls: 'dsp off', v: 'center' })}${words(150, 850, 780, 350, d.body, 58, 34, { cls: 'txt', v: 'center', h: 'center' })}`),
      number: (d, c) => k.page(d, c, `${c.turn % 2 ? blob(-10, 130, 1100, 560, '') : blob(200, 120, 680, 680, 'border-radius:50%;')}${mark(c)}${rack(44, 200, 992, 460, d.number, { cls: 'dsp', max: 470, most: 1, style: 'mix-blend-mode:multiply;' })}${tag(740, d.tag)}
          ${words(64, d.tag ? 800 : 744, 952, 210, d.label, 92, 44, { cls: 'dsp' })}${words(64, 1016, 952, 194, d.body, 52, 34, { cls: 'txt' })}`),
      versus: (d, c) => k.page(d, c, `${blob(30, 380, 600, 600, 'border-radius:50%;')}<i class="sp" style="${at(450, 380, 600, 600)}border-radius:50%;background:color-mix(in srgb,var(--cool) 28%,var(--paper));mix-blend-mode:multiply"></i>${mark(c)}${words(64, 130, 952, 220, d.headline, 110, 50, { cls: 'dsp', v: 'center', h: 'center' })}
          ${[[d.left, d.leftName, 70], [d.right, d.rightName, 640]].map(([a, b, x]) => `${rack(x, 520, 370, 170, a, { cls: 'dsp', max: 200, most: 1, h: 'center' })}${words(x, 706, 370, 130, b, 52, 30, { v: 'start', h: 'center' })}`).join('')}${words(64, 1010, 952, 200, d.body, 52, 34, { cls: 'txt', v: 'center', h: 'center' })}`),
      words: (d, c) => k.page(d, c, `${d.photo ? `${blob(200, 120, 680, 460, 'border-radius:340px 340px 0 0;')}${media({ ...d, art: '' }, c, 140, 130, 800, 450)}` : blob(560, 130, 640, 640, 'border-radius:50%;')}${mark(c)}
          ${words(64, d.photo ? 600 : 180, 952, d.photo ? 400 : 780, `“${d.quote || ''}”`, d.photo ? 84 : 118, 42, { cls: 'dsp', v: 'center', style: 'line-height:1.14;font-weight:700;' })}${words(64, d.photo ? 1014 : 984, 952, 60, d.name, 46, 28, { v: 'center' })}${words(64, d.photo ? 1078 : 1050, 952, d.photo ? 130 : 160, d.body, 46, 34, { cls: 'txt' })}`),
      finale: (d, c) => k.page(d, c, `<div class="abs all" style="background:var(--hot)"></div>${dots(-120, -160, 900, 900, 'border-radius:50%;')}${media(d, c, 100, 80, 880, 560)}${words(64, hasPicture(d) ? 650 : 120, 952, (hasPicture(d) ? 340 : 760) + (d.body ? 0 : 200), d.headline, hasPicture(d) ? 150 : 210, 60, { cls: 'dsp', v: 'center', style: hasPicture(d) ? '' : 'paint-order:stroke fill;-webkit-text-stroke:22px var(--hot);' })}
          ${words(64, hasPicture(d) ? 1010 : 910, 952, hasPicture(d) ? 200 : 290, d.body, 58, 34, { cls: 'txt' })}`),
      panel: (d, c, diagram) => k.page(d, c, `${blob(560, 122, 560, 244, 'border-radius:122px 0 0 122px;')}${mark(c)}${tag(118, d.tag)}${words(64, d.tag ? 176 : 126, 952, d.tag ? 180 : 230, d.headline, 100, 46, { cls: 'dsp', v: 'center' })}<div class="abs" style="${at(64, 392, 952, d.body ? 650 : 810)}">${diagram(952, d.body ? 650 : 810)}</div>${words(64, 1064, 952, 146, d.body, 46, 34, { cls: 'txt' })}`),
    };
  },
};
