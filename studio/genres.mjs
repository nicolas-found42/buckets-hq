// A genre guides the angle. Its default pillar is only a fallback when no
// numbered series was chosen. Any subject and any media mix can use any genre.
// Genre, theme, series, media and presentation stay independent: sneakers can be
// a News report, a Meme, a Ragebait take, a Comparison or a Throwback.
export const GENRES = {
  meme: {
    label: 'Meme', hint: 'Find the reaction that lands the joke.', pillar: 'meme', look: 'reaction',
    brief: 'Find a tiny, recognizable behavior. Set up an expectation and break it with the actual reaction or a second view. Stop before explaining the joke. No fake quotes.',
    depth: 'light', process: 'compact',
    slides: { min: 1, target: [2, 3], max: 4, singleAllowed: true, note: 'Usually 2–3 beats: setup and punchline, or a reaction plus one extra laugh. Use a single slide only when one real reaction image and a few words fully land the joke; stop as soon as it lands.' },
    research: { publishers: 1, needsReceipt: true, note: 'Confirm the real premise behind the joke. Do not manufacture a news peg or quote.' },
    hook: 'Open on the specific funny behavior, expression or contrast, not a broad premise. The image and words should land together in one glance.',
    structure: ['One beat, maybe a second look, then stop.', 'A reaction image plus five good words can beat a designed carousel.', 'Never explain the joke after the punchline.'],
    copy: ['Talk like a fan texting a friend. Specific nouns beat adjectives.', 'The caption adds a beat; it does not narrate the slide.', 'Lowercase, fragments and a well-placed period are allowed when natural. Avoid forced slang and emoji rows.'],
    visual: ['Prefer a real reaction photo or photograph of the object/joke subject. Keep the expression visible.', 'Use the minimal photo-led look when the photo already lands it. Do not bury a reaction under decoration.', 'A big word can sharpen the joke; a paragraph kills it.'],
    media: ['Choose the exact face, gesture or object the joke depends on. Verify the person and moment.', 'A short clip works when timing or motion is the joke; otherwise a still is faster to read.'],
    avoid: ['Explaining the joke', 'Generic "NBA fans when..." captions', 'Fake player quotes or invented reports', 'Crowding a reaction with stats or badges'],
    caption: 'One small extra beat, or almost nothing. Skip "Thoughts?" and recap.',
  },
  news: {
    label: 'News', hint: 'Lead with what changed and who confirmed it.', pillar: 'news', look: 'dispatch',
    brief: 'Lead with the confirmed change, its date and source. Show what it means for the people affected. For a release, verify availability, timing and price before including them.',
    depth: 'standard', process: 'standard',
    slides: { min: 2, target: [3, 4], max: 6, singleAllowed: false, note: 'Usually 3–4 beats: what changed, why it matters and the consequence/detail. Keep a fifth only for a genuinely new fact; do not compress a real story to two slides just to be short.' },
    research: { publishers: 2, needsReceipt: true, note: 'Open the primary report and at least one independent report with a distinct detail.' },
    hook: 'The cover names the specific change and who confirmed it. No vague "breaking" tease or background setup.',
    structure: ['What changed and who confirmed it.', 'Why it matters or what happens next, with one human consequence.', 'One supporting detail or receipt a fan would repeat. End there.'],
    copy: ['Report one strong line per slide. Attribute uncertainty precisely.', 'Sound like a sharp fan editor, not a wire template.', 'Cut "Here\'s why", "the reality", "let that sink in" and generic hype.'],
    visual: ['Show the actual person, team, product or event the report is about.', 'Use a photo from the event or a clearly labeled archive photo of the subject. Never substitute an unrelated stock shot.', 'Annotated evidence (a number, contract term, timeline) earns a slide only when it adds a verified detail.'],
    media: ['Inspect candidates for exact event/subject and crop. The photo must corroborate the story, not just identify the celebrity.', 'Use clips only when the moment itself is the news; keep them short and on the decisive action.'],
    avoid: ['Rumors presented as confirmed', 'Padding with reaction slides or repeated facts', 'Generic breaking-news graphics', 'Stale "tonight/tomorrow" wording'],
    caption: 'Add a consequence, context or fan question beyond the slides. Do not restate the lead.',
  },
  drama: {
    label: 'Drama', hint: 'Show what each side said or did, in order.', pillar: 'story', look: 'dispatch',
    brief: 'Trace the conflict through dated public actions or statements. Distinguish the reported event from speculation about motives. For a split, show the timeline and what each side confirmed.',
    depth: 'deep', process: 'standard',
    slides: { min: 2, target: [3, 5], max: 6, singleAllowed: false, note: '3–5 beats; cut trailing setup and middle repeats.' },
    research: { publishers: 2, needsReceipt: true, note: 'Anchor each beat in a dated, opened source. Separate confirmed acts from reported claims.' },
    hook: 'Open on the sharpest confirmed action or statement and the specific tension. Do not open with background.',
    structure: ['Confirmed event that changed things.', 'What the other side said or did, with receipts.', 'Escalation or consequence. Separate confirmed facts from reported motive.', 'End on the line that makes the stakes clear.'],
    copy: ['Use dates, words and actions. Avoid "reportedly" as a substitute for checking.', 'Short declarative beats. No melodrama or fake thriller voice.', 'Give both sides the same factual standard.'],
    visual: ['Show the actual people and moments in the story. One clean image per beat.', 'A timeline or matched photos can carry the order; do not repeat the same image.', 'Keep faces clear of large type.'],
    media: ['Reaction shots and document/quote slides only when sourced. Footage when the moment itself is disputed or revealing.', 'Check credits and exact-event match on every still.'],
    avoid: ['Speculating about motives', 'Anonymous-source insinuation presented as fact', 'Melodramatic AI narration', 'Repeated quotes on every slide'],
    caption: 'Add the one line you would say after reading it. Ask a genuine question only when both sides are defensible.',
  },
  ragebait: {
    label: 'Ragebait', hint: 'Make a hot take fans will want to argue with.', pillar: 'talk', look: 'matchup',
    brief: 'Commit to a provocative judgment, deliberate exaggeration or clearly playful contrarian take. Give a fan a specific reason to argue back. Keep the underlying facts accurate. Never invent news or quotes.',
    depth: 'standard', process: 'standard',
    slides: { min: 2, target: [3, 4], max: 5, singleAllowed: true, note: 'Usually 3–4 slides: the take, the concrete evidence/reason, and a sharper twist or payoff. Stop before repeating; compress to two only if the take is genuinely one line.' },
    research: { publishers: 2, needsReceipt: true, note: 'Any real stat, quote or event must be accurate. The opinion can be provocative; the facts cannot.' },
    hook: 'The cover takes an unmistakable side in one specific sentence or comparison. No hedge in the headline.',
    structure: ['The take, stated cleanly and provocatively.', 'The concrete reason, number or example that makes it arguable.', 'A sharper twist, concession or comeback. Stop while it is still fun.'],
    copy: ['Write with conviction and wit, not outrage-bait. Exaggeration must read as deliberate, never as a false fact.', 'Real evidence is what makes the argument fun to fight about.', 'No invented stats, quotes, deals or allegations.'],
    visual: ['Pick the exact comparison image, reaction or telling moment that makes the take feel immediate.', 'A matched two-frame layout can carry a comparison; do not decorate the opinion with generic art.', 'Big type is okay when the take itself is the hook.'],
    media: ['Use the real subjects and moments. Do not snack on unrelated game photos.', 'For stats, a clean number layout is stronger than a busy poster dug out of clip art.'],
    avoid: ['Hate or cruelty about bodies, families, injuries or identity', 'Random invented outrage', 'Fake quotes', 'Repeating the same point for five slides'],
    caption: 'Float the counterargument or add a second angle that sharpens the debate. Do not ask a generic question.',
  },
  comparison: {
    label: 'Comparison', hint: 'Put two subjects through the same test.', pillar: 'talk', look: 'matchup',
    brief: 'Compare players, teams, products or eras on one named criterion. Match the conditions and framing. For players, check roles, minutes and sample sizes. Show the evidence that decides the comparison.',
    depth: 'deep', process: 'standard',
    slides: { min: 2, target: [3, 5], max: 6, singleAllowed: false, note: 'One criterion, matched evidence, verdict; usually 4 slides (criterion, both sides, verdict) unless the data truly needs fewer or more.' },
    research: { publishers: 2, needsReceipt: true, note: 'Use NBA Warehouse/Basketball-Reference for exact numbers and check comparable conditions.' },
    hook: 'The cover names both sides and the single test. Make the contrast feel non-obvious.',
    structure: ['Set both sides on the same named test.', 'Give matched evidence and note conditions that could skew it.', 'Reveal the surprising difference or verdict. End on it.'],
    copy: ['One criterion per post. Keep units and sample sizes visible.', 'Do not stack unrelated stats to manufacture a winner.', 'Acknowledge the counterargument in one clean line if it makes the take fairer.'],
    visual: ['Match framing, scale and distance for the two subjects so the comparison feels fair.', 'Use the same layout or paired photos; keep names and values aligned.', 'Skip decorative rules that do not add information.'],
    media: ['Find two photos with comparable crops/roles where possible; inspect the eyes, hands and faces.', 'A clip comparison must show comparable moments, not a highlight reel mismatch.'],
    avoid: ['Moving the criterion mid-post', 'Comparing playoff with regular-season numbers without saying so', 'Data dump with no conclusion', 'Biased unmatched photos'],
    caption: 'Add the consequence of the verdict or the best counterpoint. Do not repeat the table.',
  },
  history: {
    label: 'Throwback', hint: 'Bring back a specific moment and the detail people forgot.', pillar: 'history', look: 'photoessay',
    brief: 'Open on an overlooked detail in an archive photo or clip. Rebuild the moment from dated accounts. Close on a consequence the box score misses.',
    depth: 'deep', process: 'standard',
    slides: { min: 2, target: [3, 5], max: 8, singleAllowed: false, note: '3–5 slides by default; 6–8 only when dated reporting gives each slide a distinct scene or turn.' },
    research: { publishers: 2, needsReceipt: true, note: 'Verify dates, teams, names and era details; distinguish dated accounts from your own narration.' },
    hook: 'Open on the odd specific detail, not a generic date-in-history caption. A split date works only with a second line that raises a question.',
    structure: ['The overlooked detail or moment, with a specific place/date.', 'Reconstruct what happened in dated beats.', 'The risk, turn or human detail.', 'End on the consequence or resonance the box score misses.'],
    copy: ['Concrete scene details beat stat recaps. Say what it meant in the moment.', 'Do not invent memories, smells, feelings or quotes for real people.', 'Avoid textbook/wiki voice and fake newspaper clichés.'],
    visual: ['Use authentic archive photos/clips. Label archive clearly when it is not the exact event date.', 'Let the photograph show the era: uniforms, arena, equipment, texture.', 'A quieter photo-led look protects the archival image.'],
    media: ['Ask whether the photograph itself reveals a telling detail. Prefer the unexpected frame over the stock portrait.', 'Credit photographers and archives. Do not alter faces.'],
    avoid: ['Fake old-newspaper layout with invented headlines', 'Long career recaps', 'Generic sepia gradient', 'Unverified tall tales'],
    caption: 'Add an observation that puts the moment in perspective, or a small detail worth remembering.',
  },
};

