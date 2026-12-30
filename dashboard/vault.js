// Stats vault: local 1946-2026 NBA Warehouse + Basketball-Reference verifier + Jev Story Alchemist.
import { $, $$, esc, href, fmt, api, act, toast, reload, formData } from './app.js';

const ideaBtn = (title, body, pillar = 'talk') =>
  `<button type="button" class="plain" data-idea="${esc(JSON.stringify({ title, body, pillar }))}">Save as idea</button>`;

const wireIdeas = el => $$('[data-idea]', el).forEach(b => {
  b.onclick = async () => {
    if (await act(b, () => api('ideas', JSON.parse(b.dataset.idea)))) {
      b.replaceWith('Saved');
      toast('Saved to Ideas');
      reload();
    }
  };
});

function renderDossier(d) {
  if (!d?.found) return '<p class="quiet">Player not found. Try a full name or well-known nickname (e.g. T-Mac, Pistol Pete, Dr. J).</p>';
  const p = d.bio || d.player || {}, reg = d.career?.Regular, po = d.career?.Playoffs;
  const name = d.name || p.name || '';
  const top = d.regularHighs?.[0];
  const ideaTitle = top ? `${name}'s ${top.pts}-point career high (${top.date})` : `${name} career spotlight`;
  const ideaBody = [
    top ? `${name} scored a regular-season career high ${top.pts} PTS (${top.reb ?? 0} REB, ${top.ast ?? 0} AST, ${top.fgm}-${top.fga} FG, ${top.ftm}-${top.fta} FT) on ${top.date} for ${top.team} vs ${top.opponent} (${top.awayAbbr} ${top.awayScore}-${top.homeAbbr} ${top.homeScore}).` : '',
    reg ? `Career regular season (${reg.games} G): ${reg.ppg} PPG, ${reg.rpg} RPG, ${reg.apg} APG. ${d.allStars}x All-Star.` : '',
    p.summary ? p.summary.slice(0, 260) : '',
    top?.brefUrl || p.brefUrl || p.wikipediaUrl || '',
  ].filter(Boolean).join('\n\n');

  const highRows = (list, label) => list?.length ? `<h3>${label}</h3><div class="scroll" tabindex="0" role="region" aria-label="${esc(label)}"><table>
    <thead><tr><th>Date</th><th>Matchup</th><th class="r">PTS</th><th class="r">REB</th><th class="r">AST</th><th>Shooting</th><th>Box score</th></tr></thead>
    <tbody>${list.map(g => `<tr>
      <td style="white-space:nowrap">${esc(g.date)}</td>
      <td>${esc(g.team)} vs ${esc(g.opponent)}${g.awayScore != null ? ` <span class="quiet">(${esc(g.awayAbbr)} ${g.awayScore}-${esc(g.homeAbbr)} ${g.homeScore})</span>` : ''}</td>
      <td class="r"><b>${g.pts}</b></td><td class="r">${g.reb ?? '–'}</td><td class="r">${g.ast ?? '–'}</td>
      <td class="small">${g.fgm ?? '?'}-${g.fga ?? '?'} FG${g.fg3a ? `, ${g.fg3m}-${g.fg3a} 3P` : ''}, ${g.ftm ?? '?'}-${g.fta ?? '?'} FT</td>
      <td>${g.brefUrl ? `<a href="${href(g.brefUrl)}" target="_blank" rel="noopener">BRef</a> <button type="button" class="plain" data-bref="${esc(g.brefUrl)}">Verify</button>` : '–'}</td>
    </tr>`).join('')}</tbody></table></div>` : '';

  const sourcesBar = Array.isArray(d.sourcesConsulted) && d.sourcesConsulted.length
    ? `<p class="small quiet" style="margin:0 0 10px"><b>Sources consulted:</b> ${d.sourcesConsulted.filter(s => s.hits > 0).map(s => `<span class="badge">${esc(s.name)} (${s.hits})</span>`).join('') || 'None'}</p>`
    : '';
  const newsItems = [...(d.news?.local || []), ...(d.news?.web || [])];
  const newsSection = newsItems.length
    ? `<h3>News &amp; Web coverage (${newsItems.length})</h3><ul class="list">${newsItems.slice(0, 8).map(n => `<li><span>${n.url ? `<a href="${href(n.url)}" target="_blank" rel="noopener"><b>${esc(n.title)}</b></a>` : `<b>${esc(n.title)}</b>`}<br><span class="quiet small">${esc([n.date, n.source || n.by || 'Web', n.snippet || n.summary].filter(Boolean).join(' · '))}</span></span></li>`).join('')}</ul>`
    : '';
  const historyItems = d.history?.milestones || [];
  const historySection = historyItems.length
    ? `<h3>NBA History archive (${historyItems.length})</h3><ul class="list">${historyItems.slice(0, 8).map(m => `<li><span><b>${esc(m.date)}</b> · ${esc(m.text)}</span>${m.url ? `<a href="${href(m.url)}" target="_blank" rel="noopener">NBA.com</a>` : ''}</li>`).join('')}</ul>`
    : '';
  const trendParts = [
    d.trends?.topic && `HQ News Trends: ${d.trends.topic.stories} stories across ${d.trends.topic.outlets} outlets (${d.trends.topic.sample || ''})`,
    d.trends?.playerWikipedia?.views != null && `Wikipedia readership (${d.trends.playerWikipedia.date}): ${fmt(d.trends.playerWikipedia.views)} daily views${d.trends.playerWikipedia.change != null ? ` (${d.trends.playerWikipedia.change > 0 ? '+' : ''}${d.trends.playerWikipedia.change}% vs 7d avg)` : ''}`,
    ...(d.trends?.searches || []).map(q => `Google Trends (${q.market}): ${q.term}${q.traffic ? ` · ${q.traffic}` : ''}`),
    ...(d.trends?.social || []).map(s => `${s.site}: ${s.accounts} of ${s.totalAccounts} accounts`),
  ].filter(Boolean);
  const ytItems = d.trends?.videos || [];
  const trendsSection = (trendParts.length || ytItems.length)
    ? `<h3>Trends &amp; attention</h3>${trendParts.length ? `<ul class="list">${trendParts.map(t => `<li><span>${esc(t)}</span></li>`).join('')}</ul>` : ''}${ytItems.length ? `<p class="small quiet" style="margin-top:6px"><b>YouTube:</b> ${ytItems.slice(0, 4).map(v => v.url ? `<a href="${href(v.url)}" target="_blank" rel="noopener">${esc(v.title)}</a>` : esc(v.title)).join(' · ')}</p>` : ''}`
    : '';
  const bioFacts = [
    p.born && `Born: ${p.born}`,
    p.died && `Died: ${p.died}`,
    p.college && `College: ${p.college}`,
    p.highSchool && `High School: ${p.highSchool}`,
    p.relatives && `Relatives: ${p.relatives}`,
    p.hallOfFame && `Hall of Fame: ${p.hallOfFame}`,
    p.currentTeam && `Current team: ${p.currentTeam}${p.currentJersey != null ? ` #${p.currentJersey}` : ''}`,
  ].filter(Boolean);

  return `<section class="vault-card">
    <div class="head" style="margin:0 0 10px"><div><h2 style="margin:0">${esc(name)}</h2><p class="quiet small">${esc([p.fromYear && `${p.fromYear}–${p.toYear || ''}`, p.position, p.height && `${p.height}${p.weight ? ', ' + p.weight : ''}`, p.college, d.allStars ? `${d.allStars}× All-Star` : ''].filter(Boolean).join(' · '))}</p></div>
    <div class="row">${p.brefUrl ? `<a class="btn" href="${href(p.brefUrl)}" target="_blank" rel="noopener">Basketball-Reference</a>` : ''}${p.wikipediaUrl ? `<a class="btn" href="${href(p.wikipediaUrl)}" target="_blank" rel="noopener">Wikipedia</a>` : ''}${ideaBtn(ideaTitle, ideaBody, p.active ? 'spotlight' : 'retired')}</div></div>
    ${sourcesBar}
    ${p.summary ? `<p style="margin:0 0 8px">${esc(p.summary)}</p>` : ''}
    ${p.accolades?.length ? `<p class="small" style="margin:0 0 8px">${p.accolades.map(a => `<span class="badge badge-info">${esc(a)}</span>`).join('')}</p>` : ''}
    ${bioFacts.length ? `<p class="small quiet" style="margin:0 0 12px">${esc(bioFacts.join(' · '))}</p>` : ''}
    <div class="vault-metrics">
      ${reg ? `<div><span class="quiet small">Regular season (${reg.games} G)</span><b>${reg.ppg} PPG · ${reg.rpg} RPG · ${reg.apg} APG</b><span class="small">High: ${reg.careerHighPts ?? reg.maxPts} PTS</span></div>` : ''}
      ${po ? `<div><span class="quiet small">Playoffs (${po.games} G)</span><b>${po.ppg} PPG · ${po.rpg} RPG · ${po.apg} APG</b><span class="small">High: ${po.careerHighPts ?? po.maxPts} PTS</span></div>` : ''}
      ${d.draft ? `<div><span class="quiet small">Draft</span><b>#${d.draft.pick ?? d.draft.overall} overall (${d.draft.year})</b><span class="small">${esc(d.draft.team)}</span></div>` : ''}
      ${d.topAwardVotes?.length ? `<div><span class="quiet small">Top Award Shares</span><b>${esc(d.topAwardVotes.slice(0, 3).map(a => `${a.year} ${a.award.toUpperCase()}${a.winner ? ' ★' : ` (${a.share})`}`).join(', '))}</b></div>` : ''}
      ${d.salaries?.totalUsd ? `<div><span class="quiet small">Listed Salaries (${d.salaries.fromYear}–${d.salaries.toYear})</span><b>$${Number(d.salaries.totalUsd).toLocaleString()}</b><span class="small">Peak: $${Number(d.salaries.peakUsd).toLocaleString()}</span></div>` : ''}
    </div>
    ${newsSection}
    ${trendsSection}
    ${historySection}
    ${highRows(d.regularHighs, 'Top regular-season scoring games')}
    ${highRows(d.playoffHighs, 'Top playoff scoring games')}
    ${d.teams?.length ? `<details style="margin-top:12px"><summary>Teams &amp; seasons (${d.teams.length})</summary><ul class="list">${d.teams.map(t => `<li><span><b>${esc(t.team)}</b> (${esc(t.from)}–${esc(t.to)})</span><span>${t.games} games</span></li>`).join('')}</ul></details>` : ''}
    <div id="bref-out" style="margin-top:12px"></div>
  </section>`;
}

function renderCompare(cmp) {
  if (!cmp?.found) return '<p class="quiet">Could not find both players in the NBA Warehouse. Try names or nicknames like "Pistol Pete" and "T-Mac".</p>';
  const { a, b } = cmp;
  const h2h = Array.isArray(cmp.headToHead)
    ? cmp.headToHead.find(x => x.seasonType === 'Regular') || cmp.headToHead[0]
    : cmp.headToHead;
  const h2hPpgA = h2h?.aAvg?.ppg ?? h2h?.aPpg, h2hPpgB = h2h?.bAvg?.ppg ?? h2h?.bPpg;
  const h2hWinsA = h2h?.winsA ?? h2h?.aWins ?? 0, h2hWinsB = h2h?.winsB ?? h2h?.bWins ?? 0;
  const ta = a.regularHighs?.[0], tb = b.regularHighs?.[0];
  const ra = a.career?.Regular, rb = b.career?.Regular;
  const title = `${a.player.name} vs. ${b.player.name} — Who was more explosive?`;
  const body = [
    ta ? `${a.player.name}: career high ${ta.pts} PTS on ${ta.date} (${ta.team} vs ${ta.opponent}, ${ta.awayAbbr} ${ta.awayScore}-${ta.homeAbbr} ${ta.homeScore}). Career: ${ra?.ppg ?? '?'} PPG, ${a.allStars}x All-Star. ${ta.brefUrl || ''}` : '',
    tb ? `${b.player.name}: career high ${tb.pts} PTS on ${tb.date} (${tb.team} vs ${tb.opponent}, ${tb.awayAbbr} ${tb.awayScore}-${tb.homeAbbr} ${tb.homeScore}). Career: ${rb?.ppg ?? '?'} PPG, ${b.allStars}x All-Star. ${tb.brefUrl || ''}` : '',
    h2h?.games ? `Head-to-head (${h2h.games} games): ${a.player.name} ${h2hPpgA} PPG (${h2hWinsA} W) vs ${b.player.name} ${h2hPpgB} PPG (${h2hWinsB} W).` : '',
  ].filter(Boolean).join('\n\n');

  const rows = [
    ['Career span', `${a.player.fromYear || '?'}–${a.player.toYear || '?'}`, `${b.player.fromYear || '?'}–${b.player.toYear || '?'}`],
    ['Regular-season high', ta ? `${ta.pts} PTS (${ta.date} vs ${ta.opponent})` : '–', tb ? `${tb.pts} PTS (${tb.date} vs ${tb.opponent})` : '–'],
    ['Playoff career high', a.playoffHighs?.[0] ? `${a.playoffHighs[0].pts} PTS (${a.playoffHighs[0].date})` : '–', b.playoffHighs?.[0] ? `${b.playoffHighs[0].pts} PTS (${b.playoffHighs[0].date})` : '–'],
    ['Career PPG / RPG / APG', ra ? `${ra.ppg} / ${ra.rpg} / ${ra.apg} (${ra.games} G)` : '–', rb ? `${rb.ppg} / ${rb.rpg} / ${rb.apg} (${rb.games} G)` : '–'],
    ['All-Star selections', `${a.allStars}×`, `${b.allStars}×`],
    ['Draft', a.draft ? `#${a.draft.pick ?? a.draft.overall} (${a.draft.year})` : '–', b.draft ? `#${b.draft.pick ?? b.draft.overall} (${b.draft.year})` : '–'],
  ];

  return `<section class="vault-card">
    <div class="head" style="margin:0 0 12px"><h2 style="margin:0">${esc(a.player.name)} vs. ${esc(b.player.name)}</h2>${ideaBtn(title, body, 'talk')}</div>
    ${h2h?.games ? `<p><b>Head-to-head (${h2h.games} meetings):</b> ${esc(a.player.name)} ${h2hPpgA} PPG (${h2hWinsA} wins) · ${esc(b.player.name)} ${h2hPpgB} PPG (${h2hWinsB} wins)</p>` : '<p class="quiet">Different eras — never played head-to-head in the NBA.</p>'}
    <div class="scroll" tabindex="0" role="region" aria-label="Player comparison"><table>
      <thead><tr><th>Metric</th><th>${esc(a.player.name)}</th><th>${esc(b.player.name)}</th></tr></thead>
      <tbody>${rows.map(([k, va, vb]) => `<tr><th>${esc(k)}</th><td>${esc(va)}</td><td>${esc(vb)}</td></tr>`).join('')}</tbody>
    </table></div>
    <p class="row small" style="margin-top:12px">
      ${ta?.brefUrl ? `<a href="${href(ta.brefUrl)}" target="_blank" rel="noopener">${esc(a.player.name)} career-high BRef box score</a>` : ''}
      ${tb?.brefUrl ? `<a href="${href(tb.brefUrl)}" target="_blank" rel="noopener">${esc(b.player.name)} career-high BRef box score</a>` : ''}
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

function renderPitches(data) {
  if (!data?.pitches?.length) return '<p class="quiet">No mined pitches cached for today yet. Click <b>Mine stories with Jev</b> to score Warehouse classics, upsets, and MVP races and verify winners on Basketball-Reference.</p>';
  return `<p class="quiet small">${data.jevChecked ? `Jev (${esc(data.model || 'jev-1.16')}) screened ${data.screened || data.pitches.length} Warehouse candidates · Cost $${(data.cost || 0).toFixed(4)}` : 'Deterministic Warehouse preview (set OPENROUTER_API_KEY for Jev scoring).'}</p>
    <ul class="list">${data.pitches.map(p => `<li><span>
      <b>${esc(p.title)}</b> <span class="badge ${p.grounded === 'verified' || p.grounded === 'warehouse-verified' ? 'badge-ok' : 'badge-warn'}">${esc(p.grounded === 'verified' ? 'BRef/Jev verified' : p.grounded === 'warehouse-verified' ? 'Warehouse/Jev verified' : p.grounded || 'warehouse')}</span><br>
      <span class="quiet small">${esc([p.category, p.pillar, p.format, p.scores && `Strength ${p.scores.strength}/3 · Culture ${Math.round(p.scores.culture * 100)}% · Debate ${Math.round(p.scores.debate * 100)}%`].filter(Boolean).join(' · '))}</span><br>
      <span>${esc(p.body.split('\n')[0])}</span>
    </span><span class="row">${p.url ? `<a href="${href(p.url)}" target="_blank" rel="noopener">BRef</a>` : ''}${ideaBtn(p.title, p.body, p.pillar || 'talk')}</span></li>`).join('')}</ul>`;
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
        panel.innerHTML = `<form class="row" id="vp"><input type="search" name="name" value="${esc(prefill || '')}" placeholder="Player or nickname (e.g. T-Mac, Pistol Pete, Jokic)" required aria-label="Player name"><button class="main">Load profile</button></form><div id="vp-out" style="margin-top:16px"></div>`;
        const runLookup = async (playerName, btn) => {
          const res = await act(btn, () => api(`player/profile?name=${encodeURIComponent(playerName)}`));
          if (!res) return;
          const out = $('#vp-out', panel);
          out.innerHTML = renderDossier(res);
          wireIdeas(out); wireBrefButtons(out);
        };
        $('#vp', panel).onsubmit = e => {
          e.preventDefault();
          runLookup(e.target.name.value, $('button', e.target));
        };
        if (prefill) runLookup(prefill, null);
      } else if (name === 'compare') {
        panel.innerHTML = `<form class="row" id="vc"><input name="a" placeholder="First player (e.g. Pistol Pete)" value="Pistol Pete" required aria-label="First player"><input name="b" placeholder="Second player (e.g. T-Mac)" value="T-Mac" required aria-label="Second player"><button class="main">Compare</button></form><div id="vc-out" style="margin-top:16px"></div>`;
        const runCompare = async (a, b, btn) => {
          const res = await act(btn, () => api(`vault/compare?a=${encodeURIComponent(a)}&b=${encodeURIComponent(b)}`));
          if (!res) return;
          const out = $('#vc-out', panel);
          out.innerHTML = renderCompare(res);
          wireIdeas(out);
        };
        $('#vc', panel).onsubmit = e => { e.preventDefault(); const f = formData(e.target); runCompare(f.a, f.b, $('button', e.target)); };
        if (wh.available) runCompare('Pistol Pete', 'T-Mac', null);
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
        panel.innerHTML = `<div class="row" style="margin-bottom:14px"><button class="main" id="mine">Mine stories with Jev</button><span class="quiet small">2-stage Jev chain: scores Warehouse anomalies + On This Day classics, verifies winners on Basketball-Reference.</span></div><div id="va-out"><p class="quiet">Loading cached pitches…</p></div>`;
        const show = data => { const out = $('#va-out', panel); out.innerHTML = renderPitches(data); wireIdeas(out); };
        api(`vault/pitches?day=${encodeURIComponent(S.today.slice(5))}`).then(show).catch(() => show(null));
        $('#mine', panel).onclick = async e => {
          const data = await act(e.target, () => api('vault/mine', { day: S.today.slice(5), limit: 6 }), 'Story Alchemist finished');
          if (data) show(data);
        };
      } else if (name === 'records') {
        const ARCH_LABELS = {
          role_player_eruptions: 'Role-player 40+ nights',
          wrong_number_shame: 'Wrong Number (0-12+)',
          kryptonite_matchups: 'Kryptonite defenders',
          combine_freaks: 'Combine freaks',
          long_buzzer_beaters: 'Long buzzer beaters',
          blown_leads: 'Blown 25+ leads',
          fired_winning_coaches: 'Replaced .500+ coaches',
          boomerang_stints: 'Boomerang stints',
          crowded_jerseys: 'Crowded jerseys',
          ghost_arenas: 'Ghost arenas',
          bargain_stars: 'Toll Free bargains',
        };
        panel.innerHTML = `<div class="chips" id="rk">
          <button type="button" data-rk="top_scoring" aria-pressed="true">Top scoring games</button>
          <button type="button" data-rk="upsets" aria-pressed="false">Biggest betting upsets</button>
          <button type="button" data-rk="mvp_races" aria-pressed="false">Closest MVP races</button>
          <button type="button" data-rk="salaries" aria-pressed="false">Top salaries</button>
          ${Object.entries(ARCH_LABELS).map(([k, l]) => `<button type="button" data-arch="${k}" aria-pressed="false">${l}</button>`).join('')}
        </div><div id="vr-out"></div>`;
        const loadArch = async kind => {
          $$('[data-rk],[data-arch]', panel).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.arch === kind)));
          const r = await api(`vault/archetypes?kind=${encodeURIComponent(kind)}&limit=15`).catch(() => ({ rows: [] }));
          const out = $('#vr-out', panel);
          if (!r.rows?.length) { out.innerHTML = '<p class="quiet">No archetype records available.</p>'; return; }
          const formatRow = x => {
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
          out.innerHTML = `<div class="scroll" tabindex="0" role="region" aria-label="${esc(ARCH_LABELS[kind])}"><table><thead><tr><th>When</th><th>Subject</th><th>Hook</th><th>Context</th><th></th></tr></thead><tbody>${r.rows.map(x => {
            const [when, subj, hook, ctx, title, pillar] = formatRow(x);
            return `<tr><td style="white-space:nowrap">${esc(when)}</td><td><b>${esc(subj)}</b></td><td><b>${esc(hook)}</b></td><td class="small">${esc(ctx)}</td><td>${ideaBtn(title, `${title}\n${ctx}${x.brefUrl ? '\n' + x.brefUrl : ''}`, pillar)}</td></tr>`;
          }).join('')}</tbody></table></div>`;
          wireIdeas(out);
        };
        const loadKind = async kind => {
          $$('[data-rk],[data-arch]', panel).forEach(b => b.setAttribute('aria-pressed', String(b.dataset.rk === kind)));
          const r = await api(`vault/records?kind=${kind}&limit=15`).catch(() => ({ rows: [] }));
          const out = $('#vr-out', panel);
          if (!r.rows?.length) { out.innerHTML = '<p class="quiet">No records available.</p>'; return; }
          if (kind === 'top_scoring') {
            out.innerHTML = `<div class="scroll" tabindex="0" role="region" aria-label="Top scoring games"><table><thead><tr><th>Date</th><th>Player</th><th class="r">PTS</th><th>Matchup</th><th></th></tr></thead><tbody>${r.rows.map(x => `<tr><td>${esc(x.date)}</td><td><b>${esc(x.player)}</b></td><td class="r"><b>${x.pts}</b></td><td>${esc(x.matchup)}</td><td>${ideaBtn(`${x.player}'s ${x.pts}-point game (${x.date})`, `${x.date}: ${x.player} scored ${x.pts} PTS, ${x.reb} REB, ${x.ast} AST in ${x.matchup}.\n${x.brefUrl || ''}`, 'history')}</td></tr>`).join('')}</tbody></table></div>`;
          } else if (kind === 'upsets') {
            out.innerHTML = `<div class="scroll" tabindex="0" role="region" aria-label="Biggest betting upsets"><table><thead><tr><th>Date</th><th>Upset</th><th class="r">Odds</th><th></th></tr></thead><tbody>${r.rows.map(x => `<tr><td>${esc(x.date)}</td><td><b>${esc(x.winner)}</b> over ${esc(x.loser)} (${esc(x.score)})</td><td class="r">${x.underdogDecimal}×</td><td>${ideaBtn(`${x.winner} stun ${x.loser} as ${x.underdogDecimal}x underdogs`, `${x.date} (${x.season}): ${x.winner} beat ${x.loser} ${x.score} at ${x.underdogDecimal}x decimal odds.\n${x.brefUrl || ''}`, 'story')}</td></tr>`).join('')}</tbody></table></div>`;
          } else if (kind === 'mvp_races') {
            out.innerHTML = `<div class="scroll" tabindex="0" role="region" aria-label="Closest MVP races"><table><thead><tr><th>Season</th><th>Winner</th><th>Runner-up</th><th class="r">Margin</th><th></th></tr></thead><tbody>${r.rows.map(x => `<tr><td>${esc(x.season)}</td><td><b>${esc(x.winner)}</b> (${esc(x.winnerPts)})</td><td>${esc(x.runnerUp)} (${esc(x.runnerUpPts)})</td><td class="r">${esc(x.margin)}</td><td>${ideaBtn(`${x.season} MVP debate: ${x.winner} vs ${x.runnerUp}`, `${x.season} NBA MVP vote: ${x.winner} (${x.winnerPts}) edged ${x.runnerUp} (${x.runnerUpPts}) by ${x.margin}.`, 'talk')}</td></tr>`).join('')}</tbody></table></div>`;
          } else {
            out.innerHTML = `<div class="scroll" tabindex="0" role="region" aria-label="Top salaries"><table><thead><tr><th>Season</th><th>Player</th><th>Team</th><th class="r">Salary</th><th></th></tr></thead><tbody>${r.rows.map(x => `<tr><td>${esc(x.season)}</td><td><b>${esc(x.player)}</b></td><td>${esc(x.team)}</td><td class="r">$${Number(x.salary).toLocaleString()}</td><td>${ideaBtn(`${x.player}'s $${(x.salary / 1e6).toFixed(1)}M season (${x.season})`, `${x.season}: ${x.player} (${x.team}) earned $${Number(x.salary).toLocaleString()}.`, 'talk')}</td></tr>`).join('')}</tbody></table></div>`;
          }
          wireIdeas(out);
        };
        $$('[data-rk]', panel).forEach(b => { b.onclick = () => loadKind(b.dataset.rk); });
        $$('[data-arch]', panel).forEach(b => { b.onclick = () => loadArch(b.dataset.arch); });
        loadKind('top_scoring');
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
