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
        sum(pts) points, sum(pts)/sum(g) ppg, sum(ws) wins,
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


def comparisons(con, pid):
    # Distances use basketball units and two points on the minute/age curve.
    scales = dict(scoring=8, boards=4, creation=3, efficiency=.05, rate=.08, rating=6, age_center=4, peak_age=5)
    distances = ', '.join(f'abs(c.{k}-p.{k})/{v} AS {k}' for k, v in scales.items())
    squared = '+'.join(f'{k}*{k}' for k in scales)
    peers = rows(con, SEASONS + f"""
      , distances AS (
        SELECT c.pid,c.player,c.debut,c.finale,{distances}
        FROM career c JOIN career p ON c.pid <> p.pid
        WHERE p.pid=? AND c.games >= least(200,p.games)
      )
      SELECT *, round(100/(1+sqrt(({squared})/8)),1) similarity FROM distances
      WHERE similarity IS NOT NULL ORDER BY similarity DESC,pid LIMIT 5
    """, pid)
    for peer in peers:
        peer['shared'] = min(scales, key=peer.get)
        peer['different'] = max(scales, key=peer.get)
    return peers


def player_ledger(con, real, params):
    pid = int(params['personId'])
    games = rows(con, """
      SELECT g.season_start+1 yr, g.game_date::VARCHAR AS date, g.season_type AS scope,
             coalesce(b.source_key,t.season_abbreviation, t.season_team_name, p.team_id::VARCHAR) tm,
             p.team_id franchise, coalesce(o.season_abbreviation,o.season_team_name) opponent,
             p.opponent_team_id rival, g.game_label stage, p.is_win won,
             p.num_minutes mp, p.fgm fg, p.fga, p.ftm ft, p.fta, p.reb trb,
             p.assists ast, p.fouls_personal pf, p.points pts, p.fg3m threes
      FROM core.fact_player_game_stats p JOIN core.dim_game g USING(game_id)
      LEFT JOIN (SELECT team_id,season_end_year,min(source_key) source_key FROM core.team_source_id
                 WHERE source_system='basketball_reference' AND league IN ('NBA','BAA') GROUP BY 1,2) b
        ON b.team_id=p.team_id AND b.season_end_year=g.season_start+1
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
    return result
