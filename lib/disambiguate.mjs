// Chain 1: Entity & Intent Disambiguation -> NBA Warehouse -> Basketball-Reference Verification.
// Resolves nicknames ("Pistol Pete", "T-Mac") and ambiguous surnames ("Hardaway", "Payton", "Magic")
// via speculative Jev fan-out, then gathers concise (<450 char) single-record Warehouse & BRef facts
// so refine.mjs single-record verification clears both individual claims and side-by-side comparisons.
import { ask, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q } from './jev-prompts.mjs';
import {
  canonicalPlayerName, comparePlayers, extractBrefUrls, extractDates, extractPlayerMentions,
  formatComparisonFact, formatDossierFact, gameBoxscore, playerDossier,
  resolvePlayers, warehousePlayerCollisions, warehouseStatus,
} from './warehouse.mjs';
import { resolveFranchise, resolveFranchisesInText } from './franchises.mjs';
import { readBrefPage } from './bref.mjs';

const fold = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

function canCallJev(jevAsk) {
  return typeof jevAsk === 'function' || !!process.env.OPENROUTER_API_KEY;
}

async function runJev(state, questions, jevAsk) {
  const fn = jevAsk || ask;
  const r = await fn(state, questions, { signal: AbortSignal.timeout(12000) });
  validateAnswers(questions, r.answers);
  return r;
}

/**
 * Disambiguates ambiguous player mentions and classifies lookup intent in a single Jev call.
 * Returns { players: [{ mention, canonical, personId }], intent, isComparison }.
 */
export async function disambiguateQuery(query, { jevAsk } = {}) {
  const { resolved, ambiguous } = extractPlayerMentions(query);
  const players = resolved.map(r => ({ ...r, personId: null }));
  let intent = 'career_high';
  let isComparison = /\bvs\.?\b|\bversus\b|\bor\b|\bcompare\b|\bcomparison\b|\bbetter\b|\bmore\b/i.test(query) || players.length >= 2;

  const st = await warehouseStatus().catch(() => ({ available: false }));
  if (!st?.available) return { players, intent, isComparison, available: false };

  // Query Warehouse candidates for any ambiguous single-word mentions
  const ambigCandidates = new Map();
  if (ambiguous.length) {
    const raw = await resolvePlayers(ambiguous, 5).catch(() => ({}));
    for (const m of ambiguous) {
      const list = raw?.matches?.[canonicalPlayerName(m)] || raw?.matches?.[m] || [];
      if (list.length) ambigCandidates.set(m, list.slice(0, 5));
    }
  }

  // Single speculative Jev fan-out when ambiguous mentions exist or intent needs clarification
  if (canCallJev(jevAsk) && (ambigCandidates.size > 0 || players.length > 0)) {
    const questions = {
      intent: Q.lookupIntent(query),
      compare: Q.isComparison(query),
    };
    const keys = [];
    for (const [mention, list] of ambigCandidates.entries()) {
      const criteria = {};
      for (const c of list) {
        const ppg = c.ppg ?? (c.games > 0 && c.careerPts != null ? (c.careerPts / c.games).toFixed(1) : '?');
        criteria[`p_${c.personId}`] = `${c.name} (${c.fromYear || '?'}-${c.toYear || '?'}, ${c.games} NBA games, ${ppg} PPG)`;
      }
      const idx = keys.length;
      keys.push({ idx, mention, list });
      questions[`has_${idx}`] = Q.hasPerson(mention, query, list.map(c => `${c.name} (${c.fromYear || '?'}-${c.toYear || '?'})`));
      questions[`pick_${idx}`] = Q.pickPerson(mention, query, criteria);
    }
    try {
      const { answers } = await runJev({ domain: 'NBA player entity and stat query disambiguation.' }, questions, jevAsk);
      intent = answers.intent.choice;
      isComparison = answers.compare.noul >= 0.65 || players.length >= 2;
      for (const { idx, mention, list } of keys) {
        const has = answers[`has_${idx}`];
        const pick = answers[`pick_${idx}`];
        if (has.noul < JEV_THRESHOLDS.entityConfirm) continue;
        const probs = Object.values(pick.probabilities).sort((a, b) => b - a);
        const top = probs[0] || 0, second = probs[1] || 0;
        if (top - second < JEV_THRESHOLDS.entityMargin && top < 0.85) continue;
        const chosenId = Number(pick.choice.replace(/^p_/, ''));
        const hit = list.find(c => c.personId === chosenId);
        if (hit && !players.some(p => fold(p.canonical) === fold(hit.name))) {
          players.push({ mention, canonical: hit.name, alias: true, personId: hit.personId });
        }
      }
    } catch {
      // Deterministic fallback: keep alias/full-name resolutions without guessing ambiguous surnames
    }
  }

  return { players: players.slice(0, 4), intent, isComparison, available: true };
}

