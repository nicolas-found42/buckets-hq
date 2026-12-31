import test from 'node:test';
import assert from 'node:assert/strict';
import { db } from './helper.mjs';

const { profileToEvidenceRecords, summarizeProfile } = await import('../lib/player-profile.mjs');
const { splitEvidence } = await import('../lib/idea-evidence.mjs');
const player = { name: 'Test Wing', personId: 94000, found: true, bio: {} };
const url = 'https://example.org/interview';

function save(facts) {
  db.savePlayerProfile({
    profileKey: 'person:94000', playerName: player.name, personId: player.personId,
    profile: { ...player, terminal: {
      ref: { facts, tagline: 'Unreviewed tagline' },
      comentionStories: { Rival: { story: 'Unreviewed relationship', sampleUrl: url } },
    } },
  });
}

test('unverified dossier material stays out of evidence and writing summaries', () => {
  save({
    Tactics: { text: 'Unsupported', url, jevCheck: { verdict: 'unsupported' } },
    'Public contrast': { text: 'Partial', url, jevCheck: { verdict: 'partial' } },
    'Self 1': { text: 'Biographical record', url, offlineFallback: true, verbatim: false },
    'Signature move': { text: 'Legacy claim', url, jevCheck: { verdict: 'supports' } },
    'Claim 1': { text: 'Invented', url, detail: 'VERIFIED' },
  });
  const { candidates } = splitEvidence(profileToEvidenceRecords(player));
  assert.deepEqual(candidates, []);
  const summary = summarizeProfile(player).savedDossier;
  for (const key of ['tagline', 'signatureMove', 'topQuote', 'publicContrast', 'topMyth']) assert.ok(!summary?.[key]);
});

const { stage6VerifyAndAudit, populateProfileWithPipeline, buildDeterministicFallback } =
  await import('../lib/player-jev-pipeline.mjs');
const { setProfileLlmRunner } = await import('../lib/profile-llm.mjs');
const { evidenceStatus } = await import('../dashboard/player-slots.js');
const quote = 'I always watched the defense first.';
const source = { title: 'Interview', id: 'S1', url, text: 'Test Wing said, “' + quote + '”' };
const other = { title: 'Practice', id: 'S2', url: url + '-other', text: 'The team practiced late.' };
const manifest = new Map([['S1', source], ['S2', other]]);
const telemetry = () => ({ jevStages: [], jevCalls: 0, verifiedSlots: 0 });
const claim = () => ({ text: quote, speaker: player.name, url, autoPopulated: true, verbatim: true });

test('short, misplaced and unattributed quotations fail even without a verifier', async () => {
  const facts = {
    'Self 1': { ...claim(), url: other.url },
    'Self 2': { ...claim(), text: 'I quit.' },
    'Witness 1': { ...claim(), speaker: 'Other Guard' },
  };
  await stage6VerifyAndAudit(player, {}, facts, manifest, null, telemetry());
  for (const f of Object.values(facts)) assert.equal(f.verbatim, false);
});

function support(state, questions) {
  return { answers: Object.fromEntries(Object.entries(questions).map(([key, q]) => [key,
    q.type === 'noul' ? { type: 'noul', noul: 0.01 } : {
      type: 'choice', choice: 'supports', confidence: 1,
      probabilities: { supports: 1, unsupported: 0, partial: 0, contradicts: 0 },
    },
  ])) };
}

test('the last batch gets checked and a verified quote is bound to the checked words', async () => {
  const facts = Object.fromEntries(Array.from({ length: 20 }, (_, i) => ['Entry '+i, claim()]));
  facts['Self 1'] = claim();
  await stage6VerifyAndAudit(player, {}, facts, manifest, support, telemetry());
  assert.equal(Object.values(facts).filter(f => evidenceStatus(f) === 'Verified').length, 21);
  save(facts);
  assert.equal(summarizeProfile(player).savedDossier.topQuote, quote);
  assert.match(profileToEvidenceRecords(player)[0].text, /watched the defense/);
  facts['Self 1'].text = 'Changed words';
  save(facts);
  assert.equal(summarizeProfile(player).savedDossier.topQuote, '');
});

test('a failed check resumes on update without a second writing call or source ID reuse', async () => {
  const facts = { 'Self 1': claim() };
  await stage6VerifyAndAudit(player, {}, facts, manifest, () => { throw Error('offline'); }, telemetry());
  const refreshed = await populateProfileWithPipeline({
    profile: player, stats: {}, mentions: [], existingFacts: structuredClone(facts),
    sectionsToRun: [], allowExternal: false, jevAsk: support,
  });
  assert.equal(evidenceStatus(refreshed.facts['Self 1']), 'Verified');
  assert.equal(refreshed.facts['Self 1'].jevCheck.url, url);
});

test('an unknown source ID cannot cite the first source or supply a quotation', async t => {
  setProfileLlmRunner(async () => ({ data: { slots: {
    'Self 1': { text: 'These words are fabricated', sourceId: 'S666', verbatim: true },
  } } }));
  t.after(() => setProfileLlmRunner(null));
  const result = await populateProfileWithPipeline({
    profile: player, stats: {}, mentions: [], sectionsToRun: ['voice_history'],
    jevAsk: async () => { throw Error('offline'); }, allowExternal: false,
  });
  assert.doesNotMatch(result.facts['Self 1'].text, /fabricated/);
  assert.ok(!result.facts['Self 1'].verbatim);
});

test('missing records yield context without invented personal ratings or myth verdicts', () => {
  const { facts } = buildDeterministicFallback(player, {}, [source]);
  for (const fact of Object.values(facts)) {
    assert.equal(fact.score, undefined);
    assert.notEqual(fact.detail, 'VERIFIED');
  }
  assert.doesNotMatch(facts['Claim 3'].text, /role efficiency/);
});

