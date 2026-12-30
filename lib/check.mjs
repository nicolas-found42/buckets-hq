// The rules a post must pass before it can be approved.
import { reviewIssue } from './review.mjs';
import { editorialNotes } from '../studio/editorial.mjs';
import { statSync } from 'node:fs';
import { choicesFor } from '../studio/genres.mjs';
import { TEMPLATES, PILLARS } from '../studio/templates.mjs';
import { inside, captionText, sourceOf } from './render.mjs';
import { LOOKS, dataPhotoProblem, isKind, kindProblem } from '../studio/looks.mjs';

// Only a field drawn by its slide template can supply media. An exported
// graphic, a search request and an unused photo field do not count.
export function mediaProblem(slides, idea) {
  const shown = slides.filter(s => !TEMPLATES[s.type]?.video || s.file);
  const photo = shown.some(s => TEMPLATES[s.type]?.fields?.includes('photo') && typeof s.photo === 'string' && /\.(jpe?g|webp|png|avif|gif|heic|tiff?)$/i.test(s.photo));
  const clip = shown.some(s => TEMPLATES[s.type]?.video && typeof s.file === 'string' && /\.(mp4|m4v|mov|webm|mkv)$/i.test(s.file));
  if (!photo && !clip) return 'Add a photo or attach a clip. Text, graphics and clip requests alone cannot be posted.';
  const { mediaMode } = choicesFor(idea || {});
  if (mediaMode === 'mixed' && !(photo && clip)) return 'This idea needs both a photo and an attached clip.';
  if (mediaMode === 'photos' && clip) return 'This idea calls for photos only. Remove the clip.';
  if (mediaMode === 'clips' && shown.some(s => !TEMPLATES[s.type]?.video)) return 'This idea calls for clips only. Use a clip on each slide.';
  if (mediaMode === 'include' && !clip) return 'This idea needs at least one attached clip.';
  return '';
}

export function checkPost(post, assets = []) {
  const problems = [], notes = [], web = [], rights = new Map(assets.map(a => [a.file, a]));
  const issue = reviewIssue(post); if (issue) problems.push(issue);
  if (post.shelf) problems.push('Restore this post in Studio before approving it.');
  if (!PILLARS[post.pillar]) problems.push(`Unknown content type "${post.pillar}".`);
  if (!post.caption?.trim()) problems.push('Caption is empty.');
  if (captionText(post).length > 2200) problems.push('Caption is over Instagram\'s 2,200 characters.');
  if ((post.hashtags || []).length > 5) problems.push('More than 5 hashtags.');
  if (post.pillar !== 'meme' && !post.sources?.length) problems.push('No source listed. News, history and player facts need one.');
  const shown = post.slides.filter(s => !TEMPLATES[s.type]?.video || s.file);
  if (shown.length < 2 || shown.length > 20) problems.push(`A carousel needs 2 to 20 slides. This has ${shown.length}.`);
  if (post.look && !Object.hasOwn(LOOKS, post.look)) problems.push(`There is no look called "${post.look}".`);
  else if (!post.look && post.slides.some(s => isKind(s.type))) notes.push('No look chosen yet. The slides use the tabloid look until you pick one.');
  if (post.status === 'draft') {
    const missing = mediaProblem(post.slides, post.originalIdea);
    if (missing) problems.push(missing);
    const photoProblem = dataPhotoProblem(post.look, shown);
    if (photoProblem) problems.push(photoProblem);
  }
  post.slides.forEach((s, i) => {
    const n = `Slide ${i + 1}`;
    if (!TEMPLATES[s.type]) return problems.push(`${n}: unknown template "${s.type}".`);
    const gap = kindProblem(s); if (gap) problems.push(`${n}: ${gap}`);
    if (TEMPLATES[s.type].video && !s.file) notes.push(`${n}: no clip yet, so it is left out. Wanted: ${s.wanted || 'any clip'}`);
    if (s.cutout && !s.photo) problems.push(`${n}: name the photo this cutout came from, so its credit stays with it.`);
    for (const f of [s.photo, s.cutout, s.file].filter(Boolean)) {
      let there = false; try { const file = statSync(inside(f)); there = file.isFile() && file.size > 0; } catch { }
      if (!there) { problems.push(`${n}: ${f} is missing.`); continue; }
      if (f === s.cutout) continue; // its photo carries the rights
      const a = rights.get(f);
      if (!a || a.rights === 'unknown') notes.push(`${n}: no source written down for ${f}.`);
      else if (a.rights === 'unlicensed') web.push(i + 1);
      else if (a.rights === 'free' && /CC BY/i.test(a.licence || '') && !s.credit) problems.push(`${n}: this licence requires a photo credit.`);
    }
  });
  if (web.length) notes.push(`From the web: slide ${web.join(', ')}. The owner can ask Instagram to take it down.`);
  (post.export?.warnings || []).forEach(w => problems.push(w));
  if (!post.export?.files?.length) problems.push('No pictures yet. Press Save and export.');
  else if (post.export.of !== sourceOf(post)) problems.push('The pictures don\'t show the latest slides. Press Save and export.');
  return { problems, notes, editorial: post.status === 'draft' ? editorialNotes(post) : [] };
}
