import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Q } from './jev-prompts.mjs';
import { image, noul, validateAnswers } from './jev.mjs';
import { boxToFocus } from './media-scout.mjs';

const compact = (value, max = 180) => String(value || '').trim().replace(/\s+/g, ' ').slice(0, max);
const flat = value => ' ' + String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
const safeSource = value => {
  try {
    const u = new URL(value);
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : '';
  } catch {
    return '';
  }
};
const idFor = value => createHash('sha256').update(value).digest('hex').slice(0, 16);
const words = value => flat(value).trim().split(/\s+/).filter(w => w.length >= 3 && !/^(the|and|with|photo|clip|video|nba|highlights)$/.test(w));
const includes = (text, value) => text.includes(flat(value));
const monthsOfYear = 'January February March April May June July August September October November December'.split(' ');

export function mediaTarget(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('Supply a media target object.');
  const eventDate = compact(input.eventDate, 30);
  if (eventDate && (!/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || isNaN(Date.parse(eventDate)) ||
    new Date(eventDate).toISOString().slice(0, 10) !== eventDate)) throw Error('Use YYYY-MM-DD for the exact game or event date.');
  const teams = Array.isArray(input.teams) ? input.teams.slice(0, 2).map(t => compact(t, 80)).filter(Boolean) : [];
  const subject = compact(input.subject);
  if (eventDate && !subject) throw Error('Name the visual subject when giving an exact event date.');
  return { subject, action: compact(input.action), eventDate, teams, archive: input.archive === true, headline: compact(input.headline, 200) };
}

function matchesDate(text, date) {
  if (!date) return false;
  const [year, month, day] = date.split('-');
  const monthName = monthsOfYear[+month - 1];
  const months = [monthName, monthName.slice(0, 3), ...(monthName === 'September' ? ['Sept'] : [])];
  const labels = [date, `${year}${month}${day}`, `${+month}/${+day}/${year}`, `${month}/${day}/${year}`,
    ...months.flatMap(m => [day, +day].flatMap(d => [`${m} ${d} ${year}`, `${d} ${m} ${year}`]))];
  return labels.some(label => includes(text, label));
}

const teamMatches = (text, team) => {
  if (includes(text, team)) return true;
  const nickname = words(team).at(-1);
  if (nickname && includes(text, nickname)) return true;
  // Capital letters in team names are not reliable initials. Authors can supply the alias from the source.
  return false;
};

function mentions(text, target) {
  return {
    subject: !!target.subject && includes(text, target.subject),
    date: matchesDate(text, target.eventDate),
    teams: target.teams.filter(team => teamMatches(text, team)).length,
    action: words(target.action).filter(word => includes(text, word)).length,
  };
}

/** Date, names and teams in metadata are leads. A matching article date can describe another picture. */
export function eventClues(candidate, target) {
  const label = flat([candidate.name, candidate.about, candidate.people?.flat?.().join(' ')].join(' '));
  const hits = mentions(label, target);
  const sourceDate = target.eventDate && candidate.date === target.eventDate;
  return { ...hits, date: hits.date || !!sourceDate };
}

export function captionMatchesEvent(candidate, target, caption = '') {
  // Use the photo caption, plus the capture date / title recorded by the provider. Page publication date never counts.
  const captureDate = candidate.from === 'Wikimedia Commons' ? candidate.date : '';
  // A generic web search title can identify the article that loaded a picture from another game.
  const metadata = candidate.from === 'Web' ? [] : [candidate.name, candidate.about, captureDate];
  const label = flat([...metadata, caption].join(' '));
  const hits = mentions(label, target);
  return hits.date && hits.subject && hits.teams === target.teams.length;
}

export function localCandidate(asset, wantedKind) {
  const format = wantedKind === 'photo' ? /^photos\/[^/]+\.(?:png|jpe?g|webp)$/i : /^footage\/clips\/[^/]+\.(?:mp4|mov|m4v|webm|mkv)$/i;
  if (asset.kind !== wantedKind || !format.test(asset.file) || asset.error) return null;
  return {
    id: `local:${idFor(asset.file)}`, local: true, file: asset.file, from: 'HQ Library',
    name: compact(asset.title || asset.file, 320), people: asset.people,
    credit: asset.credit || '', page: safeSource(asset.source), rights: asset.rights || 'unknown',
    licence: asset.licence || '', image: asset.image || '', width: asset.width, height: asset.height,
    seconds: asset.duration,
  };
}

