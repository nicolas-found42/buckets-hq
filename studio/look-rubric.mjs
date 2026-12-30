// The strict art review for a finished carousel, from the look research in research/2026-12-24-visual-worlds.md.
// Vision models miss small geometry, so contrast, fit, safe areas, rhythm and repeats are checked in code
// (templates.mjs, looks.mjs). Jev is only asked what a person could answer at a glance.
// The wording was picked by breaking good decks on purpose, one fault at a time, and keeping the questions that told them apart.
// A yes needs 80%, or the pass mark at the end of the row. Those sit between what good and broken decks scored. Unsure counts as a miss. Missing one MUST sends the draft back.
const MUST = 1, BAD = 2;
const LOOK_PASS = .8;
const RAW = {
  Stop: [
    ['stop_subject', 'Is the cover cluttered, with many separate things fighting for attention?', BAD, 'Three or more pictures, boxes or text groups of similar weight', 'One main picture or headline, with small supporting parts', 'Give the cover one subject and make everything else much smaller.'],
    ['stop_hook', 'Can the main words on the small cover be read at a glance?', MUST, 'The headline is large and clear in the small picture', 'The headline is small, crowded or hard to read', 'Cut the cover to fewer, bigger words.'],
    ['stop_basketball', 'Would a basketball fan know from the cover alone that this is about basketball, a player or a team?', MUST, 'A player, team, basketball object or basketball phrase is there', 'It could be about anything', 'Name the player, team or play on the cover, or show it.', .7],
    ['stop_question', 'Does the cover leave the viewer wanting to know something?', 0, 'It raises a question, a surprise or an argument', 'It says everything already, or says nothing', 'Hold back the answer. Put the odd detail on the cover.'],
    ['stop_generic', 'Could the cover photo and headline treatment be swapped into an unrelated NBA post with no loss of meaning?', MUST | BAD, 'Generic portrait or stock game photo with interchangeable display text', 'The photo adds a specific moment, named person, visible comparison or the joke itself, and the crop or type gives that detail room', 'Lead with the photo that gives the headline evidence or makes the joke land. Adjust the crop and headline together.'],
  ],
  World: [
    ['world_material', 'Does the design look like a particular real thing, such as a printed poster, newspaper, photocopied flyer, blueprint, trading card, record sleeve, scoreboard, folder, museum wall or station sign?', 0, 'It clearly borrows from one such thing', 'It looks like a slide template or a plain colour block', 'Pick a look with a stronger material and let it fill the page.', .5],
    ['world_one', 'Do some slides look like they came from a different post, with other lettering and materials?', MUST | BAD, 'Two or more unrelated designs are mixed', 'One design runs through the set, even if background colours change', 'Replace the slide that breaks the set. Use the shared slide kinds.', .5],
    ['world_mood', 'Is the design clearly wrong for how the story feels?', MUST | BAD, 'Loud or jokey design on a death, illness or tragedy, or a mournful design on a joke', 'The design fits, or the story has no strong mood', 'Choose another look from the storyboard list that fits the tone.', .5],
    ['world_soup', 'Is any slide crowded with badges, stickers, tape, borders or textures that add nothing?', BAD, 'Decoration competes with the story', 'Every mark has a job', 'Take out the extra tag or drawing.'],
  ],
  Rhythm: [
    ['rhythm_mix', 'Does the carousel vary what readers see, by changing the use of photos and clips or by bringing in numbers, charts, quotes or comparisons?', MUST, 'Different camera distances, proportions, crop placements or layout types support different beats', 'The same visual and text relationship repeats on each swipe', 'Vary the photo scale, composition or reading order next time the story changes. Use a chart or comparison only when it adds evidence.', .7],
    ['rhythm_shapes', 'Do three slides in a row have nearly the same layout?', BAD, 'The same arrangement of heading, picture and text three times running', 'The arrangement keeps changing', 'Move a number, quote or diagram between the slides that look alike.'],
    ['rhythm_second', 'Does the second slide show something new, not a repeat of the cover?', 0, 'A new picture, fact or view', 'The same picture or words again', 'Start the story on slide two with a specific new detail.'],
    ['rhythm_wall', 'Are there two slides in a row that are only paragraphs of text?', BAD, 'Two plain text slides together', 'Pictures, numbers or drawings break up the reading', 'Put a photo, drawing or number between the text slides.'],
    ['rhythm_point', 'Is any slide so full of text that you would skip it?', MUST | BAD, 'A long paragraph or several unrelated facts', 'Every slide can be read in a few seconds', 'Split the crowded slide or cut the side trip.'],
    ['rhythm_payoff', 'Does the last slide ask for follows, likes or notifications, or stop without finishing the story?', MUST | BAD, 'It is a generic sign-off or the story is unfinished', 'It ends with a line about this story', 'End on the line that answers the cover.', .6],
  ],
  Pictures: [
    ['pictures_specific', 'Is there at least one picture, drawing, diagram or designed object made for this particular story?', MUST, 'A named person, a relevant object or a real chart is shown', 'Only text, or a generic ball or trophy', 'Add a photo of the subject, a fitting drawing or a diagram from the numbers.', .6],
    ['pictures_faces', 'Is the head of the main person cut off by the edge of the picture or hidden behind words?', MUST | BAD, 'The eyes or most of the face can\'t be seen', 'The face is visible, the person is shown from behind on purpose, or no person is shown', 'Move the focus point or choose another photo.', .6],
    ['pictures_colour', 'Is the main thing in any photo hard to make out because it was tinted, filtered or printed too dark?', MUST | BAD, 'The object or person blends into the background, or a tint hides the color the story is about', 'The main thing stands out at a glance, or there are no photos', 'Use a look that keeps the photo in full color, or cut the subject out.', .6],
    ['pictures_cutout', 'Does any photo of a person with its background removed have missing limbs or bits of other people attached?', BAD, 'The outline is visibly broken', 'The outlines are clean, or there are only drawings and whole photos', 'Use the whole photo on that slide.'],
    ['pictures_match', 'Does any picture or drawing show a different person, object or event from the words on its slide without an archive label?', MUST | BAD, 'A viewer could mistake an unrelated picture or a different game for this event', 'Pictures show the subject and event, or an explicitly labeled archive photo of the subject', 'Find the exact game or event. If the closest photo shows the subject in another setting, label it as archival.', .6],
  ],
  Finish: [
    ['finish_empty', 'Is there an empty picture frame or blank panel where a picture should be?', MUST | BAD, 'A frame or panel has nothing in it', 'Every frame has a picture, and open space is part of the design', 'Add the missing picture or use a slide kind that needs none.'],
    ['finish_sizes', 'Is there a big jump in size between the main words and the supporting text?', 0, 'The main words are several times larger', 'Everything is a similar size', 'Shorten the headline so it can grow.'],
    ['finish_label', 'Does the text sound like a template, with lines such as "Here\'s why", "The reality" or "Let that sink in"?', BAD, 'Stock phrases appear', 'The wording is specific to this story', 'Replace the stock phrase with a name, a number or an odd detail.'],
    ['finish_made', 'Does it look like a stock slide template with the words filled in?', MUST | BAD, 'Plain boxes and default type that could hold any story', 'Type, colour and pictures were composed for this story', 'Change the weakest slide to a kind that shows the story, not just tells it.', .6],
  ],
};
export const LOOK_CRITERIA = Object.entries(RAW).flatMap(([group, list]) => list.map(([id, q, flags = 0, yes, no, fix, pass = LOOK_PASS]) => ({ id, group, q, must: !!(flags & MUST), bad: !!(flags & BAD), pass, yes, no, fix })));

// These ask for variety inside a post. A run of message slips or a two-slide joke repeats on purpose.
const VARIETY = ['rhythm_mix', 'rhythm_shapes'];
/** Grades answers from 0 to 1. Throws when one is missing, because silence is never a pass. `repeats` skips the variety questions. */
export function lookGrade(answers, { repeats = false } = {}) {
  const asked = LOOK_CRITERIA.filter(c => !repeats || !VARIETY.includes(c.id)), missed = asked.filter(c => {
    const p = answers[c.id];
    if (!Number.isFinite(p) || p < 0 || p > 1) throw new Error('Invalid look judgment for ' + c.id);
    return (c.bad ? 1 - p : p) < c.pass - 1e-9;
  });
  const failed = missed.filter(c => c.must);
  return { grade: failed.length ? 'no' : 'yes', met: asked.length - missed.length, of: asked.length, failedMust: failed.map(c => c.id), missed: missed.map(c => c.id), feedback: [...failed, ...missed.filter(c => !c.must)].slice(0, 6).map(c => c.fix) };
}
