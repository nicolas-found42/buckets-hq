// Visual review only. Keep IDs stable so reports can be compared across renders.
import { PASS } from './rubric.mjs';
const groups = {
  Cover: [
    'Does the cover identify a particular person, object, place or matchup at a glance?',
    'Is there a single unmistakable focal point on the cover?',
    'Can you read the complete cover hook at thumbnail size?',
    'Is the hook compact enough for one glance, roughly nine words or fewer?',
    'Does the cover image or graphic add information beyond the headline?',
    'Is the subject identifiable without reading the series name?',
    'Does the cover create a specific visual question that invites a swipe?',
    'Would the key cover information survive a small trim on both sides?',
    'Does the cover signal basketball even without a caption?',
    'Could this cover stand out in a grid of game photos and box scores?',
  ],
  Hierarchy: [
    'Does every slide have a clear entry point for the eye?',
    'Can you immediately separate the main statement from supporting copy?',
    'Do the largest elements carry the most important information?',
    'Does reading order stay unambiguous across columns and panels?',
    'Are kicker labels less prominent than the content they introduce?',
    'Are incidental dates and issue numbers quieter than story numbers?',
    'Can readers distinguish attributions from the words being attributed?',
    'Are the strongest two elements on each slide linked rather than competing?',
    'Can a reader skim the major beats using only the largest elements?',
    'Is a meaningful detail emphasized on the final slide?',
  ],
  Type: [
    'Is supporting copy comfortably legible at phone size throughout?',
    'Are letters and digits distinct even in the tightest headline?',
    'Do headline line breaks preserve natural phrases?',
    'Do multiline text blocks avoid awkward orphaned words?',
    'Is line spacing generous enough for adjacent lines to stay separate?',
    'Is body copy set in short, easy-to-track lines?',
    'Are type styles limited to a coherent family of roles?',
    'Are punctuation, currency marks and number signs clearly formed?',
    'Do short labels remain legible without zooming?',
    'Is extended all-caps text confined to display roles?',
  ],
  Layout: [
    'Do major edges align on a clear grid?',
    'Do repeated panels use consistent internal padding?',
    'Is there breathing room between adjacent sections?',
    'Does grouping keep related elements closer than unrelated ones?',
    'Are blank areas purposeful rather than looking like missing content?',
    'Are both halves of each slide balanced in visual weight?',
    'Are text and images free of unintended collisions?',
    'Are headline and copy blocks comfortably inside the canvas?',
    'Do frames and rules end cleanly without tiny slivers or tangencies?',
    'Does each design feel composed for portrait rather than cropped from landscape?',
  ],
  Imagery: [
    'Is there at least one story-specific image, illustration or designed object?',
    'Can you identify the subject of every visual without reading fine print?',
    'Is the most important part of each focal image or graphic fully visible?',
    'Are focal details unobstructed by overlaid type or interface elements?',
    'Are shapes and subjects naturally proportioned without stretching?',
    'Are images and graphics sharp enough to recognize small defining details?',
    'Is the visual subject separated from background distractions?',
    'Do visual choices evoke this specific time, setting or event?',
    'Does each successive visual introduce new evidence or a fresh perspective?',
    'Is the strongest visual used at a scale that rewards a closer look?',
  ],
  Color: [
    'Does all primary text stand out strongly against its background?',
    'Does secondary copy keep enough contrast on the busiest slide?',
    'Are important boundaries visible even between similar colors?',
    'Is there a recognizable base palette across the deck?',
    'Is the brightest accent reserved for selective emphasis?',
    'Does each color have a consistent role across comparable slides?',
    'Can readers distinguish categories without relying only on hue?',
    'Do background colors support the subject rather than overpower it?',
    'Are shifts in brightness tied to changes in the story?',
    'Does the palette suit the mood of this particular subject?',
  ],
  Sequence: [
    'Does the second slide immediately develop the first slide visually?',
    'Is every transition a new beat rather than a restatement?',
    'Does the deck vary composition enough to avoid a template loop?',
    'Does the scale of the focal element change between beats?',
    'Is there a low-density visual pause between demanding reading sections?',
    'Can the reader track the same subject through changes in style?',
    'Does the visual order make the chronology or comparison easy to follow?',
    'Does a middle or later slide contain a visual surprise?',
    'Does the last slide visually resolve the promise of the first?',
    'Would the sequence still work if the reader never opened the caption?',
  ],
  Identity: [
    'Is a recognizable house mark or account identifier visible on the cover?',
    'Is the recurring series visually identifiable?',
    'Does the series treatment have a clear connection to its subject?',
    'Do recurring design elements appear in predictable positions?',
    'Would a standalone middle slide be recognizable as part of this deck?',
    'Is branding restrained enough to leave the story dominant?',
    'Does a distinctive visual motif recur with a purpose?',
    'Are decorative details drawn in a consistent style?',
    'Would the design still feel distinctive with the account handle hidden?',
    'Does the deck avoid looking like a generic presentation template?',
  ],
  Navigation: [
    'Is the direction to continue obvious on the cover?',
    'Can the reader tell how many slides are in the sequence from the artwork?',
    'Can the reader locate their current position on the interior slides?',
    'Do continuation cues stop on the final slide?',
    'Does the last slide look like an ending even without navigation marks?',
    'Are small footer elements aligned to a common edge?',
    'Are source or photo credits legible at phone size?',
    'Is there a clear separation between credits and navigation?',
    'Is the account name readable when a slide is shared alone?',
    'Do navigation and attribution occupy little enough space for the story?',
  ],
  Craft: [
    'Are all key words fully rendered without clipping or ellipses?',
    'Is the artwork free of empty placeholders or conspicuously unused rows?',
    'Is the export free of visible compression blocks or banding?',
    'Are strokes, borders and dividers crisp at this scale?',
    'Are symbols and glyphs displayed without replacement boxes?',
    'Are borrowed visuals free of distracting watermarks and screen controls?',
    'Do any inset visuals or sampled frames sit cleanly inside their boundaries?',
    'Does every slide look finished to the same standard as the cover?',
    'Would the smallest meaningful detail remain clear after a feed resize?',
    'Does the final composition reward a screenshot or share on its own?',
  ],
};
export const visualCriteria = Object.entries(groups).flatMap(([group, list]) =>
  list.map((question, i) => ({ group, id: group.toLowerCase() + (i + 1), question })));

export function visualGrade(probabilities) {
  const scores = Object.fromEntries(Object.keys(groups).map(g => [g, 0])), missed = [], uncertain = [];
  for (const { group, id } of visualCriteria) {
    const p = probabilities[id];
    if (!Number.isFinite(p) || p < 0 || p > 1) throw new Error('Invalid visual judgment for ' + id);
    if (p >= PASS) scores[group]++;
    else if (p <= 1 - PASS + 1e-9) missed.push(id);
    else uncertain.push(id);
  }
  return { met: visualCriteria.length - missed.length - uncertain.length, scores, missed, uncertain };
}