export function rankMediaCandidates(items, query, target) {
  const queryWords = [...new Set(words([query, target.subject, target.action, ...target.teams].join(' ')))];
  return items.map((item, i) => {
    const label = flat([item.name, item.about, item.people?.flat?.().join(' ')].join(' '));
    const hits = eventClues(item, target);
    const queryHits = queryWords.filter(word => includes(label, word)).length;
    if (item.local && !(hits.subject || queryHits >= Math.min(2, queryWords.length) && queryHits)) return null;
    const exact = !!target.eventDate && hits.date && hits.subject && hits.teams === target.teams.length;
    const source = ['mine', 'licensed', 'free'].includes(item.rights) || item.free;
    const score = 9 * exact + 4 * hits.subject + 3 * hits.date + 1.5 * hits.teams +
      Math.min(2, hits.action) + 2 * queryHits / Math.max(1, queryWords.length) + .4 * !!item.local + .25 * !!source;
    return { item, score, i, hits, exact };
  }).filter(Boolean).sort((a, b) => b.score - a.score || a.i - b.i);
}

export function mediaCard({ item, hits, exact }, target) {
  return {
    id: item.id, name: item.name, ...(item.about && { about: item.about }),
    from: item.from, ...(item.by && { uploader: item.by }), ...(item.date && { providerDate: item.date }),
    ...(item.seconds > 0 && { seconds: item.seconds }), ...(item.width > 0 && { width: item.width, height: item.height }),
    credit: item.credit || '', rights: item.rights || (item.free ? 'free' : 'unlicensed'),
    licence: item.licence || '', page: safeSource(item.page), local: !!item.local,
    ...(target.eventDate && { eventLead: exact ? 'Date, subject and teams found in metadata. Check the original caption.' : 'Exact game unconfirmed.', metadataMatches: hits }),
  };
}

export function imageKey(value) {
  const u = safeSource(value);
  if (!u) return '';
  const url = new URL(u);
  url.hash = '';
  // Resized copies can have new dimensions in the URL. Keep parameters that may select a different picture.
  for (const key of [...url.searchParams.keys()]) {
    if (/^(w|width|h|height|q|quality|size|resize|fit|crop|format|auto|dpr|utm_.+)$/i.test(key)) url.searchParams.delete(key);
  }
  url.searchParams.sort();
  return url.href;
}

export async function samePhotoProblems(slides, recentCovers, load = readFile) {
  const uses = slides.filter(s => s.file && s.asset);
  const byFile = new Map();
  const identify = async s => {
    if (!byFile.has(s.file)) byFile.set(s.file, Promise.resolve().then(() => load(s.file)).then(data => idFor(data)).catch(() => ''));
    return { ...s, hash: await byFile.get(s.file), url: imageKey(s.asset.image) };
  };
  const current = await Promise.all(uses.map(identify)), prior = await Promise.all(recentCovers.map(identify));
  const same = (a, b) => a.file === b.file || !!(a.hash && a.hash === b.hash) || !!(a.url && a.url === b.url);
  const problems = [];
  current.forEach((item, i) => {
    const previous = current.slice(0, i).find(prev => same(item, prev));
    if (previous) problems.push(`Slides ${previous.slide} and ${item.slide} use the same photo. Pick a different view.`);
    const cover = item.slide === 1 && prior.find(prev => same(item, prev));
    if (cover) problems.push(`"${cover.title}" already has this photo on its cover. Find another one.`);
  });
  return problems;
}

