// Stats vault: local 1946-2026 NBA Warehouse + Basketball-Reference verifier + Jev Story Alchemist.
import { $, $$, esc, href, fmt, api, act, toast, reload, formData, trackBusy } from './app.js';

import { wirePlayerPicker } from './player-picker.js';
import { mountTerminal } from './player-terminal.js';

const ideaBtn = (title, body, pillar = 'talk', label = 'Save as idea', comparison, extra = null) =>
  `<button type="button" class="plain" data-idea="${esc(JSON.stringify({ title, body, pillar, comparison, sourceKind: 'vault', ...(extra || {}) }))}" aria-label="${esc(`${label}: ${title}`)}">${esc(label)}</button>`;

const wireIdeas = (el, onSaved) => $$('[data-idea]', el).forEach(b => {
  b.onclick = async () => {
    if (await act(b, () => api('ideas', JSON.parse(b.dataset.idea)))) {
      b.replaceWith('Saved');
      toast('Saved to Ideas');
      onSaved?.();
      reload();
    }
  };
});

// Session-level client cache for the 22-category Records & Upsets bundle (invalidates on DB fingerprint change).
let bundleCache = null;

function showVaultLoading(target, reason, estimate) {
  const started = Date.now();
  target.innerHTML = `<div class="vault-loading" role="status" aria-live="polite">
    <span><b>Querying local NBA Warehouse…</b> ${esc(reason)}${estimate ? ` <span class="quiet">(${esc(estimate)})</span>` : ''}</span>
    <span class="vault-elapsed">0.0s</span>
  </div>`;
  const elapsedEl = $('.vault-elapsed', target);
  const timer = setInterval(() => {
    if (!elapsedEl?.isConnected) { clearInterval(timer); return; }
    elapsedEl.textContent = `${((Date.now() - started) / 1000).toFixed(1)}s`;
  }, 200);
  return () => clearInterval(timer);
}

function previewHtml({saved,summary,seasons,partial}) {
  const n=value=>Number.isFinite(value)?value.toFixed(1):'—';
  return `<div class="pt pt-reading"><section>
    <h3>${saved?'Last saved records':'Career records'} <small>Regular season</small></h3>
    <div class="pt-body"><p>${esc(summary)}</p>
    ${seasons.length?`<div tabindex="0" class="pt-preview-table" role="region" aria-label="Season records">
      <table><caption>Season averages per game${partial?' · Partial season records':''}</caption>
      <thead><tr><th>Season</th><th>Team</th><th>Games</th><th>Points</th><th>Rebounds</th><th>Assists</th></tr></thead>
      <tbody>${seasons.map(r=>`<tr><th scope="row">${esc(r.season)}</th><td>${esc(r.team)}</td><td>${esc(r.games)}</td><td>${n(r.points)}</td><td>${n(r.rebounds)}</td><td>${n(r.assists)}</td></tr>`).join('')}</tbody></table>
    </div>`:''}</div></section></div>`;
}

/** Plain-English Windows XP progress screen with live segmented progress bar and step log. */
function showProfileProgress(target, playerName, { refresh = false, rebuild = false } = {}) {
  const started = Date.now();
  const headingText = rebuild
    ? `Rebuilding profile for ${playerName}`
    : refresh
      ? `Updating profile for ${playerName}`
      : `Preparing profile for ${playerName}`;
  const steps = [];
  target.innerHTML = `<div class="pt-progress-card">
    <div class="pt-progress-head">
      <b>${esc(headingText)}</b>
      <span class="pt-progress-meta"><span class="pt-progress-pct">Stage progress</span> · <span class="pt-progress-elapsed">0.0s</span></span>
    </div>
    <div class="pt-xp-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="5" aria-label="${esc(headingText)}">
      <div class="pt-xp-bar-fill" style="width:5%"></div>
    </div>
    <div class="pt-progress-now" role="status">Checking if a saved profile is already on your computer…</div>
    <div class="pt-progress-detail quiet" aria-live="polite">Saved profiles open right away. New profiles gather career stats, biographies, news, interviews, and storylines automatically.</div>
    <ol class="pt-progress-steps"></ol>
  </div><div data-preview></div>`;

  const previewEl = $('[data-preview]', target);
  const elapsedEl = $('.pt-progress-elapsed', target);
  const barEl = $('.pt-xp-bar', target);
  const fillEl = $('.pt-xp-bar-fill', target);
  const nowEl = $('.pt-progress-now', target);
  const detailEl = $('.pt-progress-detail', target);
  const listEl = $('.pt-progress-steps', target);

  const timer = setInterval(() => {
    if (!elapsedEl?.isConnected) { clearInterval(timer); return; }
    elapsedEl.textContent = `${((Date.now() - started) / 1000).toFixed(1)}s`;
  }, 200);

  const update = ({ pct = 10, label = '', detail = '', stage = '', preview } = {}) => {
    if (!fillEl?.isConnected) return;
    const clamped = Math.max(3, Math.min(100, Math.round(pct)));
    if (preview) {
      const old=previewEl.querySelector('.pt-preview-table');
      const focused=old && old===document.activeElement, scroll=old?.scrollTop;
      previewEl.innerHTML=previewHtml(preview);
      const table=previewEl.querySelector('.pt-preview-table');
      if (table && old) {
        table.scrollTop=scroll;
        if (focused) table.focus({preventScroll:true});
      }
    }
    barEl.setAttribute('aria-valuetext',label || 'Preparing records');
    barEl.setAttribute('aria-valuenow', String(clamped));
    fillEl.style.width = `${clamped}%`;
    if (label) {
      nowEl.textContent = label;
      const existing = steps.find(s => s.stage === stage && stage);
      if (existing) {
        existing.label = label;
        existing.detail = detail;
      } else {
        for (const s of steps) s.done = true;
        steps.push({ stage, label, detail, done: clamped >= 100 });
      }
      listEl.innerHTML = steps.slice(-4).map(s => `<li class="${s.done ? 'is-done' : 'is-active'}"><span>${s.done ? '✓' : '▸'}</span> <b>${esc(s.label)}</b></li>`).join('');
    }
    if (detail) detailEl.textContent = detail;
  };

  return { update, stop: () => clearInterval(timer) };
}

async function fetchProfileStream(query, { onProgress, signal }) {
  return trackBusy(async () => {
    const res = await fetch(`/api/player/profile/stream?${query}`, { signal });
    if (!res.ok || !res.body) {
      const err = await res.json().catch(() => ({ error: 'Could not load player profile.' }));
      throw new Error(err.error || 'Could not load player profile.');
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    let finalProfile = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let ev;
        try { ev = JSON.parse(line); } catch { continue; }
        if (ev.type === 'progress') onProgress?.(ev);
        else if (ev.type === 'done') finalProfile = ev.profile;
        else if (ev.type === 'error') throw new Error(ev.error || 'Could not load player profile.');
      }
    }
    if (buf.trim()) {
      try {
        const ev = JSON.parse(buf.trim());
        if (ev.type === 'done') finalProfile = ev.profile;
        else if (ev.type === 'error') throw new Error(ev.error || 'Could not load player profile.');
      } catch { /* ignore trailing partial */ }
    }
    return finalProfile;
  });
}

