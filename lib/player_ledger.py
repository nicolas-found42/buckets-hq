"""Fixed read-only Stats Vault queries. Seasons use the year in which they end."""
from datetime import datetime, timezone
import os


def rows(con, sql, pid):
    result = con.execute(sql, [pid])
    names = [c[0] for c in result.description]
    return [dict(zip(names, row)) for row in result.fetchall()]


# Keep individual stints, never the overlapping 2TM / 3TM totals. Aggregate
# before ranking so a trade doesn't give one player multiple league positions.
SEASONS = """
WITH stints AS (
 SELECT t.person_id pid, t.season_end_year yr, t.source_team_abbrev tm, t.team_id franchise,
        t.player_name player, t.pos, t.age, t.g, t.mp, t.fg, t.fga, t.ft, t.fta, t.trb, t.ast, t.pf, t.pts, t.x3p threes,
        try_cast(a.per as double) per, a.ws, a.ows, a.dws, s.pace, s.w, s.l,
        sum(t.pts) over team team_pts, sum(t.trb) over team team_trb, sum(t.ast) over team team_ast,
        (SELECT avg(pace) FROM raw.fact_bref_team_season_summary l WHERE l.season_end_year=t.season_end_year AND l.league=t.league AND l.source_team_abbrev IS NOT NULL) lg_pace,
        sum(t.pts) over season / nullif(2*(sum(t.fga) over season + .44*sum(t.fta) over season),0) lg_ts,
        sum(t.fg) over season / nullif(sum(t.fga) over season,0) lg_fg,
        sum(t.ft) over season / nullif(sum(t.fta) over season,0) lg_ft
 FROM raw.fact_bref_player_season_totals t
 LEFT JOIN raw.fact_bref_player_season_advanced a
 USING (bref_player_id,season_end_year,source_team_abbrev,league,is_playoffs)
 LEFT JOIN raw.fact_bref_team_season_summary s
 USING (season_end_year,source_team_abbrev,league)
 WHERE t.league IN ('NBA','BAA') AND NOT t.is_playoffs AND t.g > 0
   AND NOT regexp_matches(t.source_team_abbrev, '^([0-9]+TM|TOT)$')
 WINDOW team AS (PARTITION BY t.season_end_year,t.source_team_abbrev),
        season AS (PARTITION BY t.season_end_year)
), annual AS (
 SELECT pid, yr, max(player) player, max(age) age, sum(g) g, sum(mp) mp,
        sum(pts) pts, sum(trb) trb, sum(ast) ast, sum(ws) ws, sum(dws) dws,
        sum(mp*per)/nullif(sum(mp),0) per, sum(mp*pace)/48 poss,
        sum(pts)/nullif(2*(sum(fga)+.44*sum(fta)),0) ts, max(lg_ts) lg_ts
 FROM stints WHERE pid IS NOT NULL GROUP BY pid, yr
), ranks AS (
 SELECT pid, yr, count(*) over season cohort,
        rank() over (season ORDER BY pts/g DESC) pts_rank,
        rank() over (season ORDER BY trb/g DESC) trb_rank,
        rank() over (season ORDER BY ast/g DESC) ast_rank,
        rank() over (season ORDER BY ts DESC) ts_rank,
        rank() over (season ORDER BY per DESC) per_rank,
        rank() over (season ORDER BY ws DESC) ws_rank,
        rank() over (season ORDER BY ws/nullif(mp,0) DESC) rate_rank,
        rank() over (season ORDER BY dws DESC) defense_rank,
        rank() over (season ORDER BY mp DESC) minutes_rank
 FROM annual WINDOW season AS (PARTITION BY yr)
), career AS (
 SELECT pid, max(player) player, min(yr) debut, max(yr) finale, sum(g) games,
        sum(pts) points, sum(pts)/sum(g) ppg, sum(trb)/sum(g) rpg, sum(ast)/sum(g) apg,
        sum(ws) wins,
        75*sum(pts)/nullif(sum(poss),0) scoring, 75*sum(trb)/nullif(sum(poss),0) boards,
        75*sum(ast)/nullif(sum(poss),0) creation, sum((ts-lg_ts)*mp)/nullif(sum(mp),0) efficiency,
        48*sum(ws)/nullif(sum(mp),0) rate, sum(per*mp)/nullif(sum(mp),0) rating,
        sum(age*mp)/nullif(sum(mp),0) age_center, arg_max(age,mp) peak_age
 FROM annual GROUP BY pid
), leaders AS (
 SELECT *, rank() over (ORDER BY points DESC) points_rank,
        rank() over (ORDER BY CASE WHEN games>=400 OR points>=10000 THEN ppg END DESC) ppg_rank, rank() over (ORDER BY wins DESC) wins_rank
 FROM career WHERE games>=1
)
"""