test('a checked paraphrase cannot turn into a verified direct quote on reload', async () => {
  const facts = { 'Self 1': { ...claim(), verbatim: false } };
  await stage6VerifyAndAudit(player, {}, facts, manifest, support, telemetry());
  facts['Self 1'].verbatim = true;
  save(facts);
  assert.equal(summarizeProfile(player).savedDossier.topQuote, '');
});

test('a missing myth audit cannot promote a model verdict even with a supporting passage', async () => {
  const facts = { 'Claim 1': { text: 'Career high', detail: 'VERIFIED', autoPopulated: true, url } };
  await stage6VerifyAndAudit(player, {}, facts, manifest, (state, questions) => {
    if (state.claims) throw Error('myth check timed out');
    return support(state, questions);
  }, telemetry());
  assert.equal(evidenceStatus(facts['Claim 1']), 'Pending');
});

test('legacy entries resume against a matching URL on a quiet update', async () => {
  const facts = { Tactics: { text: 'Watched the defense', autoPopulated: true, url, sourceId: 'S1',
    jevCheck: { verdict: 'supports' } } };
  const result = await populateProfileWithPipeline({
    profile: player, stats: {}, mentions: [], existingFacts: facts, expandedSources: [other, source],
    sectionsToRun: [], allowExternal: false, jevAsk: support,
  });
  assert.equal(result.facts.Tactics.jevCheck.excerpt, source.text);
});

test('no behavioral rating when Jev lacks evidence, even if a writer supplies a number', async t => {
  const label = 'Leadership · Quiet ↔ Vocal';
  setProfileLlmRunner(async () => ({ data: { slots: {
    [label]: { text: 'Quiet', sourceId: 'S1', score: 42 },
  } } }));
  t.after(() => setProfileLlmRunner(null));
  const result = await populateProfileWithPipeline({
    profile: player, stats: {}, mentions: [], sectionsToRun: ['persona'],
    jevAsk: async () => { throw Error('offline'); }, allowExternal: false,
  });
  assert.equal(result.facts[label].score, undefined);
});

test('a failed middle batch retries only its own passages after other batches finish', async () => {
  const facts = Object.fromEntries(Array.from({ length: 19 }, (_, i) => ['Entry '+i, claim()]));
  let calls = 0;
  await stage6VerifyAndAudit(player, {}, facts, manifest, (state, questions) => {
    if (++calls === 2) throw Error('provider timeout');
    return support(state, questions);
  }, telemetry());
  assert.equal(evidenceStatus(facts['Entry 18']), 'Verified');
  const retried = [];
  await stage6VerifyAndAudit(player, {}, facts, new Map(), (state, questions) => {
    retried.push(...Object.values(state.checks).map(check => check.slot));
    return support(state, questions);
  }, telemetry());
  assert.deepEqual(retried, Array.from({ length: 9 }, (_, i) => 'Entry '+(9+i)));
  assert.ok(Object.values(facts).every(f => evidenceStatus(f) === 'Verified'));
});

test('an exact excerpt keeps the full quotation and attribution for verification', async () => {
  const text = 'Test Wing said, “I always watched the defense first before deciding where to pass.”';
  const sources = new Map([['S1', { ...source, text }]]);
  const facts = {
    'Self 1': { ...claim(), text: 'I always watched the defense first' },
    'Self 2': { ...claim(), text: 'watched the defense' },
    'Self 3': { ...claim(), text: 'watched the def' },
  };
  await stage6VerifyAndAudit(player, {}, facts, sources, support, telemetry());
  for (const key of ['Self 1', 'Self 2']) {
    assert.equal(evidenceStatus(facts[key]), 'Verified');
    assert.equal(facts[key].jevCheck.excerpt, text);
  }
  assert.equal(evidenceStatus(facts['Self 3']), 'Unsupported');
});

test('attribution stays outside the quotation and prose is not quotable', async () => {
  const text = 'Test Wing watched the defense. “I saw Test Wing play,” said Other Guard.';
  const sources = new Map([['S1', { ...source, text }]]);
  const facts = {
    'Self 1': { ...claim(), text: 'watched the defense' },
    'Witness 1': { ...claim(), speaker: 'Other Guard', text: 'saw Test Wing' },
    'Witness 2': { ...claim(), speaker: 'Wing play', text: 'I saw' },
  };
  await stage6VerifyAndAudit(player, {}, facts, sources, support, telemetry());
  assert.equal(evidenceStatus(facts['Self 1']), 'Unsupported');
  assert.equal(evidenceStatus(facts['Witness 1']), 'Verified');
  assert.equal(evidenceStatus(facts['Witness 2']), 'Unsupported');
});

test('literal punctuation and the rest of the sentence survive a pending excerpt check', async () => {
  const text = '"We tried it (twice) but it failed both times," Test Wing said.';
  const sources = new Map([['S1', { ...source, text }]]);
  const facts = { 'Self 1': { ...claim(), text: 'tried it (twice)' } };
  await stage6VerifyAndAudit(player, {}, facts, sources, null, telemetry());
  assert.equal(evidenceStatus(facts['Self 1']), 'Pending');
  await stage6VerifyAndAudit(player, {}, facts, new Map(), (state, questions) => {
    assert.equal(state.checks.k0.source_excerpt, text);
    return support(state, questions);
  }, telemetry());
  assert.equal(evidenceStatus(facts['Self 1']), 'Verified');
  assert.equal(facts['Self 1'].jevCheck.excerpt, text);
});