function renderCompare(cmp) {
  if (!cmp?.found) return '<p class="quiet">Could not find both players in the NBA Warehouse. Try names or nicknames like "Pistol Pete" and "T-Mac".</p>';
  const { a, b } = cmp;
  const pa = a.profile || {}, pb = b.profile || {};
  const regA = pa.splits?.Regular || a.career?.Regular, regB = pb.splits?.Regular || b.career?.Regular;
  const poA = pa.splits?.Playoffs || a.career?.Playoffs, poB = pb.splits?.Playoffs || b.career?.Playoffs;
  const awA = pa.awards || {}, awB = pb.awards || {};
  const shA = pa.shotProfile, shB = pb.shotProfile;
  const h2hList = Array.isArray(cmp.headToHead) ? cmp.headToHead : (cmp.headToHead ? [cmp.headToHead] : []);
  const regH2h = h2hList.find(x => x.seasonType === 'Regular') || h2hList[0];
  const ta = a.regularHighs?.[0], tb = b.regularHighs?.[0];
  const poHighA = a.playoffHighs?.[0], poHighB = b.playoffHighs?.[0];

  const pct = v => v != null ? `${v}%` : '–';
  const accoladesStr = (d, aw) => [
    aw.mvps ? `${aw.mvps}× MVP` : (d.mvps ? `${d.mvps}× MVP` : ''),
    d.allStars ? `${d.allStars}× All-Star` : '',
    aw.allNba ? `${aw.allNba}× All-NBA${aw.allNbaFirst ? ` (${aw.allNbaFirst} 1st)` : ''}` : '',
    aw.allDef ? `${aw.allDef}× All-Def` : '',
    aw.dpoy ? `${aw.dpoy}× DPOY` : '',
    aw.smoy ? `${aw.smoy}× 6MOY` : '',
    aw.mip ? 'MIP' : '',
    aw.clutchPoy ? `${aw.clutchPoy}× Clutch POY` : '',
    aw.roy ? 'ROY' : '',
  ].filter(Boolean).join(' · ') || '–';
  const poDelta = (reg, po) => reg?.ppg != null && po?.ppg != null
    ? `${po.ppg - reg.ppg >= 0 ? '+' : ''}${(po.ppg - reg.ppg).toFixed(1)} PPG` : '';
  const peakStr = pk => pk ? `${pk.season}: ${pk.ppg} / ${pk.rpg} / ${pk.apg} (${pk.games} G${pk.tsPct != null ? `, ${pk.tsPct}% TS` : ''})` : '–';

  const debateTitle = `${a.player.name} vs. ${b.player.name} — Full career comparison`;
  const debateBody = [
    regA ? `${a.player.name} (${a.player.fromYear || '?'}–${a.player.toYear || '?'}): ${regA.ppg}/${regA.rpg}/${regA.apg} (${regA.games} G${regA.tsPct != null ? `, ${regA.tsPct}% TS` : ''}${regA.winPct != null ? `, ${regA.winPct}% W` : ''}). ${accoladesStr(a, awA)}.${pa.peakSeason ? ` Peak: ${peakStr(pa.peakSeason)}.` : ''}` : '',
    regB ? `${b.player.name} (${b.player.fromYear || '?'}–${b.player.toYear || '?'}): ${regB.ppg}/${regB.rpg}/${regB.apg} (${regB.games} G${regB.tsPct != null ? `, ${regB.tsPct}% TS` : ''}${regB.winPct != null ? `, ${regB.winPct}% W` : ''}). ${accoladesStr(b, awB)}.${pb.peakSeason ? ` Peak: ${peakStr(pb.peakSeason)}.` : ''}` : '',
    poA && poB ? `Playoffs: ${a.player.name} ${poA.ppg}/${poA.rpg}/${poA.apg} (${poA.games} G, ${poDelta(regA, poA)}) vs ${b.player.name} ${poB.ppg}/${poB.rpg}/${poB.apg} (${poB.games} G, ${poDelta(regB, poB)}).` : '',
    regH2h?.games ? `Head-to-head (${regH2h.games} ${regH2h.seasonType.toLowerCase()}): ${a.player.name} ${regH2h.aAvg?.ppg} PPG (${regH2h.winsA} W) vs ${b.player.name} ${regH2h.bAvg?.ppg} PPG (${regH2h.winsB} W).` : '',
    a.player.brefUrl || ta?.brefUrl || '',
    b.player.brefUrl || tb?.brefUrl || '',
  ].filter(Boolean).join('\n\n');

  const poAngleBtn = poA && poB
    ? ideaBtn(
      `Playoff risers: ${a.player.name} vs ${b.player.name}`,
      `${a.player.name}: ${regA?.ppg} reg → ${poA.ppg} PO PPG (${poDelta(regA, poA)} in ${poA.games} G${poA.tsPct != null ? `, ${poA.tsPct}% TS` : ''}).\n${b.player.name}: ${regB?.ppg} reg → ${poB.ppg} PO PPG (${poDelta(regB, poB)} in ${poB.games} G${poB.tsPct != null ? `, ${poB.tsPct}% TS` : ''}).`,
      'talk',
      'Save playoff angle',
    ) : '';
  const h2hAngleBtn = h2hList.length
    ? ideaBtn(
      `${a.player.name} vs ${b.player.name} head-to-head rivalry`,
      h2hList.map(h => `${h.seasonType} (${h.games} G): ${a.player.name} ${h.winsA}-${h.winsB} (${h.aAvg?.ppg}/${h.aAvg?.rpg}/${h.aAvg?.apg}) vs ${b.player.name} (${h.bAvg?.ppg}/${h.bAvg?.rpg}/${h.bAvg?.apg}).`).join('\n'),
      'talk',
      'Save H2H angle',
    ) : '';

  const cmpSpan = (text, num, other, lowerBetter = false) => {
    const win = num != null && other != null && (lowerBetter ? num < other : num > other);
    return win ? `<span class="cmp-win">${esc(text)}</span>` : esc(text);
  };
  const cmpRow = (label, va, vb, numA = null, numB = null) => {
    const leadA = numA != null && numB != null && numA > numB;
    const leadB = numA != null && numB != null && numB > numA;
    return `<tr><th>${esc(label)}</th><td class="${leadA ? 'cmp-win' : ''}">${esc(va)}</td><td class="${leadB ? 'cmp-win' : ''}">${esc(vb)}</td></tr>`;
  };
  const cmpRowHtml = (label, htmlA, htmlB) => `<tr><th>${esc(label)}</th><td>${htmlA}</td><td>${htmlB}</td></tr>`;
  const slashHtml = (s, o) => s
    ? `${cmpSpan(String(s.ppg), s.ppg, o?.ppg)} / ${cmpSpan(String(s.rpg), s.rpg, o?.rpg)} / ${cmpSpan(String(s.apg), s.apg, o?.apg)}`
    : '–';
  const splitsHtml = (s, o) => s && (s.fgPct != null || s.fg3Pct != null || s.ftPct != null)
    ? `${cmpSpan(pct(s.fgPct), s.fgPct, o?.fgPct)} / ${cmpSpan(pct(s.fg3Pct), s.fg3Pct, o?.fg3Pct)} / ${cmpSpan(pct(s.ftPct), s.ftPct, o?.ftPct)}`
    : '–';
  const peakHtml = (pk, o) => pk
    ? `${esc(pk.season)}: ${slashHtml(pk, o)} (${esc(`${pk.games} G`)}${pk.tsPct != null ? `, ${cmpSpan(`${pk.tsPct}% TS`, pk.tsPct, o?.tsPct)}` : ''})`
    : '–';
  const poDeltaNum = (reg, po) => reg?.ppg != null && po?.ppg != null ? +(po.ppg - reg.ppg).toFixed(1) : null;
  const impactHtml = (im, o) => im
    ? `${esc(im.season)}: ${cmpSpan(`${im.netRating >= 0 ? '+' : ''}${im.netRating} Net`, im.netRating, o?.netRating)} (${cmpSpan(`${im.offRating} Off`, im.offRating, o?.offRating)} / ${cmpSpan(`${im.defRating} Def`, im.defRating, o?.defRating, true)}, ${esc(`${im.usgPct}% USG`)})`
    : '–';
  const shotHtml = (sh, o) => sh
    ? `${esc(`${sh.rate3p}% 3P rate · ${sh.rateRim}% rim · ${sh.avgDist} ft avg`)}${sh.clutchFga >= 20 ? ` · Clutch ${cmpSpan(`${sh.clutchFgPct}%`, sh.clutchFgPct, o?.clutchFga >= 20 ? o.clutchFgPct : null)} (${esc(`${sh.clutchFga} FGA`)})` : ''}`
    : 'Pre-tracking era';
  const moneyHtml = (s, o) => s?.totalUsd
    ? `${cmpSpan(`$${(s.totalUsd / 1e6).toFixed(1)}M total`, s.totalUsd, o?.totalUsd)} (peak ${cmpSpan(`$${(s.peakUsd / 1e6).toFixed(1)}M`, s.peakUsd, o?.peakUsd)})`
    : '–';

  const rowsHtml = [
    cmpRow('Career span', `${a.player.fromYear || '?'}–${a.player.toYear || '?'}`, `${b.player.fromYear || '?'}–${b.player.toYear || '?'}`),
    cmpRowHtml('Regular season G (W-L)',
      regA ? `${cmpSpan(`${regA.games} G`, regA.games, regB?.games)}${regA.wins != null ? ` (${esc(`${regA.wins}-${regA.losses}`)}, ${cmpSpan(`${regA.winPct}%`, regA.winPct, regB?.winPct)})` : ''}` : '–',
      regB ? `${cmpSpan(`${regB.games} G`, regB.games, regA?.games)}${regB.wins != null ? ` (${esc(`${regB.wins}-${regB.losses}`)}, ${cmpSpan(`${regB.winPct}%`, regB.winPct, regA?.winPct)})` : ''}` : '–'),
    cmpRowHtml('Regular PPG / RPG / APG', slashHtml(regA, regB), slashHtml(regB, regA)),
    cmpRowHtml('Defense & load (STL / BLK / TOV / MIN)',
      regA?.spg != null ? `${cmpSpan(String(regA.spg), regA.spg, regB?.spg)} / ${cmpSpan(String(regA.bpg), regA.bpg, regB?.bpg)} / ${cmpSpan(String(regA.tov), regA.tov, regB?.tov, true)} / ${esc(`${regA.mpg}m`)}` : '–',
      regB?.spg != null ? `${cmpSpan(String(regB.spg), regB.spg, regA?.spg)} / ${cmpSpan(String(regB.bpg), regB.bpg, regA?.bpg)} / ${cmpSpan(String(regB.tov), regB.tov, regA?.tov, true)} / ${esc(`${regB.mpg}m`)}` : '–'),
    cmpRowHtml('Shooting splits (FG / 3P / FT)', splitsHtml(regA, regB), splitsHtml(regB, regA)),
    cmpRow('True Shooting (TS%)', pct(regA?.tsPct), pct(regB?.tsPct), regA?.tsPct, regB?.tsPct),
    cmpRow('Career total points',
      regA?.totalPts ? fmt(regA.totalPts) : '–',
      regB?.totalPts ? fmt(regB.totalPts) : '–',
      regA?.totalPts, regB?.totalPts),
    cmpRowHtml('Explosions (40+ / 50+ / Triple-Doubles)',
      regA?.games40 != null ? `${cmpSpan(String(regA.games40), regA.games40, regB?.games40)} / ${cmpSpan(String(regA.games50), regA.games50, regB?.games50)} / ${cmpSpan(String(regA.tripleDoubles), regA.tripleDoubles, regB?.tripleDoubles)}` : '–',
      regB?.games40 != null ? `${cmpSpan(String(regB.games40), regB.games40, regA?.games40)} / ${cmpSpan(String(regB.games50), regB.games50, regA?.games50)} / ${cmpSpan(String(regB.tripleDoubles), regB.tripleDoubles, regA?.tripleDoubles)}` : '–'),
    cmpRowHtml('Peak regular season', peakHtml(pa.peakSeason, pb.peakSeason), peakHtml(pb.peakSeason, pa.peakSeason)),
    cmpRowHtml('Playoffs PPG / RPG / APG (vs Reg)',
      poA ? `${slashHtml(poA, poB)} (${cmpSpan(`${poA.games} G`, poA.games, poB?.games)}${poDelta(regA, poA) ? ` · ${cmpSpan(poDelta(regA, poA), poDeltaNum(regA, poA), poDeltaNum(regB, poB))}` : ''})` : 'No playoff games',
      poB ? `${slashHtml(poB, poA)} (${cmpSpan(`${poB.games} G`, poB.games, poA?.games)}${poDelta(regB, poB) ? ` · ${cmpSpan(poDelta(regB, poB), poDeltaNum(regB, poB), poDeltaNum(regA, poA))}` : ''})` : 'No playoff games'),
    cmpRowHtml('Playoffs TS% & W-L',
      poA ? `${cmpSpan(pct(poA.tsPct), poA.tsPct, poB?.tsPct)}${poA.wins != null ? ` · ${esc(`${poA.wins}-${poA.losses}`)} (${cmpSpan(`${poA.winPct}%`, poA.winPct, poB?.winPct)})` : ''}` : '–',
      poB ? `${cmpSpan(pct(poB.tsPct), poB.tsPct, poA?.tsPct)}${poB.wins != null ? ` · ${esc(`${poB.wins}-${poB.losses}`)} (${cmpSpan(`${poB.winPct}%`, poB.winPct, poA?.winPct)})` : ''}` : '–'),
    cmpRowHtml('Best playoff run (min 8 G)', peakHtml(pa.peakPlayoffs, pb.peakPlayoffs), peakHtml(pb.peakPlayoffs, pa.peakPlayoffs)),
    cmpRowHtml('Regular-season career high',
      ta ? `${cmpSpan(`${ta.pts} PTS`, ta.pts, tb?.pts)} (${esc(`${ta.date} vs ${ta.opponent}`)})` : '–',
      tb ? `${cmpSpan(`${tb.pts} PTS`, tb.pts, ta?.pts)} (${esc(`${tb.date} vs ${tb.opponent}`)})` : '–'),
    cmpRowHtml('Playoff career high',
      poHighA ? `${cmpSpan(`${poHighA.pts} PTS`, poHighA.pts, poHighB?.pts)} (${esc(poHighA.date)})` : '–',
      poHighB ? `${cmpSpan(`${poHighB.pts} PTS`, poHighB.pts, poHighA?.pts)} (${esc(poHighB.date)})` : '–'),
    cmpRowHtml('Best estimated impact (1996+)', impactHtml(pa.bestImpact, pb.bestImpact), impactHtml(pb.bestImpact, pa.bestImpact)),
    cmpRowHtml('Shot profile & clutch (1996+)', shotHtml(shA, shB), shotHtml(shB, shA)),
    cmpRow('Accolades & awards', accoladesStr(a, awA), accoladesStr(b, awB)),
    cmpRow('Draft pick', a.draft ? `#${a.draft.pick ?? a.draft.overall} (${a.draft.year}${a.draft.team ? `, ${a.draft.team}` : ''})` : 'Undrafted / N/A', b.draft ? `#${b.draft.pick ?? b.draft.overall} (${b.draft.year}${b.draft.team ? `, ${b.draft.team}` : ''})` : 'Undrafted / N/A'),
    cmpRowHtml('Listed career earnings', moneyHtml(a.salaries, b.salaries), moneyHtml(b.salaries, a.salaries)),
  ].join('');

  const h2hCards = h2hList.length
    ? `<div class="cmp-h2h-grid">${h2hList.map(h => `<div class="cmp-box">
        <h3>${esc(h.seasonType)} head-to-head (${h.games} ${h.games === 1 ? 'meeting' : 'meetings'})</h3>
        <p style="margin:0 0 4px"><b>${esc(a.player.name)}:</b> ${h.winsA}-${h.winsB} · ${h.aAvg?.ppg} / ${h.aAvg?.rpg} / ${h.aAvg?.apg}${h.aAvg?.fgPct != null ? ` · ${h.aAvg.fgPct}% FG` : ''}${h.aAvg?.fg3Pct != null ? ` · ${h.aAvg.fg3Pct}% 3P` : ''}</p>
        <p style="margin:0"><b>${esc(b.player.name)}:</b> ${h.winsB}-${h.winsA} · ${h.bAvg?.ppg} / ${h.bAvg?.rpg} / ${h.bAvg?.apg}${h.bAvg?.fgPct != null ? ` · ${h.bAvg.fgPct}% FG` : ''}${h.bAvg?.fg3Pct != null ? ` · ${h.bAvg.fg3Pct}% 3P` : ''}</p>
      </div>`).join('')}${(cmp.directMatchup || []).length ? `<div class="cmp-box">
        <h3>Direct defender-vs-scorer tracking</h3>
        ${cmp.directMatchup.map(m => `<p style="margin:0 0 4px"><b>${esc(m.defName)} guarding ${esc(m.offName)}:</b> ${m.fgm}-${m.fga} (${pct(m.fgPct)} FG), ${m.pts} PTS, ${m.tov} TOV in ${m.possessions} poss (${m.games} G)</p>`).join('')}
      </div>` : ''}</div>`
    : '<p class="quiet">Different eras — never played head-to-head in the NBA.</p>';

  const meetingsHtml = cmp.topMeetings?.length
    ? `<h3 style="margin-top:14px">Iconic head-to-head meetings</h3><div class="scroll" tabindex="0" role="region" aria-label="Iconic head-to-head meetings"><table>
        <thead><tr><th>Date</th><th>Type</th><th>${esc(a.player.name)}</th><th>${esc(b.player.name)}</th><th>Winner</th><th></th></tr></thead>
        <tbody>${cmp.topMeetings.map(m => `<tr>
          <td style="white-space:nowrap">${esc(m.date)}</td>
          <td class="small">${esc(m.seasonType)}</td>
          <td class="${m.aWon ? 'cmp-win' : ''}">${m.aPts}p / ${m.aReb ?? 0}r / ${m.aAst ?? 0}a <span class="quiet small">(${m.aFgm ?? '?'}-${m.aFga ?? '?'})</span></td>
          <td class="${!m.aWon ? 'cmp-win' : ''}">${m.bPts}p / ${m.bReb ?? 0}r / ${m.bAst ?? 0}a <span class="quiet small">(${m.bFgm ?? '?'}-${m.bFga ?? '?'})</span></td>
          <td class="small">${esc(m.aWon ? `${m.teamA} (${a.player.name.split(' ').at(-1)})` : `${m.teamB} (${b.player.name.split(' ').at(-1)})`)}</td>
          <td class="row">${m.brefUrl ? `<a href="${href(m.brefUrl)}" target="_blank" rel="noopener">BRef</a>` : ''}${ideaBtn(`${a.player.name} (${m.aPts}p) vs ${b.player.name} (${m.bPts}p) — ${m.date}`, `${m.date} (${m.seasonType}): ${a.player.name} dropped ${m.aPts}/${m.aReb ?? 0}/${m.aAst ?? 0} vs ${b.player.name}'s ${m.bPts}/${m.bReb ?? 0}/${m.bAst ?? 0}.\n${m.brefUrl || ''}`, 'history')}</td>
        </tr>`).join('')}</tbody>
      </table></div>` : '';

  return `<section class="vault-card">
    <div class="head" style="margin:0 0 10px"><h2 style="margin:0">${esc(a.player.name)} vs. ${esc(b.player.name)}</h2>
      <div class="row">${ideaBtn(debateTitle, debateBody, 'talk', 'Save career debate')}${poAngleBtn}${h2hAngleBtn}</div>
    </div>
    ${h2hCards}
    <div class="scroll" tabindex="0" role="region" aria-label="Full player comparison"><table>
      <thead><tr><th>Metric</th><th>${esc(a.player.name)}</th><th>${esc(b.player.name)}</th></tr></thead>
      <tbody>${rowsHtml}</tbody>
    </table></div>
    ${meetingsHtml}
    <p class="row small" style="margin-top:12px">
      ${a.player.brefUrl ? `<a href="${href(a.player.brefUrl)}" target="_blank" rel="noopener">${esc(a.player.name)} BRef profile</a>` : ''}
      ${b.player.brefUrl ? `<a href="${href(b.player.brefUrl)}" target="_blank" rel="noopener">${esc(b.player.name)} BRef profile</a>` : ''}
      ${ta?.brefUrl ? `<a href="${href(ta.brefUrl)}" target="_blank" rel="noopener">${esc(a.player.name)} career-high box score</a>` : ''}
      ${tb?.brefUrl ? `<a href="${href(tb.brefUrl)}" target="_blank" rel="noopener">${esc(b.player.name)} career-high box score</a>` : ''}
    </p>
  </section>`;
}

