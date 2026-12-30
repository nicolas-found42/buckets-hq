// A genre guides the angle. Its default pillar is only a fallback when no
// numbered series was chosen. Any subject and any media mix can use any genre.
export const GENRES = {
  meme: { label: 'Meme', hint: 'Find the reaction that lands the joke.', pillar: 'meme', look: 'reaction',
    brief: 'Find a tiny, recognizable behavior. Set up an expectation and break it with the actual reaction or a second view. Stop before explaining the joke. No fake quotes.' },
  news: { label: 'News', hint: 'Lead with what changed and who confirmed it.', pillar: 'news', look: 'dispatch',
    brief: 'Lead with the confirmed change, its date and source. Show what it means for the people affected. For a release, verify availability, timing and price before including them.' },
  drama: { label: 'Drama', hint: 'Show what each side said or did, in order.', pillar: 'story', look: 'dispatch',
    brief: 'Trace the conflict through dated public actions or statements. Distinguish the reported event from speculation about motives. For a split, show the timeline and what each side confirmed.' },
  ragebait: { label: 'Ragebait', hint: 'Make a hot take fans will want to argue with.', pillar: 'talk', look: 'matchup',
    brief: 'Commit to a provocative judgment, deliberate exaggeration or clearly playful contrarian take. Give a fan a specific reason to argue back. Keep the underlying facts accurate. Never invent news or quotes.' },
  comparison: { label: 'Comparison', hint: 'Put two subjects through the same test.', pillar: 'talk', look: 'matchup',
    brief: 'Compare players, teams, products or eras on one named criterion. Match the conditions and framing. For players, check roles, minutes and sample sizes. Show the evidence that decides the comparison.' },
  history: { label: 'Throwback', hint: 'Bring back a specific moment and the detail people forgot.', pillar: 'history', look: 'photoessay',
    brief: 'Open on an overlooked detail in an archive photo or clip. Rebuild the moment from dated accounts. Close on a consequence the box score misses.' },
};

export const MEDIA = {
  auto: { label: 'Auto', brief: 'Choose photos, clips or both for the story. Every post needs a real photo or an attached clip.' },
  photos: { label: 'Photos only', brief: 'Use distinct real photographs throughout. Leave clips out.' },
  clips: { label: 'Clips only', brief: 'Use only cleared clip slides. Open on the action and end with the payoff. Inspect each segment.' },
  mixed: { label: 'Photos and clips', brief: 'Include both a real photo and an attached clip. Use the still to point out what to watch in the footage.' },
  include: { label: 'Include clips', brief: 'Include at least one attached clip. Supporting photos are optional.' },
};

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
