// A look is a whole visual world for one post: its paper, inks, type, photo treatment and layouts.
// Every look draws the same slide kinds, so the words never depend on the look and either can change alone.
import { at, bright, DIAGRAMS, esc, feetOf, fit, hasPicture, MOVES, parseMove, quarters, SPOT_NAMES, tall, words } from './draw.mjs';
import { backpage, bout, riso, zine } from './looks-paper.mjs';
import { blueprint, card, casefile, program } from './looks-object.mjs';
import { board, gallery, sleeve, transit } from './looks-place.mjs';
import { shoebox } from './looks-shoebox.mjs';
import { flyer } from './looks-flyer.mjs';
import { dispatch, matchup, photoessay, reaction } from './looks-photo.mjs';

export const LOOKS = { bout, backpage, zine, riso, program, blueprint, casefile, card, sleeve, board, gallery, transit, shoebox, photoessay, reaction, matchup, dispatch, flyer };
export const LOOK_NAMES = Object.keys(LOOKS);
const FONTS = { Slab: 'AlfaSlabOne-Regular', Anton: 'Anton-Regular', Race: 'RacingSansOne-Regular', Groovy: 'Shrikhand-Regular', Mono: 'SpaceMono-Bold', Type: 'SpecialElite-Regular', Serif: 'DMSerifDisplay-Regular', News: 'Newsreader', Unbounded: 'Unbounded', LED: 'Doto' };
const VARIABLE = { News: '200 800', Unbounded: '200 900', LED: '100 900' };

/* ---------- slide kinds ---------- */
const photoFields = ['photo', 'focus', 'credit'];
const media = [...photoFields, 'art', 'cutout'], text = v => String(v ?? '').trim();
const need = (d, ...keys) => { const gone = keys.filter(k => !text(d[k])); return gone.length ? `Fill in ${gone.join(' and ')}.` : ''; };
const rowsOf = (d, least, most, what) => !Array.isArray(d.rows) || d.rows.length < least || d.rows.length > most || d.rows.some(r => !Array.isArray(r) || !text(r[0]) || !text(r[1])) ? `Give ${least} to ${most} rows, each ${what}.` : '';
const panel = (name, about, fields, check) => ({ name, about, fields: ['tag', 'headline', ...fields, 'body', ...photoFields, 'source'], check, panel: true });
export const KINDS = {
  cover: { name: 'Cover', about: 'First slide only. Three to seven words and one image. `big` is an optional extra word that fills the slide, such as a product or a number.', fields: ['big', 'tag', 'headline', ...media], check: d => need(d, 'headline') || (text(d.big).length > 10 ? 'Keep the big word to ten characters.' : '') },
  story: { name: 'Story', about: 'One beat of the story with its own photo.', fields: ['tag', 'headline', 'body', ...media, 'source'], check: d => need(d, 'headline') },
  number: { name: 'Big number', about: 'One figure that fills the slide. Put the unit in the label.', fields: ['tag', 'number', 'label', 'body', ...photoFields, 'source'], check: d => need(d, 'number', 'label') || (text(d.number).length > 9 ? 'Keep the number to nine characters and move the rest to the label.' : '') },
  versus: { name: 'Head to head', about: 'Two people, teams or answers, with one short value each.', fields: ['headline', 'left', 'leftName', 'right', 'rightName', 'body', ...photoFields, 'source'], check: d => need(d, 'left', 'leftName', 'right', 'rightName') || ([d.left, d.right].some(v => text(v).length > 10) ? 'Keep each side\'s value to ten characters.' : '') },
  words: { name: 'Quote', about: 'Real words somebody said, with their name. Never paraphrase here.', fields: ['quote', 'name', 'body', 'photo', 'focus', 'credit', 'source'], check: d => need(d, 'quote', 'name') },
  finale: { name: 'Ending', about: 'Last slide only. The payoff, not an instruction to follow.', fields: ['headline', 'body', ...media, 'source'], check: d => need(d, 'headline') },
  ranking: panel('Ranking', 'Bars to scale when every row counts the same thing, otherwise a clean table. Rows are [name, value].', ['rows'], d => need(d, 'headline') || rowsOf(d, 2, 7, '[name, value]')),
  timeline: panel('Timeline', 'Events in order. Rows are [when, what happened].', ['rows'], d => need(d, 'headline') || rowsOf(d, 2, 5, '[when, what]')),
  shot: panel('Shot distance', 'A real court to scale with one distance from the rim. `feet` is the distance.', ['feet'], d => need(d, 'headline', 'feet') || (/^\s*\d+(\.\d+)?\s*$/.test(text(d.feet)) && feetOf(d.feet) >= 1 && feetOf(d.feet) <= 88 ? '' : 'Give `feet` as a plain number from 1 to 88.')),
  heights: panel('Heights', 'Figures to scale under a ten foot rim. Rows are [name, height] such as ["Muggsy Bogues", "5-3"].', ['rows'], d => need(d, 'headline') || rowsOf(d, 2, 5, '[name, height]') || (d.rows.every(r => tall(r[1]) >= 3 && tall(r[1]) <= 9) ? '' : 'Write every height as feet and inches, such as 6-9.')),
  tally: panel('Makes and misses', 'One dot per try, up to 100. `made` out of `of`.', ['made', 'of'], d => need(d, 'headline', 'made', 'of') || ([d.made, d.of].every(v => /^\d+$/.test(text(v))) && +d.of >= 2 && +d.of <= 100 && +d.made <= +d.of ? '' : 'Give whole numbers with `made` no larger than `of`, and `of` from 2 to 100.')),
  quarters: panel('Line score', 'Points by quarter for two teams. Rows are [team, "28 24 31 19"]. Totals are added for you.', ['rows'], d => { const bad = need(d, 'headline') || rowsOf(d, 2, 2, '[team, "28 24 31 19"]'); if (bad) return bad; const [a, b] = d.rows.map(quarters); return a.length === b.length && a.length >= 2 && a.length <= 8 && [...a, ...b].every(n => Number.isInteger(n) && n >= 0 && n < 100) ? '' : 'Give both teams the same number of quarters, as whole points.'; }),
  play: panel('Play diagram', 'A play on a real half court. Rows are [move, "from > to"].', ['rows'], d => need(d, 'headline') || rowsOf(d, 1, 6, '[move, "from > to"]') || (d.rows.every(r => parseMove(...r)) ? '' : `Moves are ${MOVES.join(', ')}. Spots are ${SPOT_NAMES.join(', ')}.`)),
};
export const isKind = type => Object.hasOwn(KINDS, type);
/** What stops this slide from being drawn truthfully, or an empty string. */
export const kindProblem = d => isKind(d.type) ? KINDS[d.type].check(d) : '';

