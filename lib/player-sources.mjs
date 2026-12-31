// Public discovery & expanded research sources for Player Profiles.
import { sourcesByPage } from './player-retention.mjs';
import { getVaultCache, setVaultCache } from './db.mjs';
import { parseRss, readBody, storyUrl } from './feeds.mjs';
import { buildPlayerMatcher } from './player-profile.mjs';
import { read as readWebPage, readBatch, samePage, search } from './web.mjs';
import { playerDossier } from './warehouse.mjs';
import { categories, sections } from '../dashboard/player-slots.js';

const GAMBLING_RX = /\b(?:betting|bets?|odds|props?|(?:over|under)[\s-]+\d+\.\d+|best picks|promo code|bonus code|sportsbook|bet365|draftkings|fanduel|kalshi|polymarket)\b/i;
const SPAM_DOMAINS = [
  'draftkings.com', 'fanduel.com', 'betmgm.com', 'covers.com', 'actionnetwork.com',
  'oddsjam.com', 'scoresandodds.com', 'oddsshark.com', 'vegasinsider.com', 'pinterest.com',
];

async function read(url, json=true) {
  const res = await fetch(url,{ headers:{'User-Agent':'BucketsHQ/1.0 (https://github.com/nicolas-found42/buckets-hq)'}, signal:AbortSignal.timeout(5500) });
  if (!res.ok) throw Error('Source unavailable');
  const body = await readBody(res,3*1024*1024);
  return json ? JSON.parse(body) : body;
}

export function identity(profile, entities) {
  const slug = profile.bio.brefUrl?.split('/').pop()?.split('.')[0];
  for (const row of Object.values(entities)) {
    const values = k => (row.claims?.[k] || []).filter(c => c.rank!=='deprecated').map(c => c.mainsnak?.datavalue?.value);
    const ids=values('P3647'), slugs=values('P2685').map(v=>String(v).split('/').pop());
    if (!/^Q\d+$/.test(row.id) || !(slug && slugs.includes(slug) || profile.personId && ids.includes(String(profile.personId)))) continue;
    if (slug && slugs.length && !slugs.includes(slug)) continue;
    const date = key => values(key).find(v => v?.precision===11)?.time?.slice(1,11);
    const birth=date('P569');
    if (birth && profile.bio.birthDate && birth!==profile.bio.birthDate) continue;
    return { title:'Wikidata · matched identifiers', url:'https://www.wikidata.org/wiki/'+row.id, category:categories[3],
      born:birth, died:date('P570'), aliases:values('P1449').filter(v=>v?.language==='en').map(v=>v.text) };
  }
  return null;
}

