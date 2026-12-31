// Public league records keyed by Basketball-Reference identity. The same
// citation format is used for locally documented observations on any player.
import { categories, sections, spectrums, verdicts } from '../dashboard/player-slots.js';
import { getKv, updateKv } from './db.mjs';
import { storyUrl } from './feeds.mjs';

const league = (slug, title, date) => ({ url:'https://www.nba.com/news/'+slug, title:'NBA · '+title, date, category:categories[1] });
const records = {
  chambwi01:{
    name:'Wilt Chamberlain', born:'1936-08-21', died:'1999-10-12', jersey:'13', hometown:'Philadelphia', hof:1979, rings:2,
    entry:'1959 · Territorial pick · PHW', aliases:['Big Dipper [Youth]','The Stilt [Press]'],
    origin:'Overbrook High School → Kansas → Harlem Globetrotters',
    tagline:'Record-setting interior scorer who became a passing hub',
    source:league('history-nba-legend-wilt-chamberlain','Legends profile · Wilt Chamberlain','2021-09-13'),
    notes:{
      'Public contrast':'Scoring records ↔ passing role. Chamberlain said he cut his shots at his coaches’ request and later questioned the choice.',
      'Defensive reaction':'Boston used team defense and forced trips to the line.',
      'Self 1':['I wonder sometimes if that was a mistake.','Philadelphia Daily News · reconsidering his reduced shot volume'],
      'Witness 1':['We went for his weakness','Tom Heinsohn · Boston opponent · 1991 · foul shooting'],
      'Foil':'Bill Russell · Boston’s defense against Chamberlain’s interior scoring.',
      'Ventures':'Coached the ABA’s San Diego Conquistadors after leaving the NBA.',
      'Claim 1':['100 points in regulation','VERIFIED','Philadelphia beat New York in four quarters on March 2, 1962.'],
      'Tactics':'His scoring forced opponents to design team defenses around one center.',
      'Habits':'He preferred Dipper to nicknames that called attention to his height.',
    },
  },
  maravpe01:{
    name:'Pete Maravich', born:'1947-06-22', died:'1988-01-05', jersey:'44', hometown:'Aliquippa, PA', hof:1987, rings:0,
    entry:'1970 · R1 #3 · ATL', aliases:['Pistol Pete [Basketball]'],
    origin:'Son of pro guard Press Maravich · North Carolina high school basketball → LSU, 44.2 PPG in three varsity seasons',
    tagline:'Long-range scorer and improvisational passer before the three-point era',
    source:league('history-nba-legend-pete-maravich','Legends profile · Pete Maravich','2021-09-13'),
    notes:{
      'Public contrast':'Showmanship ↔ production. Critics questioned the flourishes, yet Maravich led the league in scoring.',
      'Signature move':'He disguised passes between the legs and dribbled behind his back.',
      'Visual trademark':'Deep jump shots before the NBA rewarded range with a third point.',
      'Burden':'Knee surgery, infection and tendinitis cost him 32 games in 1977–78.',
      'Claim 1':['He never played with an NBA three-point line','MYTH','In 1979–80 he made 10 of 15 threes.'],
      'Running mate':'Lou Hudson · Atlanta · a more economical scorer beside Maravich.',
      'Rules':'The NBA introduced the three-point line in his final season.',
      'Institutions':'The Jazz retired his number in 1985.',
    },
  },
  mcgratr01:{
    name:'Tracy McGrady', born:'1979-05-24', jersey:'1', hof:2017, rings:0,
    entry:'1997 · R1 #9 · TOR', aliases:['T-Mac [Media]'],
    origin:'Mount Zion Christian Academy → Toronto at age 18',
    tagline:'Long scoring wing with a pull-up game and a famous finish',
    source:league('2017-hall-of-fame-tracy-mcgrady-profile','Tracy McGrady · Hall of Fame profile','2017-09-08'),
    interview:league('tracy-mcgrady-vindicated-hall-fame','McGrady on his Hall selection','2017-04-01'),
    notes:{
      'Public contrast':'Individual recognition ↔ postseason criticism. McGrady answered questions about playoff exits by pointing to his Hall selection.',
      'Signature move':'He mixed high-arcing perimeter shots with sudden changes of direction on drives.',
      'Visual trademark':'Long reach and elevation on finishes at the rim.',
      'Running mate':'Yao Ming · Houston · injuries limited the partnership.',
      'Foil':'Kobe Bryant · singled out McGrady as an especially difficult matchup.',
      'Burden':'Injuries to McGrady and teammates Grant Hill and Yao Ming limited their time together.',
      'Claim 1':['13 points in 33 seconds','VERIFIED','Houston came back against San Antonio on December 9, 2004.'],
      'Self 1':['This is forever.','Hall selection · on the permanence of induction'],
      'Self 2':['Certified.','Hall selection · his verdict on vindication'],
      'Witness 1':['We didn’t know what hit us','Manu Ginobili · opponent · Houston comeback'],
      'Witness 2':['People forget how incredible a talent he was.','Pat Williams · Orlando executive · recognition'],
    },
  },
  curryst01:{
    name:'Stephen Curry', born:'1988-03-14', jersey:'30', rings:4,
    entry:'2009 · R1 #7 · GSW', aliases:['Steph [Short name]','Chef Curry [Culture]'],
    origin:'Davidson · three seasons before Golden State',
    tagline:'Movement shooter who stretched the floor to record range',
    source:league('stephen-curry-tracker-all-time-3s-record','Curry passes Ray Allen','2022-09-22'),
    notes:{
      'Signature move':'Curry drifts behind the arc after a teammate comes off a screen.',
      'Visual trademark':'He backpedaled as the record shot fell at Madison Square Garden.',
      'Defensive reaction':'Steve Kerr described defenses selling out to take away his three.',
      'Tactics':'Kerr pointed to 82 combined three-point attempts on the record night as evidence of a changed league.',
      'Public contrast':'Individual record ↔ collective credit. Curry used his locker-room speech to recognize the screeners and passers.',
      'Self 1':['I just let it go.','2021-12-14 · New York · on the record shot'],
      'Witness 1':['But Steph made it a different game.','Steve Kerr · coach · 2021-12-14 · league influence'],
      'Witness 2':['He makes my job a lot easier','Draymond Green · teammate · 2021-12-14 · spacing'],
      'Running mate':'Draymond Green · Golden State · passing into Curry’s shooting windows.',
      'Claim 1':['He passed Ray Allen at home','MYTH','The record fell at Madison Square Garden on December 14, 2021.'],
    },
  },
};

