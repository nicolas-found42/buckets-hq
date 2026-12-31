import { esc } from './app.js';
import { highKeys, finite, best, ledgerRows, groups, ratio } from './player-stats.js';
import { tone } from './player-pulse.js';

export const num = (x, d=1) => finite(x) ? x.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}) : '—';
export const signed = x => (x>0 ? '+' : '')+num(x);
export const season = yr => yr ? (yr-1)+'–'+String(yr).slice(-2) : '—';
export const select = (label, key, options, value) => `<label>${esc(label)} <select data-choice="${key}">${options.map(o => `<option${o===value?' selected':''}>${esc(o)}</option>`).join('')}</select></label>`;
export const buttons = (label,key,options,value) => `<div class="pt-options" role="group" aria-label="${esc(label)}">${options.map(o => `<button type="button" data-choice="${key}" value="${esc(o)}" aria-pressed="${value===o}">${esc(o)}</button>`).join('')}</div>`;
const tabs = {
  'Per game':'Lg:league Pos:pos G:g MP:mp_pg FG:fg_pg FGA:fga_pg FG%:fgPct FT:ft_pg FTA:fta_pg FT%:ftPct TRB:trb_pg AST:ast_pg PF:pf_pg PTS:pts_pg',
  'Totals':'G:g MP:mp FG:fg FGA:fga FT:ft FTA:fta TRB:trb AST:ast PF:pf PTS:pts W%:win',
  'Per 75':'LgPace*:lg_pace PTS/36:pts36 TRB/36:trb36 AST/36:ast36 PTS/75*:pts75 TRB/75*:trb75 AST/75*:ast75 FGA/75*:fga75 FTA/75*:fta75 %PTS:ptsShare %TRB:trbShare %AST:astShare',
  'Era & advanced':'TS%:tsPct LgTS%:lgTs rTS%:rts TS+:tsPlus FG+:fgPlus FT+:ftPlus FTr:ftr PER:per WS:ws OWS:ows DWS:dws WS/48:rate MVP:mvp',
  'Ranks':'PPG:pts_rank RPG:trb_rank APG:ast_rank TS%:ts_rank PER:per_rank WS:ws_rank WS/48:rate_rank Honors:honors',
};
export const metrics = {'WS/48':'rate',PER:'per','rTS%':'rts','PTS/75*':'pts75',PPG:'pts_pg'};
function cell(row,k) {
  if (k==='league') return row.end<=1949 ? 'BAA' : row.yr<=1949 ? 'BAA/NBA' : 'NBA';
  if (k==='pos') return esc(row.pos || '—');
  if (k==='honors') return esc(row.honors.join(' · ') || '—');
  if (k.endsWith('_rank')) return row[k]===1 ? '<strong>1</strong>' : num(row[k],0);
  if (k==='rts') return signed(row[k]);
  return num(row[k], ['rate','mvp','ftr'].includes(k) ? 3 : ['g','mp','fg','fga','ft','fta','trb','ast','pf','pts'].includes(k) ? 0 : 1);
}
export function ledger(stats, state) {
  const { scope, view, tab, highs } = state;
  const columns = tabs[tab].split(' ').map(s => s.split(':'));
  const { rows,career } = ledgerRows(stats.lines,scope,view);
  const log = stats.records[highs];
  const total = ledgerRows(stats.lines,highs,'Seasons').career.g;
  const coverage = total!==log.games ? ' · Season totals list '+total+' games. Highs and thresholds reflect available logs only.' : '';
  const row = (r,label) => `<tr><th>${label || (r.end===r.yr?season(r.yr):r.yr-1+'–'+r.end)}</th><td>${label?'':esc(r.age ?? '—')}</td><td>${label?'':esc(r.tm)}</td>${columns.map(([,k]) => `<td>${cell(r,k)}</td>`).join('')}</tr>`;
  const pace = {...career,g:82};
  for (const k of ['mp','fg','fga','ft','fta','trb','ast','pf','pts','ws','ows','dws']) pace[k]=ratio(career[k],career.g,82);
  const ranks = stats.lines.find(s => s.points_rank) || {};
  return `<div class="pt-controls">${buttons('Statistics','tab',Object.keys(tabs),tab)}
    ${select('Scope','scope',['Regular','Playoffs','Combined'],scope)}
    ${select('View','view',['Seasons','Franchises','3Y','5Y','7Y'],view)}</div>
    <div class="pt-scroll" role="region" aria-label="Performance table" tabindex="0"><table>
    <thead><tr><th>Season</th><th>Age</th><th>Tm</th>${columns.map(([name])=>'<th>'+name+'</th>').join('')}</tr></thead>
    <tbody>${rows.map(r=>row(r)).join('')}</tbody>
    <tfoot>${career.g ? row(career,'Career')+(tab==='Totals'?row(pace,'82 games'):'') : ''}</tfoot></table></div>
    <p class="pt-muted">${!career.g ? (scope==='Playoffs' && stats.lines.length ? '0 GP · 0 recorded series' : 'No season records loaded.') : !rows.length ? 'No complete consecutive window.' : ''}
    ${view.endsWith('Y')?'Rolling windows ordered by Win Shares where available. ':''}
    ${tab==='Ranks'?'Regular season ranks among all recorded players, without qualifying minimums. ':''}
    * Pace and league baselines are documented in ARCH. — indicates missing inputs or an undefined rate.</p>
    <div class="pt-controls"><b>Game highs</b> ${buttons('Game highs','highs',['Regular','Playoffs'],highs)}
    ${highKeys.map(k => {
      const g = log.highs[k];
      return `<span tabindex="0" title="${esc(g ? g.date+' vs '+g.opponent : 'No game log')}">${k.toUpperCase()} <b>${num(g?.[k],k==='mp'?1:0)}</b></span>`;
    }).join('')}</div>
    <p>${log.games ? log.thresholds.map((n,i) => (30+i*10)+'+ PTS <b>'+n+'</b>').join(' · ')+' in '+log.games+' logged games' : 'No game logs'}
    ${coverage} · All-time archive ranks · PTS ${num(ranks.points_rank,0)} · PPG ${num(ranks.ppg_rank,0)} · WS ${num(ranks.wins_rank,0)}</p>`;
}