export async function discover(profile, {refresh=false, allowExternal, reader=read}={}) {
  const key = String(profile.personId ?? profile.name);
  const cached = getVaultCache('player-sources',key);
  if (!(allowExternal ?? (!process.env.HQ_ROOT || process.env.HQ_PROFILE_EXTERNAL==='1'))) {
    return { items:[], sources:[], ...cached, status:['Public discovery offline'] };
  }
  if (!refresh && cached && Date.now()-cached.time<6*3600e3) return cached;
  const { name } = profile, match = buildPlayerMatcher(name);
  const term=encodeURIComponent('"'+name+'"');
  const providers = {
    Wikidata:async () => {
      const hits = await reader('https://www.wikidata.org/w/api.php?action=wbsearchentities&format=json&language=en&limit=8&search='+encodeURIComponent(name));
      const ids = hits.search.map(h=>h.id).filter(id=>/^Q\d+$/.test(id)).join('|');
      if (!ids) return [];
      const doc = await reader('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=claims&ids='+encodeURIComponent(ids));
      return [identity(profile,doc.entities)].filter(Boolean);
    },
    'Google News':async () => {
      const urls = [
        'https://news.google.com/rss/search?q='+term+'%20NBA&hl=en-US&gl=US&ceid=US:en',
        'https://news.google.com/rss/search?q='+term+'%20basketball%20interview%20OR%20quote%20OR%20profile&hl=en-US&gl=US&ceid=US:en',
      ];
      const results = await Promise.allSettled(urls.map(u => reader(u,false).then(xml => parseRss(xml,'Google News',u))));
      if (results.every(r => r.status === 'rejected')) throw results[0].reason;
      const batches = results.map(r => r.status === 'fulfilled' ? r.value : []);
      const seen = new Set();
      const out = [];
      for (const r of batches.flat()) {
        if (!match(r.title) || GAMBLING_RX.test(r.title)) continue;
        const page = samePage(r.url || '');
        if (!page || seen.has(page)) continue;
        seen.add(page);
        out.push({
          title:r.syndicated ? r.title.replace(' - '+r.syndicated,'') : r.title,
          published:r.published, source:r.syndicated || r.source, url:r.url, summary:r.summary || '',
        });
      }
      return out.slice(0, 35);
    },
    Wikiquote:async () => {
      const doc = await reader('https://en.wikiquote.org/w/api.php?action=query&prop=extracts&explaintext=1&exchars=6000&redirects=1&format=json&titles='+encodeURIComponent(name));
      const pages = Object.values(doc?.query?.pages || {});
      const hit = pages.find(p => p && !p.missing && typeof p.extract === 'string' && p.extract.length > 80);
      if (!hit) return [];
      const hay = `${hit.title || ''} ${hit.extract}`;
      if (!/\b(basketball|nba|aba|coach|game|team|ball|court|shoot|draft|playoffs?)\b/i.test(hay)) return [];
      const url = 'https://en.wikiquote.org/wiki/'+encodeURIComponent(String(hit.title || name).replace(/ /g, '_'));
      return [{ title:'Wikiquote · '+hit.title, url, category:categories[1], wikiquoteText:hit.extract.slice(0, 6000) }];
    },
    'Open Library':async () => {
      const books=await reader('https://openlibrary.org/search.json?title='+term+'&fields=key,title,author_name,first_publish_year&limit=12');
      return books.docs.filter(b=>/^\/works\/OL\d+W$/.test(b.key) && match(b.title)).slice(0,6)
        .map(b=>({ title:[b.title,b.author_name?.join(', ')].filter(Boolean).join(' · '),date:b.first_publish_year,url:'https://openlibrary.org'+b.key,category:categories[0] }));
    },
    'Apple Podcasts':async () => {
      const doc=await reader('https://itunes.apple.com/search?media=podcast&entity=podcastEpisode&limit=20&term='+encodeURIComponent(name+' basketball'));
      return doc.results.filter(r=>match(r.trackName) && storyUrl(r.trackViewUrl)).map(r=>({
        title:r.trackName, source:r.collectionName, url:storyUrl(r.trackViewUrl), published:r.releaseDate, section:'Podcast',
        category:categories[2],date:r.releaseDate?.slice(0,10) }));
    },
    ESPN:async () => {
      const hit = await reader('https://site.api.espn.com/apis/search/v2?limit=5&type=player&sport=basketball&league=nba&query='+encodeURIComponent(name));
      const item = (hit?.results?.[0]?.contents || []).find(c => match(c.displayName || c.title || '') && c.uid);
      const id = item?.uid?.match(/a:(\d+)/)?.[1];
      if (!id) return [];
      const overview = await reader(`https://site.web.api.espn.com/apis/common/v3/sports/basketball/nba/athletes/${id}/overview`);
      const news = (overview?.news || []).filter(n => n?.headline && storyUrl(n?.links?.web?.href)).slice(0, 6).map(n => ({
        title: n.headline,
        summary: n.description || '',
        source: 'ESPN',
        url: storyUrl(n.links.web.href),
        published: n.published || '',
        date: String(n.published || '').slice(0, 10),
        category: categories[1],
      }));
      const profileUrl = storyUrl(item?.link?.web) || `https://www.espn.com/nba/player/_/id/${id}`;
      return [{ title: `ESPN · ${name}`, url: profileUrl, category: categories[3], date: '' }, ...news];
    },
  };
  const out={ items:[], sources:[], status:[], wikiquote:null, time:Date.now() };
  await Promise.all(Object.entries(providers).map(async ([provider,fn])=>{
    try {
      const rows=await fn();
      out.status.push(provider+' · '+rows.length);
      if (provider==='Wikidata') out.identity=rows[0];
      if (provider==='Wikiquote' && rows[0]?.wikiquoteText) out.wikiquote={ url:rows[0].url, title:rows[0].title, text:rows[0].wikiquoteText };
      out.sources.push(...rows.filter(r=>r.category).map(({wikiquoteText,...rest})=>rest));
      out.items.push(...rows.filter(r=>r.published));
    } catch { out.status.push(provider+' · unavailable'); }
  }));
  if (cached) {
    out.items = sourcesByPage(out.items, cached.items);
    out.sources = sourcesByPage(out.sources, cached.sources);
    out.wikiquote ||= cached.wikiquote;
    out.identity ||= cached.identity;
  }
  if (out.status.some(s=>!s.endsWith('unavailable'))) setVaultCache('player-sources',key,out);
  return out;
}

