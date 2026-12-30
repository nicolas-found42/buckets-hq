import test from 'node:test';
import assert from 'node:assert/strict';
import './helper.mjs';
const { openLines, verify, reviewIssue, reviewChecks } = await import('../lib/review.mjs');

const sources = [{ url: 'https://www.basketball-reference.com/players/t/tabusyu01.html' }, { url: 'https://www.basketball-reference.com/players/m/mingya01.html' }];
const open = async url => ({ text: 'Basketball-Reference Player Profile: ' + (url.includes('tabusyu')
  ? 'Yuta Tabuse\nBio: Position: Point Guard · 5-9, 165lb'
  : 'Yao Ming\nBio: Position: Center · 7-6, 310lb') });
const pick = (choice, score = .99) => ({ type: 'choice', choice, probabilities: { [choice]: score } });

// Script the provider boundary, then check what actually reaches the evidence pass.
function reviewer(examples, seen) {
  return async (state, questions) => {
    const answers = {};
    for (const [key, q] of Object.entries(questions)) {
      const wording = q.instructions.wording;
      const [kind, outcome, confidence] = examples[wording] || [];
      if (key.startsWith('kind')) answers[key] = pick(kind);
      if (key.startsWith('scope')) answers[key] = { type: 'noul', noul: outcome ? .99 : .01 };
      if (key.startsWith('copy')) {
        seen.push({ wording, state, options: Object.keys(q.criteria) });
        answers[key] = pick(outcome || 'creative', confidence);
      }
    }
    return { answers };
  };
}

test('imagined possessions, predictions and timed fan challenges need no game record', async () => {
  const examples = {
    'Made-up 2-on-2.': ['scenario'],
    'Tabuse on Yao, or Yao on Tabuse?': ['prompt'],
    'Rui screens, pops.': ['scenario'],
    'China wins.': ['prediction'],
    'Japan gets the quickness.': ['opinion'],
    'Would you take one post-up or 30 seconds chasing Tabuse?': ['prompt'],
    'The rim needs a vacation.': ['opinion'],
    'Call this switch “the elevator”.': ['opinion'],
    'First to 10 rebounds wins.': ['scenario'],
  };
  const post = { production: {}, slides: Object.keys(examples).map(headline => ({ headline })) };
  const seen = [];
  post.verification = await verify(post, reviewer(examples, seen));
  assert.deepEqual(seen, []);
  assert.deepEqual(post.verification.items.map(x => x.claims[0].kind), Object.values(examples).flat());
  assert.equal(reviewIssue(post), '');
});

test('one fictional game can have supported facts, a wrong calculation and a questionable quote', async () => {
  const post = { production: {}, sources, slides: [
    { tag: 'Made-up 2-on-2', headline: '+81 vs +86' },
    { number: '23', label: 'inches between Tabuse and Yao', body: 'Yi screens. Tabuse is listed at 5-9.' },
    { headline: 'China wins.', body: 'Rui said, “It was easy. We played them yesterday.”' },
  ], caption: 'Would you pick Yao after his 100-point NBA game?' };
  const examples = {
    'Made-up 2-on-2': ['scenario'], '+81 vs +86': ['codes', 'insufficient'],
    'Yi screens.': ['scenario'], 'Tabuse is listed at 5-9.': ['measurement', 'supported'],
    '23 inches between Tabuse and Yao': ['calculation', 'conflict'],
    'China wins.': ['prediction'], [post.slides[2].body]: ['quote', 'insufficient'],
    [post.caption]: ['statistic', 'supported', .58],
  };
  const seen = [];
  post.verification = await verify(post, reviewer(examples, seen), open);
  assert.equal(seen.length, 5);
  assert.match(seen[0].state.conversions[0], /90 in.*69 in.*21 inches/);
  assert.ok(seen.every(q => q.state.carousel[0].text.includes('Made-up')));
  const checks = reviewChecks(post.verification.items);
  assert.deepEqual(checks.map(c => c.result), ['insufficient', 'conflict', 'insufficient', 'ambiguous']);
  assert.equal(checks[1].wording, '23 inches between Tabuse and Yao');
  assert.equal(checks[2].wording, post.slides[2].body);
  assert.doesNotMatch(JSON.stringify(checks), /basketball-reference|Bio:/);
  assert.match(reviewIssue(post), /Slide 2/);
});

test('quotes and listed heights cannot become free passes through a creative label or missing records', async () => {
  const post = { production: {}, slides: [{ quote: 'We won.', name: 'Pat' }, { tag: '+81 vs +86' }], caption: 'A guard listed at 5-9.' };
  const seen = [];
  post.verification = await verify(post, reviewer({ '“We won.” — Pat': ['opinion'], '+81 vs +86': ['prompt'], [post.caption]: ['scenario'] }, seen));
  assert.equal(seen.length, 3);
  assert.deepEqual(post.verification.items.map(i => i.claims[0].kind), ['quote', 'codes', 'measurement']);
  assert.ok(seen.every(q => !q.options.includes('supported') && !q.options.includes('conflict')));
  assert.ok(reviewIssue(post));
  post.verification = await verify(post, async () => { throw Error('Budget reached'); });
  assert.match(reviewIssue(post), /incomplete/);
});

test('removing a fictional setup invalidates a previously creative outcome', async () => {
  const post = { production: {}, slides: [{ headline: 'China wins.' }], caption: 'Imagine a game.' };
  post.verification = await verify(post, reviewer({ 'China wins.': ['prediction'], 'Imagine a game.': ['scenario'] }, []));
  assert.equal(reviewIssue(post), '');
  post.caption = 'Yesterday.';
  const seen = [];
  post.verification = await verify(post, reviewer({ 'China wins.': ['fact', 'insufficient'], 'Yesterday.': ['fact', 'insufficient'] }, seen));
  assert.equal(seen[0].wording, 'China wins.');
  assert.match(reviewIssue(post), /stronger evidence/);
});

