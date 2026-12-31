import { act, api, dialog, esc, href, toast } from './app.js';
import { aggregate, best, distinct, finite, groups, ledgerRows, ratio } from './player-stats.js';
import { axes, lenses, periods, pulse, tiers, tone, triggers } from './player-pulse.js';
import { categories, sections, spectrums, verdicts } from './player-slots.js';
import { buttons, ledger, num, season, select, signed, timeline } from './player-charts.js';

const modules = [
  ['DES','Player dossier'],['BIO','Executive dossier'],['TONE','Tone & perception'],['SIG','Signatures & craft'],
  ['CHAR','Persona & temperament'],['VOX','Voice & oral history'],['GP','Performance & attention'],
  ['PERF','Quantitative ledger'],['WIRE','Important mentions'],['TREND','Narrative clusters'],
  ['NET','Peers & lineage'],['ARCH','Tenure, honors & sources'],
];
const heading = s => '<h4>'+esc(s)+'</h4>';
const link = (url,title) => url ? `<a href="${href(url)}" target="_blank" rel="noopener">${esc(title)} ↗</a>` : esc(title);
const jump = (key,label) => `<button data-jump="${esc(key)}" type="button">${esc(label)}</button>`;
const fact = (label,value,detail='') => `<div class="pt-fact"><small>${esc(label)}</small><b>${esc(value ?? '—')}</b><small>${esc(detail)}</small></div>`;
const section = i => `<section data-part="${modules[i][0]}"><h3><b>${String(i).padStart(2,'0')}</b> ${modules[i][1]} <small>${modules[i][0]}</small></h3><div class="pt-body"></div></section>`;
const span = row => row.yr===row.end ? season(row.yr) : (row.yr-1)+'–'+row.end;
const line = r => r?.g ? `${num(r.g,0)} G · ${num(r.pts_pg)} PPG · ${num(r.trb_pg)} RPG · ${num(r.ast_pg)} APG` : 'No recorded games';
const join = parts => parts.filter(x=>x!=null && x!=='').join(' · ');
const fill = (value,color='var(--chunks)') => `<i style="width:${Math.max(0,Math.min(100,value || 0))}%;background:${color}"></i>`;
const chartColors = ['#996100','#167142','#b24515','#bc2243','#7244b0','#075eb2'];

function identity(p,regular) {
  const { bio:b, terminal:{ ref, stats, state, start, end, today } }=p;
  const meta=stats.bio || {};
  const birth=ref.born || b.birthDate, death=ref.died || b.died;
  const date=death || today;
  const iso=Number.isFinite(Date.parse(date)) ? new Date(date).toISOString().slice(0,10) : '';
  const age=birth && iso ? Number(iso.slice(0,4))-Number(birth.slice(0,4))-Number(iso.slice(5)<birth.slice(5)) : null;
  const vital=join([death ? [birth,iso || death].filter(Boolean).join(' – ') : birth && 'b. '+birth,age!=null ? (death?'Lived ':'Age ')+age : '',ref.hometown || b.born?.split(' in ')[1]]);
  const numbers=distinct([b.currentJersey,ref.jersey,...stats.jerseys || []].map(n=>n==null?'':String(n)));
  const tag=p.name.split(' ').at(-1).slice(0,5).toUpperCase()+'-'+(numbers[0]?.padStart(2,'0') || p.personId || 'HQ');
  const franchises=ledgerRows(stats.lines,'Regular','Franchises').rows;
  const aliases=distinct([...(ref.aliases||[]),...(p.bref?.bio?.nicknames||[]).map(n=>n+' [BRef]'),...(p.bio.aliases||[]).slice(1).map(n=>n+' [HQ]')]).filter((n,i,a)=>a.findIndex(v=>v.split(' [')[0].toLowerCase()===n.split(' [')[0].toLowerCase())===i);
  const team=stats.lines.at(-1)?.tm || b.currentTeam;
  return `<div class="pt-id"><div><small>${esc(tag)} · NBA ${esc(p.personId ?? '—')} · ${esc(meta.bref_player_id || b.brefUrl?.split('/').pop()?.split('.')[0])}</small>
    <h2>${esc(p.name)} <em data-state="${state}">${state}</em></h2><b>${esc(ref.tagline || b.description || line(regular.career))}</b>
    <p>${esc(aliases.slice(0,5).join(' · '))}</p></div><div>
    <div>${esc(vital)}</div><div>${esc(join([b.height || (meta.height_inches && meta.height_inches+' in'),b.weight || (meta.body_weight_lbs && meta.body_weight_lbs+' lb'),b.position || meta.primary_position,b.shoots && b.shoots+' hand']))}</div>
    <div>Entry · ${esc(ref.entry || b.draft || b.nbaDebut || stats.moves?.[0]?.description || 'Unverified')}</div>
    <div>${esc(join([start+'–'+(state==='ACTIVE'?'Present':end),distinct(stats.lines.map(s=>s.yr)).length+' seasons','Primary '+(best(franchises,'g')?.tm || '—'),'Latest '+(team || '—'),numbers.map(n=>'#'+n).join(' ')]))}</div></div></div>`;
}