const EXPANDED_TOPICS = [
  [
    'craft',
    'NBA scouting report playing style signature move offensive role defensive impact',
    name => `Building a detailed NBA scouting dossier for ${name}. Looking for credible basketball analysis describing their playing style, signature moves, shot profile, defensive schemes, and tactical impact. Prefer ESPN, The Ringer, NBA.com, The Athletic, and reputable draft or scouting breakdowns; exclude betting picks and fantasy advice.`,
    'web',
  ],
  [
    'persona',
    'NBA profile personality routines habits locker room off the court ventures business foundation',
    name => `Researching ${name}'s personality, temperament, pregame rituals, training habits, off-court style, injuries or adversity, and business, charity, or broadcasting ventures. Looking for magazine features, biographical profiles, and beat reporting; exclude betting sites.`,
    'web',
  ],
  [
    'voice',
    'NBA interview quotes teammate coach oral history said about',
    name => `Finding direct interviews, verbatim quotes from ${name}, and attributed quotes from teammates, coaches, opponents, or broadcasters describing ${name}'s voice, leadership, and character. Prefer The Players' Tribune, ESPN, NBA.com, podcast transcripts, and newspaper interviews.`,
    'web',
  ],
  [
    'lineage',
    'NBA rival mentor teammate legacy controversy myth debate comparison',
    name => `Researching ${name}'s basketball lineage, key teammates, rivals or foils, mentors, career turning points, controversies, and public debates or myths that can be verified against career stats.`,
    'web',
  ],
  [
    'news',
    'NBA basketball latest news trade analysis story',
    name => `Gathering recent substantive NBA journalism, trade analysis, game milestones, and team storylines involving ${name}. Exclude sportsbook odds and fantasy lineup filler.`,
    'news',
  ],
];

function hasConfiguredWebSearch() {
  return !!(process.env.KEENABLE_API_KEY || process.env.TINYFISH_API_KEY || process.env.FIRECRAWL_API_KEY);
}

/**
 * Multi-angle web search across all dossier domains using Keenable objective ranking +
 * TinyFish purpose/domain_type + Firecrawl, with date filtering for incremental updates.
 */
