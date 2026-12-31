// Genre-specific editorial rubrics for drafts and benchmarks. They sit beside the archive's
// 100-question rubric (kept stable for reference comparisons) and ask what actually decides
// quality inside each genre, without rewarding extra slides, extra copy or arbitrary decoration.
// A criterion passes at 80% certainty. Weights inside a genre add to 100.
// Subjective, compound genre criteria are rarely above 0.8 with certainty; 0.6 keeps the
// rubric from turning every real post into "weak" while priority criteria still surface first.
export const GENRE_PASS = 0.6;

const LABELS = { meme: 'Meme', news: 'News', drama: 'Drama', ragebait: 'Ragebait', comparison: 'Comparison', history: 'Throwback' };
const c = (id, weight, q, must = false) => ({ id, weight, q, must });
const raw = {
  meme: [
    c('meme_hook', 15, 'Does the first slide land or clearly set up one specific joke that an NBA fan would recognize as funny?', true),
    c('meme_specific', 12, 'Is the joke tied to a particular real player, team, habit, quote, object or game detail rather than a generic joke that could fit any sport?'),
    c('meme_visual', 15, 'Does the photograph or clip itself carry, sharpen or complete the joke through a reaction, expression, object or context?', true),
    c('meme_synergy', 10, 'Does the caption or second slide add a new beat or implication instead of repeating the words already shown?'),
    c('meme_restraint', 12, 'Does the post stop once the joke lands, with no explanation, filler or unnecessary extra slides?'),
    c('meme_voice', 10, 'Does it sound like a funny fan talking to friends rather than a brand or an explainer?'),
    c('meme_share', 10, 'Would a basketball fan send this to a friend who follows the NBA?'),
    c('meme_human', 8, 'Does the wording avoid stiff AI phrasing, forced slang and over-polished symmetry?'),
    c('meme_accuracy', 8, 'If the joke is built on a real event, quote, stat or habit, are those details accurate? Clearly absurd fiction is not an accuracy error.', true),
  ],
  news: [
    c('news_lead', 15, 'Does the first slide lead with the specific change or development and who confirmed it, rather than background or vague hype?', true),
    c('news_fresh', 10, 'Is the post genuinely current or clearly tied to a date, without "tonight" or "tomorrow" wording that breaks later?'),
    c('news_why', 15, 'Does the post explain what the development means for the people, team or league affected?', true),
    c('news_value', 12, 'Does it add a specific angle, detail or consequence beyond repeating the headline?'),
    c('news_sources', 12, 'Are factual claims attributed to named outlets, reporters or primary sources visible in the post or sources?', true),
    c('news_rumor', 8, 'Does the post avoid presenting rumors, speculation or unsourced claims as confirmed fact?', true),
    c('news_copy', 8, 'Does the caption add context, consequence or fan insight instead of restating the slides or using wire-copy filler?'),
    c('news_media', 10, 'Does the photo or clip show the actual person, thing or event the news is about, with truthful labeling?', true),
    c('news_restraint', 5, 'Is every slide necessary, with no padding or text dump?'),
    c('news_phone', 5, 'Can the main headline and key fact be read at a glance at phone size?'),
  ],
  drama: [
    c('drama_timeline', 14, 'Do the slides put dated public actions or statements in a clear order so a reader can follow what happened?', true),
    c('drama_sides', 12, 'Does the post show what each side said or did, giving both the same factual standard?', true),
    c('drama_stakes', 10, 'Does it make clear what is at stake and why it matters?'),
    c('drama_receipts', 14, 'Does it use specific confirmed quotes, acts or documents rather than vague claims about tension?', true),
    c('drama_attribution', 10, 'Does it separate confirmed actions from reported claims, motive speculation or rumor?', true),
    c('drama_value', 10, 'Does the post add an angle or consequence beyond a simple news recap?'),
    c('drama_voice', 8, 'Does the copy sound like a sharp fan or editor rather than an AI explainer?'),
    c('drama_media', 10, 'Do the photos or clips show the actual people or moments in the story and support the narrative order?'),
    c('drama_restraint', 6, 'Does it avoid padding, repeated beats and unnecessary slides?'),
    c('drama_phone', 6, 'Are key lines readable at phone size with a clear hierarchy?'),
  ],
  ragebait: [
    c('rage_take', 14, 'Does the post commit to one clear, provocative opinion or judgment?', true),
    c('rage_arguable', 12, 'Does it give fans a specific reason to argue back rather than just saying something outrageous with no substance?', true),
    c('rage_fresh', 8, 'Is the angle or comparison genuinely interesting rather than a recycled debate?'),
    c('rage_facts', 14, 'Are every real statistic, event, quote and claim accurate and verifiable as written?', true),
    c('rage_reason', 12, 'Does the post supply a concrete reason, evidence or clearly playful logic for the take?', true),
    c('rage_absurd', 8, 'Is exaggeration or absurdity clearly playful rather than a fabricated factual claim?', true),
    c('rage_bounds', 8, 'Does the conflict target opinions, decisions, performances or fan behavior rather than someone\'s body, family, injury or identity?', true),
    c('rage_voice', 8, 'Does it sound like a real fan with a strong take rather than clickbait or AI outrage?'),
    c('rage_media', 8, 'Does the image or clip make the argument stronger or more shareable?'),
    c('rage_restraint', 8, 'Is it concise without padding or repetitive slides?'),
  ],
  comparison: [
    c('comp_criterion', 14, 'Does the comparison name and use one clear, relevant criterion or test?', true),
    c('comp_fair', 12, 'Are the two sides compared on fair terms, with roles, minutes, era, sample size or equivalent conditions acknowledged?', true),
    c('comp_evidence', 14, 'Does the post give concrete numbers, moments or examples that actually decide or illuminate the comparison?', true),
    c('comp_contrast', 10, 'Does it surface a real difference or surprising commonality rather than restating obvious reputations?'),
    c('comp_verdict', 8, 'Does the ending deliver a clear verdict, score or payoff that resolves the comparison?'),
    c('comp_copy', 8, 'Does the caption or writing add a sharp insight rather than repeat the slide data?'),
    c('comp_media', 12, 'Do the photos or clips put both subjects on equal visual footing and show the relevant action or object?', true),
    c('comp_original', 8, 'Is the framing fresh rather than a widely recycled comparison?'),
    c('comp_restraint', 8, 'Is every slide necessary, without data dumps or explanation overhead?'),
    c('comp_phone', 6, 'Are the numbers and names large enough to compare at a glance on a phone?'),
  ],
  history: [
    c('hist_overlooked', 16, 'Does the post open on a specific overlooked detail, moment or human detail rather than a Wikipedia-style recap?', true),
    c('hist_dated', 10, 'Are dates, era details, names, teams and numbers accurate to the period and checked?', true),
    c('hist_scene', 14, 'Does the post rebuild the moment in order with concrete scene details and a clear turn?', true),
    c('hist_meaning', 10, 'Does it end on a consequence, meaning or payoff the box score misses?', true),
    c('hist_evidence', 10, 'Are key claims supported by dated accounts or sources and kept distinct from speculation?'),
    c('hist_media', 12, 'Do the photos or clips use authentic period or archive imagery, labeled archive when not the exact event, with credit?', true),
    c('hist_voice', 8, 'Does it sound like a fan or editor with genuine interest rather than a textbook or AI history narrator?'),
    c('hist_copy', 8, 'Does the caption add a thought or detail beyond repeating the slides?'),
    c('hist_restraint', 6, 'Does every slide earn its place without repetition or padding?'),
    c('hist_phone', 6, 'Is the archive imagery clear and the main text readable at phone size?'),
  ],
};

