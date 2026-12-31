// A search lens is a question for reporting. It never establishes a fact.
const lenses = [
  ['witness', /teammate|said|told|recall|bench|interview|wouldn.t/i, 'What did someone there notice that the box score missed?'],
  ['object', /jersey|shoe|pump|ball\b|chair|uniform|lost/i, 'What can we show about the actual object and who kept it?'],
  ['reversal', /despite|still lost|instead|without|but |per 75|vs\.? /i, 'Which fair comparison changes the first impression?'],
  ['consequence', /trade|signs?|contract|debut|release/i, 'Whose next game or role changed as a result?'],
  ['sequence', /dunk|block|shot|playoff|clip/i, 'What happened immediately before or after this play?'],
  ['scene', /./, 'What overlooked detail in a dated account or image changes the story?'],
];

export function investigate(pitch, records) {
  const opening = pitch.title || pitch.headline;
  const details = records.flatMap(r => String(r.text || '').split(/(?<=[.!?])\s+/)
    .filter(text => text.length > 25).map(text => ({ text:text.slice(0,280), url:r.url, title:r.title })));
  const strength = t => lenses.slice(0,-1).filter(([,re]) => re.test(t)).length +
    (/teammate|bench|superstition|wouldn.t|refused/i.test(t) ? 2 : 0);
  const ranked = details.sort((a,b) => strength(b.text)-strength(a.text));
  const lead = ranked[0]?.text;
  const [mechanism,, question] = lenses.find(([,re]) => re.test(lead || opening || 'story'));
  const turns = new Map();
  for (const row of ranked) {
    for (const [kind,pattern,prompt] of lenses) {
      if (!pattern.test(row.text) || turns.has(kind) || kind === 'scene' && turns.size) continue;
      turns.set(kind,{...row,kind,question:prompt});
    }
  }
  const year = /\b(?:19|20)\d{2}\b/.exec(pitch.rawFields?.date || opening)?.[0];
  const reaction = {witness:'surprise',object:'curiosity',reversal:'debate',consequence:'concern',sequence:'anticipation',scene:'curiosity'}[mechanism];
  return { opening, mechanism, question, lead, reaction, era:year && year.slice(0,3)+'0s',
    leads:[...turns.values()].slice(0,3), visual: pitch.mediaReadiness?.localPhotos?.[0]?.title,
    endingToVerify: lead || pitch.summary?.slice(0,180) || question };
}
