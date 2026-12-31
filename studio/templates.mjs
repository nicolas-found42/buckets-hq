// Slide templates. Pure functions, so the dashboard preview and the exporter draw exactly the same slide.
import { printLayouts, printTypes } from './print.mjs';
import { art, esc, fit } from './draw.mjs';
import { KINDS, clipTone, drawKind, isKind, lookCss, lookFonts, lookOf } from './looks.mjs';
export { printSlides } from './print.mjs';
export { ART_NAMES, esc } from './draw.mjs';
export const W = 1080, H = 1350;
export const PILLARS = {
  meme: { label: 'Meme', formats: ['While You Were Out', 'Wrong Number'], tone: 'yellow' },
  news: { label: 'News', formats: ['The 411'], tone: 'white' },
  spotlight: { label: 'Player spotlight', formats: ['Yellow Pages', 'Unlisted'], tone: 'red' },
  history: { label: 'This day in NBA history', formats: ['White Pages'], tone: 'news' },
  retired: { label: 'Retired player', formats: ['Collect Call'], tone: 'blue' },
  city: { label: 'Cities and courts', formats: ['Area Codes'], tone: 'green' },
  style: { label: 'Sneakers and style', formats: ['Shoe Phone', 'Dress Code'], tone: 'orange' },
  music: { label: 'Music', formats: ['Hold Music'], tone: 'violet' },
  story: { label: 'Stories and people', formats: ['Long Distance', 'The Operator', 'Lost and Found'], tone: 'maroon' },
  talk: { label: 'Stats and debates', formats: ['Busy Signal', 'Party Line'], tone: 'ink' },
};
const br = s => esc(s).replace(/\n/g, '<br>');

const base = fonts => `
@font-face{font-family:Archivo;src:url("${fonts}/Archivo.ttf");font-weight:100 900;font-stretch:62% 125%}
@font-face{font-family:Doto;src:url("${fonts}/Doto.ttf");font-weight:100 900}
@font-face{font-family:Pen;src:url("${fonts}/CoveredByYourGrace.ttf")}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:transparent}
.s{position:relative;width:${W}px;height:${H}px;overflow:hidden;font:500 40px/1.3 Archivo,sans-serif;color:var(--fg);background:var(--bg);-webkit-font-smoothing:antialiased}
.abs{position:absolute}
.big{font-weight:900;font-stretch:66%;line-height:.88;letter-spacing:-.012em;word-spacing:.07em;text-transform:uppercase;text-wrap:balance}
.mid{font-weight:800;font-stretch:80%;line-height:1.02;letter-spacing:-.01em;text-wrap:balance}
.txt{font-weight:500;line-height:1.3;text-wrap:pretty}
.box{overflow:hidden}
/* words that touch a photo: a thick edge in the slide's own colour, so they read on any picture */
.edge{-webkit-text-stroke:46px var(--bg);paint-order:stroke fill;stroke-linejoin:round;overflow:clip;overflow-clip-margin:26px}
.foot{position:absolute;left:64px;right:64px;bottom:44px;display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:28px;line-height:1}
.foot svg{width:74px;height:28px}
.foot .ser{font-weight:600;opacity:.72;margin-left:auto;margin-right:34px}.foot .ser:last-child{margin-right:0}
.tab{position:absolute;font-weight:800;font-stretch:88%;font-size:38px;line-height:1;padding:17px 24px 15px;background:var(--fg);color:var(--bg);white-space:nowrap}
.pen{font-family:Pen;font-weight:400;color:#1c2b86;line-height:1}
.pad{position:absolute;background:#ffe768;background-image:linear-gradient(90deg,transparent 92px,#e0604a 92px 96px,transparent 96px),repeating-linear-gradient(#0000 0 85px,#7fa6c4 85px 88px);background-position:0 0,0 var(--l,150px);box-shadow:0 16px 40px #0004}
.pad:before{content:"";position:absolute;left:0;right:0;top:0;height:62px;background:#a83c22}
.art{position:absolute;fill:none;stroke:currentColor;stroke-width:13;stroke-linecap:round;stroke-linejoin:round}.art .f{fill:#ffd21f}.art .w{fill:#fff}.art .b{fill:var(--bg)}
.credit{font-size:21px;font-weight:500;opacity:.8;line-height:1.25}
.yellow{--bg:#ffd21f;--fg:#15130c;--ac:#15130c}.ink{--bg:#121214;--fg:#f4f4f0}.white{--bg:#fff;--fg:#15130c;--ac:#d62a1a}
.red{--bg:#d62a1a;--fg:#fff;--mark:#ffd21f}.news{--bg:#e3e4df;--fg:#17181a;--ac:#c4230f}.blue{--bg:#1a3c9c;--fg:#fff;--mark:#ffd21f}
.green{--bg:#0f5a45;--fg:#fff;--mark:#ffd21f}.orange{--bg:#ff7a1a;--fg:#15130c;--ac:#15130c;--mark:#15130c}.violet{--bg:#4527a8;--fg:#fff;--ac:#ffb9cd;--mark:#ffd21f}.maroon{--bg:#7c1230;--fg:#fff;--ac:#f8b9c6;--mark:#ffd21f}
.p2 p+p{margin-top:.62em}
/* message slip */
.slip{position:absolute;background:#f8b9c6;color:#7c1230;box-shadow:0 14px 34px #0003;padding:46px 50px;display:flex;flex-direction:column}
.slip.off{padding-bottom:196px} /* the cover's slip runs off the bottom, so its message has to stop earlier */
.slip .hd{font-weight:900;font-stretch:72%;font-size:78px;line-height:.9;text-align:center;letter-spacing:-.01em;text-transform:uppercase;padding-bottom:26px;border-bottom:6px solid}
.row{display:flex;align-items:flex-end;gap:16px;border-bottom:3px solid;padding:18px 0 8px;font-weight:700;font-size:28px}
.row b{flex:1;min-width:0;height:66px;font:400 68px/66px Pen;color:#1c2b86;white-space:nowrap}
.checks{display:grid;grid-template-columns:1fr 1fr;border-bottom:3px solid}
.checks span{display:flex;justify-content:space-between;align-items:center;font-weight:700;font-size:25px;padding:13px 14px;border-top:2px solid #7c123055}
.checks span:nth-child(odd){border-right:3px solid}
.checks i{position:relative;width:30px;height:30px;border:3px solid}
.checks i.on:after{content:"";position:absolute;left:3px;top:-16px;width:15px;height:34px;border:solid #1c2b86;border-width:0 6px 6px 0;transform:rotate(38deg)}
.msg{flex:1;min-height:0;font:400 104px/1 Pen;color:#1c2b86;padding-top:22px;text-wrap:balance}
/* payphone display */
.lcd{position:absolute;background:#c4d65a;color:#1d2607;border-radius:14px;box-shadow:inset 0 0 0 6px #0c0d0a,inset 0 10px 40px #55641a88;padding:44px 52px;font-family:Doto;font-weight:900}
.keys{position:absolute;display:grid;grid-template-columns:repeat(3,1fr);gap:22px}
.keys span{height:112px;border-radius:14px;background:#d9dadc;color:#17181a;display:grid;place-items:center;font-weight:800;font-size:58px;box-shadow:inset 0 -9px 0 #9b9da3}
.dir{position:absolute;inset:0;columns:4;column-gap:26px;padding:34px 40px;font-size:16.5px;line-height:1.36;font-weight:500;opacity:.26;column-rule:2px solid #17181a;overflow:hidden}
.dir p{display:flex;gap:6px;white-space:nowrap;overflow:hidden}.dir p:before{content:""}.dir u{flex:1;text-decoration:none;border-bottom:2px dotted;margin-bottom:5px}
.tag{display:inline-block;font-weight:800;font-size:32px;line-height:1;padding:13px 20px 12px;background:#d62a1a;color:#fff}
table{width:100%;border-collapse:collapse}td{padding:17px 0;border-top:3px solid #15130c;font-size:1em;font-weight:600;line-height:1.14;vertical-align:baseline}
td:first-child{font-weight:900;font-stretch:78%;padding-right:26px;width:42%}
.ph{position:absolute;background-size:cover}`;