function compactBrefBoxFact(parsed, focusPlayers = []) {
  if (!parsed || parsed.kind !== 'boxscore') return null;
  const score = parsed.lineScore?.length >= 2
    ? `${parsed.lineScore[0].team} ${parsed.lineScore[0].total} at ${parsed.lineScore[1].team} ${parsed.lineScore[1].total}`
    : '';
  const allPlayers = parsed.teams?.flatMap(t => t.players.map(p => ({ ...p, team: t.team }))) || [];
  const wanted = focusPlayers.map(fold);
  const picked = [];
  for (const w of wanted) {
    const hit = allPlayers.find(p => p.player && fold(p.player).includes(w.split(' ').at(-1)));
    if (hit && !picked.includes(hit)) picked.push(hit);
  }
  if (!picked.length) {
    // Emit top scorer from each team so team-vs-team box scores verify both sides cleanly
    for (const t of parsed.teams || []) {
      const top = [...(t.players || [])].filter(p => p.pts != null).sort((a, b) => b.pts - a.pts)[0];
      if (top) picked.push({ ...top, team: t.team });
    }
    if (!picked.length) {
      const top = [...allPlayers].filter(p => p.pts != null).sort((a, b) => b.pts - a.pts).slice(0, 2);
      picked.push(...top);
    }
  }
  if (!score && !picked.length) return null;
  const lines = picked.map(p => {
    const shoot = [p.fg != null && p.fga ? `${p.fg}-${p.fga} FG` : '', p.fg3 != null && p.fg3a ? `${p.fg3}-${p.fg3a} 3P` : '', p.ft != null && p.fta ? `${p.ft}-${p.fta} FT` : ''].filter(Boolean).join(', ');
    return `${p.player} (${p.team}): ${p.pts} PTS, ${p.trb ?? 0} REB, ${p.ast ?? 0} AST${shoot ? ', ' + shoot : ''}`;
  }).join('; ');
  return `Basketball-Reference official box score (${parsed.date || parsed.title}): ${[score, lines].filter(Boolean).join(' · ')}.`;
}

function compactBrefPlayerFact(parsed, alias = '') {
  if (!parsed || parsed.kind !== 'player' || !parsed.regHighs?.pts) return null;
  const tag = alias && fold(alias) !== fold(parsed.name) ? `${parsed.name} ("${alias}")` : parsed.name;
  const po = parsed.poHighs?.pts ? ` Playoff high: ${parsed.poHighs.pts} PTS.` : '';
  return `Basketball-Reference career highs table (${parsed.name}): ${tag} regular-season career high is ${parsed.regHighs.pts} PTS, ${parsed.regHighs.trb || '?'} REB, ${parsed.regHighs.ast || '?'} AST.${po}`;
}

/**
 * Gathers verified NBA Warehouse + cache-first Basketball-Reference records for an idea or stat query.
 * Every emitted record is compact (<480 chars) and self-contained for single-record Jev grounding.
 * Supports player dossiers, player comparisons, team + date box scores (with closing betting odds),
 * explicit pasted Basketball-Reference URLs, and optional Kryptonite matchup collisions.
 */