function awards(p) {
  const {stats,ref}=p.terminal, selections=stats.honors.filter(h=>/all-nba/i.test(h.honor));
  const finals=stats.series.filter(s=>/^(NBA Finals|FIN|Finals)$/i.test(s.stage));
  const titles=p.bio.accolades.find(a=>/NBA Champ/i.test(a));
  return { rings:titles ? parseInt(titles,10) || 1 : ref.rings ?? (finals.every(s=>s.result) && finals.length ? finals.filter(s=>s.result.startsWith('W')).length : null),
    selections:stats.honors.length || p.terminal.warehouse ? selections.length : null, first:selections.filter(h=>/^1/.test(h.honor_team)).length, finals };
}

function ticker(p,regular,current) {
  const c=regular.career, peak=best(regular.rows,'per'), ranks=p.terminal.stats.lines.find(r=>r.wins_rank)||{};
  const a=awards(p);
  return fact('Career PPG',num(c.pts_pg),num(c.pts75)+' / 75* · #'+num(ranks.ppg_rank,0))+
    fact('Career rTS%',signed(c.rts),num(c.tsPlus,0)+' TS+')+
    fact('Win shares',num(c.ws),num(c.rate,3)+' / 48 · #'+num(ranks.wins_rank,0))+
    fact('Career PER',num(c.per),peak ? num(peak.per)+' · '+season(peak.yr) : 'Peak unrecorded')+
    fact('Titles · All-NBA · AS',[a.rings,a.selections,p.terminal.warehouse?p.allStars:null].map(n=>num(n,0)).join(' · '),num(c.mvp,3)+' MVP share')+
    fact('Pulse & tone',signed(current.net),'Attn '+num(current.attention,0)+' · Δ '+signed(current.delta));
}

function evidenceIndex(p) {
  const {ref,stats,discovery,mentions}=p.terminal;
  const sources=[], byUrl=new Map();
  const cite = s => {
    if (!s?.url) return '';
    if (!byUrl.has(s.url)) byUrl.set(s.url,sources.push(s)-1);
    const i=byUrl.get(s.url);
    return jump('source-'+i,'['+(i+1)+']');
  };
  const data=cite({title:'Basketball-Reference · '+p.name,url:p.bio.brefUrl,category:categories[3]}) ||
    cite({title:'NBA player record',url:p.personId && 'https://www.nba.com/stats/player/'+p.personId+'/career',category:categories[3]});
  const wiki=cite({title:'Wikipedia · '+p.name,url:p.bio.wikipediaUrl,category:categories[0]});
  const primary=cite(ref.source);
  for (const source of [...Object.values(ref.facts),...discovery]) cite(source);
  for (const m of mentions) cite({...m,category:m.tier==='T3'?categories[2]:categories[1]});
  for (const m of p.history.milestones) cite({url:m.url,title:'NBA · On this day',category:categories[3]});
  function slots(sectionName) {
    return heading(sectionName)+sections[sectionName].map(slot=>{
      const note=ref.facts[slot];
      const label=p.personId==null ? esc(slot) : `<button class="pt-slot" data-slot="${esc(slot)}" title="Document ${esc(slot)}">${esc(slot)} ${note?'':'+'}</button>`;
      if (!note) return `<div class="pt-empty">${label}<span>Source needed</span></div>`;
      const quote=/^(Witness|Self|Lexicon)/.test(slot);
      return `<div class="pt-entry">${label} ${cite(note)}
        ${finite(note.score)?`<meter min="-50" max="50" value="${note.score}"></meter> ${signed(note.score)}`:''}
        <div>${esc(quote?'“'+note.text+'”':note.text)}</div><small>${esc(join([note.detail,note.evidence,note.date]))}</small></div>`;
    }).join('');
  }
  return { sources, cite, data, wiki, primary, slots };
}

