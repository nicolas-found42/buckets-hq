// Public discovery only. Catalog results do not qualify as testimony.
import { getVaultCache, setVaultCache } from './db.mjs';
import { parseRss, readBody, storyUrl } from './feeds.mjs';
import { buildPlayerMatcher } from './player-profile.mjs';
import { search } from './web.mjs';
import { playerDossier } from './warehouse.mjs';
import { categories, sections } from '../dashboard/player-slots.js';

async function read(url, json=true) {
  const res = await fetch(url,{ headers:{'User-Agent':'BucketsHQ/1.0 (https://github.com/nicolas-found42/buckets-hq)'}, signal:AbortSignal.timeout(4500) });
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
  if (!(allowExternal ?? (!process.env.HQ_ROOT || process.env.HQ_PROFILE_EXTERNAL==='1'))) return { items:[], sources:[], status:['Public discovery offline'] };
  const key = String(profile.personId ?? profile.name);
  const cached = getVaultCache('player-sources',key);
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
      const url='https://news.google.com/rss/search?q='+term+'%20NBA&hl=en-US&gl=US&ceid=US:en';
      return parseRss(await reader(url,false),'Google News',url)
        .filter(r=>match(r.title) && !/betting|odds|sportsbook|promo code/i.test(r.title))
        .map(r=>({title:r.syndicated ? r.title.replace(' - '+r.syndicated,'') : r.title,
          published:r.published, source:r.syndicated || r.source, url:r.url,summary:''}));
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
  };
  const out={ items:[], sources:[], status:[], time:Date.now() };
  await Promise.all(Object.entries(providers).map(async ([provider,fn])=>{
    try {
      const rows=await fn();
      out.status.push(provider+' · '+rows.length);
      if (provider==='Wikidata') out.identity=rows[0];
      out.sources.push(...rows.filter(r=>r.category));
      out.items.push(...rows.filter(r=>r.published));
    } catch { out.status.push(provider+' · unavailable'); }
  }));
  if (out.status.some(s=>!s.endsWith('unavailable'))) setVaultCache('player-sources',key,out);
  return out;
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
  return setVaultCache('player-research',cacheKey,{time:Date.now(),results});
}
