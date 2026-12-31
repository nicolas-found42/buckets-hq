// Offline compatibility probe. Evaluate the same saved briefs under each mode.
// Pass --checkout /path/to/baseline to measure another build against the same inputs.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';

export function coverage(briefs, select, choices, modes) {
  if (!briefs.length || new Set(briefs.map(x=>x.id)).size !== briefs.length) throw Error('Expected unique assignments');
  return Object.fromEntries([...modes,'assigned'].map(mode => {
    const counts = { total:0, missingVideo:0, missingPhoto:0, missingHumor:0, missingSequence:0, wrongMedia:0 };
    for (const b of briefs) {
      const { genre, theme, mediaMode } = choices({treatment:b.genre,mediaMode:mode==='assigned'?b.mediaMode:mode});
      const task = {title:b.sentence, genre, theme, mediaMode, kind:mediaMode};
      const areas = select(task).map(r=>r.area);
      counts.total++;
      if (['include','clips','mixed'].includes(mediaMode) && !areas.includes('video')) counts.missingVideo++;
      if (['photos','mixed'].includes(mediaMode) && !areas.includes('photo')) counts.missingPhoto++;
      if (genre==='meme' && !areas.includes('humor')) counts.missingHumor++;
      if (mediaMode==='photos' && areas.includes('video') || mediaMode==='clips' && areas.includes('photo')) counts.wrongMedia++;
      if (!select({...task,slides:3},{stage:'storyboard'}).some(x=>x.area==='carousel')) counts.missingSequence++;
    }
    return [mode,counts];
  }));
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const base = process.argv.includes('--checkout') ? process.argv[process.argv.indexOf('--checkout')+1] : '.';
  const { principlesFor,loadPrinciples } = await import(pathToFileURL(resolve(base,'lib/creative-lessons.mjs')));
  const { MEDIA,choicesFor } = await import(pathToFileURL(resolve(base,'studio/genres.mjs')));
  const {briefs} = JSON.parse(readFileSync(0,'utf8'));
  const inputs = createHash('sha256').update(JSON.stringify([briefs,loadPrinciples()])).digest('hex');
  console.log(JSON.stringify({inputs, coverage:coverage(briefs,principlesFor,choicesFor,Object.keys(MEDIA))},null,2));
}