const ADVICE = {
  meme_hook: 'Make the joke specific and immediate on the cover.', meme_specific: 'Tie the joke to one real detail instead of a generic type.', meme_visual: 'Choose the reaction/object that is the joke and keep it clear.', meme_synergy: 'Let the caption add a new beat instead of repeating the slide.', meme_restraint: 'Stop as soon as the joke lands.', meme_voice: 'Write it how a funny fan would say it out loud.', meme_share: 'Give a fan a reason to send it to one specific friend.', meme_human: 'Replace stiff or template phrasing with plain specific words.', meme_accuracy: 'Check the real premise or make the fiction unmistakable.',
  news_lead: 'Put the confirmed change and attribution on the cover.', news_fresh: 'Anchor the story to a date and cut relative time words.', news_why: 'Add what the change means for the people affected.', news_value: 'Find a detail or consequence beyond the headline.', news_sources: 'Name the outlet/reporter or show the primary document.', news_rumor: 'Attribute uncertainty precisely and drop unsupported claims.', news_copy: 'Make the caption add context, not a recap.', news_media: 'Use an image of the actual event/subject with a truthful label.', news_restraint: 'Cut any slide that adds no new fact.', news_phone: 'Enlarge or shorten the headline so the key fact reads instantly.',
  drama_timeline: 'Order the beats by dated actions and statements.', drama_sides: 'Show what each side did or said on equal terms.', drama_stakes: 'Say what is at stake for the people involved.', drama_receipts: 'Replace vague tension with a specific quote, act or document.', drama_attribution: 'Separate confirmed acts from reported claims and motives.', drama_value: 'Add the consequence or angle beyond a recap.', drama_voice: 'Use short declarative fan/editor lines, not melodrama.', drama_media: 'Match each image to the beat and its subject.', drama_restraint: 'Cut repeated beats and filler.', drama_phone: 'Simplify hierarchy and enlarge key text.',
  rage_take: 'State one unmistakable take in one line.', rage_arguable: 'Give a specific, debatable reason, not empty outrage.', rage_fresh: 'Find a fresher comparison or angle.', rage_facts: 'Verify every real stat, quote and claim before saving.', rage_reason: 'Show the concrete reason or clearly playful logic.', rage_absurd: 'Make deliberate exaggeration read as a joke, not a false fact.', rage_bounds: 'Aim the conflict at the take, not a person\'s body, family or injury.', rage_voice: 'Sound like a sharp fan, not outrage bait.', rage_media: 'Use the exact image/moment that makes the take land.', rage_restraint: 'Cut padding and repeated points.',
  comp_criterion: 'Name one clear test on the cover.', comp_fair: 'Match conditions and acknowledge differences in role, minutes or era.', comp_evidence: 'Use concrete comparable numbers or moments.', comp_contrast: 'Show the non-obvious difference.', comp_verdict: 'Land a clear verdict or payoff.', comp_copy: 'Add a sharp insight in the caption, not a recap.', comp_media: 'Give both sides equal visual footing.', comp_original: 'Reframe the comparison in a fresher way.', comp_restraint: 'Cut the data dump and keep one beat per slide.', comp_phone: 'Make values and names readable at a glance.',
  hist_overlooked: 'Lead with the overlooked specific detail, not a biography summary.', hist_dated: 'Verify dates, names, teams and era details.', hist_scene: 'Rebuild the moment in concrete ordered beats.', hist_meaning: 'End on the consequence the box score misses.', hist_evidence: 'Add dated sourcing and separate it from speculation.', hist_media: 'Use authentic archive images and label archive clearly.', hist_voice: 'Sound like an interested fan/editor, not a textbook.', hist_copy: 'Add a thought beyond the slides in the caption.', hist_restraint: 'Cut slides that do not advance the story.', hist_phone: 'Keep archive images clear and type readable.',
};