const ARROW = '<svg viewBox="0 0 74 28" fill="none" stroke="currentColor" stroke-width="5"><path d="M0 14h68M56 3l12 11-12 11"/></svg>';
const foot = c => `<div class="foot"><span>@${esc(c.handle)}</span>${c.series ? `<span class="ser">${esc(c.series)}${c.numbered ? '  ·  ' + position(c) : ''}</span>` : ''}${c.last ? '' : ARROW}</div>`;
export const seriesOf = post => post.no ? `${post.format} No. ${post.no}` : post.format;
const CHECKS = ['Telephoned', 'Please call', 'Came to see you', 'Will call again', 'Returned your call', 'Urgent'];
const slip = (d, style, small) => `<div class="slip${small ? ' off' : ''}" style="${style}">
<div class="hd">While you were out</div>
<div class="row">To<b ${fit(68, 34)}>${esc(d.to)}</b></div><div class="row">From<b ${fit(68, 34)}>${esc(d.from)}</b></div>
<div class="checks">${CHECKS.map(c => `<span>${c}<i class="${(d.checks || []).includes(c) ? 'on' : ''}"></i></span>`).join('')}</div>
<div class="row" style="border:0;padding:20px 0 0">Message</div>
<div class="msg box" ${fit(small ? 124 : 170, 44)}>${br(d.message)}</div></div>`;
const NAMES = 'Adams Alvan|Archibald Tiny|Baylor E|Bol Manute|Bogues M|Cartwright B|Dawkins D|Drexler C|English A|Ewing P|Floyd Sleepy|Frazier W|Gervin G|Gilmore A|Hardaway A|Hawkins C|Hayes E|Issel D|Johnson L|Kemp S|King B|Lanier B|Lavelli T|Lucas M|Malone M|Maravich P|McGinnis G|Mikan G|Monroe E|Mutombo D|Nance L|Oakley C|Parish R|Person C|Price M|Reed W|Rice G|Sabonis A|Schayes D|Schrempf D|Sikma J|Smits R|Theus R|Thompson D|Unseld W|Walton B|Webb Spud|Wilkes J|Worthy J|Yardley G'.split('|');
const directory = () => `<div class="dir">${Array.from({ length: 216 }, (_, i) => `<p>${NAMES[(i * 7) % NAMES.length]}<u></u>555-01${String((i * 37) % 100).padStart(2, '0')}</p>`).join('')}</div>`;
export const focusOf = slide => slide.focus || (Object.hasOwn(printTypes, slide.type) ? '50% 4%' : '50% 20%');
const photo = (d, c, style) => d.photo ? `<div class="ph" style="${style};background-image:url('${esc(c.asset(d.photo))}');background-position:${esc(focusOf(d))}"></div>` : '';

const src = d => [d.source && `Source: ${esc(d.source)}`, d.credit && `Photo: ${esc(d.credit)}`].filter(Boolean).join(' &nbsp; ');
const tab = (c, style) => c.series ? `<div class="tab" style="${style}">${esc(c.series)}</div>` : '';

// New layouts only. Keep published layouts identical to their saved exports.
const number = n => String(n).padStart(2, '0');
const position = c => number(c.page) + ' / ' + number(c.total);
export function slidePosition(slides, index) {
  const shown = slides.map(s => !TEMPLATES[s.type]?.video || !!s.file);
  const page = shown.slice(0, index + 1).filter(Boolean).length, total = shown.filter(Boolean).length;
  const turn = slides.slice(0, index).filter(s => s.type === slides[index].type).length;
  return { last: page === total, page, total, turn, numbered: slides.some(s => isKind(s.type) || TEMPLATES[s.type]?.print || ['posterCover', 'ticket', 'dispatch', 'matchup'].includes(s.type)) };
}
const ball = `<svg aria-hidden="true" width="62" height="62" viewBox="0 0 64 64" fill="none" stroke="#15130c" stroke-width="4">
  <circle cx="32" cy="32" r="29" fill="#ffd21f"/><g transform="rotate(-32 32 32)"><path d="M3 32h58M32 3v58M13 10q22 22 0 44M51 10q-22 22 0 44"/></g></svg>`;
const masthead = c => `<div class="abs" style="inset:0 0 auto;height:114px;background:#15130c;color:#fff;display:flex;align-items:center;padding:0 64px;gap:16px">
  ${ball}<b class="big" style="font-size:54px">Buckets</b><div style="height:4px;background:#ffd21f;flex:1;margin:0 16px"></div>
  <div class="mid box" style="max-width:570px;height:48px;line-height:48px;white-space:nowrap" ${fit(36,26)}>${esc(c.series)}</div></div>`;
const section = c => `<div class="abs" style="left:64px;right:64px;top:52px;display:flex;align-items:center;gap:24px">
  ${ball}<div style="flex:1;height:4px;background:currentColor"></div>
  <div class="mid box" style="max-width:670px;height:48px;line-height:48px;white-space:nowrap" ${fit(38,26)}>${esc(c.series)}</div></div>`;
const navigation = c => `<div class="abs" style="left:64px;right:64px;bottom:42px;border-top:4px solid;display:flex;align-items:center;padding-top:16px;gap:22px;font-weight:750;font-size:38px;line-height:1">
  <span style="flex:1">@${esc(c.handle)}</span>
  ${c.page ? `<b style="font-variant-numeric:tabular-nums">${position(c)}</b>` : ''}
  ${c.last ? '' : '<span style="width:52px">' + ARROW + '</span>'}</div>`;
const folio = (d, c) => `<div class="abs box" style="left:64px;right:64px;bottom:108px;height:72px;font-weight:600;font-stretch:92%;line-height:1.08;display:flex;align-items:center" ${fit(36,30)}><span>${src(d)}</span></div>
  ${navigation(c)}`;
const posterCover = (d, c) => `<div class="s ${c.tone}">${masthead(c)}
  ${photo(d, c, 'top:114px;left:0;width:1080px;height:704px')}
  ${d.tag ? `<div class="abs mid box" style="left:64px;right:64px;top:${d.photo ? 840 : 248}px;height:46px;line-height:46px;white-space:nowrap" ${fit(39,30)}>${esc(d.tag)}</div>` : ''}
  <div class="abs big box" style="left:64px;right:64px;bottom:192px;height:${d.photo ? d.tag ? 258 : 322 : 830}px;font-stretch:76%;line-height:.93;display:flex;align-items:center" ${fit(d.photo ? 150 : 238,72)}><span>${br(d.headline)}</span></div>
  ${folio(d, c)}</div>`;