def _round(v, d=1):
    return None if v is None else round(float(v), d)


def _career_card(row):
    return dict(
        games=int(row['games']) if row.get('games') is not None else None,
        points=int(row['points']) if row.get('points') is not None else None,
        ppg=_round(row.get('ppg'), 1),
        rpg=_round(row.get('rpg'), 1),
        apg=_round(row.get('apg'), 1),
        pts75=_round(row.get('raw_scoring'), 1),
        trb75=_round(row.get('raw_boards'), 1),
        ast75=_round(row.get('raw_creation'), 1),
        rts=_round(row.get('raw_efficiency') * 100, 1) if row.get('raw_efficiency') is not None else None,
        ws48=_round(row.get('raw_rate'), 3),
        per=_round(row.get('raw_rating'), 1),
        ws=_round(row.get('wins'), 1),
        ageCenter=_round(row.get('raw_age_center'), 1),
        peakAge=_round(row.get('raw_peak_age'), 0),
        debut=row.get('debut'),
        finale=row.get('finale'),
    )


def comparisons(con, pid):
    # Distances use basketball units and two points on the minute/age curve.
    scales = dict(scoring=8, boards=4, creation=3, efficiency=.05, rate=.08, rating=6, age_center=4, peak_age=5)
    distances = ', '.join(f'abs(c.{k}-p.{k})/{v} AS {k}' for k, v in scales.items())
    squared = '+'.join(f'{k}*{k}' for k in scales)
    raw_cols = (
        'c.games, c.points, c.ppg, c.rpg, c.apg, c.wins, '
        'c.scoring AS raw_scoring, c.boards AS raw_boards, c.creation AS raw_creation, '
        'c.efficiency AS raw_efficiency, c.rate AS raw_rate, c.rating AS raw_rating, '
        'c.age_center AS raw_age_center, c.peak_age AS raw_peak_age'
    )
    peers = rows(con, SEASONS + f"""
      , distances AS (
        SELECT c.pid,c.player,c.debut,c.finale,{distances},{raw_cols}
        FROM career c JOIN career p ON c.pid <> p.pid
        WHERE p.pid=? AND c.games >= least(200,p.games)
      )
      SELECT *, round(100/(1+sqrt(({squared})/8)),1) similarity FROM distances
      WHERE similarity IS NOT NULL
      QUALIFY row_number() OVER (ORDER BY similarity DESC,pid)<=5
         OR row_number() OVER (ORDER BY scoring*scoring+boards*boards+creation*creation, similarity DESC,pid)<=5
         OR row_number() OVER (ORDER BY efficiency, similarity DESC,pid)<=5
         OR row_number() OVER (ORDER BY age_center*age_center+peak_age*peak_age, similarity DESC,pid)<=5
      ORDER BY similarity DESC,pid
    """, pid)
    peer_ids = [int(peer['pid']) for peer in peers if peer.get('pid') is not None]
    bio_map = {}
    team_map = {}
    honor_map = {}
    h2h_map = {}
    if peer_ids:
        placeholders = ','.join(['?'] * len(peer_ids))
        for r in con.execute(f"""
            SELECT s.person_id, b.primary_position, b.height_inches, b.body_weight_lbs,
                   b.colleges, b.is_hall_of_fame, b.bref_player_id
            FROM raw.dim_bref_player b JOIN core.person_source_id s ON s.source_key=b.bref_player_id
            WHERE s.source_system='basketball_reference' AND s.person_id IN ({placeholders})
            ORDER BY s.match_confidence DESC
        """, peer_ids).fetchall():
            if r[0] not in bio_map:
                bio_map[r[0]] = dict(
                    position=r[1], heightInches=r[2], weightLbs=r[3],
                    colleges=r[4], isHof=bool(r[5]), brefId=r[6],
                )
        for r in con.execute(f"""
            SELECT person_id, source_team_abbrev, sum(g) g
            FROM raw.fact_bref_player_season_totals
            WHERE person_id IN ({placeholders}) AND league IN ('NBA','BAA') AND NOT is_playoffs
              AND NOT regexp_matches(source_team_abbrev, '^([0-9]+TM|TOT)$')
            GROUP BY 1, 2 ORDER BY 1, g DESC
        """, peer_ids).fetchall():
            team_map.setdefault(r[0], []).append(r[1])
        for r in con.execute(f"""
            SELECT person_id,
                   countif(lower(honor) LIKE '%all-star%') AS all_stars,
                   countif(lower(honor) = 'nba mvp' OR lower(honor) = 'mvp') AS mvps,
                   countif(lower(honor) LIKE '%all-nba%') AS all_nba
            FROM core.fact_player_honor
            WHERE person_id IN ({placeholders}) AND (league IS NULL OR league='NBA')
            GROUP BY 1
        """, peer_ids).fetchall():
            honor_map[r[0]] = dict(allStars=int(r[1] or 0), mvps=int(r[2] or 0), allNba=int(r[3] or 0))
        for r in con.execute(f"""
            SELECT b.person_id, count(*) games,
                   countif(a.is_win) wins,
                   avg(a.points) a_ppg, avg(b.points) b_ppg
            FROM core.fact_player_game_stats a
            JOIN core.fact_player_game_stats b ON a.game_id = b.game_id AND a.team_id <> b.team_id
            JOIN core.dim_game g ON a.game_id=g.game_id
            WHERE g.season_type IN ('Regular','Playoffs') AND a.person_id = ? AND b.person_id IN ({placeholders})
              AND (a.participation_status='played' OR a.num_minutes>0 OR a.points>0)
              AND (b.participation_status='played' OR b.num_minutes>0 OR b.points>0)
            GROUP BY 1
        """, [pid] + peer_ids).fetchall():
            h2h_map[r[0]] = dict(
                games=int(r[1]), wins=int(r[2]), losses=int(r[1]) - int(r[2]),
                playerPpg=_round(r[3], 1), peerPpg=_round(r[4], 1),
            )
    for peer in peers:
        ordered = sorted(scales, key=lambda k: peer[k] if peer.get(k) is not None else 999)
        peer['shared'] = ordered[0]
        peer['different'] = ordered[-1]
        peer['sharedTop'] = ordered[:3]
        peer['differentTop'] = list(reversed(ordered[-2:]))
        peer['dims'] = {k: _round(peer.get(k), 6) for k in scales}
        card = _career_card(peer)
        card.update(bio_map.get(peer['pid'], {}))
        card['teams'] = team_map.get(peer['pid'], [])[:6]
        card.update(honor_map.get(peer['pid'], {'allStars': 0, 'mvps': 0, 'allNba': 0}))
        peer['career'] = card
        peer['h2h'] = h2h_map.get(peer['pid'])
        for drop in ('games', 'points', 'ppg', 'rpg', 'apg', 'wins',
                     'raw_scoring', 'raw_boards', 'raw_creation', 'raw_efficiency',
                     'raw_rate', 'raw_rating', 'raw_age_center', 'raw_peak_age'):
            peer.pop(drop, None)
    return peers