const supplemental = {
  chambwi01: [
    ['76ers · Wilt Chamberlain','https://www.nba.com/sixers/76ers-alumni/wilt-chamberlain','', {
      'Claim 2':['He never fouled out','VERIFIED','The 76ers’ alumni record confirms it across his NBA career.'],
    }],
  ],
  maravpe01: [
    ['NBA · The final day of Pistol Pete','https://www.nba.com/news/the-final-day-of-pistol-pete-maravich','2021-01-05',{
      Mentor:'Press Maravich · His father was his coach through LSU.',
      Equipment:'Loose socks became part of his on-court silhouette.',
      'Witness 1':['He was showtime before anyone knew what showtime was.','James Dobson · pickup organizer · creativity'],
      'Claim 2':['He learned to dribble out of a moving car','UNVERIFIABLE','The NBA account presents this as an unresolved story.'],
    }],
    ['Red on Roundball · Dribbling drills','https://www.nba.com/watch/video/pete-maravich-dribbling-drills','2022-03-17',{
      Training:'Maravich demonstrates his ball-handling drills on Red on Roundball.',
    },categories[2]],
  ],
  mcgratr01: [
    ['Orlando Magic · John Denton','https://www.nba.com/magic/news/tracy-mcgrady-will-be-valuable-asset-entire-magic-organization','2017-10-06',{
      Ventures:'In 2017 the Magic hired McGrady as special advisor to CEO Alex Martins.',
    }],
  ],
  curryst01: [
    ['Golden State Warriors · Dallas recap','https://www.nba.com/warriors/news/gameday-recap-20250223','2025-02-23',{
      Habits:'He flashed the Night Night celebration after a step-back over P.J. Washington.',
      Triggers:'After Washington mimicked the celebration in Dallas, Curry called for a switch onto him in the rematch.',
    }],
    ['Golden State Warriors · 13 threes','https://www.nba.com/warriors/news-blogs/stephen-curry-warriors-classics-20200320','2020-03-20',{
      'Claim 2':['He went from zero makes to 13 threes in consecutive games','VERIFIED','He missed all ten against the Lakers before setting the single-game mark against New Orleans in 2016.'],
      'Witness 3':['That was quite a show','Steve Kerr · coach · 2016-11-07 · reaction to the record'],
    }],
  ],
};

export function referenceFor(profile) {
  const slug = profile.bio.brefUrl?.split('/').pop()?.split('.')[0];
  const seed = records[slug] || Object.values(records).find(r => r.name === profile.name);
  const { notes = {}, source, interview, ...meta } = seed?.name===profile.name ? seed : {};
  const facts = {};
  for (const [slot,value] of Object.entries(notes)) {
    const [text,detail,evidence] = Array.isArray(value) ? value : [value];
    const cite = interview && (slot.startsWith('Self') || slot==='Public contrast') ? interview : source;
    facts[slot] = { ...cite, text, detail, evidence };
  }
  for (const [title,url,date,entries,category=categories[1]] of source ? supplemental[slug] || [] : []) {
    for (const [slot,value] of Object.entries(entries)) {
      const [text,detail,evidence]=Array.isArray(value)?value:[value];
      facts[slot]={title,url,date,category,text,detail,evidence};
    }
  }
  const saved = profile.personId == null ? {} : getKv('player_evidence_'+profile.personId,{});
  return { ...meta, source, reports:Object.values(facts), facts:{ ...facts,...saved } };
}

export function savePlayerEvidence(input) {
  const { personId, slot, category, score } = input;
  const invalid = () => { throw Object.assign(new Error('Check the player, observation and primary source.'),{ code:400 }); };
  const field = (k,n) => typeof input[k]==='string' ? input[k].trim().slice(0,n) : '';
  const text = field('text',600), url = storyUrl(input.url), title = field('title',160);
  const detail = field('detail',240), evidence = field('evidence',420), date = field('date',10);
  if (!Number.isSafeInteger(personId) || !Object.values(sections).flat().includes(slot) ||
      !categories.includes(category) || !title || !text || !url || input.primary!==true ||
      !/^\d{4}(-\d{2}-\d{2})?$/.test(date) || !Number.isFinite(Date.parse(date)) || !new Date(date).toISOString().startsWith(date)) invalid();
  if (/^(Self|Witness|Lexicon)/.test(slot) && (!detail || text.split(/\s+/).length>35)) invalid();
  if (slot.startsWith('Claim') && (!verdicts.includes(detail) || !evidence)) invalid();
  const fact = { text, detail, evidence, title, url, date, category };
  if (spectrums.includes(slot)) {
    if (!Number.isInteger(score) || Math.abs(score)>50 || !detail) invalid();
    fact.score = score;
  }
  updateKv('player_evidence_'+personId,{},facts => ({ ...facts,[slot]:fact }));
  return fact;
}