const ticket = (d, c) => `<div class="s ${c.tone}">${section(c)}
  <div class="abs" style="left:64px;right:64px;top:162px;height:978px;background:#fff9e9;color:#15130c;box-shadow:0 10px 24px #0003;outline:4px solid #15130c">
    <div style="background:#ffd21f;height:100px;border-bottom:4px solid;display:flex;align-items:center;justify-content:space-between;padding:0 44px">
      <div class="mid box" style="width:660px;height:56px;line-height:56px;white-space:nowrap" ${fit(44,26)}>${esc(d.tag || c.series)}</div>
      <svg aria-hidden="true" width="155" height="44" viewBox="0 0 155 44" fill="#15130c">${[0,55,110].map(x => `<path transform="translate(${x})" d="M22 0l6 15 16 1-12 10 4 16-14-9-14 9 4-16L0 16l16-1z"/>`).join('')}</svg>
    </div>
    <div class="abs big box" style="left:36px;right:36px;top:120px;height:368px;display:flex;align-items:center;justify-content:center;white-space:nowrap;letter-spacing:.008em" ${fit(398,90)}>${esc(d.number)}</div>
    <div class="abs mid box" style="left:44px;right:44px;top:495px;height:142px;text-align:center" ${fit(68,38)}>${br(d.label)}</div>
    <div class="abs" style="left:0;right:0;top:682px;border-top:5px dashed #15130c"></div>
    ${['left','right'].map(side => `<div class="abs" style="${side}:-21px;top:662px;border:4px solid;border-radius:50%;background:var(--bg);width:46px;height:46px"></div>`).join('')}
    <div class="abs txt box" style="left:44px;right:44px;top:728px;height:204px;line-height:1.15;display:flex;align-items:center" ${fit(54,36)}><span>${br(d.body)}</span></div>
  </div>${folio(d, c)}</div>`;
// With only a headline, give the photo or drawing the whole middle of the page.
const dispatch = (d, c) => (d.photo || d.art) && !d.body && !d.tag ? `<div class="s ${c.tone}">${section(c)}
  ${d.photo ? photo(d, c, 'left:0;right:0;top:148px;height:800px') : art(d.art, 'left:64px;top:164px;width:952px;height:760px')}
  <div class="abs big box" style="left:64px;right:64px;top:972px;height:186px;display:flex;align-items:center;font-stretch:76%;line-height:.96" ${fit(116,62)}><span>${br(d.headline)}</span></div>
  ${folio(d, c)}</div>` : `<div class="s ${c.tone}">${section(c)}
  ${photo(d, c, 'left:64px;right:64px;top:166px;height:515px;box-shadow:14px 14px #15130c')}
  ${d.photo ? '' : art(d.art, 'left:252px;top:156px;width:576px;height:462px')}
  <div class="abs" style="left:64px;right:64px;${d.photo ? "top:720px" : d.art ? "top:632px" : "top:49%;transform:translateY(-50%)"}">
    <div class="box" style="width:max-content;max-width:952px;height:62px;line-height:62px;background:#15130c;color:#ffd21f;padding:0 18px;font-weight:750;white-space:nowrap" ${fit(38,28)}>${esc(d.tag || c.series)}</div>
    <div class="big box" style="margin-top:22px;font-stretch:76%;line-height:1.08;max-height:${d.photo ? 166 : d.art ? 232 : 530}px" ${fit(d.photo ? 98 : d.art ? 128 : 196,58)}>${br(d.headline)}</div>
    <div class="txt box" style="margin-top:18px;max-height:${d.photo ? 148 : d.art ? 170 : 285}px;line-height:1.15" ${fit(d.photo ? 48 : 60,36)}>${br(d.body)}</div>
  </div>${folio(d, c)}</div>`;

const matchup = (d, c) => `<div class="s ${c.last && c.page > 1 ? c.tone === 'ink' ? 'blue' : 'ink' : c.tone}">${section(c)}
  <div class="abs big box" style="left:64px;right:64px;top:168px;height:190px;display:flex;align-items:center" ${fit(138,64)}>${br(d.headline)}</div>
  ${[d.left, d.right].map((label, i) => `<div class="abs" style="left:${i ? 556 : 64}px;top:396px;width:460px;height:530px;background:${i ? '#fff9e9' : '#ffd21f'};color:#15130c;box-shadow:10px 10px 0 #15130c;outline:4px solid">
    <div class="big box" style="height:308px;margin:0 30px;display:flex;align-items:center;justify-content:center;white-space:nowrap" ${fit(245,62)}>${esc(label)}</div>
    <div class="mid box" style="height:212px;border-top:5px dashed;padding:0 18px;text-align:center;display:flex;align-items:center;justify-content:center" ${fit(78,40)}>${esc(i ? d.rightName : d.leftName)}</div>
  </div>`).join('')}
  <div class="abs mid box" style="left:64px;right:64px;top:966px;height:186px;display:flex;align-items:center" ${fit(69,42)}>${br(d.body)}</div>
  ${folio(d, c)}</div>`;