export async function gatherWarehouseAndBrefEvidence(query, { jevAsk, maxLiveBref = 4, includeCollisions = false, disambiguated = null } = {}) {
  const explicitBref = extractBrefUrls(query);
  const dates = [...new Set([...extractDates(query), ...explicitBref.filter(u => u.date).map(u => u.date)])];
  const { players, intent, isComparison, available } = disambiguated || await disambiguateQuery(query, { jevAsk });

  const records = [];
  const seen = new Set();
  const push = (kind, text, url, priority = 96) => {
    if (!text) return;
    const key = `${kind}:${text}`;
    if (seen.has(key)) return;
    seen.add(key);
    records.push({ kind, text: text.slice(0, 480), url: url || '', priority });
  };

  const brefBoxTargets = explicitBref.filter(u => u.type === 'box').map(u => ({
    url: u.url,
    type: 'box',
    focus: players.map(p => p.canonical),
    alias: '',
  }));
  const brefPlayerTargets = explicitBref.filter(u => u.type !== 'box').map(u => ({
    url: u.url,
    type: u.type,
    focus: players.map(p => p.canonical),
    alias: '',
  }));

  if (available) {
    // 1. Fetch player dossiers (or paired comparison) from NBA Warehouse
    const dossiers = [];
    if (players.length >= 2 && isComparison) {
      const cmp = await comparePlayers(players[0].personId || players[0].canonical, players[1].personId || players[1].canonical).catch(() => null);
      if (cmp?.a?.found) dossiers.push({ dossier: cmp.a, alias: players[0].mention });
      if (cmp?.b?.found) dossiers.push({ dossier: cmp.b, alias: players[1].mention });
      for (const extra of players.slice(2, 3)) {
        const d = await playerDossier(extra.personId || extra.canonical).catch(() => null);
        if (d?.found) dossiers.push({ dossier: d, alias: extra.mention });
      }
      if (cmp?.found) {
        const pair = formatComparisonFact(cmp.a, cmp.b, players[0].mention, players[1].mention);
        if (pair) push('NBA Warehouse', pair.text, pair.url, 100);
        const h2h = Array.isArray(cmp.headToHead)
          ? cmp.headToHead.find(x => x.seasonType === 'Regular') || cmp.headToHead[0]
          : cmp.headToHead;
        if (h2h?.games > 0) {
          const aPpg = h2h.aAvg?.ppg ?? h2h.aPpg;
          const bPpg = h2h.bAvg?.ppg ?? h2h.bPpg;
          const aW = h2h.winsA ?? h2h.aWins ?? 0;
          const bW = h2h.winsB ?? h2h.bWins ?? 0;
          push('NBA Warehouse',
            `NBA Warehouse head-to-head (${h2h.games} ${h2h.seasonType || ''} games): ${cmp.a.player.name} averaged ${aPpg} PPG (${aW} wins) vs ${cmp.b.player.name} ${bPpg} PPG (${bW} wins).`,
            cmp.a.player.brefUrl, 97);
        }
      }
    } else {
      const fetched = await Promise.all(players.slice(0, 3).map(async pl => {
        const d = await playerDossier(pl.personId || pl.canonical).catch(() => null);
        return d?.found ? { dossier: d, alias: pl.mention } : null;
      }));
      dossiers.push(...fetched.filter(Boolean));
    }

    // Emit individual career-high + resume records
    for (const { dossier, alias } of dossiers) {
      const fact = formatDossierFact(dossier, alias);
      if (fact) {
        push('NBA Warehouse', fact.text, fact.url, 99);
        if (fact.brefBoxUrl) brefBoxTargets.push({ url: fact.brefBoxUrl, type: 'box', focus: [dossier.player.name], alias });
        if (fact.brefPlayerUrl) {
          brefPlayerTargets.push({ url: fact.brefPlayerUrl, type: 'player', focus: [dossier.player.name], alias });
        }
      }
      if (dossier.playoffHighs?.[0] && /playoff|finals|postseason/i.test(query)) {
        const po = dossier.playoffHighs[0];
        push('NBA Warehouse',
          `NBA Warehouse playoffs (${dossier.career?.Playoffs?.games || '?'} games): ${dossier.player.name} playoff career high is ${po.pts} PTS on ${po.date} for ${po.team} vs ${po.opponent} (${po.reb ?? 0} REB, ${po.ast ?? 0} AST).`,
          po.brefUrl || dossier.player.brefUrl, 96);
      }
      if ((intent === 'draft_trade_salary' || /draft|pick|salary|contract|paid|million/i.test(query)) && (dossier.draft || dossier.salaries)) {
        const pickNum = dossier.draft?.pick ?? dossier.draft?.overall;
        const draftStr = dossier.draft ? `Drafted #${pickNum} overall in ${dossier.draft.year} (${dossier.draft.team}).` : '';
        const sal = dossier.salaries;
        const salStr = sal?.peakUsd
          ? `Career listed earnings: $${Number(sal.totalUsd).toLocaleString()} across ${sal.seasons} seasons (peak $${Number(sal.peakUsd).toLocaleString()}).`
          : Array.isArray(sal) && sal[0]
            ? `Peak listed salary: $${Number(sal[0].salary).toLocaleString()} (${sal[0].season}, ${sal[0].team}).`
            : '';
        if (draftStr || salStr) {
          push('NBA Warehouse', `NBA Warehouse (${dossier.player.name}): ${[draftStr, salStr].filter(Boolean).join(' ')}`, dossier.player.brefUrl, 95);
        }
      }
    }

    // 1b. Optional defensive matchup collisions for mentioned players
    if (players.length && (includeCollisions || /\b(matchup|guarded|held|lockdown|defender|kryptonite|defense)\b/i.test(query))) {
      const col = await warehousePlayerCollisions(players.slice(0, 2).map(p => p.canonical), 2).catch(() => null);
      for (const m of (col?.collisions || []).slice(0, 2)) {
        const k = m?.kryptonite;
        const scorer = m?.player;
        if (!k?.defender || !scorer) continue;
        const pct = k.fgPct != null ? `${(Number(k.fgPct) * 100).toFixed(1)}% FG` : '';
        const sm = /^([24])(\d{4})$/.exec(String(k.seasonId || ''));
        const seasonLabel = sm
          ? `${sm[2]}-${String((Number(sm[2]) + 1) % 100).padStart(2, '0')} ${sm[1] === '4' ? 'Playoffs' : 'Regular Season'}`
          : String(k.seasonId || '').trim();
        const scope = [seasonLabel, `${k.possessions} possessions`, `${k.games} games`].filter(Boolean).join(', ');
        push('NBA Warehouse',
          `NBA Warehouse matchup tracking (${scope}): ${k.defender} held ${scorer} to ${k.fgm}-${k.fga}${pct ? ` (${pct})` : ''} with ${k.tov} TOV.`,
          m.brefUrl || '', 94);
      }
    }

    // 2. Resolve franchise lineages (temporal + player-career + optional Jev disambiguation)
    // Exclude only verified dossier/alias player names from team detection so unverified capitalized phrases never mask team names.
    const verifiedPlayerSpans = [
      ...dossiers.flatMap(d => [d.alias, d.dossier?.player?.name]),
      ...players.filter(p => p.alias || p.personId).flatMap(p => [p.mention, p.canonical]),
    ].filter(Boolean);
    const franchiseInfo = await resolveFranchisesInText(query, {
      dossiers,
      exclude: verifiedPlayerSpans,
      jevAsk: canCallJev(jevAsk) ? (jevAsk || ask) : null,
    });
    // Emit authoritative Franchise Lineage context records when a split/relocation/rename or ambiguity is detected
    // so Jev fact-checks and downstream agents never confuse e.g. CHH (Charlotte) vs NOH (Pelicans) or SYR vs PHI.
    for (const note of [...franchiseInfo.warnings, ...franchiseInfo.notes].slice(0, 2)) {
      push('Franchise Lineage', `Franchise lineage: ${note}`, '', 93);
    }

    // Use resolved era BRef code + canonical teamId per date so multi-date queries (e.g.
    // "Lakers 1960-03-15 versus Lakers 1960-11-01" or "Hornets 1995-03-11 vs Hornets 2008-03-08")
    // select only the franchise/era applicable to each game date and never pit two eras of one team against each other.
    const resolvedTeams = franchiseInfo.resolutions
      .filter(r => r.resolved && !r.ambiguous)
      .map(r => ({
        mention: r.mention || r.currentName || '',
        filter: r.era?.bref || r.era?.dbName || r.currentName,
        teamId: r.teamId || null,
        matchedDates: Array.isArray(r.matchedDates) ? r.matchedDates : (r.matchedDate ? [r.matchedDate] : []),
        hasUndatedMention: r.hasUndatedMention ?? !r.matchedDate,
        from: r.era?.from ?? 1946,
        to: r.era?.to ?? 2100,
      }))
      .filter(t => t.filter);
    const dedupeTeams = (list) => {
      const seenIds = new Set();
      const out = [];
      for (const t of list) {
        const key = t.teamId != null ? `id:${t.teamId}` : `f:${fold(t.filter)}`;
        if (seenIds.has(key)) continue;
        seenIds.add(key);
        out.push(t);
      }
      return out;
    };
    const resolveMentionsForDate = async (mentionsList, dateStr, seasonStart) => {
      const out = [];
      for (const m of mentionsList) {
        const r = await resolveFranchise(m, { date: dateStr, useContextDate: false, dossiers });
        if (!r.resolved || r.ambiguous) continue;
        const from = r.era?.from ?? 1946;
        const to = r.era?.to ?? 2100;
        const hi = to > from ? to : to + 1;
        if (seasonStart != null && (seasonStart < from || seasonStart >= hi)) continue;
        const filter = r.era?.bref || r.era?.dbName || r.currentName;
        if (filter) out.push({ filter, teamId: r.teamId || null });
      }
      return dedupeTeams(out);
    };
    const teamsForDate = async (dateStr) => {
      if (!resolvedTeams.length && !franchiseInfo.mentions.length) return [];
      const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr || ''));
      const seasonStart = dm ? (Number(dm[2]) <= 7 ? Number(dm[1]) - 1 : Number(dm[1])) : null;
      const byExactDate = resolvedTeams.filter(t => t.matchedDates.includes(dateStr));
      if (byExactDate.length) {
        // Retain undated matchup teams alongside exact-date matches (e.g. "Lakers vs Celtics on 2022-06-16 and 2010-06-17")
        // and preserve every date binding when a franchise appears on multiple dates within the same era
        // (e.g. "Lakers 2008-06-17 vs Celtics 2008-06-17 and Lakers 2009-06-14 vs Magic 2009-06-14").
        const combined = [];
        for (const t of resolvedTeams) {
          if (t.matchedDates.includes(dateStr)) {
            combined.push(t);
          } else if (t.hasUndatedMention || !t.matchedDates.length) {
            const re = await resolveMentionsForDate([t.mention], dateStr, seasonStart);
            if (re.length) combined.push(re[0]);
          }
        }
        return dedupeTeams(combined);
      }
      // Re-resolve mentions against this specific game date so one mention spanning a relocation
      // or split (e.g. "Lakers 1960-03-16 and 1960-11-02" or "Hornets 2002-04-10 and 2002-11-01")
      // gets the right historical era code for each date instead of reusing an incompatible era.
      if (franchiseInfo.mentions.length) {
        const perDate = await resolveMentionsForDate(franchiseInfo.mentions, dateStr, seasonStart);
        if (perDate.length) return perDate;
      }
      if (seasonStart != null) {
        const byEra = resolvedTeams.filter(t => {
          const hi = t.to > t.from ? t.to : t.to + 1;
          return seasonStart >= t.from && seasonStart < hi;
        });
        if (byEra.length) return dedupeTeams(byEra);
      }
      return resolvedTeams.length ? dedupeTeams(resolvedTeams) : franchiseInfo.mentions.map(m => ({ filter: m, teamId: null }));
    };
    for (const date of dates.slice(0, 2)) {
      const focusDossier = dossiers[0]?.dossier;
      const focusPlayer = focusDossier?.player?.name || players[0]?.canonical || '';
      const focusId = focusDossier?.player?.personId;
      const brefForDate = explicitBref.find(u => u.type === 'box' && u.date === date);
      const dateTeams = await teamsForDate(date);
      const teamA = dateTeams[0]?.filter || brefForDate?.homeCode || '';
      const teamAId = dateTeams[0]?.teamId || null;
      const teamB = dateTeams[1]?.filter || '';
      const teamBId = dateTeams[1]?.teamId || null;

      let box = await gameBoxscore({
        date,
        ...(focusId ? { personId: focusId } : focusPlayer ? { player: focusPlayer } : {}),
        ...(teamA ? { team: teamA } : {}),
        ...(teamAId ? { teamId: teamAId } : {}),
        ...(teamB ? { opponent: teamB } : {}),
        ...(teamBId ? { opponentTeamId: teamBId } : {}),
      }).catch(() => null);

      // Retry by player + date alone if an extra mentioned team over-constrained the game lookup
      if (!box?.found && (focusId || focusPlayer) && (teamA || teamB)) {
        box = await gameBoxscore({
          date,
          ...(focusId ? { personId: focusId } : { player: focusPlayer }),
        }).catch(() => null);
      }
      // Retry by team + date if a non-boxscore player name over-constrained the lookup
      if (!box?.found && (teamA || brefForDate?.homeCode)) {
        const useFallbackBref = !teamA && !!brefForDate?.homeCode;
        box = await gameBoxscore({
          date,
          team: useFallbackBref ? brefForDate.homeCode : teamA,
          ...(!useFallbackBref && teamAId ? { teamId: teamAId } : {}),
          ...(teamB ? { opponent: teamB } : {}),
          ...(teamBId ? { opponentTeamId: teamBId } : {}),
        }).catch(() => null);
      }
      if (box?.found && box.multiple && box.games?.length && (teamA || brefForDate?.homeCode)) {
        const want = [brefForDate?.homeCode, ...dateTeams.map(t => t.filter)].filter(Boolean).map(fold);
        const pick = box.games.find(g => {
          const hay = fold(`${g.awayTeam} ${g.awayAbbr} ${g.homeTeam} ${g.homeAbbr} ${g.brefUrl || ''}`);
          return want.some(w => hay.includes(w));
        });
        if (pick?.gameId) box = await gameBoxscore({ gameId: pick.gameId }).catch(() => null);
      }

      // The live warehouse can lag a fixture. Try each mentioned team as
      // home while respecting the normal cache and BRef request budget.
      if (!box?.found && !brefForDate) {
        for (const home of [teamA, teamB].filter(code => /^[A-Z]{3}$/.test(code))) {
          const url = `https://www.basketball-reference.com/boxscores/${date.replaceAll('-', '')}0${home}.html`;
          brefBoxTargets.unshift({ url, type: 'box', focus: focusPlayer ? [focusPlayer] : [] });
        }
      }

      if (box?.found && box.game) {
        const g = box.game;
        const leaders = [];
        if (focusPlayer) {
          const hit = box.players?.find(pl => fold(pl.name).includes(fold(focusPlayer).split(' ').at(-1)));
          if (hit) leaders.push(hit);
        }
        if (!leaders.length && box.players?.length) {
          const homeTop = box.players.find(pl => pl.side === 'home');
          const awayTop = box.players.find(pl => pl.side === 'away');
          if (homeTop) leaders.push(homeTop);
          if (awayTop && awayTop !== homeTop) leaders.push(awayTop);
          if (!leaders.length) leaders.push(box.players[0]);
        }
        const line = leaders.map(l =>
          `${l.name} (${l.teamAbbr}): ${l.pts} PTS, ${l.reb ?? 0} REB, ${l.ast ?? 0} AST (${l.fgm}-${l.fga} FG${l.ftm != null && l.fta != null ? `, ${l.ftm}-${l.fta} FT` : ''})`
        ).join('; ');
        const winnerName = g.homeScore != null && g.awayScore != null
          ? (g.homeScore > g.awayScore ? g.homeTeam : g.awayTeam)
          : '';
        const oddsNote = g.betting?.winnerDecimalOdds
          ? ` Closing odds: ${winnerName} won at ${g.betting.winnerDecimalOdds}x decimal odds (home ${g.betting.homeDecimal ?? '?'}x, away ${g.betting.awayDecimal ?? '?'}x).`
          : '';
        push('NBA Warehouse',
          `NBA Warehouse exact box score (${g.date}, ${g.season ? g.season + ' ' : ''}${g.seasonType}): ${g.awayTeam} ${g.awayScore} at ${g.homeTeam} ${g.homeScore}.${oddsNote}${line ? ' ' + line + '.' : ''}`,
          g.brefUrl, 100);
        if (g.brefUrl) brefBoxTargets.unshift({ url: g.brefUrl, type: 'box', focus: focusPlayer ? [focusPlayer] : [], alias: '' });
      }
    }
  }

  // 3. Corroborate via Basketball-Reference (boxscores for all players first, then player pages; cache-first)
  const brefTargets = [...brefBoxTargets, ...brefPlayerTargets];
  let liveBudget = maxLiveBref;
  const seenUrls = new Set();
  for (const t of brefTargets) {
    if (!t.url || seenUrls.has(t.url) || liveBudget <= 0) continue;
    seenUrls.add(t.url);
    try {
      const page = await readBrefPage(t.url);
      if (!page.by?.includes('cached')) liveBudget--;
      const text = t.type === 'box'
        ? compactBrefBoxFact(page.parsed, t.focus)
        : compactBrefPlayerFact(page.parsed, t.alias);
      if (text) push('Basketball-Reference', text, page.url, 98);
    } catch {
      // Polite degradation: Warehouse record still stands
    }
  }

  return records;
}