def target_career_card(con, pid):
    out = rows(con, SEASONS + """
      SELECT pid, debut, finale, games, points, ppg, rpg, apg, wins,
             scoring AS raw_scoring, boards AS raw_boards, creation AS raw_creation,
             efficiency AS raw_efficiency, rate AS raw_rate, rating AS raw_rating,
             age_center AS raw_age_center, peak_age AS raw_peak_age
      FROM career WHERE pid=? LIMIT 1
    """, pid)
    return _career_card(out[0]) if out else None


def frequent_connections(con, pid):
    # Aggregate the same appearances for the season history and the career
    # totals. One pair can be teammates and opponents in the same season.
    records = rows(con, """
      WITH seasons AS (
        SELECT b.person_id pid, max(dp.display_name) AS player, a.team_id=b.team_id AS together,
               g.season_start+1 yr, count(*) games, countif(a.is_win) wins,
               countif(g.season_type='Playoffs') playoffs,
               sum(a.points) pts_a, count(a.points) n_a, sum(b.points) pts_b, count(b.points) n_b
        FROM core.fact_player_game_stats a
        JOIN core.fact_player_game_stats b ON a.game_id=b.game_id AND b.person_id<>a.person_id
        JOIN core.dim_game g ON g.game_id=a.game_id
        JOIN core.dim_person dp ON dp.person_id=b.person_id
        WHERE a.person_id=? AND g.season_type IN ('Regular','Playoffs')
          AND a.team_id IS NOT NULL AND b.team_id IS NOT NULL
          AND (a.participation_status='played' OR a.num_minutes>0 OR a.points>0)
          AND (b.participation_status='played' OR b.num_minutes>0 OR b.points>0)
        GROUP BY 1,3,4
      ), pairs AS (
        SELECT pid, max(player) AS name, together, sum(games) games, sum(wins) wins,
               min(yr) first_yr, max(yr) last_yr, sum(playoffs) playoff_games,
               round(sum(pts_a)/nullif(sum(n_a),0),1) player_ppg, sum(pts_b)/nullif(sum(n_b),0) other_ppg,
               list(struct_pack(yr:=yr, games:=games, playoffs:=playoffs, wins:=wins) ORDER BY yr) seasons
        FROM seasons GROUP BY pid,together
      )
      SELECT * FROM pairs WHERE together OR other_ppg>=14 OR playoff_games>=4
      QUALIFY row_number() OVER (PARTITION BY together ORDER BY
        CASE WHEN together THEN games ELSE playoff_games END DESC, games DESC, other_ppg DESC, pid)<=6
      ORDER BY together DESC, CASE WHEN together THEN games ELSE playoff_games END DESC, games DESC, other_ppg DESC, pid
    """, pid)
    teammates, opponents = [], []
    for record in records:
        together = record.pop('together')
        record['teammate_ppg' if together else 'opp_ppg'] = _round(record.pop('other_ppg'))
        (teammates if together else opponents).append(record)
    return teammates, opponents


