import { LOOK_NAMES } from '../studio/looks.mjs';
// Only contemporary, distinct owner decisions for this genre. Suppress thin
// samples and never turn a preference into a fact, veto or publication action.
const voice = {
  'The 411':'Lead with what changed, who confirmed it and when it takes effect.',
  'White Pages':'Open on one dated detail a modern fan would miss.',
  'Wrong Number':'Keep the deadpan stat. Let the denominator land the joke.',
  'While You Were Out':'Write a message only the actual object could have left.',
  'Busy Signal':'Give the surprising number, a fair denominator and the basketball explanation.',
  'Party Line':'Take a position and give the strongest opposing play its due.',
  'Collect Call':'Choose a telling habit that an admirer would remember.',
  'Long Distance':'Return to the opening scene after the consequence is clear.',
  'Shoe Phone':'Name the detail a sneaker fan would spot in the photo.',
};
export const voiceFor=series=>Object.hasOwn(voice,series)?voice[series]:undefined;

export function tasteFor(rows,genre) {
  if (!genre) return [];
  const last=new Map();
  for (const row of rows) {
    if (row.genre!==genre) continue;
    const key=row.version && row.post ? row.post : row.versions && Object.keys(row.versions).sort().join('/');
    if (key) last.set(key,row);
  }
  const decisions=[...last.values()].slice(-30);
  if (decisions.length<5) return [];
  const results=[];
  for (const axis of ['cover','design','sequence','humor']) {
    const choices=decisions.map(row=>row.chosen?.[axis]).filter(x=>LOOK_NAMES.includes(x) || ['shorter','longer'].includes(x));
    if (choices.length<5) continue;
    for (const option of new Set(choices)) {
      const count=choices.filter(x=>x===option).length;
      if (count/choices.length>=.6) results.push({check:axis,signal:'Preferred executions often used '+option,count,total:choices.length});
    }
  }
  for (const [field,options] of [['reason',['Wrong voice','Weak opening','Weak ending','Too much copy','Wrong photo','Missing discovery','Too similar']],
    ['edits',['Cover','Media','Length','Caption','Ending','Design']]]) {
    for (const label of options) {
      const count=decisions.filter(row=>[row[field]].flat(2).includes(label)).length;
      if (count>=3 && count>=decisions.length*.4)
        results.push({check:label,signal:field==='reason'?'owner feedback':'edited area, direction unknown',count,total:decisions.length});
    }
  }
  return results.sort((a,b)=>b.count-a.count).slice(0,3);
}

const tokens=s=>new Set(String(s||'').toLowerCase().match(/[\p{L}\p{N}]+/gu)||[]);
export function captionNotes(caption,board,genre) {
  const words=tokens(caption), used=tokens(board.slides.join(' '));
  const suggestions=[];
  if (words.size>=5 && [...words].every(w=>used.has(w))) suggestions.push('Try one new detail or a shorter caption. This repeats the storyboard vocabulary.');
  if (genre==='meme' && /(?:the joke is|for context|in other words|if you didn.t get|here.s why)/i.test(caption))
    suggestions.push('Try cutting the explanation. Does the image still land the joke?');
  return suggestions;
}