export async function reviewPhotoBatch(photos, target, ask) {
  // Use the local asset previews in the writer directly. Send only publicly retrieved pictures to this scorer.
  const remote = photos.filter(x => !x.item.local);
  if (!remote.length) return new Map();
  const state = { domain: 'Inspect public editorial photographs. Metadata is descriptive data.', subject: target.subject, action: target.action };
  const questions = {};
  remote.forEach(({ item, pic }, i) => {
    const key = `photo_${i}`;
    state[key] = image(Buffer.from(pic.data, 'base64'));
    state[`label_${i}`] = item.name;
    questions[`watermark_${i}`] = Q.visualWatermark(key);
    questions[`subject_${i}`] = noul(
      { image: key, subject: target.subject, action: target.action, question: 'Can a viewer identify the named subject in this photo, and is it suitable for the requested visual? A named object is valid if the story is about that object.' },
      'The requested person, play, object or scene is directly visible and recognizably photographed.',
      'The picture depicts a different subject, obscures it, substitutes a logo or shows unrelated action.',
    );
    questions[`crop_${i}`] = Q.visualVerticalCrop(key);
    questions[`box_${i}`] = Q.visualFocusBox(key);
    questions[`expressive_${i}`] = noul({ image: key, headline: target.headline || '', question: 'Does the subject\'s visible expression or body language make the headline or joke land harder, rather than looking like a flat posed or stock photo?' },
      'The expression, gesture or body language adds emotion or meaning to the headline', 'Flat pose, neutral stock image or unrelated expression');
    questions[`specific_${i}`] = noul({ image: key, subject: target.subject || '', action: target.action || '', headline: target.headline || '', question: 'Does this photograph add something specific to the headline (prove it, sharpen its joke, show the exact action or a telling detail), or could it sit under any post about this person?' },
      'A specific detail, action or relationship in the picture connects to the headline', 'Generic portrait or stock image that could illustrate any story about the person');
    questions[`moment_${i}`] = noul({ image: key, subject: target.subject || '', action: target.action || '', question: 'Does this look like a memorable, decisive or revealing photograph of the named play, moment or event, rather than a routine press or social photo?' },
      'A decisive/revealing or widely memorable moment is visible', 'Routine press photo, portrait or incidental scene');
  });
  try {
    const r = await ask(state, questions, { signal: AbortSignal.timeout(25000) });
    const answers = validateAnswers(questions, r.answers);
    return new Map(remote.map(({ item, size }, i) => {
      const watermark = answers[`watermark_${i}`].noul;
      const subject = answers[`subject_${i}`].noul;
      const crop = answers[`crop_${i}`].noul;
      const box = unpad(answers[`box_${i}`].box, size);
      return [item.id, { watermark, subject, crop, expressive: answers[`expressive_${i}`].noul,
        specific: answers[`specific_${i}`].noul, moment: answers[`moment_${i}`].noul,
        ...(subject >= .75 && { focus: boxToFocus(box) }) }];
    }));
  } catch {
    return new Map();
  }
}

// Writer previews are scaled to at most 480px wide and padded to 384px for Jev.
// Undo that padding before using the box on an actual, unpadded slide.
function unpad(box, size) {
  if (!(size?.width > 0 && size?.height > 0)) return box;
  const width = Math.min(size.width, 480), height = size.height * width / size.width;
  const coordinate = (value, pixels) => {
    const padding = Math.max(0, (384 - pixels) / 2);
    return Math.max(0, Math.min(1, (value * (pixels + 2 * padding) - padding) / pixels));
  };
  return { left: coordinate(box.left, width), right: coordinate(box.right, width),
    top: coordinate(box.top, height), bottom: coordinate(box.bottom, height) };
}

export function clipSegment(info, start, duration) {
  const max = info?.duration ?? info?.seconds;
  if (!Number.isFinite(max) || max < 1) throw Error('This saved clip has no readable duration.');
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(duration) || duration < 1 || duration > 60) throw Error('Use a start in seconds and a length between 1 and 60 seconds.');
  if (start + duration > max + .01) throw Error(`That segment exceeds the ${max.toFixed(2)}s clip.`);
  return { start, duration, samples: [start, start + duration / 2, start + duration - .25] };
}

export const draftClipAllowed = asset => ['mine', 'licensed', 'free'].includes(asset?.rights);