function biography(p,regular,index) {
  const {stats,ref,state}=p.terminal, rows=regular.rows, peak=best(rows,'pts_pg');
  const chapters=[];
  const count=Math.min(3,rows.length);
  for (let i=0;i<count;i++) {
    const years=rows.slice(Math.floor(rows.length*i/count),Math.floor(rows.length*(i+1)/count));
    const a=aggregate(stats.lines.filter(r=>r.scope==='Regular' && r.yr>=years[0].yr && r.yr<=years.at(-1).yr));
    const high=best(years,'pts_pg');
    const series=stats.series.filter(s=>s.yr>=a.yr && s.yr<=a.end);
    const finish=series.at(-1);
    const moment=p.history.milestones.find(m=>m.year>=a.yr && m.year<=a.end) ||
      stats.moves?.find(m=>+m.date.slice(0,4)>=a.yr && +m.date.slice(0,4)<=a.end);
    const first=years[0], last=years.at(-1), workload=best(years,'mp_pg');
    const championship=series.filter(s=>/^(FIN|NBA Finals)$/i.test(s.stage) && s.result?.startsWith('W'));
    const playoff=aggregate(stats.lines.filter(r=>r.scope==='Playoffs' && r.yr>=a.yr && r.yr<=a.end));
    const honor=distinct(years.flatMap(r=>r.honors));
    const title=championship.length?'Championship run':high===peak?'Scoring peak':i===0?'Breaking in':last.tm+' years';
    const story=[
      years.length>1 && `Across ${years.length} seasons, scoring moved from ${num(first.pts_pg)} points per game with ${first.tm} to ${num(last.pts_pg)} with ${last.tm}.`,
      high && `The busiest scoring season in this stretch was ${season(high.yr)}, with ${num(high.pts_pg)} points per game across ${high.g} appearances.`,
      workload && `The heaviest minutes came in ${season(workload.yr)} at ${num(workload.mp_pg)} a night.`,
      finite(a.rts) && `True shooting was ${num(a.tsPct)}%, against an attempt-weighted league average of ${num(a.lgTs)}%.`,
      honor.length && 'Selections included '+honor.join(', ')+'.',
      playoff.g && `In ${playoff.g} playoff games, the scoring average was ${num(playoff.pts_pg)}, alongside ${num(playoff.trb_pg)} rebounds and ${num(playoff.ast_pg)} assists.`,
      championship.length && 'Title seasons ended in '+championship.map(s=>s.yr).join(', ')+'.',
      finish && 'Last recorded series in this chapter · '+join([finish.yr,finish.stage,finish.opponent,finish.result])+'.',
    ].filter(Boolean);
    chapters.push(`<div class="pt-entry"><b>${i+1} · ${esc(title)} · ${span(a)} · ${esc(a.tm)} ${i===count-1 && state==='ACTIVE'?'[ONGOING]':''}</b>
      <small> Age ${esc(a.age ?? '—')}–${esc(last.age ?? '—')}</small>
      <div>${line(a)} · ${signed(a.rts)} rTS · ${num(a.rate,3)} WS/48</div>
      <details><summary>${esc(story[0] || 'Season record')}</summary>
      <p>${esc(story.slice(1).join(' '))} ${index.data}</p></details>
      ${moment ? '<p>'+esc(moment.date+' · '+(moment.text || moment.description))+index.cite(moment)+'</p>' : ''}</div>`);
  }
  if (state!=='ACTIVE') {
    const legacy=ref.facts.Ventures || ref.facts.Institutions;
    chapters.push(`<div class="pt-entry"><b>${count+1} · After the NBA</b><p>${esc(p.bio.hallOfFame || (ref.hof ? 'Hall of Fame class of '+ref.hof : 'Legacy coverage is tracked in the wire.'))} ${index.primary}
    ${legacy ? esc(legacy.text)+index.cite(legacy) : ''}</p></div>`);
  }
  const axes=[['Volume & gravity','pts','Scoring load','Points per game'],['Shot efficiency','ts','Shot economy','True shooting'],['Playmaking','ast','Pass creation','Assists per game'],['Defense','defense','Defensive impact','Defensive win shares'],['Motor & durability','minutes','Court time','Minutes played'],['Off-ball portability','rate','Lineup contribution','Win shares per 48']];
  return `<p class="pt-lead">${esc(ref.tagline || p.bio.description || p.name)} ${index.primary || index.wiki}</p>
    <p>${peak ? 'Peak scoring · '+num(peak.pts_pg)+' PPG in '+season(peak.yr)+' · '+signed(peak.rts)+' points vs league TS.' : line(regular.career)} ${index.data}</p>
    <p>${esc(p.bio.summary || ref.facts.Tactics?.text || ref.facts['Public contrast']?.text || p.history.milestones[0]?.text)} ${p.bio.summary?index.wiki:index.primary}</p>
    ${heading('Origins & entry')}<p>${esc(ref.origin || join([p.bio.highSchool,p.bio.college || stats.bio?.colleges,p.bio.draft]) || 'No pre-NBA record loaded')} ${index.data}</p>
    <small>${esc(p.bref?.preNBA?.join(' · '))}</small>
    ${heading('Career chapters')} ${chapters.join('')}
    ${heading('Scouting · peak scoring season')}<small>Percentiles are statistical proxies within the season. They cannot isolate off-ball play or defensive assignments.</small>
    ${axes.map(([label,k,tag,metric])=>{
      const val=ratio(peak?.cohort-peak?.[k+'_rank'],peak?.cohort-1,100);
      return `<div class="pt-axis"><span>${label}<small>${tag} · ${metric}</small></span><div>${fill(val)}</div><b>${num(val,0)}</b></div>`;
    }).join('')}${index.slots('Tactical and cultural impact')}`;
}