// Answers by claim and by record, so a test can say which page settles which line.
const judge = ({ kind = {}, first = {}, pages = {}, asked = [] }) => async (state, questions) => ({ answers: Object.fromEntries(Object.entries(questions).map(([key, q]) => {
  if (q.type === 'noul') return [key, { type: 'noul', noul: .9 }];
  const { wording } = q.instructions;
  if (key.startsWith('kind')) return [key, pick(kind[wording] || 'fact')];
  if (key.startsWith('copy')) {
    const [choice, probabilities] = first[wording] || ['supported', { supported: .99 }];
    return [key, { type: 'choice', choice, probabilities }];
  }
  const record = state.records[+key.slice(4)];
  asked.push([wording, record.url]);
  return [key, pick(record.url === pages[wording] ? 'supports' : 'says_nothing')];
})) });
const nothing = ['insufficient', { insufficient: .97 }];

test('a line both checks read as a joke is settled, but a report or a quote never is', async () => {
  const joke = ['creative', { creative: .98, supported: .01 }], torn = ['supported', { supported: .55, creative: .43, insufficient: .02 }];
  const post = { production: {}, sources: [{ url: 'https://example.org/a/b' }], slides: [{ headline: 'Do not refreeze.' }, { headline: 'Is he done in Denver?' }, { headline: 'He beat them to it.' }], caption: 'Pat said "we were never worried about it"' };
  post.verification = await verify(post, judge({
    kind: { 'Do not refreeze.': 'opinion', 'Is he done in Denver?': 'prompt', [post.caption]: 'opinion' },
    first: { 'Do not refreeze.': joke, 'Is he done in Denver?': torn, 'He beat them to it.': joke, [post.caption]: joke },
  }), async () => ({ text: 'Nothing useful.' }));
  assert.deepEqual(post.verification.items.map(i => i.result), ['opinion', 'opinion', 'ambiguous', 'ambiguous']);
  assert.deepEqual(openLines(post).map(l => l.where), ['Slide 3', 'Caption']);
});

test('a line the cited pages miss is settled by pages already found, and that page joins the sources', async () => {
  const [cited, opened, lead, other] = ['cited', 'opened', 'lead', 'other'].map(x => `https://${x}.com/story/one`);
  const line = 'Gordon recruited him over dinner.', reads = [], searches = [];
  const post = { slides: [], caption: line, sources: [{ label: 'Cited', url: cited }],
    production: { opened: [{ url: opened, title: 'Opened' }, { url: 'https://x.com/someone/status/1' }], brief: { leads: [{ kind: 'News', url: lead }], others: [{ kind: 'Web', url: other }] } } };
  const find = async q => { searches.push(q); return { results: [] }; };
  const read = async url => { reads.push(url); return { title: 'Dinner in Denver', text: 'Gordon recruited him over dinner in August. ' + url }; };
  const asked = [];
  const { sources, ...verification } = await verify(post, judge({ first: { [line]: nothing }, pages: { [line]: lead }, asked }), read, { find });
  assert.deepEqual(sources, [{ label: 'Cited', url: cited }, { label: 'Dinner in Denver', url: lead }]);
  assert.deepEqual(new Set(reads), new Set([cited, opened, lead, other]), 'a social post is never evidence');
  assert.deepEqual(searches, [], 'nothing is searched while a found page settles the line');
  assert.equal(asked[0][1], cited);
  Object.assign(post, { sources, verification });
  assert.equal(reviewIssue(post), '');
  // The added page is part of the checked version, so nothing is paid for twice.
  const again = await verify(post, async () => { throw Error('should reuse the saved check'); }, read, { find });
  assert.ok(again.items.every(i => i.result === 'supported'));
});

test('a search is the last step, numbers never rest on an article, and a lost request stays unchecked', async () => {
  const line = 'He called the trade a surprise.', number = 'He averaged 31 points in March.', page = 'https://found.com/story/two';
  const searches = [], post = { production: {}, subject: 'Pat', slides: [{ headline: number }], caption: line, sources: [] };
  const find = async q => { searches.push(q); return { results: [{ url: page, title: 'Found' }, { url: 'https://www.reddit.com/r/nba/1' }] }; };
  const read = async () => ({ title: 'Found', text: line + ' ' + number });
  const { sources, ...verification } = await verify(post, judge({ kind: { [number]: 'statistic' }, first: { [line]: nothing, [number]: nothing }, pages: { [line]: page, [number]: page } }), read, { find });
  assert.deepEqual(searches, ['Pat ' + line]);
  assert.deepEqual(sources, [{ label: 'Found', url: page }]);
  assert.deepEqual(verification.items.map(i => i.result), ['insufficient', 'supported']);
  searches.length = 0;
  const failed = await verify(post, async () => { throw Error('Budget reached'); }, read, { find });
  assert.ok(failed.items.every(i => i.result === 'unchecked'));
  assert.deepEqual(searches, []);
});

test('a message slip is read as a slip, without its names and tick boxes standing alone', async () => {
  const post = { production: {}, caption: 'Hi.', slides: [{ type: 'slip', to: 'DeMar', from: 'The second half', message: 'We started without you. Final: 132-110.', checks: ['Please call'] }] };
  post.verification = await verify(post, judge({}));
  assert.deepEqual(post.verification.items[0].claims.map(c => c.text), ['Message slip to DeMar from The second half', 'We started without you.', 'Final: 132-110.']);
});
