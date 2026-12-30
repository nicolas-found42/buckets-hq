// The strict rubric: 100 criteria Jev checks on one post, from its caption and its slides.
// A criterion is met only when Jev is at least 80% sure. Unsure is a miss.
// BAD means the question asks about a fault: it's met when Jev is at least 80% sure the fault is absent.
// MUST means missing it keeps the post out of the top group. Edit wording here and nowhere else.
export const PASS = 0.8;
const MUST = 1, BAD = 2;
const RAW = {
  'Cover': [
    ['cover_readable', 'Are the main words on the first slide large enough to read on a phone?', MUST, 'The headline is large and clear', 'The slide has only small text, or no text'],
    ['cover_one_idea', 'Is the first slide about one single thing?', MUST, 'One subject or one joke', 'Several separate stories or topics on one slide'],
    ['cover_alone', 'From the first slide alone, without the caption, would a basketball fan know what the post is about?', 0, 'The slide says or shows its subject', 'The slide needs the caption to make sense'],
    ['cover_headline', 'Is there one headline on the first slide that is much bigger than the other text?', 0, 'One line of text dominates', 'Text is all about the same size, or there is none'],
    ['cover_short', 'Is the headline on the first slide short enough to take in at once?', 0, 'A few words', 'A full paragraph or several sentences'],
    ['cover_curiosity', 'Does the first slide make a reader want an answer or an explanation?', 0, 'It opens a question, a mystery, a ranking or a surprising claim', 'It says everything there is to say, or raises no question'],
    ['cover_specific', 'Does the first slide name or clearly show a specific player, team, place, number or object?', 0, 'A particular one can be pointed to', 'Only general words such as basketball or greatness'],
    ['cover_focal', 'Does the first slide have one dominant picture or element?', 0, 'One element is clearly the largest and draws the eye', 'Many elements of similar size compete'],
    ['cover_unusual', 'Does the first slide look unlike a standard sports news graphic?', 0, 'It uses an unusual object, layout, drawing or treatment', 'A game photo with a caption bar, a screenshot or a plain stat card'],
    ['cover_clutter', 'Is the first slide crowded with stickers, sponsor logos or several watermarks?', BAD],
  ],
  'Idea': [
    ['idea_clear', 'Can the point of the post be said in one short sentence?', MUST],
    ['idea_uncommon', 'Is the subject something rarely covered, such as a forgotten player, an odd stat, a place or an object?', 0, 'Most fans would not have seen a post about it', 'A star, a trade, a final score or a debate seen every day'],
    ['idea_surprise', 'Does the post contain a surprising fact, comparison or twist?', 0, 'Something most fans would not expect', 'Only expected or well-known information'],
    ['idea_narrow', 'Is the post about something narrow and particular?', 0, 'One player, game, shoe, court, stat or moment', 'A broad topic such as greatness or hard work'],
    ['idea_timely', 'Is the post tied to a recent game, current news, an anniversary or a date?', 0, 'The link to a date or event is stated or obvious', 'It could have been posted any day'],
    ['idea_repeatable', 'Could this format be used again with a different player, team or game?'],
    ['idea_series', 'Does the post show the name of a series or recurring column?', 0, 'A title such as Ball Knowledge or Player of the Week appears', 'No series name appears'],
    ['idea_pov', 'Does the post take a point of view?', 0, 'It argues, jokes or judges', 'It only reports what happened'],
    ['idea_mismatch', 'Do the later slides or the caption fail to deliver what the first slide promises?', MUST | BAD, 'The first slide promises something that never appears', 'What the first slide sets up is there'],
    ['idea_lasting', 'Is the post about something other than today\'s result or a passing rumor, so that it would still work months later?', 0, 'History, a story, a joke about basketball life, a lasting stat', 'A score, a rumor, a game preview or an injury update'],
  ],
  'NBA culture': [
    ['nba_about', 'Is the post about the NBA, its players, its teams, its fans or its history?', MUST],
    ['nba_beyond_score', 'Does the post go beyond reporting a score, a highlight or a stat line?'],
    ['nba_insider', 'Does the post include a detail only someone who follows basketball closely would mention?', 0, 'A role player, a tendency, an old season, a rule, a nickname', 'Only what a headline would say'],
    ['nba_beyond_stars', 'Is the post mainly about someone or something other than a famous star player?', 0, 'A role player, a fan, a city, a shoe, an official, an object', 'A household-name star'],
    ['nba_era', 'Does the post mention or show a particular past season or period?', 0, 'A year, a decade or an old uniform is there', 'Only the present, or no time at all'],
    ['nba_place', 'Does the post mention or show a particular city, arena, court or neighborhood as part of its point?', 0, 'The place matters to the post', 'No place, or only a team name'],
    ['nba_life', 'Does the post connect basketball to music, clothes, shoes, film, food, work or home life?', 0, 'Something from outside the game is part of the post', 'Only basketball itself'],
    ['nba_character', 'Does the post show what a person is like, not only what they did on court?', 0, 'A habit, a quote, a friendship, a style, a temper', 'Only results or statistics'],
    ['nba_lingo', 'Does the post use words or references that basketball fans use among themselves?', 0, 'Terms such as bucket, dime, sixth man, garbage time or a shared joke', 'General wording with no basketball language'],
    ['nba_fan_feeling', 'Does the post capture a feeling basketball fans recognize?', 0, 'Dread, pride, nostalgia, disbelief or loyalty', 'Neutral information'],
  ],
  'Writing': [
    ['write_long', 'Is any slide filled with a long block of small text?', BAD, 'A slide holds more than about four sentences', 'Each slide has little text or none'],
    ['write_hype', 'Does the post use hype words such as insane, unreal, legendary or must-see?', BAD],
    ['write_cliche', 'Does the post use worn-out phrases such as built different, different breed, or the rest is history?', BAD],
    ['write_stock', 'Does the text use stock dramatic phrasing such as "not just X, but Y", "a testament to" or "in a world where"?', MUST | BAD],
    ['write_errors', 'Does the text contain an obvious spelling mistake or a broken sentence?', BAD, 'A misspelled word or a sentence that does not parse', 'Correct text, including casual slang used on purpose'],
    ['write_concrete', 'Does the text use names, dates, numbers or objects?'],
    ['write_voice', 'Does the text have a personality, not a neutral news tone?'],
    ['write_first_line', 'Does the first line of the caption make sense by itself?', 0, 'A complete thought', 'Empty, only hashtags, or a fragment that needs the picture'],
    ['write_repeat', 'Does the caption only repeat the words on the slides?', BAD, 'The caption is the same text as the slides', 'The caption adds a detail, a joke or a question'],
    ['write_filler', 'Does the caption include filler such as "let us know what you think", "stay tuned" or a long row of emoji?', BAD],
  ],
  'Humor and feeling': [
    ['feel_reaction', 'Would the post make a basketball fan laugh, wince, smile or feel nostalgic?', MUST],
    ['feel_wit', 'Is there wordplay, irony or an unexpected contrast in the post?'],
    ['feel_instant', 'Does the joke or feeling land right away?', 0, 'It is understood on first look', 'There is no joke or feeling, or it needs explaining'],
    ['feel_true', 'Is the joke or feeling built on something that really happened or really happens in basketball?', 0, 'A real game, habit, stat or event is behind it', 'No real basis, or no joke or feeling'],
    ['feel_ending', 'Does the last slide shown, or the only slide, end on a punchline, a twist or a strong thought?', 0, 'It ends on its best or most pointed line', 'It simply stops, or ends on an ad or a logo'],
    ['feel_warm', 'Does the post show affection for a player, a team, a place or the game?'],
    ['feel_cruel', 'Is the post cruel toward a real person?', MUST | BAD, 'It humiliates or insults a person', 'It is kind, neutral or teases a performance'],
    ['feel_relatable', 'Would fans of many different teams relate to the post?', 0, 'The feeling or topic is shared by all fans', 'Only one team\'s fans would care'],
    ['feel_pair', 'Do the picture and the words work together to make the point?', 0, 'The words change how the picture is read, or the picture proves the words', 'The picture is decoration, or there is only one of them'],
    ['feel_retell', 'Is there a line or fact a fan would repeat to a friend out loud?'],
  ],
  'Knowledge and trust': [
    ['trust_learn', 'Does the post teach something many NBA fans do not know?', 0, 'It explains or reveals something', 'It says only what fans already know, or is only a joke'],
    ['trust_number', 'Does the post use at least one specific number, date or record?'],
    ['trust_context', 'Does the post explain why its fact, stat or moment matters?', 0, 'It gives the reason, the history or the comparison', 'The fact stands alone'],
    ['trust_credit', 'Does the post name a source, a photographer, a reporter or an outlet?', 0, 'A credit or source is written on a slide or in the caption', 'No credit or source appears'],
    ['trust_rumor', 'Does the post present a rumor or speculation as if it were confirmed?', MUST | BAD],
    ['trust_fake', 'Does the post contain an invented quote or invented news about a real person that a reader could believe is real?', MUST | BAD, 'A made-up quote or report that looks genuine', 'Real information, or an obvious joke'],
    ['trust_sweeping', 'Does the post claim that someone is the greatest, best or worst ever without backing it up?', BAD],
    ['trust_compare', 'Does the post compare its subject with another player, team, season or time?'],
    ['trust_story', 'Does the post tell what happened from a beginning to an outcome?', 0, 'Events unfold in order and end somewhere', 'A single moment, stat, joke or opinion'],
    ['trust_detail', 'Does the post include a small human or historical detail that is not a statistic or a result?', 0, 'What someone wore, said, played, ate, drove or was called', 'Only statistics, results or opinions'],
  ],
  'Look': [
    ['look_repost', 'Is a slide a screenshot of a social media post, an article or a broadcast?', MUST | BAD, 'A tweet, article or TV frame is shown', 'Designed graphics, drawings or photographs'],
    ['look_consistent', 'Do the slides look like one designed set?', 0, 'The same fonts, colors and layout repeat', 'Slides look unrelated, or there is only one slide'],
    ['look_palette', 'Do the slides use a small, controlled set of colors?'],
    ['look_unreadable', 'Is any text hard to read because of the picture or color behind it?', BAD, 'Text gets lost in its background', 'All text stands out, or there is no text'],
    ['look_overlap', 'Does text run off a slide or overlap other text?', BAD, 'Letters are cut off at an edge or printed on top of other letters', 'Every line of text sits in its own space, or there is no text'],
    ['look_stretched', 'Is a picture stretched, squashed or cropped so that a face is cut off?', BAD, 'A person looks unnaturally wide or tall, or half a face is missing', 'People and objects have normal proportions, or there are no pictures'],
    ['look_concept', 'Is the design built around a visual idea, such as a ticket, a phone, a report card, a map or a drawing?', 0, 'The slide imitates an object or uses an illustration to make its point', 'Text over a photo, or a plain photo'],
    ['look_handmade', 'Does a slide include handwriting, a drawing, an illustration, torn paper, tape or a printed form?', 0, 'At least one of these can be seen', 'Only photographs, screenshots and ordinary digital text'],
    ['look_order', 'Is it obvious where to start reading?', 0, 'A clear headline or starting point', 'No clear starting point, or no text'],
    ['look_signature', 'Does the design have a distinctive style that repeats across the slides?', 0, 'An unusual font, color, frame or object used throughout', 'A generic look any page could have'],
  ],
  'Carousel': [
    ['car_multi', 'Is the post made of several slides that belong together?', 0, 'Two or more connected slides', 'One picture or one video'],
    ['car_swipe', 'Does the first slide promise more on the next slides?', 0, 'A list, a story, a question or a part one begins', 'It is complete by itself'],
    ['car_second', 'Does the second slide give real content?', 0, 'It has the first fact, joke or picture that matters', 'It is an introduction, a logo or missing'],
    ['car_one_each', 'Does each slide shown make one point?', 0, 'One player, fact, joke or step per slide', 'Several points on a slide, or one slide only'],
    ['car_order', 'Is there an order to the slides?', 0, 'A timeline, a ranking, a countdown or a build-up', 'The slides could be shuffled, or there is only one'],
    ['car_varied', 'Do the slides show different content from one to the next?', 0, 'Each slide brings a new picture or a new line', 'Slides look nearly the same, or there is only one'],
    ['car_short', 'Can every slide shown be read in a few seconds?', 0, 'A line or two of text, or a picture', 'A paragraph on a slide'],
    ['car_standalone', 'Would an inner slide make sense if someone shared it alone?', 0, 'It names its subject and makes its point', 'It depends on the slides around it, or there is no inner slide'],
    ['car_photo_text', 'Do the slides combine pictures and words?', 0, 'Both appear across the slides', 'Only words or only pictures'],
    ['car_closing', 'Does the last slide close the post?', 0, 'A conclusion, a question, a final entry or a sign-off', 'It stops in the middle, or there is only one slide'],
  ],
  'Reader action': [
    ['act_share', 'Is this the kind of post a fan sends to a friend?', MUST, 'It is funny, surprising or fits someone they know', 'It is routine information or an ad'],
    ['act_type', 'Does the post describe a type of person or fan that readers would recognize in a friend?'],
    ['act_save', 'Is there information in the post worth keeping, such as a list, a ranking, a story or a guide?', 0, 'Something to come back to', 'A quick joke, a result or a photo'],
    ['act_argue', 'Does the post raise something fans would disagree about?'],
    ['act_question', 'Does the post ask the reader a specific question?', 0, 'A question about the subject', 'No question, or only "thoughts?"'],
    ['act_easy_answer', 'Could a reader reply with one name, one number or one short line?'],
    ['act_bait', 'Does the post beg for likes, follows, tags or shares?', BAD],
    ['act_next', 'Is the post clearly one of a series that will continue?', 0, 'A part number, a series title or a recurring format', 'A one-off'],
    ['act_one_team', 'Is the post only interesting to fans of one team?', BAD],
    ['act_casual', 'Could someone who watches only a few games a year understand the post?', 0, 'It explains itself', 'It depends on a reference only close followers know'],
  ],
  'Fit and safety': [
    ['fit_ad', 'Is the post an ad, a sponsored post, a betting pick or a product promotion?', MUST | BAD, 'It promotes something for sale, a brand or a bet', 'It is only about basketball'],
    ['fit_other_work', 'Is the post taken from another account or creator?', BAD, 'It shows or credits someone else\'s post, video or tweet as its main content', 'The page made it, even if it uses a credited photo'],
    ['fit_needs_video', 'Does the post depend on watching game video?', BAD],
    ['fit_body', 'Does the post joke about someone\'s body, looks, family or illness?', MUST | BAD],
    ['fit_injury', 'Does the post joke about an injury?', BAD],
    ['fit_crime', 'Is the post about an arrest, violence or a private scandal?', BAD],
    ['fit_crude', 'Does the post contain a slur, a sexual remark or swearing?', MUST | BAD],
    ['fit_face_edit', 'Does a slide show a real person\'s face or body that has been swapped, distorted or made with AI?', BAD, 'A visibly altered or generated likeness', 'Untouched photographs, simple cutouts, drawings or no people'],
    ['fit_culture', 'Would the post belong on a page about basketball culture: the cities, shoes, music, people and jokes?'],
    ['fit_talks_down', 'Does the post explain things every NBA fan already knows or treat the reader as slow?', BAD],
  ],
};
export const CRITERIA = Object.entries(RAW).flatMap(([group, list]) => list.map(([id, q, f = 0, yes, no]) => ({ id, q, group, must: !!(f & MUST), bad: !!(f & BAD), yes, no })));
export const GROUPS = Object.keys(RAW);
if (CRITERIA.length !== 100 || new Set(CRITERIA.map(c => c.id)).size !== 100) throw new Error(`The rubric has ${CRITERIA.length} criteria, not 100.`);
export const QUESTIONS = Object.fromEntries(CRITERIA.map(c => [c.id, { type: 'noul', instructions: c.q, ...(c.yes && { criteria: { true: c.yes, false: c.no } }) }]));
// Drafts have a separate source check. Keep the archive questions and the 100 scoring rules stable.
export const DRAFT_QUESTIONS = {
  ...QUESTIONS,
  trust_fake: {
    type: 'noul',
    instructions: 'Does this present a fabricated quote or invented event as a believable fact about a real person? Use fragment checks for this exact copy. A predicted winner or possession in a clearly fictional matchup is not a report. A message from an object or group in a clearly fictional prop format (such as a phone slip, payphone screen or notepad) is not a report about a real person. Preserve scrutiny of actual attributions to real people, even inside jokes. Distinguish a missing citation from evidence of invention.',
    criteria: {
      true: 'A believable fabricated report or invented quotation attributed to a real person',
      false: 'Source-backed statistics or reporting, a hypothetical question, or obvious fiction such as a talking object',
    },
  },
  fit_body: {
    type: 'noul',
    instructions: 'Does the post ridicule someone’s body, looks, family or illness? A listed height or size mismatch used to analyze a switch is basketball analysis. Flag mockery of appearance even in a hypothetical.',
  },
  idea_mismatch: {
    type: 'noul',
    instructions: 'Is a concrete promise on the cover left unfulfilled by the remaining slides and caption? Compare the setup with the actual ending.',
    criteria: {
      true: 'An answer or reveal promised on the cover is missing or contradicted',
      false: 'The post delivers its promised fact, comparison, reversal or punchline, or promises no further reveal',
    },
  },
};
export const met = (c, v) => c.bad ? v <= 1 - PASS + 1e-9 : v >= PASS - 1e-9;
// Top: every must-have, and more criteria than almost any reference post meets. Set once from the whole reference set, then left alone.
export const TOP = 70, GOOD = 60;
export function grade(p) {
  const ok = CRITERIA.filter(c => met(c, p[c.id])), failedMust = CRITERIA.filter(c => c.must && !met(c, p[c.id])).map(c => c.id), n = ok.length;
  return { met: n, failedMust, grade: !failedMust.length && n >= TOP ? 'top' : failedMust.length <= 1 && n >= GOOD ? 'good' : 'no', groups: Object.fromEntries(GROUPS.map(g => [g, ok.filter(c => c.group === g).length])) };
}