function signatures(p,regular,index) {
  const {stats}=p.terminal, {records}=stats;
  const game=g=>g ? join([g.pts+' PTS',g.date,'vs '+g.opponent]) : '—';
  const peak=k=>{const r=best(regular.rows,k);return r?num(r[k])+' · '+season(r.yr):'—';};
  const best3=best(stats.lines.filter(r=>r.scope==='Regular'),'threes');
  const signature=best3?.threes>=300 ? fact('Season threes',best3.threes,season(best3.yr)) : fact('Peak PPG',peak('pts_pg'));
  return `<div class="pt-grid">${signature}${fact('Scoring high',game(records.Regular.highs.pts))}
    ${fact('Best rTS%',peak('rts'))}${fact('Playoff high',game(records.Playoffs.highs.pts))}
    ${fact('Peak MPG',peak('mp_pg'))}${fact('Career points',num(regular.career.pts,0))}</div>${index.slots('Craft')}`;
}

function cockpit(c) {
  const peer=tone(c.items.filter(m=>m.voice==='Peer')), press=tone(c.items.filter(m=>m.voice==='Press'));
  const self=tone(c.items.filter(m=>m.voice==='Self'));
  return `<div class="pt-grid pt-three">${fact('Net tone',signed(c.net),'Δ '+signed(c.delta))}${fact('Polarization',num(c.split))}${fact('Attention',num(c.attention,0),'z '+signed(c.z))}</div>
    <p>${c.classified} of ${c.n} classified · ${num(c.share,2)}% of indexed player mentions</p>
    <div class="pt-bar">${c.mix.map((v,i)=>fill(v,chartColors[i])).join('')}</div>
    <div class="pt-grid">${axes.map((a,i)=>`<div style="color:${chartColors[i]}">${a} ${num(c.mix[i])}%</div>`).join('')}</div>
    ${heading('Source split · share / net')}
    ${tiers.map((t,i)=>{
      const items=c.items.filter(m=>m.tier===t);
      return `<div class="pt-line"><span>${t} · ${['Press & wire','Peer & coach','Broadcast & longform','Public discussion'][i]}</span><b>${num(ratio(items.length,c.n,100))}% / ${signed(tone(items).net)}</b></div>`;
    }).join('')}
    <p>Self ${signed(self.net)} · Press/public ${signed(press.net)} · Peer ${signed(peer.net)}</p>
    <small>${peer.net!=null && press.net!=null?'Peer coverage differs by '+signed(peer.net-press.net)+' points.':'Too little attributed testimony to measure the gap.'} Term matches estimate tone. Neutral or unmatched language stays unclassified.</small>`;
}

