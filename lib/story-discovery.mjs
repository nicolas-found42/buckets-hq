// A search lens is a question for reporting. It never establishes a fact.
const lenses = [
  ['witness', /teammate|said|told|recall|bench|interview|wouldn.t/i, 'What did someone there notice that the box score missed?'],
  ['object', /jersey|shoe|pump|ball\b|chair|uniform|lost/i, 'What can we show about the actual object and who kept it?'],
  ['reversal', /despite|still lost|in a loss|rest of the team|instead|without|but |per 75|vs\.? /i, 'Which fair comparison changes the first impression?'],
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
  const [shape,look]=treatments[mechanism];
  return { opening, mechanism, question, lead, reaction, shape, look, era:year && year.slice(0,3)+'0s',
    leads:[...turns.values()].slice(0,3), visual: pitch.mediaReadiness?.localPhotos?.[0]?.title,
    endingToVerify: lead || pitch.summary?.slice(0,180) || question };
}

// Preserve the denominator and the result. Both are essential when a big
// individual performance tells the opposite story from the final score.
export function scoringLeads(games=[]) {
  const leads=[];
  for (const game of games) {
    if (!game.final || !game.id) continue;
    for (const [team,opponent] of [[game.home,game.away],[game.away,game.home]]) {
      if (!team?.abbr || !opponent?.abbr || !(+team.score>0 && +opponent.score>0)) continue;
      const players=(game.players||[]).filter(x=>x.team===team.abbr);
      if (!players.every(x=>Number.isInteger(x.pts) && x.pts>=0) ||
        players.reduce((n,x)=>n+x.pts,0)!==+team.score) continue;
      for (const x of players) {
        if (!x.name || x.pts<35 || x.pts/team.score<.4) continue;
        if (x.pts*2<=team.score && +team.score>=+opponent.score) continue;
        const rest=team.score-x.pts;
        leads.push({kind:'scoring contrast',player:x.name,team:x.team,gameId:game.id,
          game:team.abbr+' '+team.score+' vs '+opponent.abbr+' '+opponent.score,
          line:x.pts+' points, the rest of the team '+rest+' in a '+(+team.score<+opponent.score?'loss':'win')});
      }
    }
  }
  return leads;
}

const treatments={
  witness:['quote in context','portrait','Can a second witness confirm the anecdote?'],
  object:['reveal','detail','Where did this object go after the game?'],
  reversal:['comparison','paired numbers','What changes after adjusting for minutes, role or era?'],
  consequence:['timeline','before and after','Who had to take on a different role the following game?'],
  sequence:['escalation','action and reaction','Which frame reveals the consequence?'],
  scene:['one beat','full photograph','What would the viewer miss at first glance?'],
};

export function conceptRoutes(story) {
  const order=[story.mechanism,...story.leads.map(l=>l.kind),'reversal','witness','scene'];
  return [...new Set(order)].slice(0,3).map(k=>{
    const [shape,look,question]=treatments[k];
    return {shape,look,question};
  });
}