export function timeline(profile, pulse, state) {
  const { stats, start, end, today, state:life } = profile.terminal;
  const metric = metrics[state.metric];
  const annual = ledgerRows(stats.lines,'Regular','Seasons').rows;
  const peak = best(ledgerRows(stats.lines,'Regular','5Y').rows,'ws');
  const final = state.span==='Career' ? end : Math.max(end,+today.slice(0,4));
  const first = Math.min(start,final);
  const events = [
    ...profile.history.milestones.map(m=>[m.year,'★ '+m.text]),
    ...(stats.moves || []).map(m=>[+m.date?.slice(0,4),'⇄ '+m.description]),
    ...profile.league.injuries.map(m=>[+m.date.slice(0,4),'✚ '+m.note]),
    ...stats.votes.filter(v=>v.winner).map(v=>[v.yr,'★ MVP']),
    ...pulse.items.filter(m=>m.impact>=65).map(m=>[+m.date.slice(0,4),'⚡ '+m.title]),
  ];
  const byYear = new Map(groups(pulse.items,m=>m.date.slice(0,4)).map(items=>[+items[0].date.slice(0,4),items]));
  const years = Array.from({length:Math.max(1,Math.min(150,final-first+1))},(_,i)=>{
    const year=first+i, row=annual.find(r=>r.yr===year), items=byYear.get(year)||[];
    const cluster=groups(items,m=>m.trigger).sort((a,b)=>b.length-a.length)[0]?.[0].trigger;
    return { year, row, value:row?.[metric], n:pulse.monitoredByYear[year] || 0, ...tone(items), cluster,
      pins:events.filter(([y])=>y===year).map(([,s])=>s) };
  });
  const values = years.map(y=>y.value).filter(finite);
  const min=Math.min(0,...values), max=Math.max(.01,...values), maxN=Math.max(1,...years.map(y=>y.n));
  const step=890/Math.max(1,years.length-1), x=i=>60+i*step, y=v=>199-150*(v-min)/(max-min);
  const toneY=v=>124-v*.75;
  const marker = life==='ACTIVE' ? 'Present' : 'Last NBA season';
  const digits=metric==='rate'?3:1;
  const html = `<div class="pt-controls">${buttons('Performance overlay','metric',Object.keys(metrics),state.metric)}
    ${buttons('Chart span','span',['Career','Full lifecycle'],state.span)}</div>
    <div class="pt-controls"><b class="pt-amber">${state.metric} · season end</b><b class="pt-cyan">▥ Shared feed · peak ${pulse.share == null ? '—' : Math.max(...years.map(y=>y.n))}</b><span>± All research · dotted below 20 scored</span>
    ${peak?'<span>Shaded · best five years by WS</span>':''}</div>
    <svg class="pt-plot" viewBox="0 0 1000 235" role="img" aria-label="Career output, relative coverage and net tone">
    ${peak?`<rect x="${x(peak.yr-first)-step*.4}" y="49" width="${step*4.8}" height="150" fill="#fff0c9"/>`:''}
    ${[0,.5,1].map(f=>`<path d="M60 ${49+150*f}H950" stroke="#bdcde3"/><text x="2" y="${54+150*f}">${num(max-f*(max-min),digits)}</text><text x="957" y="${54+150*f}">${100-200*f}</text>`).join('')}
    ${years.map((v,i)=>{
      const prev=years[i-1], height=150*v.n/maxN, color=v.net>=0?'#208241':'#ae2245';
      return `<rect x="${x(i)-Math.min(16,step*.34)}" width="${Math.min(32,step*.68)}" y="${199-height}" height="${height}" fill="#87baf1"/>
      ${finite(v.value)?`<circle cx="${x(i)}" cy="${y(v.value)}" r="3" fill="var(--plot)"/>${finite(prev?.value)?`<path d="M${x(i-1)} ${y(prev.value)}L${x(i)} ${y(v.value)}" stroke="var(--plot)" stroke-width="2.5"/>`:''}`:''}
      ${finite(v.net)?`<circle cx="${x(i)}" cy="${toneY(v.net)}" r="4" fill="${color}"/>${finite(prev?.net)?`<path d="M${x(i-1)} ${toneY(prev.net)}L${x(i)} ${toneY(v.net)}" stroke="${color}" stroke-width="2" stroke-dasharray="${Math.min(v.classified,prev.classified)<20?'4 4':'none'}"/>`:''}`:''}
      ${v.pins.length?`<text x="${x(i)}" y="40" text-anchor="middle">${esc(Array.from(v.pins[0])[0])}</text>`:''}
      ${i%Math.ceil(years.length/11)===0?`<text x="${x(i)}" y="222" text-anchor="middle">${v.year}</text>`:''}`;
    }).join('')}
    <path d="M${x(end-first)} 19V199" stroke="#496686" stroke-dasharray="4 4"/>
    <text x="${x(end-first)}" y="14" text-anchor="${end-first>years.length/2?'end':'start'}">${marker}</text>
    <path data-cursor stroke="#164b95" opacity=".7"/></svg>
    <input aria-label="Inspect year" type="range" min="0" max="${years.length-1}" value="${years.length-1}">
    <output aria-live="polite"></output>`;
  return { html, wire(el) {
    const slider=el.querySelector('input'), svg=el.querySelector('svg');
    function inspect(i) {
      const v=years[i];
      slider.value=i;
      svg.querySelector('[data-cursor]').setAttribute('d',`M${x(i)} 42V201`);
      el.querySelector('output').textContent=[v.year,v.row?.age && 'Age '+v.row.age,v.row?.tm,state.metric+' '+num(v.value,digits),'Shared feed '+(pulse.share == null ? '—' : v.n),'Tone '+signed(v.net),v.cluster,...v.pins].filter(Boolean).join(' · ');
    }
    slider.oninput=()=>inspect(+slider.value);
    svg.onpointermove=e=>{
      const pt=new DOMPoint(e.clientX,e.clientY).matrixTransform(svg.getScreenCTM().inverse());
      inspect(Math.max(0,Math.min(years.length-1,Math.round((pt.x-60)/step))));
    };
    inspect(years.length-1);
  }};
}