const sorts=['Impact','Recent','Polarizing','Amplification'];
function wire(c,s,index) {
  const filters={period:periods,tier:tiers,trigger:triggers,axis:axes};
  const items=c.items.filter(m=>Object.keys(filters).every(k=>s[k]==='All' || s[k]===m[k]));
  const score=m=>[m.impact,m.at,Math.abs(m.net || 0),m.pickups][sorts.indexOf(s.sort)];
  items.sort((a,b)=>score(b)-score(a));
  return `<div class="pt-controls">${Object.entries(filters).map(([k,opts],i)=>select(['Period','Tier','Trigger','Tone'][i],k,['All',...opts],s[k])).join('')}${select('Sort','sort',sorts,s.sort)}</div>
    <div class="pt-feed">${items.map(m=>{
      const cluster=c.clusters.find(g=>g.trigger===m.trigger);
      return `<article data-target="${m.id}"><small>${esc(join([m.id,m.date,m.period,m.tier,m.source,m.trigger]))} · Impact ${m.impact}</small>
        <b>${link(m.url,m.title)} ${index.cite(m)}</b><p>${esc(m.summary)}</p>
        <div>${signed(m.net)} · ${m.axis} · ${m.pickups} pickups ${jump(c.clusters.indexOf(cluster)<5?cluster.id:'TREND',cluster.id)} ${m.entities.map(e=>jump(c.entities.slice(0,8).some(x=>x.name===e)?'peer-'+e:'NET',e)).join(' ')}</div></article>`;
    }).join('') || '<p>No matched stories. Widen the lens or clear a filter.</p>'}</div>`;
}

function trends(c) {
  return c.clusters.slice(0,5).map(g=>{
    const pro=g.evidence.find(m=>m.net>0), con=g.evidence.find(m=>m.net<0);
    return `<article data-target="${g.id}"><small>${g.id} · ${g.state.toUpperCase()}</small><b>${g.trigger}</b>
      <p>${num(g.share)}% · Δ ${signed(g.velocity)} stories · Tone ${signed(g.net)} · ${g.dominant || 'Unclassified'} · Split ${num(g.split)}</p>
      <p>${esc(g.evidence[0].title)}</p>
      <div>+ ${esc(pro?.title || 'No positive signal')}</div><div>− ${esc(con?.title || 'No critical signal')}</div>
      ${g.evidence.slice(0,2).map(m=>jump(m.id,m.id)).join(' ')}</article>`;
  }).join('') || '<p>No dated coverage in this window.</p>';
}

function network(stats,c,index) {
  return `<div class="pt-band"><div>${heading('Statistical peers')}
    ${(stats.comps||[]).map(r=>`<div class="pt-entry"><b><a href="#vault/player/${encodeURIComponent(r.player)}">${esc(r.player)}</a> · ${num(r.similarity)}</b>
      <small>${r.debut-1}–${r.finale} · Shared ${esc(r.shared)} · Differs ${esc(r.different)}</small></div>`).join('') || 'No comparable stat lines.'}</div>
    <div>${heading('Co-mentions · share / tone')}${c.entities.slice(0,8).map(e=>`<div class="pt-entry" data-target="peer-${esc(e.name)}">
      <b>${esc(e.name)} · ${num(e.share)}% · ${signed(e.net)}</b>
      <div class="pt-tilt">${fill(Math.abs(e.net)/2,e.net<0?'#bd461b':'#279445').replace('width:', 'margin-left:'+(50+Math.min(e.net,0)/2)+'%;width:')}</div>
      <small>${esc(e.context)}</small></div>`).join('') || 'No paired mentions.'}</div>
    <div>${index.slots('Lineage')}</div></div>`;
}