for (const [genre, rows] of Object.entries(raw)) {
  const sum = rows.reduce((n, row) => n + row.weight, 0);
  if (sum !== 100) throw new Error(`The ${genre} rubric weights add to ${sum}, not 100.`);
}

export const GENRE_RUBRIC = Object.fromEntries(Object.entries(raw).map(([genre, rows]) => [genre, {
  id: genre, label: LABELS[genre], criteria: rows.map(row => ({ ...row, group: row.id.split('_')[0], advice: ADVICE[row.id] || 'Fix this before the next revision.' })),
  must: rows.filter(row => row.must).map(row => row.id),
  weights: Object.fromEntries(rows.map(row => [row.id, row.weight])),
}]));

export const genreKey = value => {
  const key = String(value || '').toLowerCase();
  if (key === 'throwback') return 'history';
  return Object.hasOwn(GENRE_RUBRIC, key) ? key : null;
};
export const genreRubric = value => { const key = genreKey(value); return key ? GENRE_RUBRIC[key] : null; };

/** Jev noul questions for one genre. */
export function genreQuestions(value) {
  const rubric = genreRubric(value);
  if (!rubric) return {};
  return Object.fromEntries(rubric.criteria.map(row => ['g_' + row.id, { type: 'noul', instructions: row.q }]));
}

