import { isKind, rhythmProblems } from './looks.mjs';
// Shared by the writers, the daily run and Studio. Editorial suggestions never block approval.
const key = value => String(value ?? '').normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const broad = new Set(['nba', 'basketball', 'hoops', 'sports', 'nbaculture', 'nbamemes', 'nbanews', 'nbahistory', 'nbathrowback', 'onthisday', 'viral', 'fyp', 'explore', 'explorepage', 'trending', 'reels']);
// Phrases that mark a post as filled in from a template.
const STOCK = /\b(here['’]s (?:why|the thing|what)|the reality|let that sink in|level up|game[- ]changer|buckle up|the truth about|you won['’]t believe|what they don['’]t tell you|built different|say less|and that['’]s (?:okay|the point)|a thread|a testament to|the rest is history|different breed|changed the game forever|what a time to be alive)\b/i;
const words = value => String(value || '').trim().split(/\s+/).filter(Boolean).length;

// Patterns that make sports copy read like generated filler rather than a person talking.
// Used as advisory notes and ranking penalties, never as a factual check.
export const AI_TELL_PATTERNS = [
  [/\b(?:it'?s|it is) not just\b/i, 'Forced "not just X" contrast'],
  [/\bmore than just\b/i, '"More than just" cliché'],
  [/\b(?:isn'?t|is not) just\b/i, 'Forced "not just" contrast'],
  [/\ba testament to\b/i, '"A testament to" cliché'],
  [/\bin a world where\b/i, '"In a world where" opener'],
  [/\bhere'?s (?:why|the thing|what)\b/i, '"Here\'s why/the thing" template'],
  [/\bthe (?:reality|truth) is\b/i, '"The reality/truth is" template'],
  [/\blet that sink in\b/i, '"Let that sink in" filler'],
  [/\b(?:at the end of the day|when all is said and done)\b/i, 'Filler transition'],
  [/\b(?:you won'?t believe|what happens next|wait for it)\b/i, 'Engagement-bait teaser'],
  [/\b(?:and that'?s (?:the point|the beauty|what makes|why))\b/i, 'Explainer wrap-up'],
  [/\b(?:becomes a problem|tells you everything you need to know|speaks volumes|a reminder that)\b/i, 'AI-style editorializing'],
  [/\b(?:some people say|many fans argue|so-called)\b/i, 'Vague strawman'],
  [/\b(?:literally|honestly|genuinely)\b/gi, 'Overused intensifier'],
];
export function aiTells(text) {
  const value = String(text || '');
  return [...new Set(AI_TELL_PATTERNS.filter(([re]) => { re.lastIndex = 0; return re.test(value); }).map(([, label]) => label))];
}
export function voiceTells({ caption = '', slides = [] } = {}) {
  const shown = slides.filter(s => s && typeof s === 'object');
  const text = [caption, ...shown.flatMap(s => [s.headline, s.body, s.quote, s.label, s.message])].filter(Boolean).join('\n');
  const notes = [];
  const tells = aiTells(text);
  if (tells.length) notes.push(`Possible AI/template phrasing: ${tells.slice(0, 3).join('; ')}. Say the specific thing instead.`);
  if ((String(caption).match(/—/g) || []).length >= 2) notes.push('Too many em dashes. A period or comma sounds more like a person.');
  if ((String(caption).match(/\b(?:literally|honestly|genuinely)\b/gi) || []).length >= 2) notes.push('Trim repeated intensifiers; let the detail carry the emphasis.');
  if (shown.length > 3 && shown.every(s => s.type === 'story')) notes.push('Same slide kind throughout. Vary the visual beat.');
  if (/^(?:thoughts|what do you think|agree\?|who says no\?|is he right\?)\s*$/i.test(String(caption).trim().split(/\n+/).at(-1) || '')) notes.push('Generic closing question. Replace it with a specific choice or cut it.');
  return notes;
}

export function cleanTags(tags) {
  const unique = new Map();
  for (const raw of [].concat(tags ?? [])) {
    const tag = String(raw).normalize('NFC').replace(/[^\p{L}\p{M}\p{N}_]/gu, '');
    if (/[\p{L}\p{N}]/u.test(tag) && !unique.has(tag.toLowerCase())) unique.set(tag.toLowerCase(), tag);
  }
  return [...unique.values()];
}

export function tagProblem({ hashtags = [], caption = '' }) {
  if (!Array.isArray(hashtags) || hashtags.some(h => typeof h !== 'string' || !/^#?[\p{L}\p{N}][\p{L}\p{M}\p{N}_]*$/u.test(h))) {
    return 'Use one unbroken name per tag, such as BostonCeltics.';
  }
  if (/(?:^|\s)#[\p{L}_]/u.test(caption)) return 'Move hashtags out of the caption and into the hashtag field.';
  const tags = cleanTags(hashtags);
  if (tags.length > 5) return 'Keep the five most relevant hashtags at most.';
  if (tags.every(h => broad.has(key(h)) || !/\p{L}/u.test(h))) return 'Name the actual player, team, place or object in at least one hashtag.';
  return '';
}

export function editorialNotes({ slides = [], caption = '', hashtags = [], subject = '' }) {
  const notes = [], lines = String(caption).split(/\n+/).map(l => l.trim()).filter(Boolean);
  const shown = slides.filter(s => s.type !== 'clip' || s.file);
  const cover = shown[0], seen = new Set();
  if (words([cover?.big, cover?.headline].filter(Boolean).join(' ')) > 9) notes.push('Shorten the cover to one image and a phrase a fan can read at profile size.');
  for (const [i, s] of slides.entries()) {
    if (s.type === 'clip' && !s.file) continue;
    const label = 'Slide ' + (i + 1);
    if (words(s.body || s.message || s.punch || s.caption) > 28) notes.push(label + ' has more than 28 words of supporting copy. Keep the detail that changes the story.');
    if (s.photo && seen.has(s.photo)) notes.push(label + ' repeats a photo. Show a different moment or use a graphic.');
    if (s.photo) seen.add(s.photo);
    if (s.type === 'lineup' && s.rows?.length === 1) notes.push(label + ' has a single pair. Try Head to head instead of two full lineup sheets.');
  }
  const dense = s => !s.photo && !s.art && ['stat', 'ticket', 'page', 'quote', 'feature', 'news', 'dispatch', 'printNumber', 'printQuote', 'printStory'].includes(s.type);
  if (shown.some(s => isKind(s.type))) notes.push(...rhythmProblems(slides));
  const stock = [caption, ...shown.flatMap(s => [s.headline, s.body, s.message, s.punch, s.caption])].filter(v => typeof v === 'string').map(v => v.match(STOCK)?.[0]).find(Boolean);
  if (stock) notes.push(`“${stock}” reads like a template. Say the specific thing instead.`);
  if (shown.some((s, i) => i >= 2 && shown.slice(i - 2, i + 1).every(dense))) {
    notes.push('Three text layouts in a row. Break the run with the person, object or play behind the numbers.');
  }
  if (shown.some(s => /\b(tonight|tomorrow|yesterday)\b/i.test(JSON.stringify(s))) || /\b(tonight|tomorrow|yesterday)\b/i.test(caption))
    notes.push('Check relative dates before this waits in the queue. A calendar date stays accurate.');
  if (/^(?:your turn|follow (?:us|for)|like and share|tag a friend|thoughts)\b/i.test(shown.at(-1)?.headline || '')) {
    notes.push('End on the payoff. Move the invitation to the caption.');
  }
  if (lines.length && (lines.length > 3 || lines[0].length > 125)) notes.push('Keep the opening line under 125 characters and cut any extra setup.');
  if (lines[0] && shown.some(s => key(s.headline) === key(lines[0]))) notes.push('The opener repeats a slide. Add a detail or take that only works in the caption.');
  if (lines.length && ((String(caption).match(/\?/g) || []).length > 1 ||
    /^(what(?:'|’)s your favorite|thoughts|what do you think|which take is your favorite|who agrees|agree or disagree)\?$/i.test(lines.at(-1)))) {
    notes.push('Cut the generic prompt or keep one question worth debating about this story.');
  }
  const tags = cleanTags(hashtags), issue = tagProblem({ hashtags, caption });
  if (issue) notes.push(issue);
  else {
    if (tags.length < hashtags.length) notes.push('Repeated hashtags count once.');
    const story = key([subject, caption, ...shown.flatMap(s => [s.headline, s.name, s.player, s.body, s.label, s.to, s.from, s.tag, s.leftName, s.rightName, s.rows])].join(' '));
    if (!tags.some(h => !broad.has(key(h)) && /\p{L}/u.test(h) && story.includes(key(h)))) notes.push('Check that a specific hashtag names a subject the reader sees in the post.');
    if (tags.filter(h => broad.has(key(h))).length > 1) notes.push('Keep one broad tag and use the other space for the subject, team or event.');
  }
  return notes;
}