function archive(p,index) {
  const {stats,ref,state,status,warehouse}=p.terminal, a=awards(p);
  const teams=ledgerRows(stats.lines,'Combined','Franchises').rows;
  const records=ledgerRows(stats.lines,'Regular','Franchises').rows;
  const total=teams.reduce((n,r)=>n+r.seasons,0);
  const votes=stats.votes, top=best(votes,'share');
  const finish=votes.slice().sort((a,b)=>a.place-b.place)[0];
  const wins=stats.series.filter(s=>s.result?.startsWith('W')).length;
  const record=stats.series.length && stats.series.every(s=>s.result) ? wins+'–'+(stats.series.length-wins) : stats.series.length+' series logged';
  return `<div class="pt-bar">${teams.map((t,i)=>fill(100*t.seasons/total,chartColors[i%6])).join('')}</div>
    <div class="pt-controls">${teams.map((t,i)=>{
      const codes=t.tm.split('/');
      const reg=records.find(r=>codes.includes(r.tm.split('/')[0]));
      const series=stats.series.filter(s=>codes.includes(s.team));
      const finals=series.filter(s=>/^(FIN|NBA Finals)$/i.test(s.stage));
      const peak=finals.some(s=>s.result?.startsWith('W'))?'Champion':finals.length?'Finals':
        series.find(s=>/CF$|Conf. Finals/i.test(s.stage))?.stage || series.at(-1)?.stage;
      return `<span style="color:${chartColors[i%6]}">${esc(t.tm)} · ${span(t)} · ${t.seasons} seasons · ${t.g} G
        · Team ${num(reg?.w,0)}–${num(reg?.l,0)} · ${esc(peak || 'No series')}</span>`;
    }).join('')}</div>
    ${heading('Transactions')}<div class="pt-feed">${(stats.moves || []).map(m=>`<p><b>${esc(m.date)} · ${esc(m.kind)}</b> ${esc(m.description)}</p>`).join('') || esc(p.bio.draft || 'No indexed moves.')}</div>
    ${heading('Honors & voting')}<div class="pt-grid pt-three">
    ${fact('Titles / Finals / Series',join([a.rings ?? '—',a.finals.length || '—',record]))}
    ${fact('All-NBA · First team',join([a.selections,a.first]),p.allStars+' All-Star selections')}
    ${fact('MVP · Wins / Top 3 / Top 5',[votes.filter(v=>v.winner).length,votes.filter(v=>v.place<=3).length,votes.filter(v=>v.place<=5).length].join(' / '),top?'Best finish #'+finish.place+' ('+finish.yr+') · Peak share '+num(top.share,3):'')}
    </div><p>${esc(join([ref.hof?'INDUCTED ('+ref.hof+')':p.bio.hallOfFame || (stats.bio?.is_hall_of_fame?'INDUCTED':state==='ACTIVE'?'ACTIVE – INELIGIBLE':'Hall eligibility unverified'),...p.bio.accolades]))}</p>
    <details><summary>Series and MVP ballots</summary>${stats.series.map(s=>`<p>${esc(join([s.yr,s.team,'vs '+s.opponent,s.stage,s.result || s.games+' appearances']))}</p>`).join('')}
    ${votes.map(v=>`<p>${v.yr} · #${v.place} · ${num(v.share,3)} share</p>`).join('')}</details>
    ${heading('Source vault')}<p>${esc(join(status))} · ${esc(p.sourcesConsulted.filter(s=>s.hits).map(s=>s.name).join(' · '))}</p>
    <p>${warehouse?'NBA Warehouse · '+esc(stats.through)+' · season totals, team and game logs, award votes and transactions.':'Warehouse unavailable. Coverage limited to accessible sources.'}
    Pace v1 · minutes × team pace / 48. Missing team pace uses possession estimates from attempts, offensive rebounds and turnovers, then league pace. Shooting compares with the same regular season when available. Rates weight league shooting by attempts and PER by minutes.
    PPG ranks require 400 games or 10,000 points. All-time ranks and comparisons use the regular-season archive only.
    Similarity uses per-75 scoring, rebounds and assists, relative TS, WS/48, PER and age by minutes.
    Coverage reflects indexed publications. Discovery links need review.</p>
    <div class="pt-grid">${categories.map(cat=>`<div>${heading(cat)}${index.sources.map((s,i)=>s.category===cat?`<p data-target="source-${i}">[${i+1}] ${link(s.url,s.title)} · ${esc(s.date || s.source || '')}</p>`:'').join('') || '<small>No matching sources</small>'}</div>`).join('')}</div>
    <details><summary>News, history and attention sources</summary>
    ${[...p.news.local,...p.news.web,...p.trends.videos,...p.trends.searches,...p.history.milestones].map(m=>`<p>${esc(join([m.date,m.source,m.market,m.traffic]))} ${link(m.url,m.title || m.term || m.text)}</p>`).join('')}
    ${p.trends.playerWikipedia ? esc(num(p.trends.playerWikipedia.views,0)+' Wikipedia views on '+p.trends.playerWikipedia.date) : ''}
    ${p.trends.social.map(m=>`<p>${esc(m.site)} · ${esc(m.accounts)} accounts</p>`).join('')}</details>
    <details><summary>Scoring games and source checks</summary>
    ${[...p.regularHighs,...p.playoffHighs].map(g=>`<p>${esc(join([g.date,g.team,'vs '+g.opponent,g.pts+' PTS',g.reb+' REB',g.ast+' AST']))} ${link(g.brefUrl,'Box score')} ${g.brefUrl?`<button data-bref="${esc(g.brefUrl)}">Verify</button>`:''}</p>`).join('')}
    <div id="bref-out"></div></details>`;
}

function documentSlot(p,slot,redraw) {
  const old=p.terminal.ref.facts[slot] || {};
  const claim=slot.startsWith('Claim'), behavior=spectrums.includes(slot);
  const options=(list,v)=>list.map(x=>`<option${x===v?' selected':''}>${esc(x)}</option>`).join('');
  const field=(key,label,required=true)=>`<label>${label}<input name="${key}" value="${esc(old[key])}" ${required?'required':''}></label>`;
  dialog(slot,`<div id="pt-research"><button type="button">Find sources</button> <small>Uses configured search credits. Open and verify each lead.</small>
    <div aria-live="polite"></div></div><form id="pt-source">
    <label>${claim?'Claim':/^(Self|Witness|Lexicon)/.test(slot)?'Verbatim words · up to 35':'Observation'}<textarea name="text" maxlength="600" required>${esc(old.text)}</textarea></label>
    ${claim?`<label>Verdict<select name="detail">${options(verdicts,old.detail)}</select></label>${field('evidence','Ledger evidence')}`:field('detail',behavior?'Descriptor':'Speaker, relationship, tone and context',behavior || /^(Self|Witness|Lexicon)/.test(slot))}
    ${behavior?`<label>Position · −50 to +50<input type="number" min="-50" max="50" name="score" value="${esc(old.score)}" required></label>`:''}
    <label>Source category<select name="category">${options(categories,old.category || categories[1])}</select></label>
    ${field('title','Source and author')}${field('date','Year or YYYY-MM-DD')}${field('url','Primary source URL')}
    <label><input type="checkbox" required name="primary"> I checked this against the primary source.</label>
    <button class="main">Save evidence locally</button></form>`,d=>{
    const form=d.querySelector('#pt-source');
    const find=d.querySelector('#pt-research button');
    const results=d.querySelector('#pt-research div');
    find.onclick=async ()=>{
      const out=await act(find,()=>api('player/research',{personId:p.personId,slot}));
      if (!out) { results.textContent='Search unavailable. You can still enter a source below.'; return; }
      results.innerHTML=out.results.map((r,i)=>`<p>${link(r.url,r.title)} · ${esc(r.date)}
        <button type="button" data-lead="${i}">Use citation</button><br>${esc(r.snippet)}</p>`).join('') || 'No matching leads.';
      results.querySelectorAll('button').forEach(btn=>btn.onclick=()=>{
        const r=out.results[btn.dataset.lead];
        for (const k of ['title','url','date']) form.elements[k].value=r[k] || '';
        form.elements.primary.checked=false;
        form.elements.text.focus();
      });
    };
    form.onsubmit=async e=>{
      e.preventDefault();
      const body={...Object.fromEntries(new FormData(form)), primary:true, personId:p.personId, slot};
      if (behavior) body.score=Number(body.score);
      const next=await act(form.querySelector('button'),()=>api('player/evidence',body));
      if (next) { p.terminal.ref.facts[slot]=next; if (form.isConnected) d.close(); redraw(); toast('Evidence saved'); }
    };
  });
}

export function mountTerminal(out,p,ideaBtn) {
  const t=p.terminal, regular=ledgerRows(t.stats.lines,'Regular','Seasons');
  const s={lens:'30D',span:'Full lifecycle',metric:'WS/48',tab:'Per game',view:'Seasons',scope:'Regular',highs:'Regular',
    period:'All',tier:'All',trigger:'All',axis:'All',sort:sorts[0]};
  const game=p.regularHighs[0];
  const idea=ideaBtn(game ? p.name+' · '+game.pts+'-point high' : p.name+' career spotlight',
    [line(regular.career),game && join([game.date,game.team,'vs '+game.opponent,game.pts+' PTS']),game?.brefUrl || p.bio.brefUrl || p.bio.wikipediaUrl].filter(Boolean).join('\n'),t.state==='ACTIVE'?'spotlight':'retired');
  out.innerHTML=`<div class="pt">
    ${identity(p,regular)}
    <div class="pt-sticky"><div class="pt-top"><b>${esc(p.name)}</b><div data-lens></div><span data-confidence aria-live="polite"></span>${idea}</div>
    <div class="pt-kpi"></div>
    <div class="pt-nav">${modules.map(([key,title],i)=>`<button data-jump="${key}" title="${esc(title)}">${String(i).padStart(2,'0')} ${key}</button>`).join('')}</div></div>
    <div class="pt-pair">${section(1)}<div>${section(2)}${section(3)}</div></div>
    <div class="pt-pair pt-human">${section(4)}${section(5)}</div>
    ${section(6)}${section(7)}<div class="pt-pair">${section(8)}${section(9)}</div>${section(10)}${section(11)}
  </div>`;
  const root=out.firstElementChild;
  const el=sel=>root.querySelector(sel);
  const part=k=>el('[data-part="'+k+'"] .pt-body');
  let index,current;
  function draw(key) {
    if (!key) {
      index=evidenceIndex(p);
      part('BIO').innerHTML=biography(p,regular,index);
      part('SIG').innerHTML=signatures(p,regular,index);
      part('CHAR').innerHTML=['Tension','Behavior','Rituals','Friction','Beyond basketball'].map(index.slots).join('');
      part('VOX').innerHTML=['Voice','In their words','Witnesses','Myth audit'].map(index.slots).join('');
      if (!part('ARCH').firstChild) part('ARCH').innerHTML=archive(p,index);
      else {
        const old=part('ARCH').querySelector('details:last-child');
        part('ARCH').innerHTML=archive(p,index);
        if (old) part('ARCH').querySelector('details:last-child').replaceWith(old);
      }
    }
    if (!key || key==='lens') {
      current=pulse(t,s.lens);
      el('[data-lens]').innerHTML=buttons('Time lens','lens',lenses,s.lens);
      el('[data-confidence]').textContent=join([current.confidence,'n='+current.n,current.comparison]);
      el('.pt-kpi').innerHTML=ticker(p,regular,current);
      part('TONE').innerHTML=cockpit(current);
      part('TREND').innerHTML=trends(current);
      part('NET').innerHTML=network(t.stats,current,index);
    }
    if (!key || ['metric','span','lens'].includes(key)) {
      const chart=timeline(p,current,s);
      part('GP').innerHTML=chart.html;
      chart.wire(part('GP'));
    }
    if (!key || ['scope','view','tab','highs'].includes(key)) part('PERF').innerHTML=ledger(t.stats,s);
    if (!key || ['lens','sort','axis','period','tier','trigger'].includes(key)) part('WIRE').innerHTML=wire(current,s,index);
  }
  function change(target) {
    const key=target.dataset.choice;
    if (!key) return;
    s[key]=target.value;
    if (key==='lens') s.span=s.lens==='Career'?'Career':'Full lifecycle';
    draw(key);
    const options=[...root.querySelectorAll('[data-choice="'+key+'"]')];
    options.find(o=>o.value===s[key])?.focus({preventScroll:true});
  }
  root.onchange=e=>change(e.target);
  root.onclick=e=>{
    const button=e.target.closest('button');
    if (!button) return;
    if (button.dataset.choice) return change(button);
    if (button.dataset.slot) return documentSlot(p,button.dataset.slot,()=>draw());
    const key=button.dataset.jump;
    if (!key) return;
    if (/^W\d+$/.test(key)) {
      Object.assign(s,{period:'All',tier:'All',trigger:'All',axis:'All'});
      draw('tier');
    }
    const target=key==='DES'?root:[...root.querySelectorAll('[data-target],[data-part]')].find(n=>n.dataset.target===key || n.dataset.part===key)
      || part(key.startsWith('peer-')?'NET':'TREND');
    target.style.scrollMarginTop=(el('.pt-sticky').offsetHeight+6)+'px';
    target.tabIndex=-1;
    target.focus({preventScroll:true});
    target.scrollIntoView({block:'start'});
  };
  draw();
}
