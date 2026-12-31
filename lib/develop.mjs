import { listIdeas } from './store.mjs';
import { refineIdea } from './refine.mjs';
import { startWriting, writing, savePitch } from './writer.mjs';
import { isWriter, normalizeModel } from './writers.mjs';
import { choicesFor, genreFor, MEDIA } from '../studio/genres.mjs';
import { PILLARS } from '../studio/templates.mjs';

const fail = (code, msg) => Object.assign(Error(msg), { code });

// The seed is already on disk. A slow provider must never replace a later edit,
// race a queued draft, or lose the original sentence when an attempt fails.
export async function developIdea({ id, updated, format, genre = format, theme, mediaMode, series, writer, model = '', ask = '', draft = false, date },
  { refine = refineIdea, enqueue = startWriting, queue = writing } = {}) {
  const spec = genreFor(genre);
  if (!spec) throw fail(400, 'Choose a genre.');
  if (!isWriter(writer)) throw fail(400, 'Choose a writer.');
  const normalizedModel = normalizeModel(writer, model);
  if (typeof ask !== 'string' || ask.length > 1000 || typeof draft !== 'boolean') throw fail(400, 'Check your edit request.');
  const current = (await listIdeas()).find(i => i.id === id);
  if (!current || !['new', 'developing'].includes(current.status) || !updated || current.updated !== updated)
    throw fail(409, 'The idea changed. Reopen it to use the latest version.');
  const q = await queue();
  if ((q.running && q.idea.id === id) || q.waiting.some(j => j.idea.id === id))
    throw fail(409, 'This idea is already in Generation.');
  const prior = choicesFor(current);
  if (theme === undefined) theme = prior.theme;
  if (mediaMode === undefined) mediaMode = prior.mediaMode;
  if (series === undefined) series = prior.series;
  if (typeof theme !== 'string' || theme.length > 100 || /[\r\n]/.test(theme)) throw fail(400, 'Use a short theme.');
  if (typeof mediaMode !== 'string' || !Object.hasOwn(MEDIA, mediaMode)) throw fail(400, 'Choose a media option.');
  const family = Object.keys(PILLARS).find(k => PILLARS[k].formats.includes(series));
  if (!family && series !== '' && series !== prior.series) throw fail(400, 'Choose a series.');
  const pillar = family || spec.pillar;
  const choices = { treatment: genre, theme: theme.trim(), mediaMode, series, pillar };
  const seed = current.seed || current.title;
  const revision = ask.trim();
  const originalNotes = current.seedNotes || ((!current.seed || !current.angle) && current.body ? JSON.stringify(current.body) : '');
  let priorNotes;
  if (current.seedNotes && current.angle) {
    try { priorNotes = JSON.parse(originalNotes); }
    catch { throw fail(409, 'The saved notes could not be read. Check the idea before regenerating.'); }
  }
  const context = [priorNotes, current.body].filter(Boolean).join('\n\n');
  const result = await refine({
    title: seed, body: context.slice(0, 6000), ...choices, writer, ...(normalizedModel && { model: normalizedModel }),
    previous: current.title !== seed || current.body ? current.title : '', revision,
  });
  const { title, body, warnings, details, reviewed, sources, sourceCoverage, editorial, mediaReadiness } = result;
  const summary = { admission: result.admission, title, details, warnings, reviewed, sources, coverage: sourceCoverage.filter(x => x.hits > 0) };
  if (!result.safeToApply) return { idea: current, suggestion: summary, applied: false };
  const idea = await savePitch(current, {
    seed, seedNotes: originalNotes, ...choices, title, body, status: 'developing', problem: '',
    angle: result.angle, mediaReady: mediaReadiness?.level || '', need: editorial?.userNeed?.choice || '',
    slot: editorial?.dailySlot || '', shelfLife: editorial?.shelfLife?.choice || '', score: '',
  });
  const response = { idea, suggestion: summary, applied: true };
  if (draft) {
    try { response.job = await enqueue({ id, writer, ...(normalizedModel && { model: normalizedModel }), date, expectedUpdate: idea.updated }); }
    catch (error) { response.problem = error.message; }
  }
  return response;
}
