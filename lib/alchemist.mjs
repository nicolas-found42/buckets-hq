// Chain 2: Vault Story Alchemist (2-Stage Chained Jev + NBA Warehouse + Basketball-Reference).
// Stage 1: Mine Warehouse historical anomalies, upsets, MVP races, salaries & On This Day classics ->
//          single batched Jev request scoring cultureStory, debateHook, storyStrength (score), bestPillar.
// Stage 2: Code filters winners -> fetches Basketball-Reference verification for top winners ->
//          second Jev call assigns bestFormat and verifies factGrounds before surfacing ready-to-save pitches.
import { ask, validateAnswers } from './jev.mjs';
import { JEV_THRESHOLDS, Q } from './jev-prompts.mjs';
import { extractPlayerMentions, warehouseArchetypes, warehouseOnThisDay, warehouseRecords, warehouseStatus } from './warehouse.mjs';
import { createBrefBudget, getPlayerProfilesForNames, summarizeProfile } from './player-profile.mjs';
import { excerpt } from './review.mjs';
import { today } from './store.mjs';
import { getVaultCache, setVaultCache } from './db.mjs';
import { logDecision } from './decisions.mjs';

function buildCandidateCards(otd, scoring, upsets, mvps, salaries, extraPools = [], maxCards = 16) {
  const otdCards = (otd?.events || []).slice(0, 4).map(e => {
    const when = e.date || String(e.year || '');
    const bref = e.brefUrl || e.source || '';
    return {
      id: `otd-${when}-${e.title || 'evt'}`.replace(/\W+/g, '-').slice(0, 64),
      category: 'On This Day',
      headline: when ? `${when}: ${e.title}` : e.title,
      summary: e.detail,
      url: bref,
      brefUrl: bref,
      rawFields: null, // On This Day summaries come from pre-formatted event strings; require independent BRef for Jev verification
    };
  });
  const upsetCards = (upsets?.rows || []).slice(0, 4).map(u => {
    const detail = `${u.date} (${u.season}): ${u.winner} beat ${u.loser} ${u.score} as a ${u.underdogDecimal}x decimal underdog.`;
    return {
      id: `upset-${u.date}-${u.winner}`.replace(/\W+/g, '-'),
      category: 'Massive Upset',
      headline: `${u.date}: ${u.winner} stun ${u.loser} at ${u.underdogDecimal}x odds`,
      summary: detail,
      url: u.brefUrl || '',
      brefUrl: u.brefUrl || '',
      rawFields: { date: u.date, season: u.season, winner: u.winner, loser: u.loser, awayTeam: u.awayTeam, awayScore: u.awayScore, homeTeam: u.homeTeam, homeScore: u.homeScore, underdogDecimalOdds: u.underdogDecimal },
    };
  });
  const mvpCards = (mvps?.rows || []).slice(0, 3).map(m => {
    const detail = `${m.season} NBA MVP vote: #1 ${m.winner} (${m.winnerPts}) edged #2 ${m.runnerUp} (${m.runnerUpPts}) by just ${m.margin}.`;
    return {
      id: `mvp-${m.season}`.replace(/\W+/g, '-'),
      category: 'Closest MVP Race',
      headline: `${m.season} MVP Race: ${m.winner} edged ${m.runnerUp} by ${m.margin}`,
      summary: detail,
      url: m.winnerUrl || '',
      brefUrl: m.winnerUrl || '',
      rawFields: { season: m.season, winner: m.winner, winnerShare: m.winnerShare, runnerUp: m.runnerUp, runnerUpShare: m.runnerUpShare, gap: m.gap },
    };
  });
  const scoringCards = (scoring?.rows || []).slice(0, 4).map(s => {
    const fg = s.fgm != null && s.fga != null ? ` (${s.fgm}-${s.fga} FG)` : '';
    const detail = `${s.date} (${s.seasonType}): ${s.player} erupted for ${s.pts} PTS, ${s.reb ?? 0} REB, ${s.ast ?? 0} AST${fg} in ${s.matchup}.`;
    return {
      id: `score-${s.date}-${s.player}`.replace(/\W+/g, '-'),
      category: 'Scoring Explosion',
      headline: `${s.player}'s ${s.pts}-point eruption (${s.date})`,
      summary: detail,
      url: s.brefUrl || '',
      brefUrl: s.brefUrl || '',
      rawFields: { date: s.date, seasonType: s.seasonType, player: s.player, team: s.team, teamScore: s.teamScore, opponent: s.opponent, oppScore: s.oppScore, pts: s.pts, reb: s.reb, ast: s.ast, fgm: s.fgm, fga: s.fga },
    };
  });
  const salaryCards = (salaries?.rows || []).slice(0, 2).map(sal => {
    const detail = `${sal.season}: ${sal.player} (${sal.team}) earned $${Number(sal.salary).toLocaleString()} in single-season NBA salary.`;
    return {
      id: `sal-${sal.season}-${sal.player}`.replace(/\W+/g, '-'),
      category: 'Salary Snapshot',
      headline: `${sal.player}'s $${(sal.salary / 1e6).toFixed(1)}M season (${sal.season})`,
      summary: detail,
      url: sal.brefUrl || '',
      brefUrl: sal.brefUrl || '',
      rawFields: { season: sal.season, player: sal.player, team: sal.team, salaryUsd: sal.salary },
    };
  });

  // Interleave legacy and archetype pools round-robin so every populated category
  // (including the new archetypes) gets representation inside maxCards.
  const pools = [otdCards, upsetCards, mvpCards, scoringCards, salaryCards, ...extraPools]
    .map(p => [...p])
    .filter(p => p.length);
  const cards = [];
  while (cards.length < maxCards && pools.length) {
    for (let i = 0; i < pools.length && cards.length < maxCards;) {
      cards.push(pools[i].shift());
      if (!pools[i].length) pools.splice(i, 1);
      else i += 1;
    }
  }
  return cards;
}

