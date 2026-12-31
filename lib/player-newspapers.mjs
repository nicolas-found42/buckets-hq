// These public newspaper search indexes include the page's OCR alongside
// its permanent scan ID. Never follow a URL from a search result.
import { readBody } from './feeds.mjs';

const archives = {
  'gahistoricnewspapers.galileo.usg.edu':'Georgia Historic Newspapers',
  'newspapers.digitalnc.org':'DigitalNC',
  'historicnewspapers.sc.edu':'Historic Newspapers of South Carolina',
};

async function search(url) {
  const res=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(11000),headers:{'User-Agent':'BucketsHQ/1.0'}});
  if (!res.ok) throw Error('Archive unavailable');
  return JSON.parse(await readBody(res,2*1024*1024));
}

function clipping(item,host,player,start,end) {
  const match=/^\/lccn\/[\w-]+\/(\d{4}-\d\d-\d\d)\/ed-\d+\/seq-(\d+)\/$/.exec(item?.id);
  if (!match || typeof item.title!=='string' || !item.title || typeof item.ocr_eng!=='string') return;
  const [,date,sequence]=match, year=Number(date.slice(0,4));
  if (String(item.date)!==date.replaceAll('-','') || year<start || year>end ||
      !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10)!==date) return;
  // Locate on a normalized copy. Show the uncorrected text to the reader.
  const text=item.ocr_eng;
  const folded=text.normalize('NFD').replace(/\p{M}/gu,'');
  const hit=player.exec(folded);
  if (!hit) return;
  const passage=text.slice(Math.max(0,hit.index-190),hit.index+hit[0].length+235).trim();
  const after=folded.slice(hit.index+hit[0].length);
  if (/^,?\s+(?:jr|sr|ii|iii|iv)\b/i.test(after)) return;
  if (/maravich$/i.test(hit[0]) && /^\s+(?:assembly\s+)?center\b/i.test(after)) return;
  if (!/\b(?:basketball|nba|aba|ncaa|hoops?|rebounds?|baskets?|free throws?|field goals?|layups?|dunks?|backcourt|point guard)\b/i.test(passage)) return;
  const page=/^\d+$/.test(item.page) ? 'Page '+item.page : item.page || 'Image '+sequence;
  return {url:'https://'+host+item.id,source:archives[host],title:item.title+' · '+page,
    date,passage,ocr:true,archiveLead:true};
}

export async function newspaperPages(profile, cursors={}, reader=search) {
  const start=Number(profile.bio?.fromYear), end=Number(profile.bio?.toYear) || new Date().getFullYear();
  const next={...cursors}, pages=new Map();
  if (!Number.isInteger(start) || start<1890 || start>2000 || start>end || !profile.name) return {pages:[],next};
  const tokens=profile.name.normalize('NFD').replace(/\p{M}/gu,'').match(/[\p{L}\p{N}]+/gu) || [];
  if (tokens.length<2) return {pages:[],next};
  // Newspaper columns often hyphenate surnames between lines.
  const parts=tokens.map(word=>[...word].join('(?:-\\s*\\n)?'));
  const player=new RegExp('(?<![\\p{L}\\p{N}])'+parts.join('[^\\p{L}\\p{N}]{0,4}')+'(?![\\p{L}\\p{N}])','iu');
  const results=await Promise.allSettled(Object.keys(archives).map(async host=>{
    const page=cursors[host] || 1;
    const params=new URLSearchParams({phrasetext:tokens.join(' '),date1:start,date2:end,dateFilterType:'yearRange',rows:20,page,format:'json'});
    const data=await reader('https://'+host+'/search/pages/results/?'+params);
    if (!Array.isArray(data.items)) throw Error('Missing newspaper data');
    for (const item of data.items) {
      const row=clipping(item,host,player,start,end);
      if (row) pages.set(row.url,row);
    }
    next[host]=data.totalItems>page*20 ? page+1 : 1;
  }));
  const failures=results.filter(r=>r.status==='rejected').length;
  return {pages:[...pages.values()].sort((a,b)=>a.date.localeCompare(b.date)||a.url.localeCompare(b.url)),next,
    status:'Newspaper scans · '+pages.size+' matches'+(failures?' · '+failures+' archives unavailable, retry with Update profile':'')};
}