export async function expandSourcesForProfile(profile, { refresh = false, afterDate = '', refineTone = false, allowExternal, searchWeb } = {}) {
  const allowed = allowExternal ?? (!process.env.HQ_ROOT || process.env.HQ_PROFILE_EXTERNAL === '1');
  const baseKey = String(profile.personId ?? profile.name);
  const archive = getVaultCache('player-expanded-sources', baseKey);
  if (!allowed || (!searchWeb && !hasConfiguredWebSearch())) {
    return { results: archive?.results || [], topicsQueried: 0, status: 'Web expansion offline' };
  }
  const key = baseKey + (refineTone ? ':tone' : afterDate ? ':after:' + afterDate : '');
  const cached = !refresh ? getVaultCache('player-expanded-sources', key, null) : null;
  if (cached && Date.now() - cached.time < 12 * 3600e3) return cached;

  const fn = searchWeb || search;
  const match = buildPlayerMatcher(profile.name, profile.bref?.bio?.nicknames);
  const byPage = new Map();
  let okCount = 0;

  // On incremental updates with an afterDate, focus on fresh news + fresh interviews to minimize latency
  const activeTopics = refineTone ? [
    ...EXPANDED_TOPICS.filter(([t]) => t === 'news' || t === 'voice'),
    ['broadcast', 'basketball podcast interview documentary', name => `Find dated broadcasts and longform podcast discussions about ${name}.`, 'web'],
    ['discussion', 'basketball fan debate site:reddit.com', name => `Find dated fan discussions about ${name} and how fans perceive their game.`, 'web'],
  ] : afterDate
    ? EXPANDED_TOPICS.filter(([t]) => t === 'news' || t === 'voice')
    : EXPANDED_TOPICS;

  await Promise.all(activeTopics.map(async ([topic, suffix, makeObjective, domainType]) => {
    try {
      const q = `"${profile.name}" ${suffix}`;
      const objective = makeObjective(profile.name);
      const res = await fn(q, {
        limit: 10,
        objective,
        purpose: objective,
        domainType,
        mode: 'pro',
        snippetMaxLength: 1400,
        excludeDomains: SPAM_DOMAINS,
        ...(afterDate ? { afterDate } : {}),
      });
      okCount++;
      for (const r of res?.results || []) {
        const url = storyUrl(r.url);
        if (!url || !r.title) continue;
        const hay = `${r.title} ${r.text || ''}`;
        if (GAMBLING_RX.test(hay + ' ' + url) || !match(hay)) continue;
        const page = samePage(url);
        const existing = byPage.get(page);
        if (existing) {
          if (!existing.topics.includes(topic)) existing.topics.push(topic);
          if ((r.text || '').length > existing.snippet.length) existing.snippet = String(r.text || '').replace(/\s+/g, ' ').trim().slice(0, 950);
          existing.date ||= String(r.date || '').slice(0, 10);
        } else {
          byPage.set(page, {
            url,
            title: String(r.title).trim().slice(0, 180),
            snippet: String(r.text || '').replace(/\s+/g, ' ').trim().slice(0, 950),
            date: String(r.date || '').slice(0, 10),
            source: Array.isArray(r.by) ? r.by.join('+') : String(r.by || 'Web'),
            topics: [topic],
          });
        }
      }
    } catch { /* non-fatal per topic */ }
  }));

  const out = {
    results: sourcesByPage([...byPage.values()], getVaultCache('player-expanded-sources', key)?.results),
    topicsQueried: okCount,
    status: okCount ? `Expanded web · ${byPage.size}` : 'Expanded web · unavailable',
    time: Date.now(),
  };
  if (okCount > 0) setVaultCache('player-expanded-sources', key, out);
  if (key !== baseKey) {
    out.results = sourcesByPage(out.results, archive?.results);
    // A focused pass adds to the archive without resetting the full-search TTL.
    if (byPage.size) setVaultCache('player-expanded-sources', baseKey, { ...archive, time: archive?.time || 0, results: out.results });
  }
  return out;
}