export const MEDIA = {
  auto: { label: 'Auto', brief: 'Choose photos, clips or both for the story. Every post needs a real photo or an attached clip.' },
  photos: { label: 'Photos only', brief: 'Use distinct real photographs throughout. Leave clips out.' },
  clips: { label: 'Clips only', brief: 'Use only cleared clip slides. Open on the action and end with the payoff. Inspect each segment.' },
  mixed: { label: 'Photos and clips', brief: 'Include both a real photo and an attached clip. Use the still to point out what to watch in the footage.' },
  include: { label: 'Include clips', brief: 'Include at least one attached clip. Supporting photos are optional.' },
};

export const GENRE_KEYS = Object.keys(GENRES);
export const genreFor = key => typeof key === 'string' && Object.hasOwn(GENRES, key) ? GENRES[key] : null;

// Read old pitches and queued jobs without rewriting them or guessing a genre.
// The original clip carousel allowed supporting stills.
export function choicesFor(idea = {}) {
  const genre = genreFor(idea.treatment) ? idea.treatment : '';
  const theme = idea.theme || (idea.treatment === 'style' ? 'Sneakers and style' : '');
  const mediaMode = Object.hasOwn(MEDIA, idea.mediaMode) ? idea.mediaMode : idea.treatment === 'clips' ? 'include' : 'auto';
  return { genre, theme, mediaMode, series: idea.series || '' };
}