function renderGame(res) {
  if (!res?.found) return '<p class="quiet">No matching game found in NBA Warehouse for that date/filter.</p>';
  if (res.multiple && res.games?.length) {
    return `<section class="vault-card"><h2 style="margin:0 0 10px">${res.games.length} games on ${esc(res.games[0].date)}</h2><ul class="list">${res.games.map(g => `<li><span><b>${esc(g.awayTeam)} ${g.awayScore} at ${esc(g.homeTeam)} ${g.homeScore}</b> <span class="quiet small">${esc(g.seasonType)}</span></span><span class="row"><button type="button" data-pick-game="${esc(g.date)}" data-pick-team="${esc(g.homeTeam)}">Open box score</button>${g.brefUrl ? `<a href="${href(g.brefUrl)}" target="_blank" rel="noopener">BRef</a>` : ''}</span></li>`).join('')}</ul></section>`;
  }
  const g = res.game;
  const score = `${g.awayTeam} ${g.awayScore} at ${g.homeTeam} ${g.homeScore}`;
  return `<section class="vault-card">
    <div class="head" style="margin:0 0 12px">
      <div><h2 style="margin:0">${esc(score)}</h2><p class="quiet small">${esc(g.date)} · ${esc(g.season)} ${esc(g.seasonType)}${g.arena ? ` · ${esc(g.arena)}` : ''}</p></div>
      <div class="row">${g.brefUrl ? `<a class="btn" href="${href(g.brefUrl)}" target="_blank" rel="noopener">Open on BRef</a><button type="button" id="bref-verify" data-bref="${esc(g.brefUrl)}">Verify BRef box score</button>` : ''}${ideaBtn(`${score} (${g.date})`, `${score} on ${g.date}.\n${g.brefUrl || ''}`, 'history')}</div>
    </div>
    <div class="scroll" tabindex="0" role="region" aria-label="Game box score"><table>
      <thead><tr><th>Player</th><th>Team</th><th class="r">MIN</th><th class="r">PTS</th><th class="r">REB</th><th class="r">AST</th><th class="r">STL</th><th class="r">BLK</th><th>FG / 3P / FT</th></tr></thead>
      <tbody>${(res.players || []).map(pl => `<tr>
        <td><b>${esc(pl.name)}</b></td><td>${esc(pl.teamAbbr)}</td><td class="r">${pl.min ?? '–'}</td>
        <td class="r"><b>${pl.pts ?? 0}</b></td><td class="r">${pl.reb ?? 0}</td><td class="r">${pl.ast ?? 0}</td>
        <td class="r">${pl.stl ?? 0}</td><td class="r">${pl.blk ?? 0}</td>
        <td class="small">${pl.fgm ?? 0}-${pl.fga ?? 0} / ${pl.fg3m ?? 0}-${pl.fg3a ?? 0} / ${pl.ftm ?? 0}-${pl.fta ?? 0}</td>
      </tr>`).join('')}</tbody>
    </table></div>
    <div id="bref-out" style="margin-top:12px"></div>
  </section>`;
}

const ALCHEMIST_DEFAULT_OPTIONS = {
  lenses: [
    { id: 'mix', label: 'Fresh mix (all 23 sources)' },
    { id: 'classics', label: 'Classics & On This Day' },
    { id: 'chaos', label: 'Chaos, upsets & collapses' },
    { id: 'weird', label: 'Wrong Number & deep cuts' },
    { id: 'playoffs', label: 'Playoff risers & legacy' },
    { id: 'money', label: 'Draft steals, money & coaches' },
    { id: 'culture', label: 'Arenas, jerseys & franchise lore' },
  ],
  categories: [
    { id: 'on_this_day', label: 'On This Day' },
    { id: 'top_scoring', label: 'Scoring explosions' },
    { id: 'upsets', label: 'Biggest betting upsets' },
    { id: 'mvp_races', label: 'Closest MVP races' },
    { id: 'salaries', label: 'Top salaries' },
    { id: 'draft_steals', label: 'Draft steals (#30+)' },
    { id: 'playoff_risers', label: 'Playoff risers' },
    { id: 'triple_double_monsters', label: 'Monster triple-doubles' },
    { id: 'five_by_five', label: '5×5 club' },
    { id: 'role_player_eruptions', label: 'Role-player 40+ nights' },
    { id: 'wrong_number_shame', label: 'Wrong Number (0-12+)' },
    { id: 'kryptonite_matchups', label: 'Kryptonite defenders' },
    { id: 'long_buzzer_beaters', label: 'Long buzzer beaters' },
    { id: 'blown_leads', label: 'Blown 25+ leads' },
    { id: 'ot_marathons', label: '3OT+ marathons' },
    { id: 'combine_freaks', label: 'Combine freaks' },
    { id: 'fired_winning_coaches', label: 'Replaced .500+ coaches' },
    { id: 'boomerang_stints', label: 'Boomerang stints' },
    { id: 'suitcase_journeymen', label: 'Suitcase journeymen' },
    { id: 'franchise_lifers', label: 'Franchise lifers' },
    { id: 'crowded_jerseys', label: 'Crowded jerseys' },
    { id: 'ghost_arenas', label: 'Ghost arenas' },
    { id: 'bargain_stars', label: 'Toll Free bargains' },
  ],
  eras: [
    { id: 'all', label: 'Any era (1946–2026)' },
    { id: '2020s', label: '2020s (2020–26)' },
    { id: '2010s', label: '2010s (2010–19)' },
    { id: '2000s', label: '2000s (2000–09)' },
    { id: '1990s', label: '1990s (1990–99)' },
    { id: '1980s', label: '1980s (1980–89)' },
    { id: '1970s', label: '1970s (1970–79)' },
    { id: 'classic', label: 'Classic (1946–69)' },
  ],
  presets: [
    { id: 'playoff-chaos-90s', label: '90s Playoff Chaos', query: { lens: 'chaos', era: '1990s', seasonType: 'Playoffs', prompt: 'wild 1990s playoff collapses, OT marathons, and stunners' } },
    { id: 'wrong-number-gems', label: 'Wrong Number Gems', query: { lens: 'weird', era: 'all', seasonType: 'all', prompt: 'absurd shooting nights, bench eruptions, and bizarre box scores' } },
    { id: 'draft-steals-money', label: 'Draft Steals & Bargains', query: { lens: 'money', era: 'all', seasonType: 'all', prompt: 'late-round steals, underpaid stars, and front-office irony' } },
    { id: 'clutch-buzzers', label: 'Deep Buzzer Beaters', query: { lens: 'long_buzzer_beaters', era: 'all', seasonType: 'all', prompt: 'improbable deep buzzer beaters and dramatic final-second shots' } },
    { id: 'arenas-jerseys', label: 'Arenas & Jersey Lore', query: { lens: 'culture', era: 'all', seasonType: 'all', prompt: 'forgotten NBA arenas, crowded jersey numbers, and franchise lifers' } },
    { id: '2000s-legacy', label: '2000s Legends & MVP Races', query: { lens: 'playoffs', era: '2000s', seasonType: 'all', prompt: 'iconic 2000s scoring duels, playoff risers, and MVP debates' } },
  ],
};