def player_ledger(con, real, params):
    pid = int(params['personId'])
    games = rows(con, """
      SELECT g.game_id AS "gameId", g.season_start+1 yr, g.game_date::VARCHAR AS date, g.season_type AS scope,
             coalesce(t.season_team_name,tp.display_name) AS team,
             coalesce(o.season_team_name,op.display_name) AS "opponentName",
             coalesce(b.source_key,t.season_abbreviation, t.season_team_name, p.team_id::VARCHAR) tm,
             p.team_id franchise, coalesce(o.season_abbreviation,o.season_team_name) opponent,
             p.opponent_team_id rival, g.game_label stage, p.is_win won,
             p.num_minutes mp, p.fgm fg, p.fga, p.ftm ft, p.fta, p.reb trb,
             p.assists ast, p.fouls_personal pf, p.points pts, p.fg3m threes
      FROM core.fact_player_game_stats p JOIN core.dim_game g USING(game_id)
      LEFT JOIN (SELECT team_id,season_end_year,min(source_key) source_key FROM core.team_source_id
                 WHERE source_system='basketball_reference' AND league IN ('NBA','BAA') GROUP BY 1,2) b
        ON b.team_id=p.team_id AND b.season_end_year=g.season_start+1
      LEFT JOIN core.dim_team tp ON tp.team_id=p.team_id
      LEFT JOIN core.dim_team op ON op.team_id=p.opponent_team_id
      LEFT JOIN core.game_team_labels t ON t.game_id=g.game_id AND t.team_id=p.team_id
      LEFT JOIN core.game_team_labels o ON o.game_id=g.game_id AND o.team_id=p.opponent_team_id
      WHERE p.person_id=? AND g.season_type IN ('Regular','Playoffs')
        AND (p.participation_status='played' OR p.num_minutes>0 OR p.points>0
             OR p.fga>0 OR p.reb>0 OR p.assists>0 OR p.fouls_personal>0 OR p.fta>0)
      ORDER BY g.game_date LIMIT 3500
    """, pid)
    result = dict(games=games, through=datetime.fromtimestamp(os.stat(real).st_mtime, timezone.utc).isoformat())
    result['names'] = [r[0] for r in con.execute(
        'SELECT DISTINCT display_name FROM core.dim_person WHERE display_name IS NOT NULL LIMIT 20000'
    ).fetchall()]
    result['moves'] = rows(con, """
      SELECT DISTINCT transaction_date::VARCHAR AS date, kind, description
      FROM core.fact_transaction JOIN core.bridge_transaction_party USING(transaction_id)
      WHERE person_id=? AND league IN ('NBA','BAA') ORDER BY date LIMIT 300
    """, pid)
    result['honors'] = rows(con, """
      SELECT DISTINCT season_end_year yr,honor,honor_team FROM core.fact_player_honor
      WHERE person_id=? AND (league IS NULL OR league='NBA') ORDER BY yr LIMIT 150
    """, pid)
    result['votes'] = rows(con, """
      SELECT * EXCLUDE(pid) FROM (
        SELECT person_id pid, season_end_year yr, share, winner,
               rank() over (partition by season_end_year order by pts_won desc) place
        FROM core.fact_award_vote WHERE award='nba mvp'
      ) WHERE pid=? ORDER BY yr LIMIT 50
    """, pid)
    result['jerseys'] = [r[0] for r in con.execute("""
      SELECT jersey_number FROM core.bridge_player_team_season
      WHERE person_id=? AND jersey_number IS NOT NULL GROUP BY 1 ORDER BY count(*) DESC LIMIT 20
    """, [pid]).fetchall()]
    result['bio'] = next(iter(rows(con, """
      SELECT b.primary_position,b.height_inches,b.body_weight_lbs,b.colleges,b.is_hall_of_fame,b.bref_player_id
      FROM raw.dim_bref_player b JOIN core.person_source_id s ON s.source_key=b.bref_player_id
      WHERE s.source_system='basketball_reference' AND s.person_id=? ORDER BY match_confidence DESC LIMIT 1
    """, pid)), {})
    result['stints'] = rows(con, SEASONS + """
      SELECT s.*,r.* EXCLUDE(pid,yr),l.points_rank,CASE WHEN l.games>=400 OR l.points>=10000 THEN l.ppg_rank END ppg_rank,l.wins_rank
      FROM stints s JOIN ranks r USING(pid,yr) JOIN leaders l USING(pid)
      WHERE s.pid=? ORDER BY yr,tm LIMIT 150
    """, pid)
    # Postseason and seasons beyond the BRef snapshot still have team boxes.
    result['context'] = rows(con, """
      WITH teams AS (
        SELECT g.season_start+1 yr, g.season_type AS scope, t.team_id franchise,
          countif(t.is_win) w, countif(not t.is_win) l,
          coalesce(avg(t.pace),avg(t.fga + .44*t.fta - t.oreb + t.tov)) pace,
          sum(t.pts) team_pts, sum(t.reb) team_trb, sum(t.ast) team_ast,
          sum(t.fga) fga, sum(t.fta) fta, sum(t.fgm) fg, sum(t.ftm) ft,
          countif(t.fga>0 AND t.fta IS NOT NULL) complete, count(*) boxes
        FROM core.fact_team_game_stats t JOIN core.dim_game g USING(game_id)
        WHERE g.season_type in ('Regular','Playoffs') GROUP BY 1,2,3
      ), context AS (
        SELECT *, avg(pace) over season lg_pace,
          CASE WHEN sum(complete) over season=sum(boxes) over season THEN sum(team_pts) over season / nullif(2*(sum(fga) over season+.44*sum(fta) over season),0) END lg_ts,
          sum(fg) over season/nullif(sum(fga) over season,0) lg_fg,
          sum(ft) over season/nullif(sum(fta) over season,0) lg_ft
        FROM teams WINDOW season AS (PARTITION BY yr,scope)
      )
      SELECT * EXCLUDE(fg,ft,fga,fta) FROM context WHERE (yr,scope,franchise) IN
        (SELECT (season_start+1,season_type,team_id) FROM core.fact_player_game_stats
         JOIN core.dim_game USING(game_id) WHERE person_id=?) LIMIT 300
    """, pid)
    result['comps'] = comparisons(con, pid)
    result['targetCareer'] = target_career_card(con, pid)
    result['teammates'], result['opponents'] = frequent_connections(con, pid)
    return result


def scoring_evidence(con, _real, params):
    """Inputs for a career estimate plus independent coverage checks."""
    players = []
    for pid in params['ids']:
        stints = rows(con, SEASONS + """
          SELECT yr,tm,player,g,pts,mp,pace FROM stints
          WHERE pid=? ORDER BY yr,tm
        """, int(pid))
        logs = con.execute("""
          SELECT count(*), sum(coalesce(p.points,0))
          FROM core.fact_player_game_stats p JOIN core.dim_game g USING(game_id)
          WHERE p.person_id=? AND g.season_type='Regular'
          AND (coalesce(p.num_minutes,0)>0 OR coalesce(p.points,0)>0 OR coalesce(p.fga,0)>0
               OR coalesce(p.reb,0)>0 OR coalesce(p.assists,0)>0)
        """, [int(pid)]).fetchone()
        players.append(dict(pid=pid, stints=stints, logs=dict(games=logs[0], points=logs[1])))
    return players
