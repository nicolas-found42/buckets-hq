import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { DIAGRAMS, ART_NAMES, feetOf, parseMove, tall } from '../studio/draw.mjs';
import { KINDS, LOOKS, LOOK_NAMES, apart, keepsColour, kindProblem, kindSlides, lookProblem, rankLooks, repeats, rhythmProblems, solemn } from '../studio/looks.mjs';
import { LOOK_CRITERIA, lookGrade } from '../studio/look-rubric.mjs';
import { slideHtml, slidePosition } from '../studio/templates.mjs';
import { altOf } from '../lib/alt.mjs';
import { feedVariety } from './variety.mjs';

const ideas = JSON.parse(readFileSync(new URL('./fixtures/look-ideas.json', import.meta.url)));
const deck = [
  { type: 'cover', tag: 'Denver', headline: 'Cover <words>', art: 'bus' },
  { type: 'story', headline: 'Story words', body: 'Body words', photo: 'photos/a.jpg', credit: 'A. Person', source: 'A paper' },
  { type: 'number', number: '402', label: 'Threes', body: 'In one season' },
  { type: 'versus', headline: 'Which?', left: '6-0', leftName: 'One', right: '4-6', rightName: 'Two' },
  { type: 'words', quote: '“Real words”', name: 'Somebody' },
  { type: 'ranking', headline: 'Rank', rows: [['One', '10'], ['Two', '5']] },
  { type: 'timeline', headline: 'Time', rows: [['1967', 'Start'], ['2008', 'End']] },
  { type: 'shot', headline: 'Shot', feet: 32 },
  { type: 'heights', headline: 'Tall', rows: [['Short', '5-3'], ['Long', '7-7']] },
  { type: 'tally', headline: 'Tries', made: 3, of: 21 },
  { type: 'quarters', headline: 'Score', rows: [['Home', '28 24 31 30'], ['Away', '25 29 22 27']] },
  { type: 'play', headline: 'Play', rows: [['pass', 'top > right wing'], ['shot', 'right wing > rim']] },
  { type: 'finale', headline: 'End words', body: 'Done' },
];
const html = (slides, i, extra = {}) => slideHtml(slides[i], { tone: 'blue', handle: 'page', series: 'Series No. 1', fonts: '/f', asset: f => '/' + f, ...slidePosition(slides, i), ...extra });