function renderPitches(data) {
  if (data?.error) return `<div class="warn"><p>${esc(data.error)}</p></div>`;
  if (data?.warning) {
    return `<div class="warn"><p>${esc(data.warning)}</p><div class="row" style="margin-top:6px"><button type="button" data-alch-action="clear">Clear filters</button></div></div>`;
  }
  if (!data?.pitches?.length) {
    if (data?.exhaustedSeen) {
      return `<div class="empty"><p><b>All matching stories for ${esc(data.query?.summary || 'this filter')} have already been shown or handled</b> (${esc(data.skippedSeen)} skipped).</p>
        <div class="row" style="margin-top:6px">
          <button type="button" class="main" data-alch-action="include-seen">Include previously seen</button>
          <button type="button" data-alch-action="reset-seen">Reset seen history</button>
          <button type="button" data-alch-action="clear">Clear filters</button>
        </div></div>`;
    }
    if (data?.query) {
      return `<div class="empty"><p>No NBA Warehouse matches for <b>${esc(data.query.summary)}</b>. Try widening the era, clearing a player/team filter, or switching to <b>Fresh mix</b>.</p>
        <div class="row" style="margin-top:6px">
          <button type="button" class="main" data-alch-action="broaden">Broaden to Fresh mix</button>
          <button type="button" data-alch-action="clear">Clear filters</button>
        </div></div>`;
    }
    return `<div class="empty"><p>Enter an angle, pick a lens, filter by player, team, or era, or click a quick preset above to mine fresh NBA Warehouse stories. Each run skips stories you have already seen.</p></div>`;
  }

  const metaParts = [
    data.query?.summary ? `Query: ${data.query.summary}` : '',
    data.jevChecked
      ? `Jev (${data.model || 'jev-1.16'}) screened ${data.screened || data.pitches.length} candidates · $${(data.cost || 0).toFixed(4)}`
      : `Warehouse preview · ${data.screened || data.pitches.length} candidates (set OPENROUTER_API_KEY for Jev scoring)`,
    data.skippedSeen ? `${data.skippedSeen} seen skipped` : '',
  ].filter(Boolean);

  return `<div class="alch-results-bar">
      <div class="alch-results-meta">
        <b>${data.pitches.length} ${data.pitches.length === 1 ? 'story pitch' : 'story pitches'}</b>
        <span class="quiet small">${esc(metaParts.join(' · '))}</span>
        ${data.note ? `<span class="badge badge-warn">${esc(data.note)}</span>` : ''}
      </div>
      <div class="row">
        <button type="button" data-alch-action="more">Mine another batch</button>
        <button type="button" class="plain" data-alch-action="dismiss-all">Dismiss shown</button>
      </div>
    </div>
    <ul class="list alch-list">${data.pitches.map(p => {
      const groundBadge = p.grounded === 'verified'
        ? '<span class="badge badge-ok">BRef/Jev verified</span>'
        : p.grounded === 'warehouse-verified'
          ? '<span class="badge badge-ok">Warehouse/Jev verified</span>'
          : `<span class="badge badge-warn">${esc(p.grounded || 'warehouse')}</span>`;
      const scoreParts = p.scores ? [
        p.scores.angleFit != null ? `Angle ${Math.round(p.scores.angleFit * 100)}%` : '',
        `Strength ${p.scores.strength}/3`,
        `Culture ${Math.round(p.scores.culture * 100)}%`,
        `Debate ${Math.round(p.scores.debate * 100)}%`,
      ].filter(Boolean).join(' · ') : '';
      const subline = [p.pillar, p.format, scoreParts].filter(Boolean).join(' · ');
      return `<li data-alch-pitch="${esc(p.id)}"><div class="alch-pitch-body">
        <div class="alch-pitch-head"><b>${esc(p.title)}</b> <span class="badge badge-info">${esc(p.category)}</span> ${groundBadge}</div>
        ${subline ? `<p class="quiet small alch-pitch-meta">${esc(subline)}</p>` : ''}
        <p class="alch-pitch-summary">${esc(String(p.body || '').split('\n')[0])}</p>
      </div><div class="row alch-pitch-actions">
        ${p.url ? `<a href="${href(p.url)}" target="_blank" rel="noopener" aria-label="Basketball-Reference source for ${esc(p.title)}">BRef</a>` : ''}
        ${ideaBtn(p.title, p.body, p.pillar || 'talk', 'Save as idea', undefined, { alchemistPitch: p.id, series: p.format || '' })}
        <button type="button" class="plain" data-alch-dismiss="${esc(p.id)}" aria-label="Dismiss: ${esc(p.title)}">Dismiss</button>
      </div></li>`;
    }).join('')}</ul>`;
}

function renderFranchiseCard(r) {
  if (!r?.resolved) return `<p class="quiet">No matching NBA/BAA/ABA franchise found for "${esc(r?.mention || '')}".</p>`;
  const statusBadge = r.ambiguous
    ? '<span class="badge badge-warn">Ambiguous — needs year or player</span>'
    : `<span class="badge badge-ok">Resolved (${esc(r.resolvedBy)})</span>`;
  const cands = r.candidates?.length
    ? `<p class="small"><b>Possible lineages:</b> ${r.candidates.map(c => esc(c.label)).join(' · ')}</p>`
    : '';
  return `<section class="vault-card">
    <div class="head" style="margin:0 0 10px">
      <div>
        <h2 style="margin:0">${esc(r.era?.name || r.currentName)} ${statusBadge}</h2>
        <p class="quiet small" style="margin:4px 0 0">Canonical franchise: <b>${esc(r.currentName)}</b> · DuckDB <code>team_id ${esc(r.teamId)}</code> · ${esc(r.league || 'NBA')}${r.active ? '' : ' (defunct)'}</p>
      </div>
    </div>
    ${cands}
    <div class="vault-metrics">
      <div><span class="quiet small">Era matched</span><b>${esc(r.era ? `${r.era.name} (${r.era.from}–${r.era.to || 'present'})` : '–')}</b></div>
      <div><span class="quiet small">Basketball-Reference</span><b>${esc(r.codes?.bref || '–')}</b><span class="small quiet">Franchise: ${esc(r.codes?.brefFranchise || '–')}</span></div>
      <div><span class="quiet small">NBA.com / DuckDB</span><b>${esc(r.codes?.nba || '–')} / ${esc(r.codes?.db || '–')}</b></div>
      <div><span class="quiet small">ESPN API</span><b>${esc(r.codes?.espnAbbr || '–')}</b><span class="small quiet">${r.codes?.espnTeamId ? `team id ${esc(r.codes.espnTeamId)}` : 'n/a'}</span></div>
    </div>
    ${r.timeline?.length ? `<p class="small"><b>Lineage timeline:</b> ${r.timeline.map(esc).join(' → ')}</p>` : ''}
    ${r.warning ? `<p class="small"><b>Lineage note:</b> ${esc(r.warning)}</p>` : r.note ? `<p class="small quiet">${esc(r.note)}</p>` : ''}
  </section>`;
}