/** Batch-fetches full page text for Jev-selected top URLs via Keenable + TinyFish batch fetch. */
export async function fetchSelectedArticles(urls = [], { allowExternal, pageReader, maxPages = 5, playerName = '' } = {}) {
  const allowed = allowExternal ?? (!process.env.HQ_ROOT || process.env.HQ_PROFILE_EXTERNAL === '1');
  const canFetch = allowed && (pageReader || hasConfiguredWebSearch());
  const targets = [...new Set(urls.map(storyUrl).filter(Boolean))].slice(0, maxPages);
  if (!targets.length) return [];

  const cachedHits = [], stale = [];
  const uncached = [];
  for (const url of targets) {
    const cached = getVaultCache('player-articles', samePage(url), null);
    if (cached?.text && (!canFetch || Date.now() - cached.time < 7 * 864e5)) cachedHits.push(cached);
    else if (canFetch) {
      if (cached?.text) stale.push(cached);
      uncached.push(url);
    }
  }

  let newlyFetched = [];
  if (uncached.length) {
    if (pageReader) {
      newlyFetched = (await Promise.all(uncached.map(async url => {
        try {
          const page = await Promise.race([
            pageReader(url),
            new Promise((_, reject) => setTimeout(() => reject(new Error('article timeout')), 14000)),
          ]);
          const text = String(page?.text || '').replace(/\s+/g, ' ').trim().slice(0, 8000);
          if (text.length < 180) return null;
          return { url, title: String(page?.title || '').trim().slice(0, 180), date: String(page?.date || '').slice(0, 10), by: page?.by || 'Web', text, time: Date.now() };
        } catch { return null; }
      }))).filter(Boolean);
    } else {
      const purpose = playerName
        ? `Extract full article text, direct player/coach/teammate quotes, scouting observations, and biographical facts about NBA player ${playerName}.`
        : 'Extract full NBA article text, direct quotes, and biographical details.';
      const batch = await readBatch(uncached, { purpose, maxChars: 12000 }).catch(() => []);
      newlyFetched = batch.map(page => ({
        url: page.url,
        title: String(page.title || '').trim().slice(0, 180),
        date: String(page.date || '').slice(0, 10),
        by: page.by || 'Web',
        text: String(page.text || '').replace(/\s+/g, ' ').trim().slice(0, 8000),
        time: Date.now(),
      })).filter(x => x.text.length >= 180);
      // Fallback single read for any URL missed by batch if we still have fewer than 2 articles
      if (newlyFetched.length === 0 && uncached[0]) {
        const single = await readWebPage(uncached[0]).catch(() => null);
        if (single?.text?.length >= 180) {
          newlyFetched.push({
            url: uncached[0],
            title: String(single.title || '').trim().slice(0, 180),
            date: String(single.date || '').slice(0, 10),
            by: single.by || 'Web',
            text: String(single.text).replace(/\s+/g, ' ').trim().slice(0, 8000),
            time: Date.now(),
          });
        }
      }
    }
    newlyFetched = sourcesByPage(newlyFetched, stale);
    for (const entry of newlyFetched) {
      try { setVaultCache('player-articles', samePage(entry.url), entry); } catch { /* ignore */ }
    }
  }
  return [...cachedHits, ...newlyFetched];
}

// Search terms are fixed by the selected slot. No observation text, draft or
// private source URL is ever submitted to a search provider.
export async function researchSlot(personId, slot, { lookup, searchWeb } = {}) {
  const group=Object.keys(sections).find(k=>sections[k].includes(slot));
  if (!group || !Number.isSafeInteger(personId)) throw Object.assign(Error('Choose a player and evidence field.'),{code:400});
  const dossier=await (lookup || playerDossier)(personId);
  if (!dossier?.found) throw Object.assign(Error('No matching warehouse record.'),{code:404});
  const name=dossier.player.name;
  const topic=({
    'In their words':'interview transcript press conference',
    Witnesses:'teammate coach interview oral history',
    Voice:'interview transcript catchphrase',
    'Myth audit':'fact check myth record',
    Behavior:slot.split(' · ')[0]+' interview',
  })[group] || slot+' basketball interview';
  const cacheKey=personId+'/'+topic;
  const cached=getVaultCache('player-research',cacheKey);
  if (cached && Date.now()-cached.time<6*3600e3) return cached;
  const match=buildPlayerMatcher(name);
  const query='"'+name+'" '+topic;
  const response=await (searchWeb || search)(query,{limit:16});
  const results=response.results.filter(r=>storyUrl(r.url) && r.title && match(r.title+' '+r.text))
    .map(r=>({url:storyUrl(r.url),title:r.title.slice(0,160),date:r.date?.slice(0,10),snippet:r.text?.slice(0,240)}));
  return setVaultCache('player-research',cacheKey,{time:Date.now(),results:sourcesByPage(results,cached?.results)});
}
