import { titleKey } from '../dashboard/leads.js';
import { prepareStats } from '../dashboard/player-stats.js';
import { axes, triggers, periods } from '../dashboard/player-pulse.js';
import { getSnapshot, listSnapshotDates, getKv } from './db.mjs';
import { storyUrl } from './feeds.mjs';
import { extractTeamMentions } from './franchises.mjs';
import { buildPlayerMatcher, getPlayerProfile } from './player-profile.mjs';
import { playerLedger, PLAYER_ALIASES } from './warehouse.mjs';
import { samePage } from './web.mjs';
import { discover } from './player-sources.mjs';
import { referenceFor } from './player-references.mjs';

const signals = [
  /\b(?:greatest|legendary|unreal|incredible|historic|iconic|brilliant|dominant|goat)\b/gi,
  /\b(?:efficient|wins?|won|record|leads?|clutch|excellent|impressive|praise|elite|mvp)\b/gi,
  /\b(?:struggles?|criticized|loss|loses?|misses|overrated|flaw|poor|disappointing|doubt)\b/gi,
  /\b(?:feud|backlash|controversy|controversial|slams?|blasts?|ejected|hostile|fraud)\b/gi,
  /\b(?:remember|anniversary|throwback|nostalgia|legacy|what if|look back|flashback)\b/gi,
  /\b(?:funny|jokes?|laughs?|meme|hilarious|beloved|banter)\b/gi,
];
const topics = [/./, /legacy|greatest|debate|ranked|anniversary|hall of fame/i, /says|said|quote|interview|reveals/i,
  /trade|signs?|business|deal|waived|contract/i, /injur|surgery|health|return from|fracture/i, /movie|film|podcast|music|documentary|viral/i];

export function classify(text) {
  const hits = signals.map(rx => (text.match(rx) || []).length);
  const count = hits.reduce((a,b) => a+b,0);
  const mix = hits.map(n => count ? 100*n/count : 0);
  const polarity = [1,.65,-.65,-1,.15,.3];
  return { mix, net:count ? mix.reduce((n,x,i) => n+x*polarity[i],0) : null,
    axis:count ? axes[hits.indexOf(Math.max(...hits))] : 'Unclassified',
    trigger:triggers[topics.findLastIndex(rx => rx.test(text))] || triggers[0] };
}

const normalize = s => titleKey(s.normalize('NFD').replace(/\p{M}/gu,''));
function namedPlayers(text, names) {
  const words = normalize(text).split(' ');
  const found = new Set();
  for (let i=0;i<words.length;i++) {
    for (let size=Math.min(5,words.length-i);size>=2;size--) {
      const key = words.slice(i,i+size).join(' ');
      if (names.has(key)) { found.add(names.get(key)); i += size-1; break; }
    }
  }
  return [...found];
}

// Scan one snapshot at a time. Retain counts for the league, text only for
// this subject. Syndication never inflates the confidence sample.
export async function buildWire(profile, names, snapshots, today, end, active) {
  const matches = buildPlayerMatcher(profile.name,profile.bref?.bio?.nicknames);
  const directory = new Map([...names,profile.name].map(name => [normalize(name),name]));
  for (const [key,name] of Object.entries(PLAYER_ALIASES)) if (key.includes(' ') || key.includes('-')) directory.set(normalize(key),name);
  const byUrl = new Map(), byTitle = new Map(), mentions = [], census = {};
  function add(item) {
    const url = storyUrl(item?.url);
    const title = String(item?.title || '').trim();
    const date = String(item?.published || item?.date || '').slice(0,10);
    const at = Date.parse(date);
    if (!url || !title || !/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(at) || date>today || new Date(at).toISOString().slice(0,10)!==date) return;
    const page = samePage(url), key = titleKey(title);
    const copy = byUrl.get(page) || byTitle.get(item.review?.sameAs) || byTitle.get(key);
    if (copy) {
      if (!byUrl.has(page) && copy.mention) copy.mention.pickups++;
      byUrl.set(page,copy);
      byTitle.set(key,copy);
      return;
    }
    const summary = String(item.summary || item.snippet || '').slice(0,320);
    const text = title+' '+summary;
    const players = namedPlayers(text,directory);
    const hit = matches(text);
    if (hit && !players.includes(profile.name)) players.push(profile.name);
    const record = {};
    byUrl.set(page,record);
    byTitle.set(key,record);
    if (item.review?.sameAs) byTitle.set(item.review.sameAs,record);
    if (players.length) census[at] = (census[at] || 0)+players.length;
    if (!hit) return;
    const source = item.source || new URL(url).hostname;
    const tier = item.section==='Discussion' ? 'T4' : /video|podcast|broadcast/i.test(item.section) ? 'T3'
      : /coach|teammate|player interview/i.test(item.section) ? 'T2' : 'T1';
    const voice = tier==='T2' ? (matches(item.byline || '') || item.section==='Player interview' ? 'Self' : 'Peer') : 'Press';
    const period = /throwback|anniversary|look back|legacy|flashback|retrospective/i.test(text) || (!active && +date.slice(0,4)>end)
      ? periods[2] : Date.parse(today)-at>365*864e5 ? periods[1] : periods[0];
    const context = /rival|versus|against/i.test(text) ? 'Rivalry' : /teammate|team up/i.test(text) ? 'Teammate' :
      /record|surpass/i.test(text) ? 'Record comp' : /rank|greatest|goat/i.test(text) ? 'Rank' : 'Co-coverage';
    const entities = [...new Set([...players.filter(p => p!==profile.name), ...extractTeamMentions(text)])].slice(0,12);
    record.mention = { id:'W'+(mentions.length+1), date, at, title:title.slice(0,110), summary, source, url,
      tier, voice, period, context, entities, pickups:0, ...classify(text) };
    mentions.push(record.mention);
  }
  for await (const day of snapshots) for (const item of day.items || []) add(item);
  for (const item of [...(profile.news?.web || []),...(profile.trends?.videos || [])]) add(item);
  for (const m of mentions) m.impact = Math.min(100,Math.round(15+(5-Number(m.tier[1]))*9+Math.abs(m.net || 0)*.25+10*Math.log1p(m.pickups)));
  return { mentions, census };
}