export async function cachedPitches(dayKey = today().slice(5)) {
  return getVaultCache('pitches', dayKey, null);
}

/**
 * Runs the 2-stage Vault Story Alchemist chain.
 * Returns { day, generatedAt, model, pitches: [...], stats }.
 */
export async function mineVaultStories({ day = today().slice(5), limit = 6, useBref = true, jevAsk } = {}) {
  const st = await warehouseStatus().catch(() => ({ available: false }));
  if (!st?.available) {
    return { day, available: false, pitches: [], error: 'NBA Warehouse is not available.' };
  }
  const [otd, scoring, upsets, mvps, salaries, steals, risers, tdMonsters, fiveByFive] = await Promise.all([
    warehouseOnThisDay(day).catch(() => ({ events: [] })),
    warehouseRecords('top_scoring', 8).catch(() => ({ rows: [] })),
    warehouseRecords('upsets', 8).catch(() => ({ rows: [] })),
    warehouseRecords('mvp_races', 6).catch(() => ({ rows: [] })),
    warehouseRecords('salaries', 4).catch(() => ({ rows: [] })),
    warehouseArchetypes('draft_steals', 3).catch(() => ({ rows: [] })),
    warehouseArchetypes('playoff_risers', 3).catch(() => ({ rows: [] })),
    warehouseArchetypes('triple_double_monsters', 3).catch(() => ({ rows: [] })),
    warehouseArchetypes('five_by_five', 2).catch(() => ({ rows: [] })),
  ]);
  const extraPools = [
    (steals?.rows || []).slice(0, 2).map(x => ({
      id: `steal-${x.draftYear}-${x.player}`.replace(/\W+/g, '-'),
      category: 'Draft Steal',
      headline: `Drafted #${x.pick} in ${x.draftYear}: ${x.player} (${x.allStars}× All-Star${x.mvps ? `, ${x.mvps}× MVP` : ''})`,
      summary: `${x.player} was selected #${x.pick} overall in ${x.draftYear}${x.team ? ` by ${x.team}` : ''} and went on to average ${x.careerPpg} PPG across ${x.careerGames} games (${x.allStars}× All-Star${x.mvps ? `, ${x.mvps}× MVP` : ''}).`,
      url: x.brefUrl || '', brefUrl: x.brefUrl || '', rawFields: x,
    })),
    (risers?.rows || []).slice(0, 2).map(x => ({
      id: `riser-${x.player}`.replace(/\W+/g, '-'),
      category: 'Playoff Riser',
      headline: `${x.player} jumped +${x.diff} PPG in the playoffs (${x.regPpg} → ${x.poPpg})`,
      summary: `Across ${x.poGames} career playoff games, ${x.player} elevated from ${x.regPpg} regular-season PPG to ${x.poPpg} playoff PPG (+${x.diff} PPG).`,
      url: x.brefUrl || '', brefUrl: x.brefUrl || '', rawFields: x,
    })),
    (tdMonsters?.rows || []).slice(0, 2).map(x => ({
      id: `td-${x.date}-${x.player}`.replace(/\W+/g, '-'),
      category: 'Triple-Double Monster',
      headline: `${x.player}'s ${x.pts}/${x.reb}/${x.ast} triple-double (${x.date})`,
      summary: `${x.date} (${x.seasonType}): ${x.player} (${x.team}) posted ${x.pts} PTS, ${x.reb} REB, ${x.ast} AST vs ${x.opponent}.`,
      url: x.brefUrl || '', brefUrl: x.brefUrl || '', rawFields: x,
    })),
    (fiveByFive?.rows || []).slice(0, 1).map(x => ({
      id: `5x5-${x.date}-${x.player}`.replace(/\W+/g, '-'),
      category: '5×5 Club',
      headline: `${x.player}'s 5×5 night: ${x.pts}p/${x.reb}r/${x.ast}a/${x.stl}s/${x.blk}b (${x.date})`,
      summary: `${x.date}: ${x.player} (${x.team}) recorded an official 5×5 vs ${x.opponent} with ${x.pts} PTS, ${x.reb} REB, ${x.ast} AST, ${x.stl} STL, ${x.blk} BLK.`,
      url: x.brefUrl || '', brefUrl: x.brefUrl || '', rawFields: x,
    })),
  ];
  const cards = buildCandidateCards(otd, scoring, upsets, mvps, salaries, extraPools, 16);
  if (!cards.length) return { day, available: true, pitches: [] };

  const fn = jevAsk || (process.env.OPENROUTER_API_KEY ? ask : null);
  if (!fn) {
    // Graceful offline deterministic preview when no Jev key is configured (same pitch shape as Jev path)
    const pitches = cards.slice(0, limit).map(c => ({
      id: c.id,
      category: c.category,
      title: c.headline,
      body: c.summary + (c.brefUrl ? `\n\nSource: ${c.brefUrl}` : ''),
      pillar: c.category === 'On This Day' ? 'history' : 'talk',
      format: c.category === 'On This Day' ? 'White Pages' : 'Long Distance',
      url: c.brefUrl || '',
      brefVerified: false,
      grounded: 'warehouse',
      groundScore: null,
      scores: null,
    }));
    return { day, available: true, jevChecked: false, pitches };
  }

  // Stage 1: Single batched Jev call evaluating cultureStory + debateHook + storyStrength (score) + bestPillar
  const q1 = {};
  cards.forEach((c, i) => {
    const compact = `${c.category}: ${c.summary}`;
    q1[`cult_${i}`] = Q.cultureStory(compact);
    q1[`deb_${i}`] = Q.debateHook(compact);
    q1[`str_${i}`] = Q.storyStrength(compact);
    q1[`pil_${i}`] = Q.bestPillar(compact);
  });
  const r1 = await fn({ domain: 'Buckets HQ NBA Instagram editorial pitch screening.' }, q1, { signal: AbortSignal.timeout(25000) });
  validateAnswers(q1, r1.answers);

  // Code truth table: rank by weighted composite score & filter weak trivia
  const scored = cards.map((c, i) => {
    const cult = r1.answers[`cult_${i}`].noul;
    const deb = r1.answers[`deb_${i}`].noul;
    const str = r1.answers[`str_${i}`].score; // 0..3
    const pillar = r1.answers[`pil_${i}`].choice;
    const composite = Number(((str / 3) * 0.45 + cult * 0.35 + deb * 0.20).toFixed(3));
    return { ...c, pillar, scores: { culture: Number(cult.toFixed(2)), debate: Number(deb.toFixed(2)), strength: Number(str.toFixed(2)), composite } };
  }).filter(x => x.scores.culture >= JEV_THRESHOLDS.cultureKeep || x.scores.debate >= JEV_THRESHOLDS.argueBoost)
    .sort((a, b) => b.scores.composite - a.scores.composite);

  const winners = (scored.length ? scored : cards.slice(0, limit).map((c, i) => ({
    ...c, pillar: r1.answers[`pil_${i}`].choice,
    scores: {
      culture: Number(r1.answers[`cult_${i}`].noul.toFixed(2)),
      debate: Number(r1.answers[`deb_${i}`].noul.toFixed(2)),
      strength: Number(r1.answers[`str_${i}`].score.toFixed(2)),
      composite: Number(((r1.answers[`str_${i}`].score / 3) * 0.45 + r1.answers[`cult_${i}`].noul * 0.35 + r1.answers[`deb_${i}`].noul * 0.20).toFixed(3)),
    },
  }))).slice(0, limit);

  // Shared live Basketball-Reference fetch budget across profile hydration & Stage 2 verification
  const brefBudget = useBref ? createBrefBudget(2) : null;

  // Hydrate unified multi-source Player Profiles onto winning Alchemist pitches
  const winnerPlayers = [...new Set(winners.flatMap(w => extractPlayerMentions(`${w.headline} ${w.summary}`).resolved.map(r => r.canonical)))];
  const winnerProfiles = winnerPlayers.length
    ? await getPlayerProfilesForNames(winnerPlayers, { maxPlayers: 6, includeWeb: false, includeBref: useBref, brefBudget }).catch(() => [])
    : [];
  const profileByName = new Map(winnerProfiles.map(prof => [prof.name.toLowerCase(), summarizeProfile(prof)]));

  // Code middle step: enrich top winners with cache-first Basketball-Reference corroboration (shared live budget)
  for (const w of winners) {
    if (!w.brefUrl || !brefBudget || brefBudget.remaining <= 0) continue;
    try {
      const page = await brefBudget.run(w.brefUrl);
      if (!page) continue;
      w.brefVerified = true;
      w.brefExcerpt = excerpt(page.text, w.summary);
    } catch {
      w.brefVerified = false;
    }
  }

  // Stage 2: Second Jev call -> bestFormat + non-circular factGrounds gate against independent BRef or raw Warehouse columns
  const q2 = {};
  winners.forEach((w, i) => {
    const rawRec = w.rawFields ? `NBA Warehouse structured fields: ${JSON.stringify(w.rawFields)}` : '';
    q2[`fmt_${i}`] = Q.bestFormat(w.headline, w.brefExcerpt || rawRec || w.summary);
    // Only run factGrounds when independent BRef text or independent structured raw columns exist (never self-check identical prose)
    const groundSource = w.brefExcerpt ? `Basketball-Reference box score excerpt:\n${w.brefExcerpt}` : rawRec;
    if (groundSource) q2[`grd_${i}`] = Q.factGrounds(w.summary, groundSource);
  });
  const r2 = await fn({ domain: 'Buckets HQ series format selection and independent fact grounding.' }, q2, { signal: AbortSignal.timeout(25000) });
  validateAnswers(q2, r2.answers);

  const pitches = winners.map((w, i) => {
    const fmt = r2.answers[`fmt_${i}`];
    const grd = r2.answers[`grd_${i}`];
    const ok = !!grd && grd.choice === 'supports' && (grd.probabilities.supports || 0) >= JEV_THRESHOLDS.factSupport;
    const brefConfirmed = !!(w.brefExcerpt && ok);
    const mentioned = extractPlayerMentions(`${w.headline} ${w.summary}`).resolved.map(r => r.canonical);
    const profiles = mentioned.map(n => profileByName.get(n.toLowerCase())).filter(Boolean);
    const extraLinks = profiles.flatMap(pr => [
      pr.wikipediaUrl && `Wikipedia (${pr.name}): ${pr.wikipediaUrl}`,
      pr.topNews?.[0]?.url && `${pr.topNews[0].source} (${pr.name}): ${pr.topNews[0].url}`,
    ].filter(Boolean));
    return {
      id: w.id,
      category: w.category,
      title: w.headline,
      body: [w.summary, w.brefUrl ? `Source: ${w.brefUrl}` : '', ...extraLinks].filter(Boolean).join('\n\n'),
      pillar: w.pillar,
      format: fmt.choice,
      url: w.brefUrl || '',
      brefVerified: brefConfirmed,
      grounded: !grd ? 'warehouse' : brefConfirmed ? 'verified' : (ok ? 'warehouse-verified' : grd.choice),
      groundScore: grd ? Number((grd.probabilities[grd.choice] || 0).toFixed(2)) : null,
      scores: w.scores,
      playerProfiles: profiles,
    };
  });

  const out = {
    day,
    available: true,
    jevChecked: true,
    generatedAt: new Date().toISOString(),
    model: r1.model,
    cost: Number(((r1.cost || 0) + (r2.cost || 0)).toFixed(6)),
    screened: cards.length,
    pitches,
  };
  try { setVaultCache('pitches', day, out); } catch { /* ignore */ }
  await logDecision({
    question: `Vault Story Alchemist (${day}): screen ${cards.length} NBA Warehouse candidates`,
    picked: `${pitches.length} pitches (${pitches.filter(x => x.grounded === 'verified').length} verified)`,
    tool: 'jev-alchemist',
  }).catch(() => {});
  return out;
}