test('every look draws every kind with its words, escaped, and quotation marks once', () => {
  assert.deepEqual(deck.map(s => s.type).sort(), Object.keys(KINDS).sort(), 'a new kind needs a slide in this test');
  for (const s of deck) assert.equal(kindProblem(s), '', s.type);
  for (const look of LOOK_NAMES) for (const ink of Object.keys(LOOKS[look].inks)) deck.forEach((s, i) => {
    const out = html(deck, i, { look, ink });
    const shown = out.replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, '').toLowerCase(), word = (s.quote ? 'Real' : s.number || s.headline.split(' ')[0]).toLowerCase();
    assert.ok(shown.includes('@page') && shown.includes(word), `${look} ${s.type} lost "${word}"`);
    assert.doesNotMatch(out, /undefined|NaN|\[object|<words>/, `${look} ${s.type}`);
    if (s.type === 'words') assert.doesNotMatch(out, /““|””|“"/, look);
  });
});
test('the header and the credit never say the same thing twice', () => {
  const cover = d => slideHtml({ type: 'cover', headline: 'x', photo: 'photos/a.jpg', ...d }, { look: 'riso', handle: 'p', series: 'Lost and Found No. 1', fonts: '/f', asset: f => f });
  assert.equal(cover({ big: '1962', tag: 'Lost and Found No. 1' }).split('Lost and Found').length, 2); assert.match(cover({ tag: '1962, Lost and Found' }), />1962</);
  assert.match(cover({ credit: 'Photo: via a.com' }), /[^:] ?Photo: via a\.com/); assert.doesNotMatch(cover({ credit: 'Photo: via a.com' }), /Photo: Photo/);
});
test('typed quotes print as real ones', () => {
  const said = (headline, d = {}) => slideHtml({ type: 'story', headline, ...d }, { look: 'shoebox', handle: 'p', series: 's', fonts: '/f', asset: f => f });
  assert.match(said(`"No, I'm in," he said`), /“No, I’m in,” he said/); assert.match(said(`The '91 dunk`), /The ’91 dunk/); assert.match(said(`He's 6'5" tall`), /He’s 6’5” tall/);
  assert.match(slideHtml({ type: 'heights', headline: 'x', rows: [['A', `6'5"`], ['B', `5'3`]] }, { look: 'card', handle: 'p', series: 's', fonts: '/f', asset: f => f }), /6’5”/);
  assert.match(slideHtml({ type: 'versus', headline: 'x', left: `6'5"`, leftName: `Bird's`, right: '1', rightName: 'b' }, { look: 'card', handle: 'p', series: 's', fonts: '/f', asset: f => f }), /Bird’s/);
});
test('each look has its own fonts and three inks, and every drawing has its solid prints', () => {
  for (const [name, look] of Object.entries(LOOKS)) assert.ok(Object.keys(look.inks).length >= 3 && look.about.length > 40, name);
  for (const art of ART_NAMES) for (const finish of ['solid', 'pen', 'conte', 'dots']) assert.ok(existsSync(new URL(`../brand/props/${art}.${finish}.webp`, import.meta.url)), `${art}.${finish}`);
});
test('slides that would mislead are refused', () => {
  for (const [bad, why] of [
    [{ type: 'tally', headline: 'x', made: 9, of: 5 }, /made/], [{ type: 'shot', headline: 'x', feet: 'far' }, /plain number/], [{ type: 'number', number: '1,234,567,890', label: 'x' }, /nine/],
    [{ type: 'heights', headline: 'x', rows: [['A', 'tall'], ['B', '6-1']] }, /feet and inches/], [{ type: 'quarters', headline: 'x', rows: [['A', '20 20'], ['B', '20']] }, /same number/],
    [{ type: 'play', headline: 'x', rows: [['teleport', 'top > rim']] }, /Moves are/], [{ type: 'words', quote: 'Hi' }, /name/], [{ type: 'ranking', headline: 'x', rows: [['Only', '1']] }, /2 to 7/],
  ]) assert.match(kindProblem(bad), why, bad.type);
});
test('diagrams follow the numbers', () => {
  assert.equal(feetOf('32'), 32); assert.equal(tall('5-3'), 5.25); assert.equal(parseMove('fly', 'top > rim'), null);
  const bars = values => [...DIAGRAMS.ranking({ rows: values.map((v, i) => ['p' + i, v]) }, 900, 600).matchAll(/class="abs bar(?:-hot)?" style="[^"]*?width:([\d.]+)px/g)].map(m => +m[1]);
  const [a, b] = bars(['100', '50']); assert.ok(a && Math.abs(b / a - .5) < .02, `bars were ${a} and ${b}`);
  assert.equal(bars(['Banned', 'Fine']).length, 0, 'words are a table, not bars');
  const pips = DIAGRAMS.tally({ made: 3, of: 21 }, 900, 600); assert.equal((pips.match(/pip on/g) || []).length, 3); assert.equal((pips.match(/class="[^"]*\bpip\b/g) || []).length, 21);
  assert.match(DIAGRAMS.quarters({ rows: [['A', '28 24 31 30'], ['B', '1 2 3 4']] }, 900, 600), />\s*113\s*</);
});
test('a hundred raw ideas spread over every look', () => {
  const run = []; for (const [pillar, title] of ideas) { const top = rankLooks({ pillar, title, recent: run })[0]; run.unshift({ look: top.look, ink: top.ink }); }
  const v = feedVariety(run); assert.ok(ideas.length >= 90); assert.equal(v.looks, LOOK_NAMES.length); assert.ok(v.entropy > .95 && v.vendi > 9, JSON.stringify(v)); assert.ok(v.darkRuns / v.posts < .06 && v.colourRuns / v.posts < .12, JSON.stringify(v));
  run.forEach((p, i) => i && assert.notEqual(p.look, run[i - 1].look));
  assert.deepEqual(rankLooks({ pillar: 'story', title: 'A road trip' }), rankLooks({ pillar: 'story', title: 'A road trip' }), 'the same story always gets the same answer');
});
test('a death only gets a quiet look, even when only the tag says so', () => {
  const sad = { pillar: 'meme', title: 'His jersey', slides: [{ type: 'cover', tag: 'After he died in January', headline: 'His jersey stayed' }] };
  assert.deepEqual(rankLooks(sad).map(l => l.look).sort(), ['gallery', 'photoessay', 'sleeve']);
  assert.match(lookProblem({ ...sad, look: 'zine' }), /too loud/); assert.equal(solemn('The death lineup won in sudden death'), false);
  const recent = [{ look: 'gallery', ink: 'plaster' }]; assert.ok(!rankLooks({ ...sad, recent }).some(l => l.look === 'gallery'));
  assert.match(lookProblem({ pillar: 'news', title: 'x', look: 'nope' }), /Choose a look/); assert.match(lookProblem({ pillar: 'story', title: 'x', look: 'zine', ink: 'beige' }), /comes in/);
  assert.ok(apart({ look: 'board', ink: 'amber' }, { look: 'gallery', ink: 'plaster' }) > 25);
});
test('older drafts move over without losing a word, and props stay', () => {
  const old = [{ type: 'featureCover', big: '212', series: 'Area Codes No. 1: Harlem, 2003', headline: 'The game\nnobody saw.', photo: 'photos/a.jpg' }, { type: 'stat', number: '$125', label: 'Per show' }, { type: 'quote', quote: 'Go', name: 'Fan' }, { type: 'lcd', display: '32' }, { type: 'outro', headline: 'Bye' }], before = structuredClone(old), next = kindSlides(old);
  assert.deepEqual(old, before); assert.deepEqual(next.map(s => s.type), ['cover', 'number', 'words', 'lcd', 'finale']);
  assert.equal(next[0].big, '212'); assert.equal(next[0].tag, 'Harlem, 2003'); assert.equal(next[0].headline, 'The game nobody saw.'); assert.deepEqual(kindSlides(next), next);
  const news = { type: 'newsCover', headline: 'x', date: 'Tue', lines: ['a'] }; assert.equal(kindSlides([news])[0], news, 'a cover with more text than a tag and headline keeps its layout');
});
test('a story about a shoe or a jersey never gets a look that takes the color out of its photo', () => {
  const pump = { pillar: 'story', title: 'Dee Brown pressed this', slides: [{ type: 'cover', big: 'PUMP', headline: 'Before he dunked', photo: 'photos/a.jpg' }, { type: 'story', headline: 'One orange sneaker', photo: 'photos/b.jpg', cutout: 'photos/cut/b.jpg.png' }] };
  const open = rankLooks(pump).map(l => l.look); assert.ok(open.length >= 3 && open.every(l => keepsColour(l, pump.slides)), open.join()); assert.equal(rankLooks({ ...pump, pillar: 'style' })[0].look, 'shoebox');
  assert.match(lookProblem({ ...pump, look: 'blueprint' }), /takes the color out/); assert.equal(lookProblem({ ...pump, pillar: 'style', look: 'shoebox' }), '');
  for (const look of LOOK_NAMES) { const out = html(pump.slides, 0, { look }); assert.ok(out.includes('PUMP') || out.replace(/<[^>]+>/g, '').toLowerCase().includes('pump'), look + ' lost the big word'); if (keepsColour(look, pump.slides)) assert.doesNotMatch(out.match(/<div[^>]*a\.jpg[^>]*>/)?.[0] || '', /grayscale|invert/, look); }
  assert.match(kindProblem({ type: 'cover', headline: 'x', big: 'ELEVEN CHARS' }), /ten characters/);
});
test('photo-led looks keep a distinct original image on each kind', () => {
  const ownPhoto = deck.map((s, i) => ({ ...s, art: '', photo: `photos/proof-${i}.jpg`, focus: '49% 31%', credit: 'Example photographer' }));
  for (const look of ['photoessay', 'reaction', 'matchup', 'dispatch', 'flyer']) {
    assert.ok(keepsColour(look, ownPhoto), look);
    ownPhoto.forEach((s, i) => {
      const out = html(ownPhoto, i, { look });
      assert.ok(out.includes(`url('/${s.photo}') 49% 31%/cover`), `${look} dropped the ${s.type} photo or its focus`);
      assert.match(out, /Photo: Example photographer/);
    });
  }
  for (const type of ['number', 'versus', 'timeline']) {
    const slides = ownPhoto.filter(s => s.type === type);
    const ranked = rankLooks({ pillar: 'talk', slides });
    assert.ok(ranked.every(l => LOOKS[l.look].dataPhoto));
    assert.match(lookProblem({ pillar: 'talk', slides, look: 'bout' }), /can't show photos on data slides/);
    assert.equal(lookProblem({ pillar: 'talk', slides, look: 'matchup' }), '');
  }
  const quietWithData = { pillar: 'story', title: 'After he died', slides: ownPhoto.filter(s => s.type === 'number'), recent: [{ look: 'photoessay', ink: 'ivory' }] };
  assert.deepEqual(rankLooks(quietWithData).map(l => l.look), ['photoessay']);
});

test('rhythm problems name the slides', () => {
  assert.deepEqual(rhythmProblems(deck.filter(s => ['cover', 'story', 'number', 'versus', 'finale'].includes(s.type))), []);
  const essay = ['cover', 'story', 'story', 'story', 'story', 'story', 'finale'].map((type, i) => ({ type, photo: `photos/${i}.jpg` }));
  assert.deepEqual(rhythmProblems(essay), []);
  assert.match(rhythmProblems([...essay.slice(0, -1), { ...essay.at(-1), photo: essay[0].photo }]).join(), /same photo/);
  assert.match(rhythmProblems([...essay.slice(0, -1), { type: 'finale' }]).join(), /different kinds/);
  const clips = [{ type: 'cover', photo: 'photos/a.jpg' }, ...Array.from({ length: 4 }, (_, i) => ({ type: 'clip', file: `footage/clips/${i}.mp4` })), { type: 'finale', photo: 'photos/b.jpg' }];
  assert.deepEqual(rhythmProblems(clips), []);
  const flat = [deck[0], ...Array.from({ length: 3 }, (_, i) => ({ type: 'story', headline: 'h' + i, body: 'b' })), deck.at(-1)], said = rhythmProblems(flat).join(' ');
  assert.match(said, /Slides 2 to 4 are all story/); assert.match(said, /both words with no picture/); assert.match(said, /different kinds/);
  assert.match(rhythmProblems([deck[0], { ...deck[1], photo: '', art: 'bus' }, deck[2], deck.at(-1)]).join(' '), /same drawing appears twice/);
});
test('alt text says what a diagram shows', () => {
  const alt = type => altOf(deck.find(s => s.type === type));
  assert.match(alt('shot'), /32/); assert.match(alt('tally'), /3.*21/); assert.match(alt('quarters'), /113/); assert.match(alt('heights'), /5-3|5 feet 3|5'3/); assert.match(alt('versus'), /6-0.*4-6/s);
});
test('the art review is strict: an unsure MUST fails and a missing answer throws', () => {
  const good = Object.fromEntries(LOOK_CRITERIA.map(c => [c.id, c.bad ? .02 : .98])); assert.equal(lookGrade(good).grade, 'yes');
  for (const c of LOOK_CRITERIA) { const near = lookGrade({ ...good, [c.id]: c.bad ? 1 - c.pass + .02 : c.pass - .02 }); assert.equal(near.grade, c.must ? 'no' : 'yes', c.id); assert.deepEqual(near.missed, [c.id]); assert.deepEqual(near.feedback, [c.fix]); }
  const { stop_hook, ...rest } = good; assert.throws(() => lookGrade(rest), /stop_hook/); assert.throws(() => lookGrade({ ...good, stop_hook: 1.2 }), /stop_hook/);
});
test('ranks, years and heights are never drawn as bars', () => {
  const bars = values => /class="abs bar/.test(DIAGRAMS.ranking({ rows: values.map((v, i) => ['p' + i, v]) }, 900, 600));
  for (const v of [['#1', '#2', '#3'], ["'96", "'97"], ['1984 draft', '2003 draft'], ["6'10", "7'10"], ['6\u201910', '7\u201910'], ['1st', '2nd'], ['No. 1', 'No. 2'], ['No 1', 'No 2']]) assert.equal(bars(v), false, v.join());
  for (const v of [['30', '20'], ['$170', '$100'], ['2,000 points', '1,950 points'], ['48%', '39%'], ['1950', '12000'], ['2006 points', '1959 points'], ['32 feet', '22 feet']]) assert.equal(bars(v), true, v.join());
});
test('a line score keeps one size for every quarter, up to four overtimes', () => {
  for (let n = 2; n <= 8; n++) {
    const out = DIAGRAMS.quarters({ rows: [['A', Array(n).fill(28).join(' ')], ['B', [9, ...Array(n - 1).fill(31)].join(' ')]] }, 936, 640), each = 936 * .52 / n;
    const cells = [...out.matchAll(/data-fit="([\d.]+),26"/g)].map(m => +m[1]), scores = cells.filter((_, i) => i % (n + 1) < n), heads = [...out.matchAll(/font-size:([\d.]+)px;line-height:60px">(\w+)/g)];
    assert.equal(new Set(scores).size, 1); assert.equal(out.split('data-even').length - 1, n * 2); assert.equal(new Set(heads.map(m => m[1])).size, 1, 'Final matches the periods'); assert.ok(scores[0] >= 26); for (const [, size, name] of heads.slice(0, n)) assert.ok(+size * .62 * name.length < each && +size >= 24, `${n} periods: ${name} at ${size}`);
  }
});
test('every shot from 1 to 88 feet stays on the court and in its box', () => {
  for (const [w, h] of [[936, 640], [900, 700], [952, 560]]) for (let feet = 1; feet <= 88; feet++) {
    const out = DIAGRAMS.shot({ feet: String(feet) }, w, h), court = +out.match(/height:([\d.]+)px/)[1], dot = +out.match(/cy="([\d.]+)" r="22"/)[1];
    assert.ok(dot <= court && dot + 22 <= h, `${feet} ft in ${w}x${h}: dot at ${dot}, court ${court}`);
  }
});
test('hard subjects are told apart from basketball talk', () => {
  for (const t of ['Len Bias overdosed two days after the draft', 'The crash that took Kobe Bryant and Gianna', 'Hank Gathers collapsed on the court', 'Paul Pierce was stabbed 11 times', 'Reggie Lewis heart attack at practice', 'He was shot and lost his brother', 'A bus crash killed the driver', 'Bill Walton died at 71', 'The crash killed the Evansville basketball team', 'Lightning killed the Bena team', 'Drunk driver killed the Hornets guard Bobby Phills', 'Hank Gathers collapsed on defense', 'Reggie Lewis collapsed at the end of practice', 'He was found dead in his hotel', 'Dead at 41', 'A town in mourning', 'Mourning the coach', 'He went into cardiac arrest', 'Lorenzen Wright was shot', 'Ricky Berry took his own life', 'A teammate drowned in the lake', 'Rest in peace, Bill Russell', 'The manslaughter trial', "The crash killed the Hornets' Bobby Phills", 'Gunman killed the Bulls assistant coach', 'Mourning Kobe Bryant', 'Kobe Bryant dead', 'Wilt Chamberlain dead, 63', 'He was fatally shot', 'Sudden death of Reggie Lewis', 'RIP Kobe', 'The helicopter crashed in Calabasas']) assert.equal(solemn(t), true, t);
  for (const t of ['Kobe killed the Raptors with 81', 'Tatum in the dying seconds', 'Suicide drills with Coach K', 'Zion abused the rim', 'He shot and missed', 'Crash the boards', 'The defense collapsed', 'Dead ball rebound', 'The Death Lineup', 'Alonzo Mourning blocks nine', 'MOURNING: Alonzo Mourning blocked everything', 'Mourning blocks nine', 'The Bulls are dead last', 'Dead legs in the fourth', 'Dead even after three quarters', 'The Cardiac Kids', 'The ad was shot in Chicago', 'The last three was shot from 32 feet', 'The defense collapsed during the third quarter', 'The Celtics collapsed on Giannis', 'He was dead tired in the fifth', 'Dead cap money', 'Shaq murdered the rim', 'Murderers Row of centers', 'LeBron assault on the record book', 'The play died on the wing', 'Dying to win a ring', 'The grief he gives referees', 'Rip City goes wild', 'Rip Hamilton curls off three screens', 'The rip-through move', 'Defenders collapsed on Shaq', 'Killed on the glass', 'The midrange is dead', 'Memorial Coliseum', 'Drop dead gorgeous', "Mourning's block on Karl Malone"]) assert.equal(solemn(t), false, t);
});
test('money and moves are not clothes', () => {
  const look = title => lookProblem({ pillar: 'news', title, slides: [{ type: 'cover', headline: title, photo: 'photos/a.jpg' }], look: 'zine' });
  for (const t of ['The salary cap jumps 10 percent', 'Bench guard caps his comeback', 'The pump fake that fooled three teams', 'A chain of trades', 'Points in the paint', 'The New Jersey Nets move out', 'He attacks the paint', 'Phoenix gives him the boot', 'He broke the color barrier', 'Kicks out to the corner', 'Cap casualty', 'This trade suits Boston', 'A $300 million contract and the cap', 'How the cap works', 'The cap went up again', 'League raises the cap by 10%', 'The cap explained', 'Drives and kicks to the corner']) assert.doesNotMatch(look(t), /color/, t);
  for (const t of ['The hat they banned', 'The Reebok Pump', 'Gold chains and baggy suits', 'They banned the cap', 'Fined $5,000 for wearing the cap', 'The cap Bill Russell wore', 'Air Force 1', 'The Converse Weapon', 'A Puma with a dial']) assert.match(look(t), /color/, t);
});
test('a carousel opens with a cover, closes with an ending and names the right slides', () => {
  const s = (type, x = {}) => ({ type, headline: 'x', ...x });
  assert.match(rhythmProblems([s('story', { art: 'cup' }), s('number'), s('story', { art: 'bus' }), s('versus')]).join(), /Slide 1 opens.*Slide 4 closes/);
  assert.deepEqual(rhythmProblems([s('cover'), s('number')]), []);
  assert.match(rhythmProblems([s('cover'), { type: 'clip' }, s('story'), s('words'), s('number'), s('finale')]).join(), /Slides 3 and 4 are both words/);
  assert.match(rhythmProblems([s('cover', { photo: 'photos/a.jpg', cutout: 'photos/cut/a.jpg.png' }), s('story', { photo: 'photos/a.jpg' }), s('number'), s('finale')]).join(), /same photo/);
  assert.deepEqual(kindSlides([null, 'x']), [null, 'x']); assert.match(kindProblem(s('play', { rows: [['pass', 'constructor > rim']] })), /Moves are/);
});
test('the art review does not ask props and short jokes for variety', () => {
  const same = Object.fromEntries(LOOK_CRITERIA.map(c => [c.id, c.id === 'rhythm_mix' ? .1 : c.id === 'rhythm_shapes' ? .9 : c.bad ? .02 : .98]));
  assert.equal(lookGrade(same).grade, 'no'); const easy = lookGrade(same, { repeats: true }); assert.equal(easy.grade, 'yes'); assert.equal(easy.of, LOOK_CRITERIA.length - 2);
  assert.equal(repeats([{ type: 'slipCover' }, { type: 'slip' }, { type: 'slip' }, { type: 'slip' }]), true); assert.equal(repeats([{ type: 'cover' }, { type: 'finale' }]), true);
  assert.equal(repeats([{ type: 'cover' }, { type: 'story' }, { type: 'story' }, { type: 'finale' }]), false); assert.equal(repeats([{ type: 'pageCover' }, { type: 'dark' }, { type: 'quote' }, { type: 'outro' }]), false);
});
test('the sample decks follow every rule the save checks', () => {
  const { decks } = JSON.parse(readFileSync(new URL('./fixtures/look-decks.json', import.meta.url))); assert.equal(decks.length, 24);
  for (const d of decks) { assert.deepEqual(d.slides.map(kindProblem).filter(Boolean), [], d.name); assert.deepEqual(rhythmProblems(d.slides), [], d.name); d.slides.forEach((s, i) => assert.ok(slideHtml(s, { look: rankLooks(d)[0].look, handle: 'p', series: 's', fonts: '/f', asset: f => f, ...slidePosition(d.slides, i) }).length > 500)); }
});

test('Flyer uses the subject to pick a layout and preserves the source and credit', () => {
  const first = { ...deck[0], photo: 'photos/a.jpg', cutout: 'photos/cut/a.png', art: '', credit: 'Lou', big: 'FAST' };
  const slides = [first, deck[1]];
  for (const [pillar, ink] of Object.entries({ style: 'mango', spotlight: 'royal', history: 'acid', story: 'pool' })) {
    assert.equal(rankLooks({ pillar, slides }).find(l => l.look === 'flyer')?.ink, ink);
    const page = html(slides, 0, { look: 'flyer', ink });
    assert.match(page, /photos\/cut\/a.png/);
    assert.match(page, /Photo: Lou/);
    assert.match(page, /Cover &lt;words&gt;/);
    assert.match(page, /FAST/);
  }
});