export const TEMPLATES = {
  matchup: { name: 'Head to head', fields: ['headline', 'left', 'leftName', 'right', 'rightName', 'body', 'source'], html: matchup },
  posterCover: { name: 'Front page (cover)', fields: ['tag', 'headline', 'photo', 'focus', 'credit'], html: posterCover },
  ticket: { name: 'Ticket stub', fields: ['tag', 'number', 'label', 'body', 'source'], html: ticket },
  dispatch: { name: 'Photo or drawing with story', fields: ['tag', 'headline', 'body', 'photo', 'focus', 'credit', 'art', 'source'], html: dispatch },
  padCover: { name: 'Legal pad (cover)', fields: ['headline', 'note', 'photo', 'focus', 'credit'], html: (d, c) => `<div class="s ${c.tone}">
    ${photo(d, c, 'left:0;top:0;width:1080px;height:760px')}
    <div class="pad" style="left:70px;top:560px;width:940px;height:900px;transform:rotate(-2.4deg);--l:128px"></div>
    <div class="abs" style="left:70px;top:560px;width:940px;height:690px;transform:rotate(-2.4deg)">
      <div class="abs pen box" style="left:124px;right:36px;top:84px;height:450px;line-height:.86;text-wrap:balance" ${fit(290, 110)}>${br(d.headline)}</div>
      <div class="abs pen box" style="left:124px;right:36px;top:540px;height:124px;color:#a83c22;line-height:.92" ${fit(88, 46)}>${br(d.note)}</div></div>
    ${tab(c, 'right:48px;top:48px;background:#ffd21f;color:#15130c')}
    <div class="abs" style="left:0;right:0;bottom:0;height:104px;background:var(--bg)"></div>${d.credit ? `<div class="abs credit" style="right:158px;bottom:44px;font-size:18px">Photo: ${esc(d.credit)}</div>` : ''}${foot({ ...c, series: '' })}</div>` },
  pad: { name: 'Legal pad', fields: ['headline', 'lines', 'answer', 'body', 'source'], html: (d, c) => `<div class="s ${c.tone}">
    <div class="abs big box" style="left:64px;right:64px;top:64px;height:206px" ${fit(150, 64)}>${br(d.headline)}</div>
    <div class="pad" style="left:64px;top:310px;width:952px;height:650px;transform:rotate(.8deg);--l:118px"></div>
    <div class="abs pen" style="left:190px;top:390px;width:790px;height:540px;transform:rotate(.8deg);display:flex;flex-direction:column">
      ${(d.lines || []).map(l => `<div class="box" style="height:88px;white-space:nowrap" ${fit(82, 44)}>${esc(l)}</div>`).join('')}
      <div class="box" style="flex:1;min-height:0;color:#a83c22;line-height:.9;padding-top:24px;display:flex;align-items:center" ${fit(330, 70)}>${br(d.answer)}</div></div>
    <div class="abs mid box" style="left:64px;right:64px;top:1002px;height:${c.numbered ? 150 : 186}px;font-weight:700" ${fit(56, 32)}>${br(d.body)}</div>
    ${c.numbered ? folio(d, c) : `<div class="abs credit" style="left:64px;right:64px;bottom:92px;font-size:18px">${src(d)}</div>${foot(c)}`}</div>` },
  strikeCover: { name: 'Struck-out headline (cover)', fields: ['big', 'answer', 'headline', 'photo', 'focus', 'credit'], html: (d, c) => `<div class="s ${c.tone}">
    ${photo(d, c, 'left:0;top:0;width:1080px;height:620px')}${tab(c, 'left:64px;top:586px;background:#d62a1a;color:#fff')}
    <div class="abs big box" style="left:56px;right:56px;top:690px;height:236px;white-space:nowrap" ${fit(290, 90)}><span style="position:relative;display:inline-block">${esc(d.big)}<svg viewBox="0 0 100 20" preserveAspectRatio="none" style="position:absolute;left:-2%;top:36%;width:104%;height:26%;overflow:visible"><path d="M0 14C28 5 52 13 100 3" style="stroke:var(--mark,#d62a1a)" stroke-width="5" fill="none" stroke-linecap="round"/></svg></span></div>
    <div class="abs pen box" style="left:64px;right:64px;top:900px;height:190px;color:var(--mark,#d62a1a);transform:rotate(-2deg)" ${fit(250, 80)}>${esc(d.answer)}</div>
    <div class="abs mid box" style="left:64px;right:64px;top:1102px;height:120px" ${fit(54, 34)}>${br(d.headline)}</div>
    ${d.credit ? `<div class="abs credit" style="right:158px;bottom:44px;font-size:18px">Photo: ${esc(d.credit)}</div>` : ''}${foot({ ...c, series: '' })}</div>` },
  listingCover: { name: 'Phone book listing (cover)', fields: ['date', 'name', 'line', 'headline', 'photo', 'focus', 'credit'], html: (d, c) => `<div class="s news">${directory()}
    ${photo(d, c, 'left:490px;top:0;width:590px;height:716px')}${tab(c, 'left:0;top:64px')}
    <div class="abs mid box" style="left:0;top:150px;width:440px;height:112px;padding:14px 20px 14px 24px;background:#ffd21f;color:#15130c" ${fit(46, 30)}>${br(d.date)}</div>
    <div class="abs" style="left:0;right:0;top:716px;height:190px;background:#e3e4df"></div>
    <div class="abs" style="left:64px;right:64px;top:764px;display:flex;gap:18px;align-items:baseline;font-weight:800;font-stretch:80%;font-size:62px;line-height:1.1;white-space:nowrap"><span>${esc(d.name)}</span><span style="flex:1;border-bottom:6px dotted"></span><span>${esc(d.line)}</span></div>
    <svg class="abs" style="left:26px;top:730px;width:1028px;height:150px;overflow:visible" viewBox="0 0 1028 150" fill="none" stroke="#d62a1a" stroke-width="10" stroke-linecap="round"><path d="M80 34C330-10 780-6 960 34c90 24 70 84-60 100C640 160 230 158 70 122-40 94-10 40 150 22"/></svg>
    <div class="abs" style="left:0;right:0;top:906px;bottom:0;background:#17181a"></div>
    <div class="abs big box" style="left:64px;right:64px;top:944px;height:294px;color:#ffd21f" ${fit(170, 70)}>${br(d.headline)}</div>
    ${d.credit ? `<div class="abs credit" style="right:158px;bottom:44px;font-size:18px;color:#fff">Photo: ${esc(d.credit)}</div>` : ''}<div style="color:#fff">${foot({ ...c, series: '' })}</div></div>` },
  scene: { name: 'Drawing and text', fields: ['art', 'headline', 'body', 'source'], html: (d, c) => `<div class="s ${c.tone}">
    ${art(d.art, 'left:190px;top:80px;width:700px;height:560px')}
    <div class="abs big box" style="left:64px;right:64px;top:690px;height:300px" ${fit(160, 64)}>${br(d.headline)}</div>
    <div class="abs mid box" style="left:64px;right:64px;top:1010px;height:${c.numbered ? 148 : 176}px;font-weight:600" data-follow="34" ${fit(60, 32)}>${br(d.body)}</div>
    ${c.numbered ? folio(d, c) : `<div class="abs credit" style="left:64px;right:64px;bottom:92px;font-size:18px">${src(d)}</div>${foot(c)}`}</div>` },
  quote: { name: 'Big quote', fields: ['quote', 'name', 'body', 'source', 'photo', 'focus', 'credit'], html: (d, c) => { const y = d.photo ? 560 : 0; if (c.numbered && !y) return `<div class="s ${c.tone}">${section(c)}
    <div class="abs" style="left:64px;right:64px;top:162px;height:970px;display:flex;flex-direction:column;justify-content:center;gap:30px">
      <div class="mid box" style="max-height:636px;line-height:1.08;color:var(--ac,#ffd21f)" ${fit(162,54)}>${br(d.quote)}</div>
      <div class="mid box" style="max-height:106px;line-height:1.12" ${fit(50,36)}>${esc(d.name)}</div>
      ${d.body ? `<div class="txt box" style="max-height:168px;line-height:1.18" ${fit(50,36)}>${br(d.body)}</div>` : ''}
    </div>${folio(d,c)}</div>`;
    return `<div class="s ${c.tone}">
    ${photo(d, c, 'left:0;top:0;width:1080px;height:560px')}
    <div class="abs mid box" style="left:64px;right:64px;top:${y ? 612 : 84}px;height:${y ? 380 : 760}px;color:var(--ac,#ffd21f)" ${fit(y ? 112 : 216, 48)}>${br(d.quote)}</div>
    <div class="abs mid${c.numbered ? ' box' : ''}" style="left:64px;right:64px;top:${y ? 1010 : 880}px;font-size:46px${c.numbered ? ';height:52px;white-space:nowrap' : ''}" data-follow="34"${c.numbered ? ' ' + fit(46,30) : ''}>${esc(d.name)}</div>
    <div class="abs txt box" style="left:64px;right:64px;top:${y ? 1076 : 960}px;height:${y ? c.numbered ? 82 : 116 : 220}px" data-follow="20" ${fit(54, 30)}>${br(d.body)}</div>
    ${c.numbered ? folio(d, c) : `<div class="abs credit" style="left:64px;right:64px;bottom:92px;font-size:18px">${src(d)}</div>${foot(c)}`}</div>`; } },
  lineup: { name: 'Two lineups', fields: ['left', 'right', 'rows', 'body', 'source'], html: (d, c) => `<div class="s ${c.tone}">
    ${[['left', 'left:44px;transform:rotate(-1.2deg)', 0], ['right', 'left:548px;transform:rotate(1.1deg)', 1]].map(([k, st, i]) => `<div class="abs" style="${st};top:70px;width:488px;height:880px;background:#f6f3e8;color:#15130c;box-shadow:0 14px 34px #0004;padding:34px 34px">
      <div class="big box" style="height:150px;border-bottom:7px solid" ${fit(92, 44)}>${br(d[k])}</div>${(d.rows || []).map(r => `<div class="pen box" style="height:132px;border-bottom:3px solid #15130c55;padding-top:34px;white-space:nowrap" ${fit(94, 44)}>${esc(r[i])}</div>`).join('')}</div>`).join('')}
    <div class="abs mid box" style="left:64px;right:64px;top:994px;height:${c.numbered ? 158 : 190}px;font-weight:700" ${fit(58, 32)}>${br(d.body)}</div>
    ${c.numbered ? folio(d, c) : `<div class="abs credit" style="left:64px;right:64px;bottom:92px;font-size:18px">${src(d)}</div>${foot(c)}`}</div>` },
  dark: { name: 'Lights out', fields: ['headline', 'body', 'source'], html: (d, c) => `<div class="s" style="--bg:#050506;--fg:#e9e9e4">
    ${c.numbered ? `${section(c)}
    <div class="abs" style="left:64px;right:64px;top:196px;bottom:228px;display:flex;flex-direction:column;justify-content:center;gap:54px">
      <div class="box" style="height:380px;line-height:380px;font-family:Doto;font-weight:900;color:#ff6046;white-space:nowrap;text-align:center" ${fit(336,80)}>${esc(d.headline)}</div>
      <div class="mid box" style="max-height:380px;text-align:center;text-wrap:balance" ${fit(78,44)}>${br(d.body)}</div>
    </div>${folio(d, c)}` : `<div class="abs lcd" style="left:64px;top:470px;background:none;box-shadow:none;padding:0;color:#ff4a2e;font-size:236px;line-height:.9;letter-spacing:-.05em;white-space:nowrap">${esc(d.headline)}</div>
    <div class="abs mid box" style="left:64px;right:64px;top:716px;height:240px" ${fit(74, 40)}>${br(d.body)}</div>
    <div class="abs credit" style="left:64px;right:64px;bottom:92px;font-size:18px">${src(d)}</div>${foot(c)}`}</div>` },
  slipCover: { name: 'Slip stack (cover)', fields: ['headline', 'to', 'from', 'message'], html: (d, c) => `<div class="s yellow">
    <div class="abs big box" style="left:64px;right:64px;top:${c.series ? 150 : 64}px;height:${c.series ? 310 : 372}px" ${fit(196, 70)}>${br(d.headline)}</div>${tab(c, 'left:64px;top:56px')}
    ${slip({ to: '', from: '', message: '' }, 'left:150px;top:560px;width:800px;height:1000px;transform:rotate(-7deg);background:#f3a9b9')}
    ${slip({ to: '', from: '', message: '' }, 'left:130px;top:530px;width:800px;height:1000px;transform:rotate(4deg);background:#f6b1c0')}
    ${slip(d, 'left:140px;top:490px;width:800px;height:1010px;transform:rotate(-2deg)', true)}</div>` },
  slip: { name: 'While You Were Out slip', fields: ['to', 'from', 'message', 'checks', 'note'], html: (d, c) => `<div class="s yellow">
    ${slip(d, c.numbered ? 'left:70px;top:58px;width:940px;height:1010px' : 'left:70px;top:58px;width:940px;height:1086px;transform:rotate(-.8deg)')}
    <div class="abs txt box" style="left:64px;right:64px;top:${c.numbered ? 1094 : 1172}px;height:${c.numbered ? 134 : 84}px;font-weight:600" ${c.numbered ? fit(46,34) : fit(33, 24)}>${br(d.note)}</div>${c.numbered ? navigation(c) : foot(c)}</div>` },
  lcdCover: { name: 'Payphone (cover)', fields: ['headline', 'display'], html: (d, c) => `<div class="s ink">${c.numbered ? masthead(c) : ''}
    <div class="lcd box" style="left:64px;right:64px;top:${c.numbered ? 146 : 64}px;height:${c.numbered ? 200 : 236}px;line-height:1.05;white-space:pre-line" ${fit(74, 40)}>${br(d.display)}</div>
    <div class="abs big box" style="left:64px;right:64px;top:${c.numbered ? 374 : 346}px;height:${c.numbered ? 306 : 356}px;color:#ffd21f" ${fit(220, 80)}>${br(d.headline)}</div>
    <div class="keys" style="left:64px;right:64px;top:${c.numbered ? 694 : 744}px">${[1, 2, 3, 4, 5, 6, 7, 8, 9, '*', 0, '#'].map(k => `<span>${k}</span>`).join('')}</div>${c.numbered ? navigation(c) : foot(c)}</div>` },
  lcd: { name: 'Wrong Number', fields: ['display', 'number', 'player', 'context', 'punch'], html: (d, c) => `<div class="s ink">
    <div class="lcd" style="left:64px;right:64px;top:64px;height:560px"><div style="font-size:46px;line-height:1.1">${br(d.display || 'THE NUMBER YOU HAVE DIALED')}</div>
      <div class="box" style="height:410px;line-height:.74;padding-top:10px;letter-spacing:-.03em;white-space:nowrap" ${fit(540, 120)}>${esc(d.number)}</div></div>
    <div class="abs big box" style="left:64px;right:64px;top:672px;height:112px" ${fit(108, 50)}>${br(d.player)}</div>
    <div class="abs txt box" style="left:64px;right:64px;top:800px;height:104px;color:#b9bab8" ${fit(38, 26)}>${br(d.context)}</div>
    <div class="abs mid box" style="left:64px;right:64px;top:940px;height:${c.numbered ? 282 : 300}px;color:#ffd21f" ${fit(84, 44)}>${br(d.punch)}</div>${c.numbered ? navigation(c) : foot(c)}</div>` },
  newsCover: { name: 'The 411 (cover)', fields: ['headline', 'date', 'lines'], html: (d, c) => `<div class="s white">
    <div class="abs" style="left:0;right:0;top:0;height:474px;background:#d62a1a;color:#fff"><div class="abs big" style="left:52px;top:62px;font-size:490px;line-height:.78;letter-spacing:-.045em">411</div>
    <div class="abs mid" style="right:64px;top:64px;font-size:42px;text-align:right;line-height:1.08">${br(d.date)}</div></div>
    <div class="abs big box" style="left:64px;right:64px;top:520px;height:404px" ${fit(170, 66)}>${br(d.headline)}</div>
    <div class="abs" style="left:64px;right:64px;top:950px">${(d.lines || []).slice(0, 4).map(l => `<div class="box" style="border-top:3px solid;height:72px;line-height:70px;font-weight:700;white-space:nowrap" ${fit(37, 24)}>${esc(l)}</div>`).join('')}</div>${foot(c)}</div>` },
  news: { name: 'News story', fields: ['tag', 'headline', 'body', 'source', 'photo', 'focus', 'credit'], html: (d, c) => { const y = d.photo ? 560 : 0; return `<div class="s white">
    ${photo(d, c, 'left:0;top:0;width:1080px;height:560px')}
    <div class="abs tag" style="left:64px;top:${y ? 530 : 72}px">${esc(d.tag || 'News')}</div>
    <div class="abs big box" style="left:64px;right:64px;top:${y ? 624 : 168}px;height:${y ? 276 : 520}px" ${fit(y ? 122 : 176, 60)}>${br(d.headline)}</div>
    <div class="abs txt box" style="left:64px;right:64px;top:${y ? 926 : 734}px;height:${y ? 250 : 420}px" data-follow="34" ${fit(y ? 42 : 60, 30)}>${br(d.body)}</div>
    <div class="abs credit" style="left:64px;right:64px;bottom:104px">${d.source ? `Source: ${esc(d.source)}` : ''}${d.credit ? `<br>Photo: ${esc(d.credit)}` : ''}</div>${foot(c)}</div>`; } },
  list: { name: 'List (injuries, scores, moves)', fields: ['tag', 'headline', 'rows', 'source'], html: (d, c) => `<div class="s white">
    <div class="abs tag" style="left:64px;top:72px">${esc(d.tag || 'News')}</div>
    <div class="abs big box" style="left:64px;right:64px;top:162px;height:190px" ${fit(130, 60)}>${br(d.headline)}</div>
    <div class="abs box" style="left:64px;right:64px;top:384px;height:790px" ${fit(48, 30)}><table>${(d.rows || []).map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td></tr>`).join('')}</table></div>
    <div class="abs credit" style="left:64px;right:64px;bottom:104px">${d.source ? `Source: ${esc(d.source)}` : ''}</div>${foot(c)}</div>` },
  adCover: { name: 'Yellow Pages ad (cover)', fields: ['category', 'headline', 'line', 'phone', 'photo', 'focus', 'credit'], html: (d, c) => `<div class="s red">
    <div class="abs yellow" style="inset:52px 52px 118px;background:#ffd21f;color:#15130c;outline:7px solid #15130c;outline-offset:-24px;padding:58px 62px">
      <div style="display:flex;justify-content:space-between;font-weight:800;font-size:33px;border-bottom:6px solid;padding-bottom:16px"><span>${esc(d.category)}</span><span>See also: Buckets</span></div>
      <div class="abs big box" style="left:62px;right:62px;top:142px;height:${d.photo ? 300 : 590}px" ${fit(d.photo ? 176 : 270, 70)}>${br(d.headline)}</div>
      ${photo(d, c, 'left:62px;right:62px;top:462px;height:396px;border:7px solid #15130c')}
      <div class="abs mid box" style="left:62px;right:62px;top:${d.photo ? 884 : 760}px;height:${d.photo ? 104 : 190}px" ${fit(d.photo ? 46 : 60, 30)}>${br(d.line)}</div>
      <div class="abs big" style="left:62px;right:62px;bottom:56px;font-size:104px;background:#15130c;color:#ffd21f;text-align:center;padding:20px 0 14px">${esc(d.phone)}</div></div>
    ${d.credit ? `<div class="abs credit" style="right:64px;bottom:46px;font-size:18px">Photo: ${esc(d.credit)}</div>` : ''}<div class="foot"><span>@${esc(c.handle)}</span></div></div>` },
  stat: { name: 'Big number', fields: ['number', 'label', 'body', 'source'], html: (d, c) => `<div class="s ${c.tone}">
    <div class="abs big box" style="left:54px;right:54px;top:70px;height:480px;white-space:nowrap;letter-spacing:-.03em;line-height:.84" ${fit(560, 120)}>${esc(d.number)}</div>
    <div class="abs mid box" style="left:64px;right:64px;top:590px;height:206px" ${fit(92, 44)}>${br(d.label)}</div>
    <div class="abs txt box" style="left:64px;right:64px;top:836px;height:350px" data-follow="34" ${fit(60, 30)}>${br(d.body)}</div>
    <div class="abs credit" style="left:64px;right:64px;bottom:98px">${d.source ? `Source: ${esc(d.source)}` : ''}</div>${foot(c)}</div>` },
  pageCover: { name: 'White Pages (cover)', fields: ['date', 'year', 'headline'], html: (d, c) => `<div class="s news">${directory()}${c.numbered ? masthead(c) : ''}
    <div class="abs" style="left:52px;right:52px;top:150px;height:986px;background:#17181a;color:#fff"><div class="abs mid" style="left:50px;top:46px;font-size:48px;color:#ffd21f">${esc(d.date)}</div>
    <div class="abs big" style="left:40px;top:122px;font-size:430px;line-height:.82;letter-spacing:-.03em">${esc(d.year)}</div>
    <div class="abs big box" style="left:50px;right:50px;top:520px;height:420px;color:#ffd21f" ${fit(172, 64)}>${br(d.headline)}</div></div>
    <div class="abs news" style="left:0;right:0;bottom:0;height:116px;background:#e3e4df"></div>${c.numbered ? navigation(c) : foot(c)}</div>` },
  page: { name: 'White Pages entry', fields: ['headline', 'body', 'source'], html: (d, c) => `<div class="s ${c.tone}"><div class="abs" style="left:64px;right:64px;top:64px;border-top:12px solid"></div>
    <div class="abs big box" style="left:64px;right:64px;top:112px;height:486px" ${fit(180, 64)}>${br(d.headline)}</div>
    <div class="abs txt box" style="left:64px;right:64px;top:640px;height:530px" data-follow="44" ${fit(54, 32)}>${br(d.body)}</div>
    <div class="abs credit" style="left:64px;right:64px;bottom:98px">${d.source ? `Source: ${esc(d.source)}` : ''}</div>${foot(c)}</div>` },
  collectCover: { name: 'Collect Call (cover)', fields: ['year', 'name', 'headline', 'photo', 'focus', 'credit'], html: (d, c) => `<div class="s blue">
    ${photo(d, c, 'left:0;top:0;width:1080px;height:800px')}
    <div class="abs mid" style="left:64px;top:${d.photo ? 756 : 80}px;font-size:46px;background:#ffd21f;color:#15130c;padding:16px 24px">Collect call from ${esc(d.year)}</div>
    <div class="abs big box" style="left:64px;right:64px;top:${d.photo ? 866 : 210}px;height:${d.photo ? 210 : 560}px" ${fit(d.photo ? 210 : 330, 80)}>${br(d.name)}</div>
    <div class="abs mid box" style="left:64px;right:64px;top:${d.photo ? 1088 : 830}px;height:${d.photo ? 126 : 330}px;color:#ffd21f" ${fit(d.photo ? 84 : 90, 36)}>${br(d.headline)}</div>
    ${d.credit ? `<div class="abs credit" style="right:158px;bottom:44px;font-size:18px;text-align:right;max-width:480px">Photo: ${esc(d.credit)}</div>` : ''}${foot({ ...c, series: '' })}</div>` },
  photo: { name: 'Photo and text', fields: ['photo', 'focus', 'credit', 'headline', 'body', 'source'], html: (d, c) => `<div class="s ${c.tone}">
    ${photo(d, c, 'left:0;top:0;width:1080px;height:690px')}
    <div class="abs big box" style="left:64px;right:64px;top:734px;height:196px" ${fit(130, 56)}>${br(d.headline)}</div>
    <div class="abs txt box" style="left:64px;right:64px;top:952px;height:230px" data-follow="26" ${fit(54, 28)}>${br(d.body)}</div>
    <div class="abs credit" style="left:64px;right:64px;bottom:92px;font-size:18px">${[d.source && `Source: ${esc(d.source)}`, d.credit && `Photo: ${esc(d.credit)}`].filter(Boolean).join(' &nbsp; ')}</div>${foot(c)}</div>` },
  clip: { name: 'Video clip', fields: ['headline', 'caption', 'wanted', 'find', 'credit'], video: true, html: (d, c) => { const { y, h } = clipArea(d), end = y + h, sq = d.shape === 'square', showSeries = c.numbered && !sq, tone = c.look ? clipTone(c.look, c.ink) : CLIP_TONES[c.tone]; return `<div class="s" style="background:transparent;--fg:${tone.fg}">
    ${c.hole ? '' : '<div class="abs" style="left:0;right:0;top:${y}px;height:${h}px;background:#3a3b40"></div>'}
    <div class="abs" style="left:0;right:0;top:0;height:${y}px;background:${tone.bg}"></div><div class="abs" style="left:0;right:0;top:${end}px;bottom:0;background:${tone.bg}"></div>
    ${showSeries ? section(c) : ''}<div class="abs big box" style="left:64px;right:64px;top:${sq ? 14 : showSeries ? 126 : 44}px;height:${sq ? 92 : y - (showSeries ? 144 : 72)}px;display:flex;align-items:center" ${sq ? fit(84, 38) : fit(112, 50)}><span>${br(d.headline)}</span></div>
    ${c.numbered ? `<div class="abs txt box" style="left:64px;right:64px;top:${end + 4}px;height:${1238 - end}px;line-height:1.12;display:flex;align-items:center" ${fit(sq ? 34 : 44,28)}><span>${br(d.caption)}${d.credit ? `${d.caption ? ' · ' : ''}Video: ${esc(d.credit)}` : ''}</span></div>${navigation(c)}` : `<div class="abs txt box" style="left:64px;right:64px;top:${end + (sq ? 12 : 24)}px;height:${sq ? 46 : 1236 - end - 24}px;font-weight:600" ${sq ? fit(34, 22) : fit(d.shape === 'wide' ? 54 : 40, 26)}>${br(d.caption)}</div>
    ${d.credit ? `<div class="abs credit" style="right:158px;bottom:44px;font-size:18px">Video: ${esc(d.credit)}</div>` : ''}${foot(d.credit ? { ...c, series: '' } : c)}`}</div>`; } },
  featureCover: { name: 'Culture feature (cover)', fields: ['big', 'series', 'headline', 'photo', 'focus', 'credit'], html: (d, c) => `<div class="s ${c.tone}">
    ${photo(d, c, 'left:0;top:0;width:1080px;height:690px')}
    <div class="abs big box${d.photo ? ' edge' : ''}" style="left:46px;right:46px;top:${d.photo ? 352 : 64}px;height:${d.photo ? 546 : 640}px;color:var(--ac,#ffd21f);line-height:.8;letter-spacing:-.03em;${/\s/.test(d.big || '') ? '' : 'white-space:nowrap;'}padding-top:12px" data-sink ${fit(d.photo ? 650 : 700, 110)}>${br(d.big)}</div>
    <div class="abs mid box" style="left:64px;right:64px;top:${d.photo ? 926 : 740}px;height:62px;font-size:46px;white-space:nowrap" ${fit(46, 30)}>${br(d.series)}</div>
    <div class="abs big box" style="left:64px;right:64px;top:${d.photo ? 1004 : 830}px;height:${d.photo ? 222 : 390}px" ${fit(d.photo ? 116 : 170, 56)}>${br(d.headline)}</div>
    ${d.credit ? `<div class="abs credit" style="right:158px;bottom:44px;font-size:18px;text-align:right;max-width:480px">Photo: ${esc(d.credit)}</div>` : ''}${foot({ ...c, series: '' })}</div>` },
  feature: { name: 'Culture story', fields: ['headline', 'body', 'photo', 'focus', 'credit', 'source'], html: (d, c) => { const y = d.photo ? 560 : 0; return `<div class="s ${c.tone}">
    ${photo(d, c, 'left:0;top:0;width:1080px;height:560px')}
    <div class="abs big box" style="left:64px;right:64px;top:${y ? 606 : 84}px;height:${y ? 206 : 430}px;color:var(--ac,#ffd21f)" ${fit(y ? 124 : 190, 60)}>${br(d.headline)}</div>
    <div class="abs txt p2 box" style="left:64px;right:64px;top:${y ? 836 : 560}px;height:${y ? 346 : 610}px" data-follow="${y ? 26 : 40}" ${fit(y ? 56 : 62, 32)}>${String(d.body || '').split(/\n\s*\n/).map(x => `<p>${br(x)}</p>`).join('')}</div>
    <div class="abs credit" style="left:64px;right:64px;bottom:92px;font-size:18px">${[d.source && `Source: ${esc(d.source)}`, d.credit && `Photo: ${esc(d.credit)}`].filter(Boolean).join(' &nbsp; ')}</div>${foot(c)}</div>`; } },
  outro: { name: 'Text ending', fields: ['headline', 'body'], html: (d, c) => `<div class="s ${c.tone}">
    <div class="abs big box" style="left:64px;right:64px;top:90px;height:760px" ${fit(230, 80)}>${br(d.headline)}</div>
    <div class="abs mid box" style="left:64px;right:64px;top:900px;height:280px" ${fit(62, 34)}>${br(d.body)}</div>${foot({ ...c, last: true })}</div>` },
};
const print = printLayouts({ esc, br, fit, photo, art, folio });
for (const [type, { base, name }] of Object.entries(printTypes)) {
  TEMPLATES[type] = { name: 'Print · ' + name, fields: TEMPLATES[base].fields, html: print[type], print: true };
}

for (const [type, { name, fields }] of Object.entries(KINDS)) TEMPLATES[type] = { name, fields, html: drawKind, kind: true };

const CLIP_TONES = { yellow: { bg: '#ffd21f', fg: '#15130c' }, ink: { bg: '#121214', fg: '#ffd21f' }, white: { bg: '#fff', fg: '#15130c' }, red: { bg: '#d62a1a', fg: '#fff' }, news: { bg: '#e3e4df', fg: '#17181a' }, blue: { bg: '#1a3c9c', fg: '#fff' }, green: { bg: '#0f5a45', fg: '#fff' }, orange: { bg: '#ff7a1a', fg: '#15130c' }, violet: { bg: '#4527a8', fg: '#fff' }, maroon: { bg: '#7c1230', fg: '#fff' } };
// Where the video sits on a clip slide. Every slide is 1080 by 1350, because Instagram gives a whole carousel one shape.
export const CLIP_SHAPES = {
  standard: { name: 'Standard, a little wider than square', y: 250, h: 850 }, square: { name: 'Square', y: 120, h: 1080 }, wide: { name: 'Wide, shows the whole frame of a TV clip', y: 340, h: 608 },
};
export const clipArea = s => ({ x: 0, w: 1080, ...(CLIP_SHAPES[s.shape] || CLIP_SHAPES.standard) });
export const toneFor = post => post.format === 'Wrong Number' ? 'ink' : (PILLARS[post.pillar]?.tone || 'ink');

// Shrinks text until it fits its box, then reports anything that still doesn't.
export const FIT_SCRIPT = `async function fitAll(){await document.fonts.ready;await Promise.all([...document.fonts].map(f=>f.load().catch(()=>{})));const bad=[];
for(const el of document.querySelectorAll('[data-fit]')){const[max,min]=el.dataset.fit.split(',').map(Number);let s=max;const look=el.closest('.look'),kid=el.firstElementChild,line=look&&getComputedStyle(el).whiteSpace==='nowrap',block=look&&kid&&el.children.length===1&&getComputedStyle(el).display==='flex';
const over=()=>(line?false:block?kid.offsetHeight>el.clientHeight+1:el.scrollHeight>el.clientHeight+1)||el.scrollWidth>el.clientWidth+1;
el.style.fontSize=s+'px';while(over()&&s>min){s-=Math.max(1,s*.02);el.style.fontSize=s+'px'}if(over())bad.push(el.textContent.trim().slice(0,60))}
const even=new Map();for(const el of document.querySelectorAll('[data-even]')){const key=el.dataset.even;if(!even.has(key))even.set(key,[]);even.get(key).push(el)}
for(const set of even.values()){const least=Math.min(...set.map(el=>parseFloat(el.style.fontSize)));for(const el of set)el.style.fontSize=least+'px'}
for(const el of document.querySelectorAll('[data-rack]')){const[max,min]=el.dataset.rack.split(',').map(Number),set=[...el.querySelectorAll('.ln')];let small=false;
const size=set.map(l=>{l.style.fontSize='100px';const s=Math.min(max,(el.clientWidth-2)/Math.max(1,l.firstChild.getBoundingClientRect().width||l.firstChild.offsetWidth)*100);return s});
const put=k=>set.forEach((l,i)=>l.style.fontSize=size[i]*k+'px'),tall=()=>set.reduce((n,l)=>n+l.offsetHeight,0);put(1);const k=Math.min(1,el.clientHeight/Math.max(1,tall()));put(k*.995);
if(size.some(s=>s*k<min))bad.push(el.textContent.trim().slice(0,60))}
for(const el of document.querySelectorAll('[data-sink]')){const r=document.createRange();r.selectNodeContents(el);const l=new Set([...r.getClientRects()].map(x=>Math.round(x.top))).size||1;el.style.top=el.offsetTop+el.clientHeight-12-l*parseFloat(getComputedStyle(el).fontSize)*.8+'px'}
for(const el of document.querySelectorAll('[data-follow]')){const r=document.createRange();r.selectNodeContents(el.previousElementSibling);const t=r.getBoundingClientRect().bottom+Number(el.dataset.follow);if(r.toString().trim()&&t<el.offsetTop)el.style.top=t+'px'}
for(const el of document.querySelectorAll('.box:not([data-fit])'))if(el.scrollHeight>el.clientHeight+1)bad.push(el.textContent.trim().slice(0,60));return bad}`;
// Finds words that run off the edge of the slide. A slip's printed form may, because covers show only part of it.
export const EDGE_SCRIPT = `function cutOff(){const out=new Set(),w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
while(w.nextNode()){const n=w.currentNode,el=n.parentElement;if(!n.data.trim()||el.closest('script,style,.dir')||el.closest('.slip')&&!el.closest('[data-fit]'))continue;
const r=document.createRange();r.selectNodeContents(n);for(const q of r.getClientRects())if(q.left<-4||q.right>${W}+4||q.top+q.height*.2<0||q.bottom-q.height*.2>${H})out.add(n.data.trim().slice(0,60))}
return[...out]}`;
// Finds words that are hard to read: sitting straight on a photo or video, or too close in colour to what's behind them.
export const CLEAR_SCRIPT = `function unclear(){const rgb=c=>{const m=c.match(/[\\d.]+/g).map(Number),k=c.startsWith('color(')?255:1;return{c:m.slice(0,3).map(v=>v*k),a:m[3]??1}},lum=c=>{const[r,g,b]=c.map(v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*r+.7152*g+.0722*b};
const out=new Set(),w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);
while(w.nextNode()){const n=w.currentNode,el=n.parentElement;if(!n.data.trim()||el.closest('script,style,.dir'))continue;const cs=getComputedStyle(el),fg=rgb(cs.color);let op=fg.a;for(let e=el;e;e=e.parentElement)op*=+getComputedStyle(e).opacity;
const r=document.createRange();r.selectNodeContents(n);for(const q of r.getClientRects())for(const fx of [.04,.27,.5,.73,.96])for(const fy of [.2,.5,.8]){const st=document.elementsFromPoint(q.left+q.width*fx,q.top+q.height*fy),at=st.indexOf(el);if(at<0)continue;let bg=null;
if(parseFloat(cs.webkitTextStrokeWidth)>=16)bg=rgb(cs.webkitTextStrokeColor).c;else for(const e of st.slice(at)){const s=getComputedStyle(e),b=rgb(s.backgroundColor);if(b.a>.9){bg=b.c;break}if(/url\\(/.test(s.backgroundImage)||/^(IMG|VIDEO)$/.test(e.tagName))break}
if(fg.a<.1&&parseFloat(cs.webkitTextStrokeWidth)>0){fg.c=rgb(cs.webkitTextStrokeColor).c;op=1}
const a=lum((bg||[0,0,0]).map((v,i)=>v*(1-op)+fg.c[i]*op)),b=bg&&lum(bg);if(!bg||(Math.max(a,b)+.05)/(Math.min(a,b)+.05)<3)out.add(n.data.trim().slice(0,60))}}
return[...out]}`;

export function slideHtml(slide, ctx) {
  const t = TEMPLATES[slide.type];
  if (!t) throw new Error(`Unknown slide type "${slide.type}"`);
  // Published types never load a look's styles, so their saved exports stay exact.
  const look = t.kind ? lookOf(ctx).look || 'backpage' : '', extra = look ? '\n' + lookFonts(look, ctx.fonts) + '\n' + lookCss(look) : '';
  const archive = slide.archivePhoto && slide.photo ? '<div style="position:absolute;z-index:100;left:0;top:48%;background:#151515;color:white;padding:10px 14px;font:700 28px sans-serif;letter-spacing:2px;writing-mode:vertical-rl;transform:rotate(180deg)">ARCHIVE</div>' : '';
  return `<!doctype html><html lang="en"><meta charset="utf-8"><style>${base(ctx.fonts)}${extra}</style><body>${t.html(slide, ctx)}${archive}<script>${FIT_SCRIPT}
${CLEAR_SCRIPT}
${EDGE_SCRIPT}
window.ready=fitAll();</script></body></html>`;
}
