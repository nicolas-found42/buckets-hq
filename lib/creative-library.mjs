// Deliberately separate from the asset library. No API exports a file path.
import { readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { p, ROOT } from './store.mjs';
import { getKv, updateKv } from './db.mjs';

const key = 'creative_reference_preferences';
export const preferences = ['Premise','Writing','Visuals','Structure','Fits Buckets','Too generic','Wrong identity','Avoid'];
const invalid = () => Object.assign(Error('Reference unavailable. Refresh the library.'),{code:404});
let cached;
export function catalog() {
  const file=p('research','corpus','creative-index.json');
  try {
    const stat=statSync(file);
    const stamp=[stat.ino,stat.mtimeMs,stat.size].join('/');
    if (cached?.stamp===stamp) return cached;
    const doc=JSON.parse(readFileSync(file,'utf8'));
    if (doc.version!==1 || !doc.fingerprint || !doc.posts.every(x=>/^[\w-]+$/.test(x.code) &&
      typeof x.account==='string' && typeof x.kind==='string' && x.labels && Array.isArray(x.media) && x.media.length &&
      x.media.every(m=>typeof m.path==='string'))) throw invalid();
    return cached={...doc, stamp, byCode:new Map(doc.posts.map(x=>[x.code,x]))};
  } catch { return null; }
}

export function referenceFile(code,position) {
  const file=catalog()?.byCode.get(code)?.media[Number(position)]?.path;
  if (!/^\d+$/.test(position) || !/^nba-corpus\/rounds\/round-[\w-]+\/[\w.~-]+\/[\w.-]+\/\d+\.(?:jpg|jpeg|png|webp|mp4)$/i.test(file)) throw invalid();
  if (file.split('/').some(s=>s.startsWith('.'))) throw invalid();
  const expected=path.join(realpathSync(ROOT),file);
  try {
    if (realpathSync(expected)===expected && statSync(expected).isFile()) return expected;
  } catch { /* Removed since the last index build. */ }
  throw invalid();
}

export function rateReference({code,preference,selected,fingerprint}) {
  const library=catalog();
  if (!library?.byCode.has(code) || library.fingerprint!==fingerprint || !preferences.includes(preference) ||
    typeof selected!=='boolean') throw invalid();
  const id='ref:'+code;
  const all=updateKv(key,{},rows=>{
    const next = new Set(rows[id] || []);
    if (selected) next.add(preference); else next.delete(preference);
    if (next.size) rows[id]=[...next]; else delete rows[id];
  });
  return {selected:all[id]||[]};
}

const themes = {
  reveal:['Hide one decisive detail until the payoff.','A necessary qualification belongs beside its claim.'],
  escalation:['Each new beat should raise the stakes.','Cut an extra example if it weakens the peak.'],
  timeline:['Show the moment that changed what followed.','A chronology can hide the actual turning point.'],
  quote_context:['Show what prompted the quotation.','Check the full exchange for qualifications.'],
  one_beat:['Try delivering the whole thought in one frame.','Keep a second frame if it changes the interpretation.'],
  punchline:['Let the last image finish the joke.','Extra explanation after the laugh can spoil it.'],
  reaction:['Show the response that tells us how the play felt.','A generic expression can imply a reaction that never happened.'],
  irony:['Let the audience spot the contradiction.','The contrast needs to be clear without the caption.'],
  absurd:['Present the incongruity with a straight face.','Keep the denominator visible if the joke depends on sample size.'],
  observation:['Find a habit fans recognize immediately.','Verify the pattern across more than one incident.'],
  game_action:['Open close to the action and leave the consequence visible.','Keep enough lead time to identify the play.'],
  face:['Try a crop that preserves the expression.','Retain the context if the action is the story.'],
  object:['Give the decisive object visual priority.','Establish whose object it is and why it matters.'],
  photo_essay:['Let each photograph reveal a new part of the story.','A repeated scene may only need one frame.'],
  relatable:['Start with a small routine a fan recognizes.','A generic fan stereotype can miss the specific observation.'],
  visual:['Try removing every word except the setup.','If the subject of the joke disappears in the crop, change the image.'],
  wordplay:['Keep only the two meanings that collide.','A pun that requires an explanation belongs in a different treatment.'],
  exaggeration:['Show the real scale before exaggerating the reaction.','Keep the reported number literal.'],
  highlight_mix:['Cut on a repeated action so the change is visible.','Do not mix games in a way that suggests a single possession.'],
  reaction_comedy:['Leave just enough time to read the reaction.','A different game cannot stand in for an actual response.'],
  diagram:['Make the comparison readable at a glance.','Keep units and time periods comparable.'],
};
const aliases = {jokes:'joke',funny:'joke',humor:'joke',historical:'archive',history:'archive',photos:'photo',
  carousels:'carousel',clips:'video',reels:'reel',ending:'payoff',swipe:'second',minimal:'minimal',photograph:'photo'};
const terms = value=>String(value).toLowerCase()
  .replace(/little text|low.text|minimal (?:copy|text)/g,'sparse')
  .replace(/(?:second slide|slide (?:two|2))/g,'second')
  .replace(/(?:technically|absurdity|statistical joke)/g,'absurd')
  .replace(/(?:contrast|comparison|reversal|contradiction)/g,'reveal')
  .split(/[^a-z0-9]+/).filter(x=>x.length>2).map(x=>Object.hasOwn(aliases,x)?aliases[x]:x);
function patterns(row) {
  const a=row.labels;
  return [a.mechanism,a.story_shape,a.ending,a.lead,a.clip_type,a.format,a.reaction && 'reaction'].filter(k=>Object.hasOwn(themes,k));
}
function tokens(row,includeAccount=false) {
  const a=row.labels;
  return new Set(terms([row.kind,includeAccount && row.account,...Object.keys(a).filter(k=>a[k]===true),...Object.values(a).filter(v=>typeof v==='string'),
    a.mechanism && 'joke',a.second_delivers>=.7 && 'second',a.payoff_cover>=.7 && 'payoff',row.media.some(m=>m.path.endsWith('.mp4')) && 'video'].filter(Boolean).join(' ')));
}
export function searchReferences(q) {
  const library=catalog();
  if (!library) return {available:false};
  const votes=getKv(key,{}), offset=Math.max(0,Math.trunc(+q.get('offset')||0));
  const query=new Set(terms(q.get('q')||'')), kind=q.get('kind'), pin=q.get('code');
  const rated=q.get('rated');
  const matches=[];
  for (const row of library.posts) {
    const selected=votes['ref:'+row.code]||[];
    if (kind && row.kind!==kind || pin && pin!==row.code || rated && !selected.includes(rated)) continue;
    const hay=tokens(row,true);
    const hits=[...query].filter(term=>hay.has(term));
    if (!query.size || hits.length) matches.push({row,selected,hits});
  }
  matches.sort((a,b)=>b.hits.length-a.hits.length || patterns(b.row).length-patterns(a.row).length);
  const results=matches.slice(offset,offset+12).map(({row,selected,hits})=>{
    const {code,account,kind,date,likes,peers,relative,labels,media}=row;
    const [pattern]=patterns(row);
    const counter=pattern && library.posts.find(other=>other.account!==account && other.kind===kind &&
      patterns(other).includes(pattern) && ((labels.payoff_cover>=.7 && other.labels.payoff_cover<.4) ||
      (labels.payoff_cover<.4 && other.labels.payoff_cover>=.7) || relative>1 && other.relative<1));
    return {code,account,kind,date,likes,peers,relative,labels,selected,hits,lesson:themes[pattern],counter:counter?.code,
      media:media.map((m,i)=>({video:m.path.endsWith('.mp4'),src:'/api/creative-media?code='+encodeURIComponent(code)+'&i='+i}))};
  });
  return {available:true,summary:library.summary,fingerprint:library.fingerprint,preferences,results,total:matches.length,offset};
}

// Only fixed, original instructions cross the writer boundary. Never pass a caption,
// an account, a file path or even an identifier from the corpus to a provider.
export function referenceAdvice(topic,stage) {
  const lib=catalog();
  if (!lib) return [];
  const input = new Set(terms([topic.title,topic.body,topic.mechanism,topic.reaction,topic.genre==='meme'?'joke':''].join(' ')));
  const votes=getKv(key,{}), candidates=[];
  const visualThemes=['object','face','diagram','photo_essay'];
  const footage=['game_action','highlight_mix','reaction_comedy'];
  const facets={concept:'Premise',cover:'Visuals',storyboard:'Structure',caption:'Writing'};
  for (const row of lib.posts) {
    const rated=votes['ref:'+row.code]||[];
    if (rated.some(x=>['Avoid','Wrong identity','Too generic'].includes(x))) continue;
    const hay=tokens(row);
    const overlap=[...input].filter(t=>hay.has(t)).length;
    if (!overlap) continue;
    const facet=facets[stage];
    const weight=overlap+(rated.includes(facet)?2:0)+(rated.includes('Fits Buckets')?1:0);
    for (const k of new Set(patterns(row))) {
      const visual=visualThemes.includes(k);
      if (stage==='cover' ? !visual : visual) continue;
      if (footage.includes(k) && topic.mediaMode==='photos' || k==='photo_essay' && topic.mediaMode==='clips') continue;
      if (stage==='caption' && !['punchline','wordplay','absurd','observation','irony','one_beat'].includes(k)) continue;
      if (input.has(k)) candidates.push({k,weight:weight+2});
      else candidates.push({k,weight});
    }
  }
  const ordered=candidates.sort((a,b)=>b.weight-a.weight).map(r=>r.k);
  return [...new Set(ordered)].slice(0,2).map(k=>({try:themes[k][0],limit:themes[k][1],
    examples:candidates.filter(c=>c.k===k).length}));
}