export function directionFor(idea) {
  const { genre, theme, mediaMode, series } = choicesFor(idea);
  const spec = genreFor(genre);
  return [
    spec && `Requested genre: ${spec.label}. ${spec.brief}`,
    !spec && idea.treatment === 'editorial' && 'Test the original point of view against the strongest objection.',
    theme && `Theme: ${theme}`,
    series && `Preferred series: ${series}`,
    `Media: ${MEDIA[mediaMode].label}. ${MEDIA[mediaMode].brief}`,
  ].filter(Boolean).join('\n');
}

/** How much process an idea earns. A one-image joke should not run a research carousel's process. */
export function processFor(idea = {}) {
  const { genre, mediaMode } = choicesFor(idea);
  const spec = genreFor(genre);
  if (spec?.process === 'compact') return { depth: 'light', slides: spec.slides, research: spec.research, compact: true, mediaMode };
  const clips = ['clips', 'mixed', 'include'].includes(mediaMode);
  const depth = clips || spec?.depth === 'deep' ? 'deep' : 'standard';
  return { depth, slides: spec?.slides || { min: 2, target: [4, 7], max: 10, singleAllowed: false }, research: spec?.research || { publishers: 2, needsReceipt: true }, compact: false, mediaMode };
}

/** The structured creative brief shown to the writer for this genre. */
export function genreGuide(idea = {}) {
  const { genre, theme, mediaMode, series } = choicesFor(idea);
  const spec = genreFor(genre);
  if (!spec) return null;
  return {
    genre, label: spec.label, theme, mediaMode, series,
    brief: spec.brief, depth: processFor(idea).depth, slides: spec.slides, research: spec.research,
    hook: spec.hook, structure: spec.structure, copy: spec.copy, visual: spec.visual,
    media: spec.media, avoid: spec.avoid, caption: spec.caption,
  };
}