async function* archive() {
  for (const date of listSnapshotDates('news').reverse()) {
    yield getSnapshot('news',date,{});
    await new Promise(resolve => setImmediate(resolve));
  }
}

export async function terminalProfile(target, options = {}) {
  const profile = await getPlayerProfile(target,{...options,terminal:true});
  if (!profile.found) return profile;
  const [raw, extra] = await Promise.all([
    profile.personId == null ? null : playerLedger(profile.personId).catch(() => null),
    discover(profile,options),
  ]);
  const { names = [], ...data } = raw || {};
  const stats = prepareStats(data,profile.bref?.ledger);
  const ref = referenceFor(profile);
  for (const r of stats.lines) if (r.age==null && profile.bio.birthDate) {
    r.age=r.yr-1-Number(profile.bio.birthDate.slice(0,4));
  }
  if (profile.bref?.series?.length) stats.series = profile.bref.series;
  if (extra.identity?.died) ref.died=extra.identity.died;
  if (extra.identity?.born) ref.born=extra.identity.born;
  ref.aliases = [...ref.aliases || [],...(extra.identity?.aliases || []).map(n=>n+' [Wikidata]')];
  const supplemental = [...extra.items];
  // Treat league reporting as coverage on its publication date, never the
  // date of a past game. Repeated citations of one report count only once.
  const reports = new Map(ref.reports.map(f=>[f.url,f]));
  for (const f of reports.values()) supplemental.push({title:profile.name+' · '+f.title, date:f.date,
    url:f.url, summary:'', source:'NBA', section:'Official'});
  if (ref.source && !reports.has(ref.source.url)) supplemental.push({...ref.source,source:'NBA',section:'Official'});
  delete ref.reports;
  const sources = async function* () { yield* archive(); yield {items:supplemental}; };
  const today = new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'});
  const start = (stats.lines[0]?.yr-1) || profile.bio.fromYear || ref.entry?.slice(0,4)*1 || +today.slice(0,4);
  const end = stats.lines.at(-1)?.yr || profile.bio.toYear || +today.slice(0,4);
  const died = profile.bio.died || ref.died;
  const currentSeason=+today.slice(0,4)+(today.slice(5,7)>='10'?1:0);
  const retired=stats.moves?.at(-1)?.kind?.toLowerCase().includes('retir') || /\bformer professional basketball player\b/i.test(profile.bio.summary);
  const active = !died && !retired && (profile.league.roster || (stats.lines.length ? end>=currentSeason : profile.bio.active));
  const state = died ? 'DECEASED' : active ? 'ACTIVE' : 'RETIRED';
  const roster = getKv('league_rosters',{})?.players || [];
  const wire = await buildWire(profile,[...names,...roster.map(p => p.name).filter(Boolean)],sources(),today,end,active);
  return { ...profile, terminal:{ stats, start, end, today, state, ref, discovery:extra.sources, status:extra.status, ...wire, warehouse:!!raw } };
}
