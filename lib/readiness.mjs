import { checkPost } from './check.mjs';
import { markOf, reviewIssue, reviewInputs } from './review.mjs';
import { sourceOf, versionOf } from './render.mjs';

export const phoneMinimum = 60;
export const weakGenre = genre => genre?.grade === 'weak' || !!genre?.failedMust?.length;

// Editorial advice is separate from the owner's approval and posting controls.
export function readiness(post, assets = [], check = checkPost(post, assets)) {
  const production = post.production;
  const matches = row => row?.mark === markOf(post) && (!row.inputs || row.inputs === reviewInputs(post)) && (!row.version || row.version === versionOf(post));
  const studio = matches(production?.studioReview);
  const last = studio ? production.studioReview : production?.revisions?.at(-1);
  const current = matches(last);
  const issues = [...check.problems], facts = reviewIssue(post);
  const { creative, art, rubric } = current ? last : {};
  const exported = !!post.export?.files?.length && post.export.of === sourceOf(post);
  const rights = check.notes.filter(n => /from the web|source written/i.test(n));
  if (production && post.slides.some(s => s.type === 'clip' && !s.file))
    issues.push('Find the missing footage or revise the storyboard.');
  const promise = current ? last.promise : null;
  if (studio && !last.passed) issues.push('Revisit Studio’s visual and copy checks.');
  if (production && !current) issues.push('Review this version of the slides and caption.');
  if (promise?.problems?.length) issues.push(...promise.problems);
  if (current && production.commission && !promise?.checked) issues.push('Check the promised reveal and ending.');
  for (const x of production?.media?.exceptions || []) issues.push('Slide ' + x.slide + ' needs photo review. ' + x.reason);
  if (current && (!art || art.grade !== 'yes')) issues.push('Art review needed. ' + (art?.feedback || []).join(' '));
  if (current && production.intent?.treatment && !creative) issues.push('Phone and genre review unavailable.');
  if (weakGenre(creative?.genre)) issues.push('Genre review needs attention. ' + (creative.genre.feedback || []).join(' '));
  if (creative?.phone?.score < phoneMinimum) issues.push('Phone review needs attention. ' + (creative.phone.feedback || []).join(' '));
  if (!creative && rubric?.grade === 'no') issues.push('Editorial review needed. ' + rubric.feedback.join(' '));
  if (current && rubric?.grade === 'unavailable') issues.push('Editorial review unavailable.');
  if (production && rights.length) issues.push('Check photo permissions and credits.');
  if (post.export?.files?.some(f => f.poster)) issues.push('Watch the entire exported clip and confirm the decisive action.');
  return { ready: !issues.length, current, studio, issues, rights, exported,
    facts: facts || (post.verification?.owner ? 'Owner confirmed' : production ? 'Checked' : 'Manual draft'),
    promise: promise?.checked ? (promise.problems.length ? 'Needs work' : 'Delivered') : 'Unchecked',
    label: issues.length ? 'Needs attention' : 'Ready for owner review' };
}
