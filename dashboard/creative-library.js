import { api, esc, toast } from './app.js';

const name = value=>esc(String(value).replaceAll('_',' '));
function media(row,index) {
  const m=row.media[index], url=esc(m.src);
  return (m.video ? `<video controls muted playsinline preload="metadata" src="${url}"></video>` :
    `<img loading="lazy" src="${url}" alt="Reference from ${esc(row.account)}, slide ${index+1}">`) +
    (row.media.length>1 ? `<div class="reference-pager"><button data-step="-1" aria-label="Previous slide">‹</button>
      <span>${index+1} / ${row.media.length}</span><button data-step="1" aria-label="Next slide">›</button></div>` : '');
}

function card(row,i,options) {
  const chips=Object.entries(row.labels).filter(([,v])=>v===true || typeof v==='string').map(([k,v])=>v===true?k:v);
  return `<article class="reference-card" data-card="${i}">
    <div class="reference-title"><b>@${esc(row.account)}</b><span>${name(row.kind)} · ${esc(row.date?.slice(0,10)||'Undated')}</span></div>
    <div class="reference-frame">${media(row,0)}</div>
    <div class="reference-copy"><b>${row.likes==null?'Likes unavailable':row.likes.toLocaleString()+' likes'}</b>
    <div class="quiet">${row.relative!=null?`${row.relative}× the median of ${row.peers} other posts in this format by this account across rounds`:'Too few comparable posts for a baseline'}</div>
    ${row.hits.length?`<p>Matched ${row.hits.map(name).join(' · ')}</p>`:''}
    <p>${[...new Set(chips)].map(name).join(' · ')||'No creative annotations yet'}</p>
    ${row.lesson?`<strong>Try this</strong><p>${esc(row.lesson[0])}</p><strong>Watch for</strong><p>${esc(row.lesson[1])}</p>`:''}
    ${row.counter?`<p><a href="#creative/code=${encodeURIComponent(row.counter)}">Compare another execution</a></p>`:''}
    <details ${row.selected.length?'open':''}><summary>My preferences${row.selected.length?' ('+row.selected.length+')':''}</summary>
    <div class="reference-votes">${options.map((x,k)=>`<button data-vote="${k}" aria-pressed="${row.selected.includes(x)}">${esc(x)}</button>`).join('')}</div></details></div></article>`;
}

export async function creative(_, [query='']) {
  const params=new URLSearchParams(query);
  const data=await api('creative-library?'+params);
  const header='<div class="head"><h1>Creative Library</h1></div>';
  if (!data.available) return {html:header+'<p>No local catalog found. Build the private index with <code>python3 tools/creative-index.py</code> at the project root. The writer can still use its built-in lessons.</p>'};
  const {results,total,offset,preferences,summary}=data;
  const more = step => {const next=new URLSearchParams(params);next.set('offset',offset+step);return '#creative/'+encodeURIComponent(next.toString());};
  const choices=(items,key)=>items.map(x=>`<option value="${esc(x)}" ${params.get(key)===x?'selected':''}>${name(x)}</option>`).join('');
  return {html:header+`<p>${summary.posts.toLocaleString()} local references · ${summary.annotated.toLocaleString()} with editorial annotations · Research only. Ratings guide creative choices. Likes are descriptive.</p>
    <form class="row" id="reference-filter"><input type="search" name="q" aria-label="Search references" placeholder="Try reaction, reveal, archive…" value="${esc(params.get('q')||'')}">
    <select name="kind" aria-label="Reference format"><option value="">All formats</option>${choices(['photo','carousel','video','reel'],'kind')}</select>
    <select name="rated" aria-label="My ratings"><option value="">All preferences</option>${choices(preferences,'rated')}</select>
    <button>Search</button><a href="#creative">Reset</a></form>
    <p class="row">${total?`${offset+1}–${offset+results.length} of ${total}`:'No matches. Try a shorter search or reset the filters.'}
    ${offset?`<a href="${esc(more(-12))}">Previous</a>`:''} ${offset+12<total?`<a href="${esc(more(12))}">Next</a>`:''}</p>
    <div class="reference-grid">${results.map((r,i)=>card(r,i,preferences)).join('')}</div>`,
    wire(el) {
      el.querySelector('form').onsubmit=e=>{e.preventDefault();location.hash='creative/'+encodeURIComponent(new URLSearchParams(new FormData(e.target)).toString());};
      el.querySelectorAll('[data-card]').forEach(node=>{
        const row=results[+node.dataset.card];
        let index=0;
        node.onclick=async e=>{
          const b=e.target.closest('button');
          if (!b) return;
          if (b.dataset.step) {
            index=(index+Number(b.dataset.step)+row.media.length)%row.media.length;
            node.querySelector('.reference-frame').innerHTML=media(row,index);
            node.querySelector('[data-step="'+b.dataset.step+'"]').focus({preventScroll:true});
            return;
          }
          const selected=b.getAttribute('aria-pressed')!=='true';
          b.disabled=true;
          try {
            const result=await api('creative-library',{code:row.code,fingerprint:data.fingerprint,preference:preferences[b.dataset.vote],selected});
            b.setAttribute('aria-pressed',String(selected));
            node.querySelector('summary').textContent='My preferences ('+result.selected.length+')';
          } catch(err) {toast(err.message,true);} finally {b.disabled=false;}
        };
      });
    }};
}