export async function vaultView(S, [tab = 'player', prefill = '']) {
  const wh = S.warehouse || { available: false };
  const TABS = [
    ['player', 'Player profile'],
    ['compare', 'Compare (vs.)'],
    ['game', 'Exact box score'],
    ['franchises', 'Franchise lineages'],
    ['alchemist', 'Story Alchemist (Jev)'],
    ['records', 'Records & upsets'],
  ];
  const active = TABS.some(([k]) => k === tab) ? tab : 'player';
  const statLine = wh.available
    ? `${fmt(wh.nbaGames)} NBA + ${fmt(wh.abaGames)} ABA games (${wh.minGameDate} to ${wh.maxGameDate}) · ${fmt(wh.playerBoxRows)} player box rows · ${fmt(wh.people)} players`
    : 'Local NBA Warehouse not attached. Basketball-Reference direct lookup still works.';

  const html = `<div class="head"><h1>Stats vault</h1><span class="quiet small">${esc(statLine)}</span></div>
    <div class="chips vault-tabs" role="tablist" aria-label="Stats vault tools">
      ${TABS.map(([k, l]) => `<button type="button" role="tab" id="tab-${k}" data-vtab="${k}" aria-selected="${k === active}" aria-pressed="${k === active}">${l}</button>`).join('')}
    </div>
    <div id="vault-panel" role="tabpanel" aria-labelledby="tab-${active}" tabindex="0"></div>`;

  const wire = el => {
    const panel = $('#vault-panel', el);
    const wireBrefButtons = scope => $$('[data-bref]', scope).forEach(b => {
      b.onclick = () => act(b, async () => {
        const page = await api('bref/fetch', { url: b.dataset.bref });
        const box = $('#bref-out', scope) || scope;
        box.innerHTML = `<div class="refinement"><b>${esc(page.title)}</b> <span class="quiet small">(${esc(page.by)})</span><pre class="pre small" style="max-height:260px;overflow:auto;margin-top:8px">${esc(page.text.slice(0, 3500))}</pre></div>`;
      }, 'Verified on Basketball-Reference');
    });

    const loadTab = async name => {
      if (name === 'player') {
        panel.innerHTML = `<form class="row" id="vp">
          <div class="player-picker">
            <input type="search" name="name" value="${esc(prefill)}" placeholder="Player or nickname" required aria-label="Player name"
              autocomplete="off" spellcheck="false" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="player-list">
            <button type="button" class="player-arrow" tabindex="-1" aria-label="Browse players" aria-controls="player-list"></button>
            <div class="player-popup" hidden><div role="status"></div><div id="player-list" role="listbox" aria-label="Players"></div></div>
          </div>
          <button class="main">Load profile</button>
        </form><div id="vp-saved" class="pt-saved-strip"></div><div id="vp-out" style="margin-top:14px"></div>`;
        const form = $('#vp', panel), savedStrip = $('#vp-saved', panel), out = $('#vp-out', panel), load = $('.main', form), input = $('input[name=name]', form);
        let seq = 0;
        let activeAbort = null;

        const drawSavedStrip = async () => {
          try {
            const data = await api('player/profiles');
            const list = data?.profiles || [];
            if (!savedStrip.isConnected) return;
            if (!list.length) { savedStrip.innerHTML = ''; return; }
            savedStrip.innerHTML = `<span class="quiet small">Saved profiles:</span> ${list.slice(0, 10).map(item =>
              `<button type="button" class="pt-saved-chip" data-saved-name="${esc(item.playerName)}" data-saved-id="${esc(item.personId ?? '')}" title="Saved locally · updated ${esc(item.updatedAt.slice(0, 10))}">${esc(item.playerName)} <small>${esc(item.state || '')}</small></button>`
            ).join('')}`;
            $$('.pt-saved-chip', savedStrip).forEach(btn => {
              btn.onclick = () => {
                const pid = /^\d+$/.test(btn.dataset.savedId || '') ? Number(btn.dataset.savedId) : null;
                input.value = btn.dataset.savedName;
                runLookup(btn.dataset.savedName, pid);
              };
            });
          } catch { /* non-fatal */ }
        };

        const runLookup = async (playerName, id, { refresh = false, rebuild = false, lens } = {}) => {
          const mySeq = ++seq;
          activeAbort?.abort();
          activeAbort = new AbortController();
          const progress = showProfileProgress(out, playerName, { refresh, rebuild });
          load.disabled = true;
          const query = new URLSearchParams({
            ...(id == null ? { name: playerName } : { id }),
            ...(refresh ? { refresh: '1' } : {}),
            ...(rebuild ? { rebuild: '1' } : {}),
          });
          let res = null;
          let errMsg = '';
          try {
            res = await fetchProfileStream(query, {
              onProgress: ev => { if (mySeq === seq) progress.update(ev); },
              signal: activeAbort.signal,
            });
          } catch (e) {
            if (e?.name === 'AbortError') { progress.stop(); return; }
            errMsg = e?.message || 'Could not load the profile.';
          }
          progress.stop();
          if (mySeq !== seq || !out.isConnected) return;
          load.disabled = false;
          if (!res) {
            const failed=$('.pt-progress-card',out) || out;
            failed.innerHTML = `<div class="pt-retry-box" role="alert"><div><b>Could not finish loading ${esc(playerName)}</b><p>${esc(errMsg || 'Please try again.')}</p></div><button type="button" class="main" id="vp-retry-load">Try again</button></div>`;
            const retryBtn = $('#vp-retry-load', out);
            if (retryBtn) retryBtn.onclick = () => runLookup(playerName, id, { refresh, rebuild, lens });
            return;
          }
          if (!res.found) { out.textContent = 'Player not found. Try a full name or a nickname like T-Mac.'; return; }
          mountTerminal(out, res, ideaBtn, {
            lens,
            onRefresh: (n, pid, opts) => runLookup(n, pid, opts),
            onOpenPlayer: (n, pid) => {
              input.value = n;
              runLookup(n, pid);
            },
            onRedraw: scope => { wireIdeas(scope); wireBrefButtons(scope); },
          });
          wireIdeas(out); wireBrefButtons(out);
          drawSavedStrip();
        };
        drawSavedStrip();
        if (prefill) runLookup(prefill);
        wirePlayerPicker(form, api('vault/players'), runLookup);
      } else if (name === 'compare') {
        panel.innerHTML = `<form class="row" id="vc"><input name="a" placeholder="First player (e.g. LeBron James)" value="LeBron James" required aria-label="First player"><input name="b" placeholder="Second player (e.g. Stephen Curry)" value="Stephen Curry" required aria-label="Second player"><button class="main">Compare</button></form><div id="vc-out" style="margin-top:16px"></div>`;
        let seq = 0;
        const runCompare = async (a, b, btn) => {
          const mySeq = ++seq;
          const out = $('#vc-out', panel);
          const stop = showVaultLoading(out, `Comparing ${a} vs ${b} across career, playoffs, shooting, shot profile & H2H`, 'usually 1–3s');
          const res = await act(btn, () => api(`vault/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`));
          stop();
          if (mySeq !== seq || !res) return;
          out.innerHTML = renderCompare(res);
          wireIdeas(out);
        };
        $('#vc', panel).onsubmit = e => { e.preventDefault(); const f = formData(e.target); runCompare(f.a, f.b, $('button', e.target)); };
        if (wh.available) runCompare('LeBron James', 'Stephen Curry', null);
      } else if (name === 'game') {
        panel.innerHTML = `<form class="row" id="vg"><label>Date<input type="date" name="date" value="1977-02-25" required></label><label>Team (optional)<input name="team" placeholder="e.g. Jazz, ORL, NYK"></label><label>Player (optional)<input name="player" placeholder="e.g. Pete Maravich"></label><button class="main">Find box score</button></form>
          <form class="row" id="vb" style="margin-top:14px"><input type="url" name="url" placeholder="Or paste any Basketball-Reference URL (boxscores / players)" required aria-label="Basketball-Reference URL"><button>Scrape BRef page</button></form>
          <div id="vg-out" style="margin-top:16px"></div>`;
        $('#vg', panel).onsubmit = async e => {
          e.preventDefault();
          const f = formData(e.target);
          const qs = new URLSearchParams({ date: f.date, ...(f.team && { team: f.team }), ...(f.player && { player: f.player }) });
          const res = await act($('button', e.target), () => api(`vault/game?${qs}`));
          if (!res) return;
          const out = $('#vg-out', panel);
          out.innerHTML = renderGame(res);
          wireIdeas(out); wireBrefButtons(out);
          $$('[data-pick-game]', out).forEach(pb => pb.onclick = () => {
            $('#vg [name=date]', panel).value = pb.dataset.pickGame;
            $('#vg [name=team]', panel).value = pb.dataset.pickTeam;
            $('#vg', panel).requestSubmit();
          });
        };
        $('#vb', panel).onsubmit = async e => {
          e.preventDefault();
          const page = await act($('button', e.target), () => api('bref/fetch', { url: e.target.url.value }));
          if (!page) return;
          $('#vg-out', panel).innerHTML = `<div class="refinement"><b>${esc(page.title)}</b> <span class="quiet small">(${esc(page.by)}) · <a href="${href(page.url)}" target="_blank" rel="noopener">Open</a></span><pre class="pre small" style="max-height:360px;overflow:auto;margin-top:8px">${esc(page.text.slice(0, 6000))}</pre></div>`;
        };
      } else if (name === 'franchises') {
        const PRESETS = [
          ['Hornets 1995 (CHH)', 'Hornets', '1995', ''],
          ['Hornets 2006 (NOK)', 'Hornets', '2006', ''],
          ['Hornets + Chris Paul', 'Hornets', '', 'Chris Paul'],
          ['Hornets + Baron Davis', 'Hornets', '', 'Baron Davis'],
          ['Charlotte Bobcats', 'Charlotte Bobcats', '', ''],
          ['SuperSonics / Thunder', 'Seattle SuperSonics', '', ''],
          ['Baltimore Bullets 1948', 'Baltimore Bullets', '1948', ''],
          ['Baltimore Bullets 1970', 'Baltimore Bullets', '1970', ''],
          ['Syracuse Nationals', 'SYR', '', ''],
          ['New York Nets (NYN)', 'NYN', '', ''],
        ];
        panel.innerHTML = `<p class="quiet small" style="margin:0 0 10px">Canonical registry shared by DuckDB, Jev, Claude/Codex (<code>resolve_franchise</code>), and this dashboard. Reconciles NBA.com, Basketball-Reference, ESPN API, and historical splits/relocations.</p>
          <form class="row" id="vf">
            <label style="flex:2;min-width:220px">Team, code, URL, or sentence<input name="q" value="Hornets" placeholder="e.g. Hornets, NOH, CHH, SYR, Baltimore Bullets" required></label>
            <label style="width:110px">Year<input name="year" value="2008" placeholder="2008" inputmode="numeric"></label>
            <label style="flex:1;min-width:160px">Player (optional)<input name="player" placeholder="e.g. Chris Paul"></label>
            <button class="main">Resolve</button>
          </form>
          <div class="chips" style="margin-top:10px">${PRESETS.map(([label, q, y, p], i) => `<button type="button" data-fp="${i}">${esc(label)}</button>`).join('')}</div>
          <div id="vf-out" style="margin-top:12px"></div>
          <details id="vf-all" style="margin-top:16px"><summary>All relocated, split &amp; defunct franchise lineages</summary><div id="vf-table" style="margin-top:8px"><p class="quiet small">Loading registry…</p></div></details>`;
        const runResolve = async (q, year, player, btn) => {
          const qs = new URLSearchParams({ q, ...(year && { year }), ...(player && { player }) });
          const res = await act(btn, () => api(`vault/franchise?${qs}`));
          if (!res) return;
          const out = $('#vf-out', panel);
          if (res.mode === 'text' && res.resolutions?.length) {
            out.innerHTML = res.resolutions.map(renderFranchiseCard).join('');
          } else {
            out.innerHTML = renderFranchiseCard(res.resolution);
          }
        };
        $('#vf', panel).onsubmit = e => {
          e.preventDefault();
          const f = formData(e.target);
          runResolve(f.q, f.year, f.player, $('button', e.target));
        };
        $$('[data-fp]', panel).forEach(b => {
          b.onclick = () => {
            const [, q, y, p] = PRESETS[+b.dataset.fp];
            $('#vf [name=q]', panel).value = q;
            $('#vf [name=year]', panel).value = y;
            $('#vf [name=player]', panel).value = p;
            runResolve(q, y, p, b);
          };
        });
        runResolve('Hornets', '2008', '', null);
        api('vault/franchises').then(reg => {
          const rows = (reg.franchises || []).filter(f => f.eras.length > 1 || !f.active || f.espnAbbr !== f.nbaAbbr || f.brefFranchise !== f.nbaAbbr);
          $('#vf-table', panel).innerHTML = `<div class="scroll" tabindex="0" role="region" aria-label="Franchise lineage directory"><table>
            <thead><tr><th>Franchise</th><th>DuckDB ID</th><th>NBA / BRef / ESPN</th><th>Historical eras</th></tr></thead>
            <tbody>${rows.map(f => `<tr>
              <td><b>${esc(f.currentName)}</b>${f.active ? '' : ' <span class="badge">defunct</span>'}</td>
              <td class="small"><code>${esc(f.teamId)}</code></td>
              <td class="small">${esc(f.nbaAbbr || '–')} / ${esc(f.brefFranchise || '–')} / ${esc(f.espnAbbr || '–')}${f.espnTeamId ? ` (#${esc(f.espnTeamId)})` : ''}</td>
              <td class="small">${f.eras.map(e => `${esc(e.name)} (${e.from}–${e.to || 'now'}, ${esc(e.bref || '?')})`).join(' → ')}</td>
            </tr>`).join('')}</tbody>
          </table></div>`;
        }).catch(() => {});
      } else if (name === 'alchemist') {
        const defaultDay = S.today.slice(5);
        const opts = ALCHEMIST_DEFAULT_OPTIONS;
        panel.innerHTML = `<section class="vault-card alch-workbench" aria-labelledby="va-heading">
          <div class="head" style="margin:0 0 8px">
            <div>
              <h2 id="va-heading" style="margin:0">Story Alchemist</h2>
              <p class="quiet small" style="margin:3px 0 0">Steer Warehouse mining by angle, lens, player, team, or era. Each run rotates deeper across all 23 sources and skips stories you have already seen.</p>
            </div>
            <div class="row">
              <button type="button" id="va-surprise">Surprise me</button>
              <button type="button" class="plain" id="va-clear">Reset filters</button>
            </div>
          </div>
          <div class="alch-presets" role="group" aria-label="Quick story presets">
            <span class="quiet small">Quick angles:</span>
            ${opts.presets.map((pr, idx) => `<button type="button" class="pt-saved-chip" data-alch-preset="${idx}">${esc(pr.label)}</button>`).join('')}
          </div>
          <search aria-label="Story Alchemist filters">
            <form id="va-form" aria-labelledby="va-heading">
              <div class="alch-grid-primary">
                <div class="alch-field alch-field-prompt">
                  <label for="va-prompt">Angle or topic</label>
                  <input type="search" id="va-prompt" name="prompt" maxlength="240" autocomplete="off" enterkeyhint="search" placeholder="e.g. playoff collapses, forgotten 90s guards, weird stat lines">
                </div>
                <div class="alch-field">
                  <label for="va-lens">Lens or Warehouse category</label>
                  <select id="va-lens" name="lens">
                    <optgroup label="Curated lenses">
                      ${opts.lenses.map(l => `<option value="${esc(l.id)}">${esc(l.label)}</option>`).join('')}
                    </optgroup>
                    <optgroup label="Specific Warehouse categories">
                      ${opts.categories.map(c => `<option value="${esc(c.id)}">${esc(c.label)}</option>`).join('')}
                    </optgroup>
                  </select>
                </div>
              </div>
              <div class="alch-grid-filters">
                <div class="alch-field">
                  <label for="va-player">Player</label>
                  <input type="text" id="va-player" name="player" list="va-players" maxlength="80" autocomplete="off" spellcheck="false" placeholder="e.g. Allen Iverson, T-Mac">
                </div>
                <div class="alch-field">
                  <label for="va-team">Team or franchise</label>
                  <input type="text" id="va-team" name="team" list="va-teams" maxlength="80" autocomplete="off" spellcheck="false" placeholder="e.g. Knicks, SuperSonics">
                </div>
                <div class="alch-field">
                  <label for="va-era">Era</label>
                  <select id="va-era" name="era">
                    ${opts.eras.map(er => `<option value="${esc(er.id)}">${esc(er.label)}</option>`).join('')}
                  </select>
                </div>
                <div class="alch-field">
                  <label for="va-stage">Stage</label>
                  <select id="va-stage" name="seasonType">
                    <option value="all">All games</option>
                    <option value="Playoffs">Playoffs only</option>
                    <option value="Regular">Regular season</option>
                  </select>
                </div>
                <div class="alch-field alch-field-limit">
                  <label for="va-limit">Pitches</label>
                  <select id="va-limit" name="limit">
                    <option value="4">4</option>
                    <option value="6" selected>6</option>
                    <option value="8">8</option>
                    <option value="10">10</option>
                  </select>
                </div>
                <div class="alch-submit-wrap">
                  <button type="submit" class="main" id="mine">Mine stories</button>
                </div>
              </div>
              <details class="alch-more">
                <summary>More options &amp; recent runs <span class="quiet small" id="va-seen-badge"></span></summary>
                <div class="alch-more-body">
                  <fieldset class="alch-options">
                    <legend>Calendar anchor &amp; history</legend>
                    <div class="row alch-more-row">
                      <div class="alch-day-field">
                        <label for="va-day">On This Day (MM-DD)</label>
                        <div class="row">
                          <input type="text" id="va-day" name="day" value="${esc(defaultDay)}" maxlength="5" inputmode="numeric" pattern="(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])" placeholder="MM-DD" aria-describedby="va-day-hint" style="width:82px">
                          <button type="button" class="plain" id="va-day-today">Today</button>
                          <button type="button" class="plain" id="va-day-any">Any day</button>
                        </div>
                        <span id="va-day-hint" class="quiet small">Leave blank for pure evergreen mining.</span>
                      </div>
                      <div class="alch-checks">
                        <label class="alch-check" for="va-skip-seen"><input type="checkbox" id="va-skip-seen" name="skipSeen" checked> Skip stories already seen</label>
                        <label class="alch-check" for="va-use-bref"><input type="checkbox" id="va-use-bref" name="useBref" checked> Verify top winners on Basketball-Reference</label>
                      </div>
                      <div class="alch-seen-controls">
                        <span class="quiet small" id="va-seen-detail">0 seen</span>
                        <button type="button" class="plain" id="va-reset-seen">Reset seen history</button>
                      </div>
                    </div>
                  </fieldset>
                  <div id="va-recent" class="alch-recent"></div>
                </div>
              </details>
            </form>
          </search>
          <datalist id="va-players"></datalist>
          <datalist id="va-teams"></datalist>
        </section>
        <div id="va-out" aria-live="polite"><p class="quiet">Loading cached pitches…</p></div>`;

        const form = $('#va-form', panel);
        const out = $('#va-out', panel);
        const seenBadge = $('#va-seen-badge', panel);
        const seenDetail = $('#va-seen-detail', panel);
        const recentWrap = $('#va-recent', panel);
        const mineBtn = $('#mine', panel);
        let userTouchedForm = false;
        let activeData = null;
        let reqSeq = 0;

        form.addEventListener('input', () => { userTouchedForm = true; });
        form.addEventListener('change', () => { userTouchedForm = true; });

        // Lazily hydrate native datalists for fast, accessible player & franchise suggestions
        api('vault/players').then(dir => {
          const dl = $('#va-players', panel);
          if (!dl?.isConnected) return;
          const names = new Set();
          for (const row of (dir?.players || []).slice(0, 400)) if (row?.[1]) names.add(row[1]);
          for (const name of Object.values(dir?.aliases || {})) names.add(name);
          dl.innerHTML = [...names].map(n => `<option value="${esc(n)}"></option>`).join('');
        }).catch(() => {});

        api('vault/franchises').then(reg => {
          const dl = $('#va-teams', panel);
          if (!dl?.isConnected) return;
          const names = new Set();
          for (const f of reg?.franchises || []) {
            if (f.currentName) names.add(f.currentName);
            for (const er of f.eras || []) if (er.name) names.add(er.name);
          }
          dl.innerHTML = [...names].map(n => `<option value="${esc(n)}"></option>`).join('');
        }).catch(() => {});

        const updateSeenUi = seen => {
          const total = seen?.total || 0;
          const parts = [
            seen?.shown ? `${seen.shown} shown` : '',
            seen?.saved ? `${seen.saved} saved` : '',
            seen?.dismissed ? `${seen.dismissed} dismissed` : '',
          ].filter(Boolean);
          seenBadge.textContent = total ? `· ${total} seen` : '';
          seenDetail.textContent = total ? `${total} tracked (${parts.join(', ')})` : 'No seen history yet';
        };

        const renderRecent = runs => {
          if (!runs?.length) { recentWrap.innerHTML = ''; return; }
          recentWrap.innerHTML = `<span class="quiet small">Recent runs:</span> ${runs.slice(0, 6).map(r =>
            `<button type="button" class="pt-saved-chip" data-alch-run="${esc(r.runId)}" title="${esc(r.generatedAt || '')}">${esc(r.label)} <small>(${r.count})</small></button>`
          ).join('')}`;
          $$('[data-alch-run]', recentWrap).forEach(btn => {
            btn.onclick = async () => {
              const run = await act(btn, () => api(`vault/pitches?runId=${encodeURIComponent(btn.dataset.alchRun)}`));
              if (run) {
                syncFormFromQuery(run.query);
                show(run);
              }
            };
          });
        };

        const syncFormFromQuery = q => {
          if (!q) return;
          $('#va-prompt', form).value = q.prompt || '';
          const lensEl = $('#va-lens', form);
          if (q.lens && [...lensEl.options].some(o => o.value === q.lens)) lensEl.value = q.lens;
          $('#va-player', form).value = q.player || '';
          $('#va-team', form).value = q.team || '';
          const eraEl = $('#va-era', form);
          if (q.era && [...eraEl.options].some(o => o.value === q.era)) eraEl.value = q.era;
          const stageEl = $('#va-stage', form);
          if (q.seasonType && [...stageEl.options].some(o => o.value === q.seasonType)) stageEl.value = q.seasonType;
          const limEl = $('#va-limit', form);
          if (q.limit && [...limEl.options].some(o => o.value === String(q.limit))) limEl.value = String(q.limit);
          if (q.day !== undefined) $('#va-day', form).value = q.day || '';
          if (q.skipSeen !== undefined) $('#va-skip-seen', form).checked = Boolean(q.skipSeen);
          if (q.useBref !== undefined) $('#va-use-bref', form).checked = Boolean(q.useBref);
        };

        const readFormPayload = (overrides = {}) => ({
          prompt: $('#va-prompt', form).value.trim(),
          lens: $('#va-lens', form).value,
          player: $('#va-player', form).value.trim(),
          team: $('#va-team', form).value.trim(),
          era: $('#va-era', form).value,
          seasonType: $('#va-stage', form).value,
          limit: Number($('#va-limit', form).value) || 6,
          day: $('#va-day', form).value.trim(),
          skipSeen: $('#va-skip-seen', form).checked,
          useBref: $('#va-use-bref', form).checked,
          ...overrides,
        });

        const clearFilters = () => {
          userTouchedForm = true;
          syncFormFromQuery({
            prompt: '', lens: 'mix', player: '', team: '', era: 'all',
            seasonType: 'all', limit: 6, day: defaultDay, skipSeen: true, useBref: true,
          });
        };

        const runMine = async (triggerBtn, overrides = {}, { syncReturned = false } = {}) => {
          const dayInput = $('#va-day', form);
          if (dayInput.value.trim() && !dayInput.checkValidity()) {
            const details = dayInput.closest('details');
            if (details) details.open = true;
            dayInput.reportValidity();
            dayInput.focus();
            return;
          }
          const payload = readFormPayload(overrides);
          const mySeq = ++reqSeq;
          const desc = [
            payload.surprise ? 'Rolling a surprise theme' : (payload.player || payload.team || payload.prompt || payload.lens),
            payload.era && payload.era !== 'all' ? payload.era : '',
          ].filter(Boolean).join(' · ');
          const stop = showVaultLoading(out, `Mining NBA Warehouse${desc ? ` (${desc})` : ''} and scoring candidates`, 'usually 2–6s');
          const data = await act(triggerBtn || mineBtn, () => api('vault/mine', payload));
          stop();
          if (mySeq !== reqSeq || !out.isConnected) return;
          if (!data) {
            out.innerHTML = activeData ? renderPitches(activeData) : renderPitches(null);
            wireOut();
            return;
          }
          if (syncReturned && data.query) syncFormFromQuery(data.query);
          show(data);
          if (data.pitches?.length) toast(`Mined ${data.pitches.length} fresh ${data.pitches.length === 1 ? 'story' : 'stories'}`);
        };

        const wireOut = () => {
          wireIdeas(out, () => {
            if (activeData?.seen) {
              activeData.seen = { ...activeData.seen, total: (activeData.seen.total || 0) + 1, saved: (activeData.seen.saved || 0) + 1 };
              updateSeenUi(activeData.seen);
            }
          });
          $$('[data-alch-dismiss]', out).forEach(btn => {
            btn.onclick = async () => {
              const id = btn.dataset.alchDismiss;
              const li = btn.closest('[data-alch-pitch]');
              const rows = $$('[data-alch-pitch]', out);
              const idx = rows.indexOf(li);
              const res = await act(btn, () => api('vault/pitches/dismiss', { ids: [id], how: 'dismissed' }));
              if (!res) return;
              if (activeData?.pitches) activeData.pitches = activeData.pitches.filter(p => p.id !== id);
              if (res.seen) updateSeenUi(res.seen);
              li?.remove();
              const remaining = $$('[data-alch-pitch]', out);
              if (!remaining.length) {
                out.innerHTML = renderPitches(activeData);
                wireOut();
                mineBtn.focus({ preventScroll: true });
              } else {
                const nextBtn = $('button', remaining[Math.min(idx, remaining.length - 1)]);
                nextBtn?.focus({ preventScroll: true });
              }
            };
          });
          $$('[data-alch-action]', out).forEach(btn => {
            btn.onclick = async () => {
              const a = btn.dataset.alchAction;
              if (a === 'more') return runMine(btn);
              if (a === 'clear') { clearFilters(); $('#va-prompt', form).focus(); return; }
              if (a === 'broaden') {
                syncFormFromQuery({ lens: 'mix', era: 'all', seasonType: 'all' });
                return runMine(btn, { lens: 'mix', era: 'all', seasonType: 'all' });
              }
              if (a === 'include-seen') {
                $('#va-skip-seen', form).checked = false;
                return runMine(btn, { skipSeen: false });
              }
              if (a === 'reset-seen') {
                const res = await act(btn, () => api('vault/pitches/reset', {}), 'Seen history cleared');
                if (res) {
                  updateSeenUi({ total: 0, shown: 0, saved: 0, dismissed: 0 });
                  return runMine(mineBtn);
                }
              }
              if (a === 'dismiss-all') {
                const ids = $$('[data-alch-pitch]', out).map(li => li.dataset.alchPitch);
                if (!ids.length) return;
                const res = await act(btn, () => api('vault/pitches/dismiss', { ids, how: 'dismissed' }), `Dismissed ${ids.length} stories`);
                if (res) {
                  if (activeData) activeData.pitches = [];
                  if (res.seen) updateSeenUi(res.seen);
                  out.innerHTML = renderPitches(activeData);
                  wireOut();
                }
              }
            };
          });
        };

        const show = data => {
          activeData = data;
          out.innerHTML = renderPitches(data);
          updateSeenUi(data?.seen);
          renderRecent(data?.recentRuns);
          wireOut();
        };

        form.onsubmit = e => {
          e.preventDefault();
          runMine(mineBtn);
        };
        $('#va-prompt', form).addEventListener('keydown', e => {
          if (e.isComposing && e.key === 'Enter') e.preventDefault();
        });
        $('#va-surprise', panel).onclick = e => runMine(e.target, { surprise: true }, { syncReturned: true });
        $('#va-clear', panel).onclick = clearFilters;
        $('#va-day-today', panel).onclick = () => { $('#va-day', form).value = defaultDay; userTouchedForm = true; };
        $('#va-day-any', panel).onclick = () => { $('#va-day', form).value = ''; userTouchedForm = true; };
        $('#va-reset-seen', panel).onclick = async e => {
          const res = await act(e.target, () => api('vault/pitches/reset', {}), 'Seen history cleared');
          if (res) updateSeenUi({ total: 0, shown: 0, saved: 0, dismissed: 0 });
        };
        $$('[data-alch-preset]', panel).forEach(btn => {
          btn.onclick = () => {
            const preset = opts.presets[Number(btn.dataset.alchPreset)];
            if (!preset) return;
            userTouchedForm = true;
            syncFormFromQuery({ player: '', team: '', ...preset.query });
            runMine(btn, { player: '', team: '', ...preset.query });
          };
        });

        api(`vault/pitches?day=${encodeURIComponent(defaultDay)}`).then(data => {
          if (!out.isConnected) return;
          if (!userTouchedForm && data?.query) syncFormFromQuery(data.query);
          show(data);
          if (data?.mining && !mineBtn.disabled) {
            const was = mineBtn.textContent;
            mineBtn.disabled = true;
            mineBtn.textContent = 'Working';
            const stop = showVaultLoading(out, 'Finishing in-progress Story Alchemist run in the background', 'usually a few seconds');
            const poll = async () => {
              if (!out.isConnected) { stop(); return; }
              try {
                const next = await api(`vault/pitches?day=${encodeURIComponent(defaultDay)}`);
                if (!out.isConnected) { stop(); return; }
                if (next?.mining) { setTimeout(poll, 1500); return; }
                stop();
                mineBtn.disabled = false;
                mineBtn.textContent = was;
                if (!userTouchedForm && next?.query) syncFormFromQuery(next.query);
                show(next);
              } catch {
                if (out.isConnected) setTimeout(poll, 2500);
                else stop();
              }
            };
            setTimeout(poll, 1500);
          }
        }).catch(() => show(null));
      } else if (name === 'records') {
        const RECORD_LABELS = {
          top_scoring: 'Top scoring games',
          upsets: 'Biggest betting upsets',
          mvp_races: 'Closest MVP races',
          salaries: 'Top salaries',
        };
        const ARCH_LABELS = {
          draft_steals: 'Draft steals (#30+)',
          playoff_risers: 'Playoff risers',
          triple_double_monsters: 'Monster triple-doubles',
          five_by_five: '5×5 club',
          role_player_eruptions: 'Role-player 40+ nights',
          wrong_number_shame: 'Wrong Number (0-12+)',
          kryptonite_matchups: 'Kryptonite defenders',
          long_buzzer_beaters: 'Long buzzer beaters',
          blown_leads: 'Blown 25+ leads',
          ot_marathons: '3OT+ marathons',
          combine_freaks: 'Combine freaks',
          fired_winning_coaches: 'Replaced .500+ coaches',
          boomerang_stints: 'Boomerang stints',
          suitcase_journeymen: 'Suitcase journeymen',
          franchise_lifers: 'Franchise lifers',
          crowded_jerseys: 'Crowded jerseys',
          ghost_arenas: 'Ghost arenas',
          bargain_stars: 'Toll Free bargains',
        };
        const ALL_COUNT = Object.keys(RECORD_LABELS).length + Object.keys(ARCH_LABELS).length;
        panel.innerHTML = `<div class="chips" id="rk">
          ${Object.entries(RECORD_LABELS).map(([k, l], i) => `<button type="button" data-rk="${k}" aria-pressed="${i === 0}">${l}</button>`).join('')}
          ${Object.entries(ARCH_LABELS).map(([k, l]) => `<button type="button" data-arch="${k}" aria-pressed="false">${l}</button>`).join('')}
        </div>
        <div class="vault-status quiet" id="vr-status"></div>
        <div id="vr-out"></div>`;

        const formatArchRow = (kind, x) => {
          if (kind === 'draft_steals') return [String(x.draftYear), `${x.player} (#${x.pick})`, `${x.allStars}× AS${x.mvps ? ` · ${x.mvps}× MVP` : ''}`, `${x.careerPpg} PPG (${x.careerGames} G)${x.team ? ` · ${x.team}` : ''}`, `Drafted #${x.pick} in ${x.draftYear}: ${x.player} (${x.allStars}× All-Star${x.mvps ? `, ${x.mvps}× MVP` : ''})`, 'talk'];
          if (kind === 'playoff_risers') return [`${x.fromYear || '?'}–${x.toYear || 'now'}`, x.player, `+${x.diff} PPG`, `${x.regPpg} reg → ${x.poPpg} playoffs (${x.poGames} PO G)`, `${x.player} jumped +${x.diff} PPG in the playoffs (${x.regPpg} → ${x.poPpg})`, 'talk'];
          if (kind === 'triple_double_monsters') return [x.date, x.player, `${x.pts}/${x.reb}/${x.ast}`, `${x.team} vs ${x.opponent} (${x.seasonType})`, `${x.player}'s ${x.pts}/${x.reb}/${x.ast} triple-double (${x.date})`, 'history'];
          if (kind === 'five_by_five') return [x.date, x.player, `${x.pts}p/${x.reb}r/${x.ast}a/${x.stl}s/${x.blk}b`, `${x.team} vs ${x.opponent}`, `${x.player}'s 5×5 game: ${x.pts}p/${x.reb}r/${x.ast}a/${x.stl}s/${x.blk}b (${x.date})`, 'history'];
          if (kind === 'suitcase_journeymen') return [`${x.fromSeason}–${x.toSeason}`, x.player, `${x.teams} franchises`, `${x.games} regular-season games`, `${x.player} played for ${x.teams} different NBA franchises`, 'retired'];
          if (kind === 'ot_marathons') return [x.date, `${x.awayTeam} at ${x.homeTeam}`, `${x.overtimes}OT`, `${x.awayScore}-${x.homeScore} (${x.seasonType})`, `${x.overtimes}OT marathon: ${x.awayTeam} ${x.awayScore} at ${x.homeTeam} ${x.homeScore} (${x.date})`, 'history'];
          if (kind === 'franchise_lifers') return [`${x.fromSeason}–${x.toSeason}`, x.player, `${x.games} G (1 team)`, `${x.team} · ${x.ppg} PPG`, `${x.player}: ${x.games} games, all with the ${x.team}`, 'retired'];
          if (kind === 'role_player_eruptions') return [x.date, `${x.player} (${x.careerPpg} PPG)`, `${x.pts} PTS (${x.fgm}-${x.fga})`, `${x.team} vs ${x.opponent}`, `${x.player}'s ${x.pts}-point eruption as a ${x.careerPpg} PPG role player`, 'retired'];
          if (kind === 'wrong_number_shame') return [x.date, x.player, `${x.fgm}-${x.fga} FG (${x.pts} PTS)`, `${x.team} vs ${x.opponent} (${x.min}m)`, `${x.player} went ${x.fgm}-${x.fga} FG in ${x.min} min (${x.date})`, 'meme'];
          if (kind === 'kryptonite_matchups') return [x.seasonId, `${x.defender} on ${x.scorer}`, `${x.fgm}-${x.fga} (${(x.fgPct * 100).toFixed(1)}%)`, `${x.possessions} poss · ${x.tov} TOV`, `${x.defender} held ${x.scorer} to ${x.fgm}-${x.fga} (${(x.fgPct * 100).toFixed(1)}%)`, 'talk'];
          if (kind === 'combine_freaks') return [x.season, x.player, `+${x.plusWingspanIn}" WS`, `${x.height} / ${x.wingspan} · ${x.careerPpg} PPG (${x.careerGames} G)`, `${x.player}'s +${x.plusWingspanIn}" wingspan combine anomaly`, 'talk'];
          if (kind === 'long_buzzer_beaters') return [x.date, x.player, `${x.distanceFeet} ft (Q${x.period})`, `${x.team} vs ${x.opponent} (${x.secondsLeft}s left)`, `${x.player}'s ${x.distanceFeet}-foot buzzer beater (${x.date})`, 'story'];
          if (kind === 'blown_leads') return [x.date, `${x.loser} lost`, `-${x.biggestLead} lead`, `${x.winner} won ${x.winnerPts}-${x.loserPts}`, `The night the ${x.loser} blew a ${x.biggestLead}-point lead (${x.date})`, 'story'];
          if (kind === 'fired_winning_coaches') return [x.season, x.coach, `${x.wins}-${x.losses}`, `${x.team}${x.replacedBy ? ` → ${x.replacedBy}` : ` (${x.coachesInSeason} coaches)`}`, `${x.coach} went ${x.wins}-${x.losses} and still got replaced (${x.season})`, 'story'];
          if (kind === 'boomerang_stints') return [`${x.firstDate?.slice(0, 4)}–${x.lastDate?.slice(0, 4)}`, x.player, `${x.stints} stints`, `${x.team} (${x.games} G)`, `${x.player} played ${x.stints} separate stints for the ${x.team}`, 'story'];
          if (kind === 'crowded_jerseys') return [`${x.fromSeason}–${x.toSeason}`, `${x.team} #${x.jersey}`, `${x.players} players`, 'Franchise jersey history', `${x.players} different ${x.team} players wore #${x.jersey}`, 'style'];
          if (kind === 'ghost_arenas') return [x.lastDate, x.arena, `${x.games} G`, [x.city, x.state].filter(Boolean).join(', '), `${x.arena}: only ${x.games} NBA ${x.games === 1 ? 'game' : 'games'} ever`, 'city'];
          return [x.season, x.player, `$${(x.salaryUsd / 1e6).toFixed(2)}M`, `${x.ppg} PPG (${x.games} G) · ${x.team}`, `${x.player} averaged ${x.ppg} PPG on a $${(x.salaryUsd / 1e6).toFixed(2)}M deal`, 'talk'];
        };

        const categoryIdeaAngles = (isArch, kind, label, rows) => {
          if (!rows?.length) return [];
          const top5 = rows.slice(0, 5);
          const lineFor = x => {
            if (!isArch) {
              if (kind === 'top_scoring') return `${x.player}: ${x.pts} PTS (${x.date}, ${x.matchup})`;
              if (kind === 'upsets') return `${x.winner} over ${x.loser} (${x.score}, ${x.underdogDecimal}× odds, ${x.date})`;
              if (kind === 'mvp_races') return `${x.season}: ${x.winner} (${x.winnerPts}) over ${x.runnerUp} (${x.runnerUpPts}) by ${x.margin}`;
              return `${x.season} ${x.player} (${x.team}): $${Number(x.salary).toLocaleString()}`;
            }
            const [when, subj, hook, ctx] = formatArchRow(kind, x);
            return `${subj} — ${hook} (${when}, ${ctx})`;
          };
          const listBody = top5.map((x, i) => `${i + 1}. ${lineFor(x)}`).join('\n');
          const angles = [
            {
              tag: 'Carousel ranking',
              title: `Top ${top5.length} ${label} in NBA history`,
              body: `Category: ${label}\n\n${listBody}`,
              pillar: kind === 'wrong_number_shame' ? 'meme' : 'talk',
            },
          ];
          if (rows.length >= 2) {
            angles.push({
              tag: 'Head-to-head debate',
              title: `${label}: #1 vs #2 — which one is crazier?`,
              body: `Compare the top two in ${label}:\n• #1: ${lineFor(rows[0])}\n• #2: ${lineFor(rows[1])}`,
              pillar: 'talk',
            });
          }
          if (rows.length >= 4) {
            const pick = rows[Math.min(rows.length - 1, 3)];
            angles.push({
              tag: 'Deep-cut spotlight',
              title: `Forgotten NBA trivia (${label}): ${lineFor(pick).slice(0, 72)}`,
              body: `Deep cut from ${label}:\n${lineFor(pick)}${pick.brefUrl ? `\n${pick.brefUrl}` : ''}`,
              pillar: 'history',
            });
          }
          return angles;
        };

        const renderCategoryIdeas = (isArch, kind, label, rows) => {
          const angles = categoryIdeaAngles(isArch, kind, label, rows);
          if (!angles.length) return '';
          return `<div class="vault-ideas"><h3>Post ideas from "${esc(label)}"</h3><ul>${angles.map(a =>
            `<li><span><span class="badge">${esc(a.tag)}</span> <b>${esc(a.title)}</b></span>${ideaBtn(a.title, a.body, a.pillar)}</li>`).join('')}</ul></div>`;
        };

        const renderRecordTable = (kind, rows) => {
          const out = $('#vr-out', panel);
          if (!rows?.length) { out.innerHTML = '<p class="quiet">No records available.</p>'; return; }
          const ideasHtml = renderCategoryIdeas(false, kind, RECORD_LABELS[kind], rows);
          if (kind === 'top_scoring') {
            out.innerHTML = `${ideasHtml}<div class="scroll" tabindex="0" role="region" aria-label="Top scoring games"><table><thead><tr><th>Date</th><th>Player</th><th class="r">PTS</th><th>Matchup</th><th></th></tr></thead><tbody>${rows.map(x => `<tr><td>${esc(x.date)}</td><td><b>${esc(x.player)}</b></td><td class="r"><b>${x.pts}</b></td><td>${esc(x.matchup)}</td><td>${ideaBtn(`${x.player}'s ${x.pts}-point game (${x.date})`, `${x.date}: ${x.player} scored ${x.pts} PTS, ${x.reb} REB, ${x.ast} AST in ${x.matchup}.\n${x.brefUrl || ''}`, 'history')}</td></tr>`).join('')}</tbody></table></div>`;
          } else if (kind === 'upsets') {
            out.innerHTML = `${ideasHtml}<div class="scroll" tabindex="0" role="region" aria-label="Biggest betting upsets"><table><thead><tr><th>Date</th><th>Upset</th><th class="r">Odds</th><th></th></tr></thead><tbody>${rows.map(x => `<tr><td>${esc(x.date)}</td><td><b>${esc(x.winner)}</b> over ${esc(x.loser)} (${esc(x.score)})</td><td class="r">${x.underdogDecimal}×</td><td>${ideaBtn(`${x.winner} stun ${x.loser} as ${x.underdogDecimal}x underdogs`, `${x.date} (${x.season}): ${x.winner} beat ${x.loser} ${x.score} at ${x.underdogDecimal}x decimal odds.\n${x.brefUrl || ''}`, 'story')}</td></tr>`).join('')}</tbody></table></div>`;
          } else if (kind === 'mvp_races') {
            out.innerHTML = `${ideasHtml}<div class="scroll" tabindex="0" role="region" aria-label="Closest MVP races"><table><thead><tr><th>Season</th><th>Winner</th><th>Runner-up</th><th class="r">Margin</th><th></th></tr></thead><tbody>${rows.map(x => `<tr><td>${esc(x.season)}</td><td><b>${esc(x.winner)}</b> (${esc(x.winnerPts)})</td><td>${esc(x.runnerUp)} (${esc(x.runnerUpPts)})</td><td class="r">${esc(x.margin)}</td><td>${ideaBtn(`${x.season} MVP debate: ${x.winner} vs ${x.runnerUp}`, `${x.season} NBA MVP vote: ${x.winner} (${x.winnerPts}) edged ${x.runnerUp} (${x.runnerUpPts}) by ${x.margin}.`, 'talk')}</td></tr>`).join('')}</tbody></table></div>`;
          } else {
            out.innerHTML = `${ideasHtml}<div class="scroll" tabindex="0" role="region" aria-label="Top salaries"><table><thead><tr><th>Season</th><th>Player</th><th>Team</th><th class="r">Salary</th><th></th></tr></thead><tbody>${rows.map(x => `<tr><td>${esc(x.season)}</td><td><b>${esc(x.player)}</b></td><td>${esc(x.team)}</td><td class="r">$${Number(x.salary).toLocaleString()}</td><td>${ideaBtn(`${x.player}'s $${(x.salary / 1e6).toFixed(1)}M season (${x.season})`, `${x.season}: ${x.player} (${x.team}) earned $${Number(x.salary).toLocaleString()}.`, 'talk')}</td></tr>`).join('')}</tbody></table></div>`;
          }
          wireIdeas(out);
        };

        const renderArchTable = (kind, rows) => {
          const out = $('#vr-out', panel);
          if (!rows?.length) { out.innerHTML = '<p class="quiet">No archetype records available.</p>'; return; }
          const ideasHtml = renderCategoryIdeas(true, kind, ARCH_LABELS[kind], rows);
          out.innerHTML = `${ideasHtml}<div class="scroll" tabindex="0" role="region" aria-label="${esc(ARCH_LABELS[kind])}"><table><thead><tr><th>When</th><th>Subject</th><th>Hook</th><th>Context</th><th></th></tr></thead><tbody>${rows.map(x => {
            const [when, subj, hook, ctx, title, pillar] = formatArchRow(kind, x);
            return `<tr><td style="white-space:nowrap">${esc(when)}</td><td><b>${esc(subj)}</b></td><td><b>${esc(hook)}</b></td><td class="small">${esc(ctx)}</td><td>${ideaBtn(title, `${title}\n${ctx}${x.brefUrl ? '\n' + x.brefUrl : ''}`, pillar)}</td></tr>`;
          }).join('')}</tbody></table></div>`;
          wireIdeas(out);
        };

        let activeMode = { isArch: false, kind: 'top_scoring' };
        let reqSeq = 0;
        let bundlePromise = null;

        const updateStatus = () => {
          const st = $('#vr-status', panel);
          if (!st || !bundleCache?.data) return;
          const ms = bundleCache.data.totalMs;
          st.innerHTML = `<span>${ALL_COUNT} categories cached for instant switching${ms ? ` · loaded in ${(ms / 1000).toFixed(1)}s` : ''}</span><button type="button" class="plain" id="vr-refresh">Reload warehouse</button>`;
          $('#vr-refresh', st).onclick = () => { bundleCache = null; bundlePromise = null; selectCategory(activeMode.isArch, activeMode.kind); };
        };

        const ensureBundle = async () => {
          if (bundleCache && bundleCache.fp === (wh.fingerprint || 'none')) return bundleCache.data;
          if (!bundlePromise) {
            bundlePromise = api('vault/records-bundle?limit=15')
              .then(data => {
                bundleCache = { fp: wh.fingerprint || 'none', data };
                bundlePromise = null;
                return data;
              })
              .catch(err => {
                bundlePromise = null;
                throw err;
              });
          }
          return bundlePromise;
        };

        const selectCategory = async (isArch, kind) => {
          activeMode = { isArch, kind };
          const mySeq = ++reqSeq;
          $$('[data-rk]', panel).forEach(b => b.setAttribute('aria-pressed', String(!isArch && b.dataset.rk === kind)));
          $$('[data-arch]', panel).forEach(b => b.setAttribute('aria-pressed', String(isArch && b.dataset.arch === kind)));

          // Instant 0ms switch when bundle is already cached
          if (bundleCache && bundleCache.fp === (wh.fingerprint || 'none')) {
            updateStatus();
            const rows = isArch ? bundleCache.data.archetypes?.[kind] : bundleCache.data.records?.[kind];
            if (isArch) renderArchTable(kind, rows || []);
            else renderRecordTable(kind, rows || []);
            return;
          }

          const out = $('#vr-out', panel);
          const stop = showVaultLoading(
            out,
            `Pre-loading all ${ALL_COUNT} categories in one DuckDB pass so switching tabs is instant afterward`,
            'usually 2–4s on first open',
          );
          try {
            const data = await ensureBundle();
            stop();
            if (mySeq !== reqSeq) return;
            updateStatus();
            const rows = isArch ? data.archetypes?.[kind] : data.records?.[kind];
            if (isArch) renderArchTable(kind, rows || []);
            else renderRecordTable(kind, rows || []);
          } catch {
            // Fallback to individual endpoint if bundle failed
            const url = isArch ? `vault/archetypes?kind=${encodeURIComponent(kind)}&limit=15` : `vault/records?kind=${encodeURIComponent(kind)}&limit=15`;
            const r = await api(url).catch(() => ({ rows: [] }));
            stop();
            if (mySeq !== reqSeq) return;
            if (isArch) renderArchTable(kind, r.rows || []);
            else renderRecordTable(kind, r.rows || []);
          }
        };

        $$('[data-rk]', panel).forEach(b => { b.onclick = () => selectCategory(false, b.dataset.rk); });
        $$('[data-arch]', panel).forEach(b => { b.onclick = () => selectCategory(true, b.dataset.arch); });
        selectCategory(false, 'top_scoring');
      }
    };

    const tabs = $$('[data-vtab]', el);
    tabs.forEach((b, idx) => {
      b.onclick = () => { location.hash = `vault/${b.dataset.vtab}`; };
      b.onkeydown = e => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const next = tabs[(idx + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
        next.focus();
      };
    });
    loadTab(active);
  };

  return { html, wire };
}
