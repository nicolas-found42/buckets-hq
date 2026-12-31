import { groups, distinct, ratio } from './player-stats.js';

export const lenses = ['30D','90D','1Y','5Y','Career','Full lifecycle'];
export const axes = ['Reverence','Analytical','Critique','Controversy','Mythos','Humor'];
export const triggers = ['Performance / record','Legacy / debate','Personality / quote','Transaction / business','Injury / health','Pop culture / media'];
export const tiers = ['T1','T2','T3','T4'];
export const periods = ['Contemporary','Archival','Retrospective'];
const day = 86400000;
const mean = a => a.length ? a.reduce((n,x) => n+x,0)/a.length : null;
const spread = a => {
  const avg = mean(a);
  return Math.sqrt(mean(a.map(x => (x-avg)**2)));
};
export const confidence = n => n >= 100 ? 'HIGH' : n >= 20 ? 'MED' : 'LOW';
export function mentionImpact({ tier, net, pickups }) {
  const tierWeight = (5 - Number(tier?.[1] || 1)) * 9;
  return Math.min(100, Math.round(15 + tierWeight + Math.abs(net || 0) * .25 + 10 * Math.log1p(pickups || 0)));
}

// Preserve distribution observations, but a shared recording, long quote
// or identical syndicated opening contributes once to confidence.
function reportingKey(m) {
  if (m.transcriptUrl) return m.transcriptUrl;
  const words = m.summary || '';
  const quote = words.match(/[“"]([^”"]{80,})[”"]/u)?.[1];
  const opening = (quote || words).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
  return opening.length >= 80 ? opening.slice(0,180) : m.url || m;
}

export function tone(items) {
  const scored = items.filter(m => m.net != null);
  const weight = m => [1,.95,.8,.55][tiers.indexOf(m.tier)] || 1;
  const net = ratio(scored.reduce((s,m) => s+m.net*weight(m),0),scored.reduce((s,m) => s+weight(m),0));
  const mix = axes.map((_,i) => mean(scored.map(m => m.mix[i])));
  const accounts = [...new Map(scored.map(m => [reportingKey(m),m])).values()];
  const outlets = new Set(accounts.map(m => URL.canParse(m.url)
    ? new URL(m.url).hostname.replace(/^www\./,'') : m.source).filter(Boolean)).size;
  const reviewed = scored.filter(m => m.jevScored).length;
  // Conservative evidence tiers, not a statistical confidence interval.
  const sample = Math.min(accounts.length, outlets < 2 ? 0 : outlets < 5 || accounts.filter(m => m.jevScored).length < 20 ? 99 : Infinity);
  return { net, mix, classified:scored.length, independent:accounts.length, outlets, reviewed, confidence:confidence(sample), dominant:scored.length ? axes[mix.indexOf(Math.max(...mix))] : '',
    split:scored.length > 1 ? spread(scored.map(m => m.net)) : null };
}

export function reportStatements(m) {
  return [...(m.summary || '').split(/(?<=[.!?])\s+/),m.title || ''].filter(Boolean);
}

export function pulse({ mentions, census, monitoredCounts, start, end, today }, lens) {
  const stop = Date.parse(today);
  const debut = Date.parse(start+'-01-01');
  const from = mentions.reduce((earliest, m) => Math.min(earliest, m.at), debut);
  const days = { '30D':30, '90D':90, '1Y':365, '5Y':1826 }[lens];
  const lo = days ? stop-(days-1)*day : lens === 'Career' ? debut : from;
  const hi = lens === 'Career' ? Math.min(stop,Date.parse(end+'-12-31')) : stop;
  const lifecycle = mentions.filter(m => m.at >= from && m.at <= stop);
  const items = lifecycle.filter(m => m.at >= lo && m.at <= hi);
  const n = items.length;
  const previous = days ? lifecycle.filter(m => m.at >= lo-days*day && m.at < lo) : [];
  const stats = tone(items);
  const prior = tone(previous);
  const usePrior = prior.classified >= 20 && stats.classified >= 20;
  const base = usePrior ? prior : tone(lifecycle.filter(m => m.at < lo || m.at > hi));
  const delta = stats.net != null && base.net != null ? stats.net-base.net : null;
  // Old saved profiles combine targeted results with the shared feed.
  // Do not estimate a share until Update has rebuilt both counts.
  const history = monitoredCounts ? Object.keys(census).map(Number).filter(t => t <= stop) : [];
  const feedStart = days || lens === 'Career' ? lo : -Infinity;
  const bins = new Map(), monitoredByYear = {};
  let total = 0, monitored = 0;
  for (const t of history) {
    const count = monitoredCounts[t] || 0;
    if (t >= feedStart && t <= hi) {
      total += census[t];
      monitored += count;
      const year = new Date(t).getUTCFullYear();
      monitoredByYear[year] = (monitoredByYear[year] || 0) + count;
    } else if (days && t < lo) {
      const bin = Math.floor((stop-t)/day/days);
      bins.set(bin, (bins.get(bin) || 0) + count);
    }
  }
  const volumes = [...bins.values()].map(Math.log1p);
  const volume = Math.log1p(monitored);
  const comparable = total > 0 && volumes.length > 1 && spread(volumes) > 0;
  const z = comparable ? (volume-mean(volumes))/spread(volumes) : null;
  const attention = comparable ? 100*mean(volumes.map(v => v<volume ? 1 : v===volume ? .5 : 0)) : null;
  const clusters = groups(items,m => m.trigger).map(group => {
    const trigger = group[0].trigger;
    const old = previous.filter(m => m.trigger===trigger).length;
    const velocity = days ? group.length-old : null;
    const state = !days ? 'Evergreen' : !old ? 'Emerging' : velocity<0 ? 'Fading' :
      group.length>=2*old ? 'Surging' : velocity>0 ? 'Peak' : 'Persistent';
    return { trigger, state, velocity, share:100*group.length/n, ...tone(group),
      evidence:group.sort((a,b) => b.impact-a.impact), id:'CL-0'+(triggers.indexOf(trigger)+1) };
  }).sort((a,b) => b.share-a.share);
  const entities = distinct(items.flatMap(m => m.entities)).map(name => {
    const links = items.filter(m => m.entities.includes(name)).sort((a,b) => b.impact-a.impact || b.at-a.at);
    const context = groups(links,m => m.context).sort((a,b) => b.length-a.length)[0][0].context;
    const kind = links.find(m => m.entityKinds?.[name])?.entityKinds[name] || 'entity';
    const dates = links.map(m => m.date).filter(Boolean).sort();
    const t = tone(links);
    return {
      name,
      kind,
      context,
      count: links.length,
      total: n,
      share: 100 * links.length / n,
      net: t.net,
      dominant: t.dominant,
      positiveCount: links.filter(m => m.net != null && m.net > 10).length,
      criticalCount: links.filter(m => m.net != null && m.net < -10).length,
      firstDate: dates[0] || '',
      lastDate: dates.at(-1) || '',
      history: [...links].sort((a,b)=>a.at-b.at),
      topArticles: links.slice(0, 3),
    };
  }).sort((a,b) => b.share-a.share || b.count-a.count);
  // Bind the assessment to the actual sentence. Corrected reports lose the
  // old interpretation immediately even when reclassification is offline.
  const statements=items.filter(m=>m.assessment?.passage && m.url &&
    reportStatements(m).includes(m.assessment.passage));
  const aspects=groups(statements,m=>m.assessment.aspect).map(group=>{
    const entries=[...new Map(group.sort((a,b)=>b.at-a.at).map(m=>[reportingKey(m),m])).values()]
      .sort((a,b)=>a.at-b.at);
    return {aspect:group[0].assessment.aspect,entries,positions:distinct(entries.map(e=>e.assessment.position))};
  }).sort((a,b)=>b.entries.length-a.entries.length);
  return { ...stats, n, items, clusters, entities, aspects, z, attention, monitored, monitoredByYear, share:ratio(monitored,total,100),
    delta, comparison:delta == null ? '' : usePrior ? 'prior window' : 'other periods' };
}
