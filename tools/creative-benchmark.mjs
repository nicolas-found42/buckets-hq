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
  if (process.argv.includes('--audit')) {
    console.log(JSON.stringify(await audit(JSON.parse(readFileSync(0,'utf8'))),null,2));
    process.exitCode=0;
  } else {
  const base = process.argv.includes('--checkout') ? process.argv[process.argv.indexOf('--checkout')+1] : '.';
  const { principlesFor,loadPrinciples } = await import(pathToFileURL(resolve(base,'lib/creative-lessons.mjs')));
  const { MEDIA,choicesFor } = await import(pathToFileURL(resolve(base,'studio/genres.mjs')));
  const {briefs} = JSON.parse(readFileSync(0,'utf8'));
  const inputs = createHash('sha256').update(JSON.stringify([briefs,loadPrinciples()])).digest('hex');
  console.log(JSON.stringify({inputs, coverage:coverage(briefs,principlesFor,choicesFor,Object.keys(MEDIA))},null,2));
  }
}

// Inspect complete experiments, including unproduced assignments, without
// treating an abstention or a factual hold as a loss in a taste comparison.
export async function audit({assignments,runs}) {
  const {compareRuns}=await import('./editorial-replay.mjs');
  if (!assignments?.length || new Set(assignments.map(a=>a.id)).size!==assignments.length ||
      assignments.some(a=>!a.id || !['draft','hold'].includes(a.expected)) || runs?.length!==2)
    throw Error('Supply unique assignments with expected outcomes and two complete runs.');
  const report=compareRuns(runs,assignments);
  const [base,variant]=runs;
  const axes={};
  for (const axis of ['overall','cover','sequence','design','humor']) {
    const votes={before:0,after:0,tie:0,both:0,neither:0,unrated:0};
    for (const a of assignments) {
      if (axis==='humor' && a.genre!=='meme') continue;
      const x=base.find(r=>r.id===a.id),y=variant.find(r=>r.id===a.id);
      const vote=(axis==='overall'?y.preference:y.facets?.[axis])??'unrated';
      if (!Object.hasOwn(votes,vote) || vote!=='unrated' && [x,y].some(r=>r.outcome!=='draft'))
        throw Error('Invalid '+axis+' preference for '+a.id);
      votes[vote]++;
    }
    const n=votes.before+votes.after, p=n?votes.after/n:null;
    let interval=null;
    if (n) {
      const z=1.96, mid=p+z*z/(2*n), spread=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n);
      interval=[(mid-spread)/(1+z*z/n),(mid+spread)/(1+z*z/n)];
    }
    axes[axis]={votes,decisive:n,preference:p,interval};
  }
  const costs=Object.fromEntries(['requests','dollars','seconds','editing'].map(k=>{
    const b=report.baseline.perUsable?.[k], a=report.candidate.perUsable?.[k];
    return [k,b>0 && a!=null?(b-a)/b:null];
  }));
  const risks=[];
  if (report.candidate.unsupported || report.candidate.lostPremise || report.candidate.mediaMisses) risks.push('Evidence, premise or media failure');
  if (report.candidate.usable<report.baseline.usable || report.candidate.failures>report.baseline.failures) risks.push('Fewer usable drafts or more failures');
  for (const [axis,row] of Object.entries(axes)) {
    if (!row.interval || row.interval[0]<=.5) risks.push('Inconclusive preference for '+axis);
    else if (row.preference<(axis==='sequence' ? .60 : .65)) risks.push('Preference below target for '+axis);
  }
  return {...report,axes,savingsPerUsable:costs,risks};
}
