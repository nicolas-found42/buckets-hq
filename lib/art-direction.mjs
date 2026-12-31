// Editorial checks describe specific, revisable decisions. They never certify facts.
export const beatFields = {
  role:'Narrative job', before:'What a fan knows entering the slide', change:'New information or feeling',
  visual:'What the image or action proves', next:'Reason to swipe or stop', loss:'What disappears if we cut it',
};
const normalize=s=>String(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();

export function planBeats(slides, beats, brief) {
  if (beats!=null && (!Array.isArray(beats) || beats.length!==slides.length ||
    beats.some(b=>Object.keys(beatFields).some(k=>typeof b?.[k]!=='string' || !b[k].trim() || b[k].length>400))))
    throw Error('Give each slide one complete beat with its visual, change and deletion cost.');
  const rows=slides.map((slide,i)=>beats
    ? Object.fromEntries(Object.keys(beatFields).map(k=>[k,beats[i][k].trim()]))
    : {role:slides.length===1?'complete':i===0?'promise':i===slides.length-1?'payoff':'advance',change:slide});
  const notes=[];
  const seen=new Map();
  rows.forEach(({change},i)=>{
    const key=normalize(change);
    if (seen.has(key)) notes.push('Slide '+(i+1)+' repeats slide '+seen.get(key)+'. Combine them or show a new beat.');
    else seen.set(key,i+1);
  });
  if (slides.length>1) notes.push('Check slide 2 without the title. It should add evidence or change the setup.');
  if (brief.genre==='meme') notes.push('Hide the caption. End at the first complete laugh unless another frame adds a second joke.');
  return {rows,notes};
}

export function coverPlans(options, photos, looks) {
  if (!Array.isArray(options) || options.length<2 || options.length>3) throw Error('Compare two or three covers.');
  const seen=new Set();
  return options.map(option=>{
    const picked=photos.get(option?.photo);
    const choice=looks.find(l=>l.look===option?.look);
    if (!picked || !choice || typeof option.headline!=='string' || !option.headline.trim() || option.headline.length>140)
      throw Error('Use a saved photograph, a current storyboard look and a short headline.');
    const key=JSON.stringify([picked.photo,choice.look,normalize(option.headline)]);
    if (seen.has(key)) throw Error('Change the crop, composition or hook. These covers are identical.');
    seen.add(key);
    return {look:choice.look,ink:choice.ink,slide:{type:'cover',headline:option.headline.trim(),
      photo:picked.photo,credit:picked.credit,focus:picked.focus,archivePhoto:!!picked.target?.archive}};
  });
}