/* ---------- drawing ---------- */
export const inkOf = (look, ink) => { const all = LOOKS[look].inks; return Object.hasOwn(all, ink) ? ink : Object.keys(all)[0]; };
export const lookOf = post => post?.look && Object.hasOwn(LOOKS, post.look) ? { look: post.look, ink: inkOf(post.look, post.ink) } : {};
const colours = (look, ink) => { const [paper, fg, hot, cool, third] = LOOKS[look].inks[inkOf(look, ink)]; return { paper, fg, hot, cool: cool || fg, third: third || hot }; };
const vars = (look, ink) => { const v = colours(look, ink); return `--paper:${v.paper};--ink:${v.fg};--hot:${v.hot};--cool:${v.cool};--third:${v.third};--bg:${v.paper};--fg:${v.fg};`; };
export const clipTone = (look, ink) => { const v = colours(look, ink); return { bg: v.paper, fg: v.fg }; };
// Instagram draws its carousel badge over the top right corner of a cover, so nothing goes there on slide one.
const BASE = `.look{--line:var(--ink)}.all{inset:0}.dsp{text-wrap:balance}.first .ser{margin-right:76px}.rack .ln{white-space:nowrap;line-height:.98}.rack .ln span{display:inline-block}.rack{display:flex;flex-direction:column;justify-content:center;overflow:hidden}
.art .f{fill:var(--af,var(--hot))}.art .w{fill:var(--aw,#fff)}.lab{font-weight:750}.num{font-variant-numeric:tabular-nums;font-weight:850;font-stretch:88%}.look .box{overflow:clip;overflow-clip-margin:26px}.plate{background:var(--hot);color:var(--paper)}.step{background:var(--ink);color:var(--paper);border-radius:50%;display:grid;place-items:center;font-size:40px;line-height:1}
.nav{position:absolute;display:flex;align-items:center;gap:22px;font-size:32px;font-weight:750;line-height:1}.nav svg{width:58px;height:24px}`;
const ROUGH = '<svg width="0" height="0" style="position:absolute" aria-hidden="true"><filter id="rough"><feTurbulence type="fractalNoise" baseFrequency=".09" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="7"/></filter></svg>';
const ARROW = '<svg viewBox="0 0 74 28" fill="none" stroke="currentColor" stroke-width="6" aria-hidden="true"><path d="M0 14h68M56 3l12 11-12 11"/></svg>';
const credit = d => [text(d.source) && `Source: ${text(d.source).replace(/^sources?:\s*/i, '')}`, text(d.credit) && d.photo && `Photo: ${text(d.credit).replace(/^photo(?: by)?:\s*/i, '')}`].filter(Boolean).join('\u2003');
const kit = {
  credit, paper: c => colours(c.look, c.ink).paper,
  // Four flat colours for a cut paper picture.
  tones: c => { const v = colours(c.look, c.ink), set = [...new Set([v.fg, v.cool, v.hot, v.third, v.paper, '#ffffff'])].sort((a, b) => bright(a) - bright(b)), pick = [set[0], set[Math.ceil(set.length / 3)], set[Math.floor(set.length * 2 / 3)], set.at(-1)]; return new Set(pick).size === 4 ? pick : set.length >= 4 ? [...set.slice(0, 3), set.at(-1)] : undefined; },
  diagram: (kind, d, w, h) => DIAGRAMS[kind](d, w, h),
  page(d, c, inner, { inset = 64, on = '', foot = true } = {}) {
    const line = credit(d), wear = LOOKS[c.look].wear?.map(([file, blend, strength]) => `<i class="abs all" style="pointer-events:none;background:url('${esc(c.asset(`brand/textures/${file}.png`))}');mix-blend-mode:${blend};opacity:${strength}"></i>`).join('') || '', low = inset > 64 ? 58 : 40, high = inset > 64 ? 1200 : 1222;
    return `<div class="s look look-${c.look}${c.page === 1 ? ' first' : ''}" style="${vars(c.look, c.ink)}">${ROUGH}${inner}${foot ? `<div style="${on ? `color:${on}` : ''}">${line ? words(inset, high, 1080 - inset * 2, 50, line, 29, 20, { v: 'center', style: 'font-weight:600;line-height:1.05;' }) : ''}
      <div class="nav" style="left:${inset}px;right:${inset}px;bottom:${low}px"><span>@${esc(c.handle)}</span></div></div>` : ''}${wear}</div>`;
  },
};
const drawn = Object.fromEntries(LOOK_NAMES.map(name => [name, LOOKS[name].draw(kit)]));
export const lookFonts = (look, base) => (LOOKS[look]?.fonts || []).map(f => `@font-face{font-family:${f};src:url("${base}/${FONTS[f]}.ttf")${VARIABLE[f] ? `;font-weight:${VARIABLE[f]}` : ''}}`).join('\n');
export const lookCss = look => BASE + (LOOKS[look]?.css || '');
// Typed quotes and apostrophes become printed ones.
const curl = t => t.replace(/(^|[\s([\u2014-])"/g, '$1\u201c').replace(/"/g, '\u201d').replace(/(^|[\s([\u201c])'(?!\d\d)/g, '$1\u2018').replace(/'/g, '\u2019');
const PRINTED = ['tag', 'headline', 'body', 'label', 'quote', 'name', 'context', 'leftName', 'rightName', 'rows'];
const printed = v => typeof v === 'string' ? curl(v) : Array.isArray(v) ? v.map(printed) : v;
// A picture with only a headline gets the big layout.
export function drawKind(d, c) {
  // Only looks with bigWord have room for a giant extra word. Elsewhere it leads the tag, so changing the look never loses it.
  if (d.type === 'cover' && text(d.big) && !LOOKS[lookOf(c).look]?.bigWord) d = { ...d, big: '', tag: join(d.big, d.tag) };
  // Every look prints the series in its header, so the tag doesn't repeat it.
  const series = text(c.series), known = [series, series.replace(/ No\. \d+$/, '')];
  if (text(d.tag)) d = { ...d, tag: text(d.tag).split(', ').filter(x => !known.includes(x)).join(', ') };
  d = { ...d, ...Object.fromEntries(PRINTED.filter(k => d[k]).map(k => [k, printed(d[k])])) };
  // Every look adds its own quotation marks.
  if (d.type === 'words' && /^“[^“”]*”$/.test(text(d.quote))) d = { ...d, quote: text(d.quote).slice(1, -1) };
  const world = { ...c, ...(lookOf(c).look ? lookOf(c) : { look: 'backpage', ink: 'red' }), turn: c.turn || 0 }, set = drawn[world.look];
  return KINDS[d.type].panel ? set.panel(d, world, (w, h) => kindProblem(d) ? '' : DIAGRAMS[d.type](d, w, h)) : set[d.type === 'story' && !LOOKS[world.look].dataPhoto && !text(d.body) && hasPicture(d) ? 'cover' : d.type](d, world);
}

/* ---------- choosing a look ---------- */
// Best and good fits by content type. Anything in `never` is refused.
const SUITS = {
  meme: { best: ['reaction', 'zine', 'backpage'], good: ['shoebox', 'bout', 'card', 'riso', 'transit'], never: ['blueprint', 'gallery', 'casefile'] },
  news: { best: ['dispatch', 'backpage', 'transit'], good: ['shoebox', 'board', 'blueprint', 'zine', 'gallery', 'casefile'], never: ['bout', 'sleeve', 'program'] },
  spotlight: { best: ['flyer', 'card', 'riso'], good: ['shoebox', 'bout', 'sleeve', 'board', 'program', 'zine', 'gallery'], never: [] },
  history: { best: ['photoessay', 'program', 'blueprint'], good: ['casefile', 'gallery', 'backpage', 'board', 'sleeve', 'bout'], never: [] },
  retired: { best: ['card', 'program'], good: ['shoebox', 'gallery', 'casefile', 'sleeve', 'zine', 'riso'], never: [] },
  city: { best: ['transit', 'blueprint', 'riso'], good: ['shoebox', 'sleeve', 'zine', 'program', 'gallery'], never: ['card'] },
  style: { best: ['flyer', 'shoebox', 'zine', 'riso', 'gallery'], good: ['sleeve', 'card', 'program', 'casefile', 'blueprint', 'backpage'], never: ['board'] },
  music: { best: ['sleeve', 'riso'], good: ['zine', 'bout', 'program', 'gallery'], never: ['blueprint', 'board'] },
  story: { best: ['photoessay', 'casefile', 'gallery'], good: ['shoebox', 'program', 'transit', 'zine', 'sleeve', 'riso', 'blueprint', 'backpage'], never: ['bout'] },
  talk: { best: ['matchup', 'bout', 'board'], good: ['blueprint', 'riso', 'backpage', 'card', 'sleeve', 'transit'], never: ['gallery'] },
};
const CUES = [
  ['shoebox', /\b(shoes?|sneakers?|kicks|colou?rway|jerseys?|uniforms?|nike|reebok|adidas|jordans)\b/i, 'the thing itself is the story'],
  ['transit', /\b(trade[ds]?|road trip|airport|flights?|bus|train|subway|relocat\w+|journey|passport|moved? to|teams in)\b/i, 'the story moves between places'],
  ['bout', /\b(vs\.?|versus|rivals?|rivalry|beef|duel|debate|who wins|one[- ]on[- ]one|better than)\b/i, 'it is an argument'],
  ['board', /\b(buzzer|overtime|streak|triple[- ]double|record|points in|comeback|scoreboard|\d{2,3}[-–]\d{2,3})\b/i, 'a score or record carries it'],
  ['casefile', /\b(lawsuit|contract|stolen|missing|mystery|myster\w+|fined|banned|clause|investigat\w+|secret|loophole)\b/i, 'there is evidence to lay out'],
  ['blueprint', /\b(plays?|shot from|feet (?:out|away|from|tall)|\d+[- ]foot|half ?court|floor plan|patent|design(?:ed|er)?|built|engineer\w*|coach drew)\b/i, 'something can be drawn to scale'],
  ['sleeve', /\b(song|album|record store|rapper|mixtape|dj|sang|music|playlist)\b/i, 'it has a soundtrack'],
  ['program', /\b(aba|19[4-7]\d|sixties|seventies|60s|70s|short shorts|afro)\b/i, 'it belongs to an older era'],
  ['card', /\b(rookie|dunk(?:s|ed)?|draft|19[89]\d|nineties|90s|all[- ]star)\b/i, 'a player is the hero'],
  ['riso', /\b(playground|street|park|neighbou?rhood|mural|summer|pickup|blacktop)\b/i, 'it is about a place people play'],
  ['zine', /\b(outfit|tunnel|fits?|hoodie|jeans|tattoos?|haircut|streetwear|burner|tweet(?:s|ed)?)\b/i, 'it has an attitude'],
  ['gallery', /\b(statue|museum|ring|trophy|painting|portrait|jersey retire\w*|artifact|hall of fame)\b/i, 'one object is worth a long look'],
];
const SOLEMN = /\b(died|dies|dying|deaths?|(?:found|shot|stabbed|pronounced|declared|presumed|was|were|is|left|lay) dead|dead (?:at|after|body|bodies|in (?:his|her|a|the))|funeral|killed|murder(?:ed|er)?|manslaughter|drowned|suicide|took (?:his|her|their) own life|rest in peace|r\.i\.p|cancer|memorial|tragedy|tragic|passed away|in memoriam|paraly[sz]ed|overdos\w+|heart (?:attack|failure)|cardiac (?:arrest|death|event)|stabb\w+|shot to death|fatally shot|(?:was|were) shot|gunned down|(?:car|plane|bus|helicopter|motorcycle) (?:crash(?:ed|es)?|accident)|crash that|collapsed (?:on|at|during)|mourn(?:s|ed|ers?|ing)?|griev(?:ing|ed)|grief[- ]stricken|in grief|lost (?:his|her|their) (?:life|brother|sister|mother|father|mom|dad|son|daughter|wife|husband|parents)|assault\w*|abuse[ds]?)\b/i;
// RIP and "Kobe Bryant dead" need their capitals: Rip City and "drop dead" don't count.
const NOTICE = /\bRIP\b(?! (?:CITY|HAMILTON)\b)|\b[A-Z][\w'’-]+ dead\b/;
const TEAMS = 'Hawks|Celtics|Nets|Hornets|Bulls|Cavs|Cavaliers|Mavs|Mavericks|Nuggets|Pistons|Warriors|Rockets|Pacers|Clippers|Lakers|Grizzlies|Heat|Bucks|Timberwolves|Wolves|Pelicans|Knicks|Thunder|Magic|Sixers|76ers|Suns|Blazers|Trail Blazers|Kings|Spurs|Raptors|Jazz|Wizards|Bullets|Sonics|SuperSonics|Bobcats';
// The same words in ordinary basketball talk. "Killed the Raptors" is a blowout, "killed the Hornets guard" is not.
const TALK = [
  /\bmourning\b(?=[^]*\balonzo mourning\b)|(?<=\balonzo mourning\b[^]*)\bmourning\b/gi,
  /\b(death lineup|sudden death(?! of)|death stare|left for dead|died laughing|dies laughing|dying (?:seconds|minutes|moments)|suicide (?:drills?|sprints?)|killed (?:it|them|on the (?:glass|boards))|drop dead|memorial (?:coliseum|gym\w*|arena|day|stadium)|(?:mid-?range|post up|post game|hook shot|center position|big man|rivalry|dynasty|deal|trade|play|ball|dunk contest) (?:is|are|was|were) dead|dying (?:to|for a)|(?:play|possession|dribble|ball|clock|rally|run) (?:died|dies)|assault on the|alonzo mourning|zo mourning)\b/gi,
  /\bdead (?:last|even|tired|cap|money|legs?|legged|ball|eye|on arrival|center|heat|in the water|in (?:his|her|their|the) tracks)\b|\bdead-\w+/gi, /\bin the dead of\b/gi,
  /(?<!\b[Ii]n )\bMourning\b(?= [a-z]|['’]s)(?! (?:the|a|for|his|her|their|our)\b)/g,
  new RegExp(`\\b[Kk]illed the (?:${TEAMS})\\b(?!['’]| (?:\\w+ )?(?:guard|forward|center|star|player|coach|rookie|legend|fan|owner|trainer|driver|great)\\b)`, 'g'),
  new RegExp(`\\b(?:defen[sc]es?|offenses?|leads?|bench|rotations?|defenders?|zone|coverage|deals?|trades?|talks|season|team|${TEAMS}) (?:has |have |had )?collapsed\\b`, 'gi'),
  /\b(?:ads?|commercials?|videos?|films?|movies?|photos?|covers?|scenes?|posters?|episodes?|documentary|threes?|balls?|free throws?|it) (?:was|were) shot\b|\b(?:was|were) shot (?:from \d|from (?:deep|half ?court)|on (?:film|location)|by photographer)/gi,
  /\b(?:abused?|murder(?:ed|s)?|assault(?:ed|s)?|killed) the (?:rim|glass|basket|backboard|paint|boards)\b/gi,
];
const QUIET = LOOK_NAMES.filter(l => LOOKS[l].quiet);
/** Hard subjects only get a quiet look. */
export const solemn = value => [SOLEMN, NOTICE].some(r => r.test(TALK.reduce((t, x) => t.replace(x, ''), String(value ?? ''))));
// When a picture is there to show a thing or its colour, looks that print photos in ink are out.
const SHOWN = /\b(nike|reebok|adidas|converse|puma|and1|new balance|under armour|air (?:force|max|jordans?)|jordans|yeezys?|shoes?|sneakers?|kicks|boots?|pumps?|colou?rs?|colou?rways?|jerseys?|uniforms?|outfits?|suits?|jackets?|hoodies?|hats?|caps?|chains?|murals?|paint(?:ed|ings?)?)\b/i;
// Money, moves and places that share a word with clothes and paint.
const OTHER = /\b(salary caps?|cap (?:space|hit|hold|sheet|room|casualt(?:y|ies)|relief)|(?:over|under|luxury) (?:the )?cap|(?:rais|lift|lower|hit)\w* the cap|the cap (?:jump|rise|rose|spike|go|went|climb|number|figure|work|explain)\w*|caps (?:off|his|her|their|a|the)|pump[- ]fak\w+|fist pumps?|(?:chain|chains) (?:of|reaction)|(?:food|supply) chain|suits? up|follow(?:s|ed)? suit|(?:trade|move|deal|role|system|style|pace|it|that|this) suits|suits (?:him|her|them)|the paint|new jersey|colou?r (?:barrier|line|comment\w+|analyst)|true colors|kicks (?:out|off|in|it|the|to)|(?:get|gets|got|gives?|gave)(?: \w+)? the boot)\b/gi;
const MONEY = /\b(salary|salaries|contracts?|payroll|luxury tax|apron|max deal|millions?|extension|free agen\w+)\b/i;
const shows = ({ pillar, ...post }) => {
  const words = [post.title, ...(post.slides || []).flatMap(s => [s.big, s.tag, s.headline])].filter(Boolean).join(' ').replace(OTHER, '');
  return pillar === 'style' || SHOWN.test(MONEY.test(words) ? words.replace(/\bthe cap\b/gi, '') : words);
};
/** Whether a look leaves every photo in these slides in its own colours. */
export const keepsColour = (look, slides = []) => slides.every(s => !s.photo && !s.cutout || LOOKS[look].colour?.includes(s.cutout ? 'cutout' : 'photo'));
const seedOf = s => [...String(s)].reduce((n, ch) => (n * 33 + ch.charCodeAt(0)) >>> 0, 5381);
const story = p => [p.subject, p.title, ...(p.slides || []).flatMap(s => [s.big, s.tag, s.headline, s.body, s.quote, s.label])].filter(Boolean).join(' ');

// CIELAB distance. Two papers closer than 25 read as the same colour in a feed, whatever their names are.
const lab = hex => {
  const [r, g, b] = hex.replace(/^#(.)(.)(.)$/, '#$1$1$2$2$3$3').match(/\w\w/g).map(h => { const v = parseInt(h, 16) / 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; });
  const [x, y, z] = [(.4124 * r + .3576 * g + .1805 * b) / .95047, .2126 * r + .7152 * g + .0722 * b, (.0193 * r + .1192 * g + .9505 * b) / 1.08883].map(v => v > .008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
/** How different two colours look, as a CIELAB distance. */
export const distance = (a, b) => { const to = lab(b); return Math.hypot(...lab(a).map((v, i) => v - to[i])); };
// The zine and the trading card fill the cover with their accent colour, not with their paper.
const groundOf = (look, ink) => colours(look, ink)[LOOKS[look].ground || 'paper'];
export const isDark = (look, ink) => lab(groundOf(look, ink))[0] < 40;
export const apart = (a, b) => distance(groundOf(a.look, a.ink), groundOf(b.look, b.ink));
export const SAME = 25;
const REST = 5;
const dataPictures = slides => (slides || []).some(s => s?.photo && (s.type === 'number' || s.type === 'versus' || KINDS[s.type]?.panel));
/** Only photo-led looks draw both the data and its photo on a data slide. */
export function dataPhotoProblem(look, slides) {
  if (!dataPictures(slides) || LOOKS[look]?.dataPhoto) return '';
  const label = Object.hasOwn(LOOKS, look) ? LOOKS[look].name : 'The default look';
  return `${label} can't show photos on data slides. Choose Photo essay, Reaction, Matchup, Dispatch or Flyer.`;
}

/** Looks for a post, best first. `recent` is the newest posts first, each with `look` and `ink`. `inks` lists every ink of the look, best first. */
export function rankLooks({ pillar, slides = [], recent = [], ...rest }) {
  const text = story({ ...rest, slides }), fit = SUITS[pillar] || { best: [], good: LOOK_NAMES, never: [] }, quiet = solemn(text);
  // Cues read the story words, subject and slide plan; they stay below the genre/default score so they add variety, not override fit.
  const cueText = text;
  const worn = recent.filter(p => lookOf(p).look), last = worn[0], pictures = slides.filter(s => s.photo || s.cutout).length, seed = seedOf(text), vivid = pictures && shows({ ...rest, pillar, title: cueText, slides: [] });
  const photographedData = dataPictures(slides);
  const suited = LOOK_NAMES.filter(l => (!photographedData || LOOKS[l].dataPhoto) && (quiet ? QUIET.includes(l) : !fit.never.includes(l)) && (quiet || !vivid || keepsColour(l, slides)));
  // Rest a look for five posts. Subjects that only suit a few looks may come back sooner, but never twice running.
  const open = [REST, 3, 2, 1, 0].map(n => suited.filter(l => !worn.slice(0, n).some(p => p.look === l))).find(set => set.length >= Math.max(1, Math.min(3, suited.length - 1)));
  return open.map(look => {
    let score = fit.best.includes(look) ? 5 : fit.good.includes(look) ? 3 : 1; const why = [];
    if (fit.best.includes(look)) why.push('a natural fit for this kind of post');
    const cue = CUES.find(([l, r]) => l === look && r.test(cueText.replace(OTHER, ''))); if (cue) { score += 2.5; why.push(cue[2]); }
    const used = worn.slice(0, 12).filter(p => p.look === look).length; score -= used * 2; if (!used && worn.length) why.push('not used in the last twelve posts');
    if (quiet && look === 'gallery') { score += 2; why.push('quiet enough for a hard subject'); }
    if (slides.length && !pictures && ['bout', 'blueprint', 'board', 'program'].includes(look)) { score += 1; why.push('strong without a photo'); }
    if (pictures > 2 && (LOOKS[look].dataPhoto || ['backpage', 'gallery', 'casefile', 'zine'].includes(look))) { score += 1; why.push('made for photos'); }
    // Take the colour that is furthest from the last post, and prefer one this look hasn't worn lately.
    const wornInks = worn.filter(p => p.look === look).map(p => inkOf(p.look, p.ink)), all = Object.keys(LOOKS[look].inks), inks = [...all];
    const clash = ink => last ? (isDark(look, ink) && isDark(last.look, last.ink) ? 2 : 0) + (apart({ look, ink }, last) < SAME ? 1 : 0) : 0;
    const preferred = look === 'flyer' && ({ style: 'mango', spotlight: 'royal', history: 'acid', story: 'pool' })[pillar];
    inks.sort((a, b) => clash(a) - clash(b) || Number(b === preferred) - Number(a === preferred) || wornInks.filter(x => x === a).length - wornInks.filter(x => x === b).length || (all.indexOf(a) + seed) % all.length - (all.indexOf(b) + seed) % all.length); const [ink] = inks;
    if (clash(ink)) { score -= clash(ink) * 1.5; why.push(clash(ink) > 1 ? 'but the last post was dark too' : 'but close to the last post in colour'); }
    return { look, ink, inks, name: LOOKS[look].name, score: score + ((seed >>> LOOK_NAMES.indexOf(look)) % 7) / 10, why: why.join(', ') || 'works for anything' };
  }).sort((a, b) => b.score - a.score);
}
/** Why a chosen look can't be used for this post, or an empty string. */
export function lookProblem({ look, ink, ...post }) {
  if (!Object.hasOwn(LOOKS, look || '')) return `Choose a look: ${LOOK_NAMES.join(', ')}.`;
  if (ink && !Object.hasOwn(LOOKS[look].inks, ink)) return `${LOOKS[look].name} comes in ${Object.keys(LOOKS[look].inks).join(', ')}.`;
  const open = rankLooks(post); if (open.some(l => l.look === look)) return '';
  const photoProblem = dataPhotoProblem(look, post.slides); if (photoProblem) return photoProblem;
  return `${LOOKS[look].name} ${solemn(story(post)) ? 'is too loud for this subject' : shows(post) && !keepsColour(look, post.slides) ? 'takes the color out of the photos, and this story is about what the thing looks like' : SUITS[post.pillar]?.never.includes(look) ? 'does not suit this kind of post' : 'was just used'}. Try ${open.slice(0, 3).map(l => l.look).join(', ')}.`;
}

/* ---------- moving older drafts over ---------- */
const NOW = { posterCover: 'cover', printCover: 'cover', dispatch: 'story', printStory: 'story', feature: 'story', photo: 'story', page: 'story', scene: 'story', news: 'story', dark: 'story', ticket: 'number', stat: 'number', printNumber: 'number', matchup: 'versus', printDuel: 'versus', quote: 'words', printQuote: 'words', list: 'ranking', outro: 'finale' };
// Older covers with parts of their own. Every word has to survive the move, so covers with more text than a tag and a headline stay as they are.
const join = (...parts) => parts.map(text).filter(Boolean).join(', ');
const COVERS = {
  featureCover: ({ big, series, ...d }) => { const tag = text(series).split(/:\s|\s•\s/).slice(1).join(', ') || series; return text(big).length > 10 ? { ...d, tag: join(big, tag) } : { ...d, big, tag }; },
  strikeCover: ({ big, answer, ...d }) => ({ ...d, tag: [big, answer].map(text).filter(Boolean).join(': ') }),
  pageCover: ({ date, year, ...d }) => ({ ...d, tag: join(date, year) }),
  listingCover: ({ name, line, date, ...d }) => ({ ...d, tag: join(name, line, date) }),
  collectCover: ({ name, year, ...d }) => ({ ...d, tag: join(name, year) }),
};
const flat = d => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, ['big', 'tag', 'headline', 'number'].includes(k) && typeof v === 'string' ? v.replace(/\s*\n\s*/g, ' ') : v]));
/** The same words as slide kinds that every look can draw. Props such as slips and keypads stay as they are. */
export const kindSlides = slides => slides.map((s, i) => {
  if (!s || typeof s !== 'object') return s;
  let type = Object.hasOwn(COVERS, s.type) ? 'cover' : NOW[s.type] || s.type;
  if (type === s.type && (type !== 'cover' && type !== 'finale')) return s;
  if (type === 'cover' && i) type = 'story';
  if (type === 'finale' && i < slides.length - 1) type = 'story';
  if (type === s.type) return s;
  const next = flat({ ...(Object.hasOwn(COVERS, s.type) ? COVERS[s.type](s) : s), type });
  // A slide that can't fill its new kind keeps the layout it was written for.
  return !kindProblem(next) && Object.keys(next).every(k => ['type', 'alt', ...KINDS[type].fields].includes(k) || !text(next[k])) ? next : s;
});
export const isOld = type => Object.hasOwn(NOW, type) || Object.hasOwn(COVERS, type);

/* ---------- rhythm ---------- */
const shownOf = slides => slides.map((s, i) => ({ ...s, n: i + 1 })).filter(s => s.type !== 'clip' || s.file);
/** Posts that repeat a layout on purpose: a run of props such as message slips, or a joke of two or three slides. */
export const repeats = slides => { const shown = shownOf(slides); return shown.length < 4 || shown.filter(s => !isKind(s.type) && !isOld(s.type) && s.type !== 'clip').length > shown.length / 2; };
const PICTURE = ['photo', 'cutout', 'art', 'file'], bare = s => ['story', 'words'].includes(s.type) && !PICTURE.some(k => s[k]);
/** Problems with the order and variety of a carousel, in plain words. Prop series such as Wrong Number repeat on purpose. */
export function rhythmProblems(slides) {
  const out = [], shown = shownOf(slides), kinds = shown.filter(s => isKind(s.type));
  if (!kinds.length || kinds.length < shown.length / 2) return out;
  // Every photo or exported clip can supply a distinct composition across a sequence.
  const illustrated = shown.every(s => s.type === 'clip' ? s.file : KINDS[s.type]?.fields.includes('photo') && text(s.photo));
  if (!['cover', 'clip'].includes(shown[0].type)) out.push(`Slide ${shown[0].n} opens the post. Make it a cover.`);
  if (shown.length > 3 && !['finale', 'clip'].includes(shown.at(-1).type)) out.push(`Slide ${shown.at(-1).n} closes the post. Make it a finale.`);
  shown.forEach((s, i) => {
    if (s.type === 'cover' && i) out.push(`Slide ${s.n} is a second cover. Use story.`);
    if (s.type === 'finale' && i < shown.length - 1) out.push(`Slide ${s.n} is an ending in the middle. Use story.`);
    if (!illustrated && i > 1 && s.type === shown[i - 1].type && s.type === shown[i - 2].type) out.push(`Slides ${shown[i - 2].n} to ${s.n} are all ${KINDS[s.type]?.name.toLowerCase() || s.type}. Change one.`);
    if (i && bare(s) && bare(shown[i - 1])) out.push(`Slides ${shown[i - 1].n} and ${s.n} are both words with no picture. Give one a photo, drawing, number or diagram.`);
  });
  const least = shown.length >= 7 ? 5 : shown.length >= 5 ? 4 : shown.length >= 4 ? 3 : 0, got = new Set(shown.map(s => s.type)).size;
  if (!illustrated && got < least) out.push(`${shown.length} slides need at least ${least} different kinds. This has ${got}.`);
  for (const key of ['photo', 'art']) { const seen = shown.map(s => s[key]).filter(Boolean); if (new Set(seen).size < seen.length) out.push(key === 'art' ? 'The same drawing appears twice.' : 'The same photo appears twice.'); }
  return out;
}