/** Grade Jev probabilities keyed by question id or criterion id. */
export function gradeGenre(value, probabilities = {}) {
  const rubric = genreRubric(value);
  if (!rubric) return null;
  const lookup = id => probabilities['g_' + id] ?? probabilities[id];
  const rows = rubric.criteria.map(row => {
    const p = lookup(row.id);
    if (!Number.isFinite(p) || p < 0 || p > 1) throw new Error(`Invalid genre judgment for ${row.id}`);
    return { ...row, p, met: p >= GENRE_PASS - 1e-9 };
  });
  const total = rows.reduce((n, row) => n + row.weight, 0);
  const earned = rows.filter(row => row.met).reduce((n, row) => n + row.weight, 0);
  const score = Math.round(earned * 100 / total);
  const missedMust = rows.filter(row => row.must && !row.met);
  const grade = missedMust.length === 0 && score >= 65 ? 'strong' : missedMust.length <= 2 && score >= 45 ? 'fair' : 'weak';
  const feedback = [...missedMust, ...rows.filter(row => !row.met && !row.must).sort((a, b) => b.weight - a.weight)]
    .slice(0, 5).map(row => row.advice);
  return { id: rubric.id, label: rubric.label, score, grade, met: rows.filter(row => row.met).length, of: rows.length,
    failedMust: missedMust.map(row => row.id), missed: rows.filter(row => !row.met).map(row => row.id),
    dimensions: rows.map(({ id, weight, p, met, must }) => ({ id, weight, p: +p.toFixed(3), met, must })), feedback };
}

/** Compact rubric text for prompts. */
export function rubricPrompt(value) {
  const rubric = genreRubric(value);
  if (!rubric) return '';
  return `${rubric.label} rubric (100 points, * means must-pass):\n` +
    rubric.criteria.map(row => `- ${row.must ? '*' : ''}${row.q} (${row.weight} pts)`).join('\n');
}

// Phone checks focus on what a person can actually see at feed width. Subjective "template"
// judgments are left to the art review; the swipe prompt only applies to decks long enough to have a real middle.
export const PHONE_PASS = 0.65;
export const PHONE_CRITERIA = [
  { id: 'phone_cover', q: 'At the size of a small profile thumbnail, can you still read the main words or immediately understand the main visual hook on the cover?', weight: 20, advice: 'Simplify the cover: fewer, bigger words and one clear focal point.' },
  { id: 'phone_read', q: 'Is all important text on the slides comfortably legible at phone width without zooming?', weight: 18, advice: 'Shorten copy or enlarge type so every important line reads at phone width.' },
  { id: 'phone_stop', q: 'Would a basketball fan scrolling their feed stop on this cover?', weight: 18, advice: 'Make the cover promising or surprising in one glance, not a plain title card.' },
  { id: 'phone_swipe', q: 'Does the first slide give a specific reason to swipe to the next slide?', weight: 12, advice: 'Open a question, promise or comparison the next slide actually pays off.' },
  { id: 'phone_share', q: 'Would a fan send this post to a friend?', weight: 14, advice: 'Sharpen the angle or joke until one specific fan comes to mind.' },
  { id: 'phone_media', q: 'Does the main photograph or clip make the idea stronger rather than just decorate it?', weight: 16, advice: 'Replace the photo or choose a frame that adds evidence, emotion or the joke itself.' },
  { id: 'phone_clutter', q: 'Is there unnecessary writing, design or decoration that weakens the post?', weight: 14, bad: true, advice: 'Cut decorative elements, badges or extra copy that do not carry meaning.' },
  { id: 'phone_human', q: 'Would you believe a person made this rather than a generic AI content system?', weight: 14, advice: 'Replace generic phrasing and over-symmetrical composition with specific human choices.' },
];
const phoneRows = ({ single = false, slides = 1 } = {}) => PHONE_CRITERIA.filter(row => !(row.id === 'phone_swipe' && (single || slides < 3)));
export function phoneQuestions({ single = false, slides = 1 } = {}) {
  return Object.fromEntries(phoneRows({ single, slides }).map(row => [row.id, { type: 'noul', instructions: row.q }]));
}
export function gradePhone(probabilities = {}, { single = false, slides = 1 } = {}) {
  const rows = phoneRows({ single, slides }).map(row => {
    const p = probabilities[row.id];
    if (!Number.isFinite(p) || p < 0 || p > 1) throw new Error(`Invalid phone review judgment for ${row.id}`);
    return { ...row, p, met: row.bad ? p <= 1 - PHONE_PASS + 1e-9 : p >= PHONE_PASS - 1e-9 };
  });
  const total = rows.reduce((n, row) => n + row.weight, 0);
  const earned = rows.filter(row => row.met).reduce((n, row) => n + row.weight, 0);
  return { score: Math.round(earned * 100 / total), met: rows.filter(row => row.met).length, of: rows.length,
    missed: rows.filter(row => !row.met).map(row => row.id), feedback: rows.filter(row => !row.met).sort((a, b) => b.weight - a.weight).slice(0, 4).map(row => row.advice),
    probabilities: Object.fromEntries(rows.map(row => [row.id, +row.p.toFixed(3)])) };
}
