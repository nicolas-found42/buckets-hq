#!/usr/bin/env python3
"""Warm read-only DuckDB 2.0.0 worker & polite fcntl-locked Basketball-Reference fetcher.

Speaks newline-delimited JSON on stdin/stdout:
  Request:  {"id": 1, "action": "player_dossier", "params": {...}}
  Response: {"id": 1, "ok": true, "result": {...}} | {"id": 1, "ok": false, "error": "..."}

Safety guarantees:
  * Keeps Python + duckdb imported in memory, but NEVER holds a DuckDB handle open across idle time.
    Every DB request acquires a non-blocking shared flock on the warehouse's .warehouse.lock (with
    short bounded backoff), opens read_only=True on os.path.realpath(db_path), runs one fixed
    parameterized query batch, and closes in finally before returning.
  * Zero raw SQL accepted from callers. Every query has hard LIMIT caps and parameterized inputs.
  * Basketball-Reference fetches share fcntl.flock on .lock + .last_request (>= 3.1s spacing),
    honor robots.txt + hard disallow rules, persist a cross-process .blocked_until cooldown on
    HTTP 429/403 or challenge pages, validate redirects manually (<=2 hops on www.basketball-reference.com),
    read shared nba-warehouse cache read-only, and write new Buckets HQ fetches atomically to local cache.
"""
from __future__ import annotations

import errno
import fcntl
import hashlib
import json
import os
import re
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
import urllib.robotparser
from pathlib import Path
from typing import Any

import duckdb
from player_ledger import player_ledger, scoring_evidence

BREF_ORIGIN = "https://www.basketball-reference.com"
BREF_AGENT = "BucketsHQ/1.0 (personal editorial verification)"
BREF_MIN_INTERVAL = 3.15
BREF_MAX_BYTES = 12 * 1024 * 1024
BREF_COOLDOWN_SECONDS = 30 * 60
BREF_HARD_DISALLOW = (
    "/gamelog/", "/splits/", "/on-off/", "/lineups/", "/shooting/",
    "/play-index/", "/basketball/", "/blazers/", "/dump/", "/fc/",
    "/my/", "/7103", "/req/", "/short/", "/nocdn/",
)
ALLOWED_BREF_PATHS = (
    re.compile(r"^/boxscores/\d{8}[0-9A-Z][A-Z]{2,4}\.html$"),
    re.compile(r"^/boxscores/(?:\?month=\d{1,2}&day=\d{1,2}&year=\d{4})?$"),
    re.compile(r"^/players/[a-z]/[a-z0-9']+\.html$"),
    re.compile(r"^/teams/[A-Z]{2,4}/\d{4}\.html$"),
    re.compile(r"^/leagues/(?:NBA|BAA|ABA)_\d{4}(?:_games(?:-[a-z]+)?|_transactions|_per_game|_totals)?\.html$"),
    re.compile(r"^/awards/awards_\d{4}\.html$"),
    re.compile(r"^/playoffs/(?:NBA|BAA|ABA)_\d{4}[a-z0-9_-]*\.html$"),
)

_robots_cache: tuple[float, urllib.robotparser.RobotFileParser] | None = None


def _iso(v: Any) -> Any:
    if v is None:
        return None
    if hasattr(v, "isoformat"):
        return v.isoformat()
    return v


def _bref_box_url(date_str: str | None, home_bref: str | None) -> str | None:
    if not date_str or not home_bref:
        return None
    ymd = date_str.replace("-", "")
    code = str(home_bref).strip().upper()
    if not re.fullmatch(r"\d{8}", ymd) or not re.fullmatch(r"[A-Z]{2,4}", code):
        return None
    return f"{BREF_ORIGIN}/boxscores/{ymd}0{code}.html"


def _bref_player_url(slug: str | None) -> str | None:
    if not slug:
        return None
    s = str(slug).strip().lower()
    if not re.fullmatch(r"[a-z0-9']{3,24}", s):
        return None
    return f"{BREF_ORIGIN}/players/{s[0]}/{s}.html"


class WarehouseBusy(RuntimeError):
    pass


def _with_db(db_path: str, fn):
    real = os.path.realpath(db_path)
    if not os.path.isfile(real):
        raise FileNotFoundError(f"Warehouse not found: {db_path}")
    lock_path = Path(real).parent / ".warehouse.lock"
    lock_fd = None
    try:
        if lock_path.parent.is_dir():
            try:
                lock_fd = os.open(str(lock_path), os.O_RDONLY)
            except OSError:
                lock_fd = None
        if lock_fd is not None:
            acquired = False
            for delay in (0.0, 0.15, 0.35, 0.70):
                if delay:
                    time.sleep(delay)
                try:
                    fcntl.flock(lock_fd, fcntl.LOCK_SH | fcntl.LOCK_NB)
                    acquired = True
                    break
                except OSError as e:
                    if e.errno not in (errno.EAGAIN, errno.EACCES, errno.EWOULDBLOCK):
                        break
            if not acquired:
                raise WarehouseBusy("NBA Warehouse is currently refreshing; try again shortly.")
        last_err = None
        for delay in (0.0, 0.2, 0.5):
            if delay:
                time.sleep(delay)
            con = None
            try:
                # Re-resolve in case os.replace() swapped the inode while waiting
                cur = os.path.realpath(db_path)
                con = duckdb.connect(cur, read_only=True, config={"threads": 2, "memory_limit": "512MB"})
                return fn(con, cur)
            except duckdb.IOException as e:
                last_err = e
                if "lock" not in str(e).lower():
                    raise
            finally:
                if con is not None:
                    try:
                        con.close()
                    except Exception:
                        pass
        raise WarehouseBusy(f"NBA Warehouse lock contention: {last_err}")
    finally:
        if lock_fd is not None:
            try:
                fcntl.flock(lock_fd, fcntl.LOCK_UN)
            except Exception:
                pass
            try:
                os.close(lock_fd)
            except Exception:
                pass


def _act_status(con, real: str, _params: dict) -> dict:
    st = os.stat(real)
    min_d, max_d, nba_games = con.execute(
        "SELECT min(game_date), max(game_date), count(*) FROM core.dim_game"
    ).fetchone()
    aba_games = con.execute("SELECT count(*) FROM core.aba_game").fetchone()[0]
    box_rows = con.execute("SELECT count(*) FROM core.fact_player_game_stats").fetchone()[0]
    people = con.execute("SELECT count(*) FROM core.dim_person").fetchone()[0]
    bref_people = con.execute(
        "SELECT count(DISTINCT person_id) FROM core.person_source_id WHERE source_system = 'basketball_reference'"
    ).fetchone()[0]
    return {
        "available": True,
        "minGameDate": _iso(min_d),
        "maxGameDate": _iso(max_d),
        "nbaGames": int(nba_games),
        "abaGames": int(aba_games),
        "playerBoxRows": int(box_rows),
        "people": int(people),
        "brefPlayers": int(bref_people),
        "fingerprint": f"{st.st_dev}:{st.st_ino}:{st.st_mtime_ns}:{st.st_size}",
    }


def _act_player_directory(con, _real: str, _params: dict) -> list:
    # Keep the picker independent of the box-score aggregates in resolve_players.
    return con.execute("""
        SELECT p.person_id, p.display_name, p.from_year
        FROM core.dim_person p
        LEFT JOIN (
            SELECT person_id, count(*) AS selections
            FROM core.fact_all_star_selection GROUP BY person_id
        ) a USING (person_id)
        WHERE trim(p.display_name) <> '' AND upper(trim(p.display_name)) <> 'UNKNOWN'
        ORDER BY a.selections DESC NULLS LAST, p.from_year DESC NULLS LAST,
                 p.display_name, p.person_id
    """).fetchall()


def _act_resolve_players(con, _real: str, params: dict) -> dict:
    queries = [str(x).strip() for x in (params.get("names") or []) if str(x).strip()][:12]
    limit = max(1, min(int(params.get("limit") or 8), 25))
    results = {}
    for q in queries:
        ql = q.lower()
        rows = con.execute(
            """
            WITH stats AS (
                SELECT person_id, count(*) AS games, sum(COALESCE(points, 0)) AS career_pts, max(points) AS high_pts
                FROM core.fact_player_game_stats
                WHERE COALESCE(num_minutes, 0) > 0 OR COALESCE(points, 0) > 0 OR COALESCE(fga, 0) > 0 OR COALESCE(reb, 0) > 0 OR COALESCE(assists, 0) > 0
                GROUP BY person_id
            ),
            allstars AS (
                SELECT person_id, count(*) AS all_stars
                FROM core.fact_all_star_selection
                GROUP BY person_id
            ),
            bref AS (
                SELECT person_id, source_key
                FROM core.person_source_id
                WHERE source_system = 'basketball_reference'
                QUALIFY ROW_NUMBER() OVER (PARTITION BY person_id ORDER BY match_confidence DESC NULLS LAST, source_key) = 1
            )
            SELECT p.person_id, p.display_name, p.from_year, p.to_year, strftime(p.birth_date, '%Y-%m-%d'),
                   b.source_key AS bref_id,
                   COALESCE(s.games, 0) AS games, COALESCE(s.career_pts, 0) AS career_pts,
                   s.high_pts, COALESCE(a.all_stars, 0) AS all_stars,
                   CASE
                     WHEN lower(p.display_name) = ? THEN 100
                     WHEN lower(b.source_key) = ? THEN 95
                     WHEN lower(p.display_name) LIKE ? THEN 70
                     ELSE 40
                   END AS match_rank
            FROM core.dim_person p
            LEFT JOIN bref b USING (person_id)
            LEFT JOIN stats s USING (person_id)
            LEFT JOIN allstars a USING (person_id)
            WHERE lower(p.display_name) = ?
               OR lower(b.source_key) = ?
               OR lower(p.display_name) LIKE ?
            ORDER BY match_rank DESC, all_stars DESC, career_pts DESC, games DESC
            LIMIT ?
            """,
            [ql, ql, f"%{ql}%", ql, ql, f"%{ql}%", limit],
        ).fetchall()
        results[q] = [
            {
                "personId": r[0],
                "name": r[1],
                "fromYear": r[2],
                "toYear": r[3],
                "birthDate": r[4],
                "brefId": r[5],
                "brefUrl": _bref_player_url(r[5]),
                "games": int(r[6]),
                "careerPts": int(r[7]),
                "highPts": r[8],
                "allStars": int(r[9]),
            }
            for r in rows
        ]
    return {"matches": results}


def _player_highs(con, person_id: int, season_type: str, stat_col: str = "points", limit: int = 5) -> list[dict]:
    col = stat_col if stat_col in ("points", "reb", "assists", "steals", "blocks", "fg3m") else "points"
    rows = con.execute(
        f"""
        WITH ranked AS (
            SELECT pgs.game_id, strftime(g.game_date, '%Y-%m-%d') AS game_date, g.season_year, g.season_start, g.season_type,
                   COALESCE(tl_p.season_team_name, tp.display_name) AS team_name,
                   COALESCE(tl_p.season_abbreviation, tp.abbreviation) AS team_abbr,
                   COALESCE(tl_o.season_team_name, op.display_name) AS opp_name,
                   COALESCE(tl_o.season_abbreviation, op.abbreviation) AS opp_abbr,
                   pgs.is_home, pgs.is_win,
                   r.away_score, r.home_score,
                   COALESCE(tl_h.season_team_name, th.display_name) AS home_name,
                   COALESCE(tl_a.season_team_name, ta.display_name) AS away_name,
                   COALESCE(tl_h.season_abbreviation, th.abbreviation) AS home_abbr,
                   COALESCE(tl_a.season_abbreviation, ta.abbreviation) AS away_abbr,
                   tsi.source_key AS home_bref,
                   pgs.points, pgs.reb, pgs.assists, pgs.steals, pgs.blocks, pgs.turnovers,
                   pgs.fgm, pgs.fga, pgs.fg3m, pgs.fg3a, pgs.ftm, pgs.fta, pgs.num_minutes, pgs.plus_minus
            FROM core.fact_player_game_stats pgs
            JOIN core.dim_game g ON g.game_id = pgs.game_id
            LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
            LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
            LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
            LEFT JOIN core.dim_team th ON th.team_id = g.home_team_id
            LEFT JOIN core.dim_team ta ON ta.team_id = g.away_team_id
            LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
            LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
            LEFT JOIN core.game_team_labels tl_h ON tl_h.game_id = g.game_id AND tl_h.side = 'home'
            LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.side = 'away'
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id
                WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE pgs.person_id = ? AND g.season_type = ? AND pgs.{col} IS NOT NULL
            ORDER BY pgs.{col} DESC, g.game_date ASC
            LIMIT ?
        )
        SELECT * FROM ranked
        """,
        [person_id, season_type, limit],
    ).fetchall()
    out = []
    for r in rows:
        out.append({
            "gameId": r[0], "date": r[1], "season": r[2], "seasonType": r[4],
            "team": r[5], "teamAbbr": r[6], "opponent": r[7], "oppAbbr": r[8],
            "isHome": bool(r[9]) if r[9] is not None else None,
            "isWin": bool(r[10]) if r[10] is not None else None,
            "awayScore": r[11], "homeScore": r[12], "homeTeam": r[13], "awayTeam": r[14],
            "homeAbbr": r[15], "awayAbbr": r[16],
            "brefUrl": _bref_box_url(r[1], r[17]),
            "pts": r[18], "reb": r[19], "ast": r[20], "stl": r[21], "blk": r[22], "tov": r[23],
            "fgm": r[24], "fga": r[25], "fg3m": r[26], "fg3a": r[27], "ftm": r[28], "fta": r[29],
            "min": r[30], "plusMinus": r[31],
        })
    return out


def _act_player_dossier(con, _real: str, params: dict) -> dict:
    person_id = params.get("personId")
    if person_id is None and params.get("name"):
        res = _act_resolve_players(con, _real, {"names": [params["name"]], "limit": 1})
        hits = res["matches"].get(str(params["name"]).strip(), [])
        if not hits:
            return {"found": False}
        person_id = hits[0]["personId"]
    if person_id is None:
        return {"found": False}
    person_id = int(person_id)
    p = con.execute(
        """
        SELECT p.person_id, p.display_name, strftime(p.birth_date, '%Y-%m-%d'), p.from_year, p.to_year,
               (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference'
                ORDER BY match_confidence DESC NULLS LAST LIMIT 1) AS bref_id
        FROM core.dim_person p WHERE p.person_id = ?
        """,
        [person_id],
    ).fetchone()
    if not p:
        return {"found": False}
    max_date = _iso(con.execute("SELECT max(game_date) FROM core.dim_game").fetchone()[0])

    # Career aggregates split by season_type (Regular vs Playoffs)
    agg_rows = con.execute(
        """
        SELECT g.season_type, count(*) AS games,
               round(avg(pgs.points), 1) AS ppg, round(avg(pgs.reb), 1) AS rpg, round(avg(pgs.assists), 1) AS apg,
               sum(COALESCE(pgs.points, 0)) AS total_pts, max(pgs.points) AS max_pts,
               max(pgs.reb) AS max_reb, max(pgs.assists) AS max_ast,
               min(strftime(g.game_date, '%Y-%m-%d')) AS first_game,
               max(strftime(g.game_date, '%Y-%m-%d')) AS last_game
        FROM core.fact_player_game_stats pgs
        JOIN core.dim_game g ON g.game_id = pgs.game_id
        WHERE pgs.person_id = ? AND g.season_type IN ('Regular', 'Playoffs')
          AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0 OR COALESCE(pgs.fga, 0) > 0 OR COALESCE(pgs.reb, 0) > 0 OR COALESCE(pgs.assists, 0) > 0)
        GROUP BY g.season_type
        """,
        [person_id],
    ).fetchall()
    career = {}
    for r in agg_rows:
        career[r[0]] = {
            "games": int(r[1]), "ppg": r[2], "rpg": r[3], "apg": r[4],
            "totalPts": int(r[5]), "maxPts": r[6], "careerHighPts": r[6], "maxReb": r[7], "maxAst": r[8],
            "firstGame": r[9], "lastGame": r[10],
        }

    # Include all tied maxima (up to 5 top scoring games)
    reg_highs = _player_highs(con, person_id, "Regular", "points", 5)
    po_highs = _player_highs(con, person_id, "Playoffs", "points", 3)

    # ABA summary if any
    aba = con.execute(
        "SELECT count(*), round(avg(pts), 1), max(pts), sum(COALESCE(pts, 0)) FROM core.aba_player_game_stats WHERE person_id = ?",
        [person_id],
    ).fetchone()
    aba_summary = {"games": int(aba[0]), "ppg": aba[1], "maxPts": aba[2], "totalPts": int(aba[3])} if aba and aba[0] else None

    # Draft pick
    dp = con.execute(
        """
        SELECT dp.draft_year, dp.round_number, dp.overall_pick, t.display_name, dp.organization
        FROM core.fact_draft_pick dp
        LEFT JOIN core.dim_team t ON t.team_id = dp.team_id
        WHERE dp.person_id = ? LIMIT 1
        """,
        [person_id],
    ).fetchone()
    draft = {"year": dp[0], "round": dp[1], "overall": dp[2], "pick": dp[2], "team": dp[3], "college": dp[4]} if dp else None

    # Awards & honors
    all_stars = con.execute("SELECT count(*) FROM core.fact_all_star_selection WHERE person_id = ?", [person_id]).fetchone()[0]
    mvps = con.execute("SELECT count(*) FROM core.fact_award_vote WHERE person_id = ? AND award IN ('nba mvp','aba mvp') AND winner = true", [person_id]).fetchone()[0]
    honors = con.execute(
        "SELECT honor, honor_team, count(*) FROM core.fact_player_honor WHERE person_id = ? GROUP BY 1, 2 ORDER BY 1, 2",
        [person_id],
    ).fetchall()
    top_votes = con.execute(
        "SELECT season_end_year, award, round(share, 3), winner FROM core.fact_award_vote WHERE person_id = ? ORDER BY share DESC NULLS LAST LIMIT 5",
        [person_id],
    ).fetchall()

    # Teams / seasons
    teams = con.execute(
        """
        SELECT DISTINCT COALESCE(tl.season_team_name, t.display_name) AS team,
               min(g.season_year) AS first_s, max(g.season_year) AS last_s, count(*) AS gp
        FROM core.fact_player_game_stats pgs
        JOIN core.dim_game g ON g.game_id = pgs.game_id
        LEFT JOIN core.dim_team t ON t.team_id = pgs.team_id
        LEFT JOIN core.game_team_labels tl ON tl.game_id = g.game_id AND tl.team_id = pgs.team_id
        WHERE pgs.person_id = ? AND g.season_type = 'Regular'
          AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0 OR COALESCE(pgs.fga, 0) > 0 OR COALESCE(pgs.reb, 0) > 0 OR COALESCE(pgs.assists, 0) > 0)
        GROUP BY 1 ORDER BY first_s
        """,
        [person_id],
    ).fetchall()

    # Career earnings (1984-2026)
    sal = con.execute(
        "SELECT count(*), sum(salary_usd), max(salary_usd), min(season_end_year), max(season_end_year) FROM core.fact_player_salary WHERE person_id = ? AND salary_usd IS NOT NULL",
        [person_id],
    ).fetchone()
    salaries = {"seasons": int(sal[0]), "totalUsd": int(sal[1]), "peakUsd": int(sal[2]), "fromYear": sal[3], "toYear": sal[4]} if sal and sal[0] and sal[1] is not None and sal[2] is not None else None

    return {
        "found": True,
        "coverageThrough": max_date,
        "player": {
            "personId": p[0], "name": p[1], "birthDate": p[2], "fromYear": p[3], "toYear": p[4],
            "brefId": p[5], "brefUrl": _bref_player_url(p[5]),
        },
        "career": career,
        "aba": aba_summary,
        "regularHighs": reg_highs,
        "playoffHighs": po_highs,
        "draft": draft,
        "allStars": int(all_stars),
        "mvps": int(mvps),
        "honors": [{"honor": h[0], "team": h[1], "count": int(h[2])} for h in honors],
        "topAwardVotes": [{"year": v[0], "award": v[1], "share": v[2], "winner": bool(v[3])} for v in top_votes],
        "teams": [{"team": t[0], "from": t[1], "to": t[2], "games": int(t[3])} for t in teams],
        "salaries": salaries,
    }


def _compare_profile(con, person_id: int) -> dict:
    # Full Regular + Playoffs splits (shooting, defense, win%, milestones)
    rows = con.execute(
        """
        SELECT g.season_type, count(*) AS gp,
               sum(CASE WHEN pgs.is_win THEN 1 ELSE 0 END) AS wins,
               round(avg(pgs.points), 1), round(avg(pgs.reb), 1), round(avg(pgs.assists), 1),
               round(avg(pgs.steals), 1), round(avg(pgs.blocks), 1), round(avg(pgs.turnovers), 1),
               round(avg(pgs.num_minutes), 1),
               round(100.0 * sum(pgs.fgm) / NULLIF(sum(pgs.fga), 0), 1),
               round(100.0 * sum(pgs.fg3m) / NULLIF(sum(pgs.fg3a), 0), 1),
               round(100.0 * sum(pgs.ftm) / NULLIF(sum(pgs.fta), 0), 1),
               round(100.0 * sum(pgs.points) / NULLIF(2.0 * (sum(pgs.fga) + 0.44 * sum(pgs.fta)), 0), 1),
               sum(COALESCE(pgs.points, 0)),
               sum(CASE WHEN pgs.points >= 40 THEN 1 ELSE 0 END),
               sum(CASE WHEN pgs.points >= 50 THEN 1 ELSE 0 END),
               sum(CASE WHEN (
                   (CASE WHEN COALESCE(pgs.points, 0) >= 10 THEN 1 ELSE 0 END) +
                   (CASE WHEN COALESCE(pgs.reb, 0) >= 10 THEN 1 ELSE 0 END) +
                   (CASE WHEN COALESCE(pgs.assists, 0) >= 10 THEN 1 ELSE 0 END) +
                   (CASE WHEN COALESCE(pgs.steals, 0) >= 10 THEN 1 ELSE 0 END) +
                   (CASE WHEN COALESCE(pgs.blocks, 0) >= 10 THEN 1 ELSE 0 END)
               ) >= 3 THEN 1 ELSE 0 END)
        FROM core.fact_player_game_stats pgs
        JOIN core.dim_game g USING (game_id)
        WHERE pgs.person_id = ? AND g.season_type IN ('Regular', 'Playoffs')
          AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0 OR COALESCE(pgs.fga, 0) > 0)
        GROUP BY 1
        """,
        [person_id],
    ).fetchall()
    splits = {}
    for r in rows:
        gp = int(r[1])
        wins = int(r[2] or 0)
        splits[r[0]] = {
            "games": gp, "wins": wins, "losses": gp - wins,
            "winPct": round(100.0 * wins / gp, 1) if gp else None,
            "ppg": r[3], "rpg": r[4], "apg": r[5],
            "spg": r[6], "bpg": r[7], "tov": r[8], "mpg": r[9],
            "fgPct": r[10], "fg3Pct": r[11], "ftPct": r[12], "tsPct": r[13],
            "totalPts": int(r[14] or 0),
            "games40": int(r[15] or 0), "games50": int(r[16] or 0),
            "tripleDoubles": int(r[17] or 0),
        }

    # Peak regular-season scoring year (min 40 games)
    pk = con.execute(
        """
        SELECT g.season_year, count(*) AS gp, round(avg(pgs.points), 1) AS ppg,
               round(avg(pgs.reb), 1), round(avg(pgs.assists), 1),
               round(100.0 * sum(pgs.fgm) / NULLIF(sum(pgs.fga), 0), 1),
               round(100.0 * sum(pgs.fg3m) / NULLIF(sum(pgs.fg3a), 0), 1),
               round(100.0 * sum(pgs.points) / NULLIF(2.0 * (sum(pgs.fga) + 0.44 * sum(pgs.fta)), 0), 1)
        FROM core.fact_player_game_stats pgs
        JOIN core.dim_game g USING (game_id)
        WHERE pgs.person_id = ? AND g.season_type = 'Regular'
          AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0)
        GROUP BY 1 HAVING count(*) >= 40
        ORDER BY ppg DESC LIMIT 1
        """,
        [person_id],
    ).fetchone()
    peak_season = {
        "season": pk[0], "games": int(pk[1]), "ppg": pk[2], "rpg": pk[3], "apg": pk[4],
        "fgPct": pk[5], "fg3Pct": pk[6], "tsPct": pk[7],
    } if pk else None

    # Best playoff run (min 8 playoff games)
    pk_po = con.execute(
        """
        SELECT g.season_year, count(*) AS gp, round(avg(pgs.points), 1) AS ppg,
               round(avg(pgs.reb), 1), round(avg(pgs.assists), 1),
               round(100.0 * sum(pgs.points) / NULLIF(2.0 * (sum(pgs.fga) + 0.44 * sum(pgs.fta)), 0), 1)
        FROM core.fact_player_game_stats pgs
        JOIN core.dim_game g USING (game_id)
        WHERE pgs.person_id = ? AND g.season_type = 'Playoffs'
          AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0)
        GROUP BY 1 HAVING count(*) >= 8
        ORDER BY ppg DESC LIMIT 1
        """,
        [person_id],
    ).fetchone()
    peak_playoffs = {
        "season": pk_po[0], "games": int(pk_po[1]), "ppg": pk_po[2],
        "rpg": pk_po[3], "apg": pk_po[4], "tsPct": pk_po[5],
    } if pk_po else None

    # Best estimated impact season (1996+ eras)
    est = con.execute(
        """
        SELECT season_year, round(e_net_rating, 1), round(e_off_rating, 1), round(e_def_rating, 1), round(e_usg_pct * 100, 1)
        FROM core.fact_player_season_estimated
        WHERE person_id = ? AND gp >= 40 AND e_net_rating IS NOT NULL
        ORDER BY e_net_rating DESC LIMIT 1
        """,
        [person_id],
    ).fetchone()
    best_impact = {
        "season": est[0], "netRating": est[1], "offRating": est[2], "defRating": est[3], "usgPct": est[4],
    } if est else None

    # Shot profile + clutch shooting (1996+ eras with shot tracking)
    sh = con.execute(
        """
        SELECT count(*) AS fga,
               round(100.0 * sum(CASE WHEN shot_value = 3 THEN 1 ELSE 0 END) / NULLIF(count(*), 0), 1),
               round(100.0 * sum(CASE WHEN distance_feet <= 5 THEN 1 ELSE 0 END) / NULLIF(count(*), 0), 1),
               round(avg(distance_feet), 1),
               sum(CASE WHEN period >= 4 AND seconds_remaining <= 120 THEN 1 ELSE 0 END),
               round(100.0 * sum(CASE WHEN period >= 4 AND seconds_remaining <= 120 AND made THEN 1 ELSE 0 END)
                     / NULLIF(sum(CASE WHEN period >= 4 AND seconds_remaining <= 120 THEN 1 ELSE 0 END), 0), 1)
        FROM core.fact_shot WHERE person_id = ?
        """,
        [person_id],
    ).fetchone()
    shot_profile = {
        "fga": int(sh[0]), "rate3p": sh[1], "rateRim": sh[2], "avgDist": sh[3],
        "clutchFga": int(sh[4] or 0), "clutchFgPct": sh[5],
    } if sh and sh[0] and int(sh[0]) >= 100 else None

    # Major award counts
    all_nba = con.execute(
        "SELECT count(*), sum(CASE WHEN lower(COALESCE(honor_team,'')) LIKE '%1st%' OR honor_team = '1' THEN 1 ELSE 0 END) FROM core.fact_player_honor WHERE person_id = ? AND lower(honor) LIKE '%all-nba%'",
        [person_id],
    ).fetchone()
    all_def = con.execute(
        "SELECT count(*) FROM core.fact_player_honor WHERE person_id = ? AND lower(honor) LIKE '%def%'",
        [person_id],
    ).fetchone()[0]
    major_awards = con.execute(
        "SELECT lower(award), count(*) FROM core.fact_award_vote WHERE person_id = ? AND winner = true GROUP BY 1",
        [person_id],
    ).fetchall()
    award_map = {r[0]: int(r[1]) for r in major_awards}

    return {
        "splits": splits,
        "peakSeason": peak_season,
        "peakPlayoffs": peak_playoffs,
        "bestImpact": best_impact,
        "shotProfile": shot_profile,
        "awards": {
            "mvps": award_map.get("nba mvp", 0) + award_map.get("aba mvp", 0),
            "dpoy": award_map.get("nba dpoy", 0) + award_map.get("dpoy", 0),
            "roy": award_map.get("nba roy", 0) + award_map.get("aba roy", 0) + award_map.get("baa roy", 0),
            "smoy": award_map.get("nba smoy", 0),
            "mip": award_map.get("nba mip", 0),
            "clutchPoy": award_map.get("nba clutch_poy", 0),
            "allNba": int(all_nba[0] or 0) if all_nba else 0,
            "allNbaFirst": int(all_nba[1] or 0) if all_nba else 0,
            "allDef": int(all_def or 0),
        },
    }


def _act_compare_players(con, real: str, params: dict) -> dict:
    a = _act_player_dossier(con, real, {"personId": params.get("personA"), "name": params.get("nameA")})
    b = _act_player_dossier(con, real, {"personId": params.get("personB"), "name": params.get("nameB")})
    if not a.get("found") or not b.get("found"):
        return {"found": False, "a": a, "b": b}
    id_a, id_b = a["player"]["personId"], b["player"]["personId"]
    a["profile"] = _compare_profile(con, id_a)
    b["profile"] = _compare_profile(con, id_b)
    h2h = con.execute(
        """
        SELECT g.season_type, count(*) AS games,
               sum(CASE WHEN pa.is_win THEN 1 ELSE 0 END) AS wins_a,
               round(avg(pa.points), 1), round(avg(pa.reb), 1), round(avg(pa.assists), 1),
               round(avg(pa.steals), 1), round(avg(pa.blocks), 1),
               round(100.0 * sum(pa.fgm) / NULLIF(sum(pa.fga), 0), 1),
               round(100.0 * sum(pa.fg3m) / NULLIF(sum(pa.fg3a), 0), 1),
               round(avg(pb.points), 1), round(avg(pb.reb), 1), round(avg(pb.assists), 1),
               round(avg(pb.steals), 1), round(avg(pb.blocks), 1),
               round(100.0 * sum(pb.fgm) / NULLIF(sum(pb.fga), 0), 1),
               round(100.0 * sum(pb.fg3m) / NULLIF(sum(pb.fg3a), 0), 1)
        FROM core.fact_player_game_stats pa
        JOIN core.fact_player_game_stats pb ON pa.game_id = pb.game_id AND pa.team_id <> pb.team_id
        JOIN core.dim_game g ON g.game_id = pa.game_id
        WHERE pa.person_id = ? AND pb.person_id = ? AND g.season_type IN ('Regular', 'Playoffs')
          AND (COALESCE(pa.num_minutes, 0) > 0 OR COALESCE(pa.points, 0) > 0)
          AND (COALESCE(pb.num_minutes, 0) > 0 OR COALESCE(pb.points, 0) > 0)
        GROUP BY g.season_type
        """,
        [id_a, id_b],
    ).fetchall()
    top_meetings = con.execute(
        """
        SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type,
               COALESCE(tl_a.season_abbreviation, ta.abbreviation),
               COALESCE(tl_b.season_abbreviation, tb.abbreviation),
               pa.points, pa.reb, pa.assists, pa.fgm, pa.fga, pa.is_win,
               pb.points, pb.reb, pb.assists, pb.fgm, pb.fga,
               r.away_score, r.home_score, tsi.source_key
        FROM core.fact_player_game_stats pa
        JOIN core.fact_player_game_stats pb ON pa.game_id = pb.game_id AND pa.team_id <> pb.team_id
        JOIN core.dim_game g ON g.game_id = pa.game_id
        LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
        LEFT JOIN core.dim_team ta ON ta.team_id = pa.team_id
        LEFT JOIN core.dim_team tb ON tb.team_id = pb.team_id
        LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.team_id = pa.team_id
        LEFT JOIN core.game_team_labels tl_b ON tl_b.game_id = g.game_id AND tl_b.team_id = pb.team_id
        LEFT JOIN (
            SELECT team_id, season_end_year, source_key
            FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
            QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
        ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
        WHERE pa.person_id = ? AND pb.person_id = ? AND g.season_type IN ('Regular', 'Playoffs')
          AND (COALESCE(pa.num_minutes, 0) > 0 OR COALESCE(pa.points, 0) > 0)
          AND (COALESCE(pb.num_minutes, 0) > 0 OR COALESCE(pb.points, 0) > 0)
        ORDER BY (CASE WHEN g.season_type = 'Playoffs' THEN 15 ELSE 0 END + COALESCE(pa.points, 0) + COALESCE(pb.points, 0)) DESC, g.game_date DESC
        LIMIT 6
        """,
        [id_a, id_b],
    ).fetchall()
    matchups = con.execute(
        """
        SELECT off_player_id, def_player_id, sum(gp), round(sum(partial_poss), 1),
               sum(player_pts), sum(matchup_fgm), sum(matchup_fga), sum(matchup_tov)
        FROM core.fact_season_matchup
        WHERE (off_player_id = ? AND def_player_id = ?) OR (off_player_id = ? AND def_player_id = ?)
        GROUP BY 1, 2
        """,
        [id_a, id_b, id_b, id_a],
    ).fetchall()
    direct_matchup = []
    for m in matchups:
        fga = int(m[6] or 0)
        fgm = int(m[5] or 0)
        direct_matchup.append({
            "offName": a["player"]["name"] if m[0] == id_a else b["player"]["name"],
            "defName": b["player"]["name"] if m[1] == id_b else a["player"]["name"],
            "games": int(m[2] or 0),
            "possessions": m[3],
            "pts": int(m[4] or 0),
            "fgm": fgm, "fga": fga,
            "fgPct": round(100.0 * fgm / fga, 1) if fga else None,
            "tov": int(m[7] or 0),
        })
    return {
        "found": True,
        "coverageThrough": a["coverageThrough"],
        "a": a,
        "b": b,
        "headToHead": [
            {
                "seasonType": r[0], "games": int(r[1]), "winsA": int(r[2] or 0), "winsB": int(r[1] - (r[2] or 0)),
                "aAvg": {"ppg": r[3], "rpg": r[4], "apg": r[5], "spg": r[6], "bpg": r[7], "fgPct": r[8], "fg3Pct": r[9]},
                "bAvg": {"ppg": r[10], "rpg": r[11], "apg": r[12], "spg": r[13], "bpg": r[14], "fgPct": r[15], "fg3Pct": r[16]},
            }
            for r in h2h
        ],
        "topMeetings": [
            {
                "date": r[0], "seasonType": r[1], "teamA": r[2], "teamB": r[3],
                "aPts": r[4], "aReb": r[5], "aAst": r[6], "aFgm": r[7], "aFga": r[8], "aWon": bool(r[9]),
                "bPts": r[10], "bReb": r[11], "bAst": r[12], "bFgm": r[13], "bFga": r[14],
                "awayScore": r[15], "homeScore": r[16], "brefUrl": _bref_box_url(r[0], r[17]) or "",
            }
            for r in top_meetings
        ],
        "directMatchup": direct_matchup,
    }


# Load canonical NBA/BAA/ABA franchise registry shared with lib/franchises.mjs (zero JS/Python drift).
def _load_franchise_maps() -> tuple[dict[str, tuple[tuple[str, ...], tuple[str, ...]]], dict[str, str]]:
    reg_path = Path(__file__).with_name("franchises.json")
    aliases: dict[str, tuple[set[str], set[str]]] = {}
    bref_names: dict[str, str] = {}

    def add(key: str, codes: list[str], names: list[str]) -> None:
        k = re.sub(r"\s+", " ", str(key or "")).strip().lower()
        if not k:
            return
        cur = aliases.setdefault(k, (set(), set()))
        for c in codes:
            if c:
                cur[0].add(str(c).lower())
        for n in names:
            if n:
                cur[1].add(str(n).lower())

    try:
        data = json.loads(reg_path.read_text(encoding="utf-8"))
        franchises = data.get("franchises", [])
        all_bref_codes = {
            str(era.get("bref") or "").lower()
            for f in franchises
            for era in f.get("eras", [])
            if era.get("bref")
        }
        for f in franchises:
            espn = str(f.get("espnAbbr") or "").lower()
            nba = str(f.get("nbaAbbr") or "").lower()
            if espn and espn != nba:
                era_codes = [e.get("bref", "") for e in f.get("eras", []) if e.get("bref")]
                era_names = [e.get("dbName") or e.get("name", "") for e in f.get("eras", [])]
                add(espn, era_codes, era_names)
            for era in f.get("eras", []):
                bref = str(era.get("bref") or "").lower()
                if bref and era.get("name"):
                    bref_names[bref.upper()] = str(era["name"])
                db_name = str(era.get("dbName") or era.get("name") or "").lower()
                names = [db_name] if db_name else []
                codes = [bref] if bref else []
                if bref:
                    add(bref, codes, names)
                db_abbr = str(era.get("dbAbbr") or "").lower()
                if db_abbr and db_abbr != bref and db_abbr not in all_bref_codes:
                    add(db_abbr, codes, names)
                for label in [era.get("name"), era.get("dbName"), *(era.get("aliases") or [])]:
                    if label:
                        add(label, codes, names)
            if f.get("id") == "new-orleans-pelicans":
                add("new orleans hornets", ["noh", "nok"], ["new orleans hornets", "oklahoma city hornets"])
                add("pelicans", ["nop"], ["new orleans pelicans"])
                add("no", ["nop", "noh", "nok"], ["new orleans pelicans", "new orleans hornets", "oklahoma city hornets"])
            if f.get("id") == "charlotte-hornets":
                add("cha", ["cha", "cho", "chh"], ["charlotte bobcats", "charlotte hornets"])
            if f.get("id") == "brooklyn-nets":
                add("bkn", ["brk"], ["brooklyn nets"])
            if f.get("id") == "phoenix-suns":
                add("phx", ["pho"], ["phoenix suns"])
    except Exception:
        pass
    return {k: (tuple(sorted(v[0])), tuple(sorted(v[1]))) for k, v in aliases.items()}, bref_names


TEAM_FILTER_ALIASES, BREF_ERA_NAMES = _load_franchise_maps()


def _era_display_name(season_team_name: str | None, bref_code: str | None, current_name: str | None) -> str | None:
    if season_team_name:
        return season_team_name
    if bref_code and str(bref_code).upper() in BREF_ERA_NAMES:
        return BREF_ERA_NAMES[str(bref_code).upper()]
    return current_name


def _team_match_sql(team_q: str) -> tuple[str, list[Any]]:
    if not team_q:
        return "1=1", []
    # For generic substring checks, use resolved display name (with SYR fallback when game_team_labels is NULL)
    home_name = "lower(COALESCE(tl_h.season_team_name, CASE WHEN tsi_h.source_key = 'SYR' THEN 'Syracuse Nationals' ELSE th.display_name END, ''))"
    away_name = "lower(COALESCE(tl_a.season_team_name, CASE WHEN tsi_a.source_key = 'SYR' THEN 'Syracuse Nationals' ELSE ta.display_name END, ''))"
    # Prefer Basketball-Reference era code over raw season_abbreviation so DuckDB collisions
    # (e.g. 1976-77 New York Nets labeled NYK while BRef source_key is NYN) never cross-match.
    home_abbr = "lower(COALESCE(tsi_h.source_key, tl_h.season_abbreviation, th.abbreviation, ''))"
    away_abbr = "lower(COALESCE(tsi_a.source_key, tl_a.season_abbreviation, ta.abbreviation, ''))"
    home_bref = "lower(COALESCE(tsi_h.source_key, ''))"
    away_bref = "lower(COALESCE(tsi_a.source_key, ''))"

    if team_q in TEAM_FILTER_ALIASES:
        codes, names = TEAM_FILTER_ALIASES[team_q]
        parts: list[str] = []
        args: list[Any] = []
        for c in codes:
            parts.append(f"({home_bref} = ? OR {away_bref} = ?)")
            args.extend([c, c])
        for n in names:
            parts.append(f"({home_name} LIKE ? OR {away_name} LIKE ?)")
            args.extend([f"%{n}%", f"%{n}%"])
        return "(" + " OR ".join(parts) + ")", args

    clause = f"({home_name} LIKE ? OR {away_name} LIKE ? OR {home_abbr} = ? OR {away_abbr} = ? OR {home_bref} = ? OR {away_bref} = ?)"
    return clause, [f"%{team_q}%", f"%{team_q}%", team_q, team_q, team_q, team_q]


def _act_game_boxscore(con, _real: str, params: dict) -> dict:
    game_id = params.get("gameId")
    game_date = params.get("date")
    player_id = params.get("personId")
    if player_id is None and params.get("player"):
        player_q = str(params["player"]).strip()
        if player_q:
            res = _act_resolve_players(con, _real, {"names": [player_q], "limit": 1})
            hits = res["matches"].get(player_q, [])
            if not hits:
                return {"found": False, "games": []}
            player_id = hits[0]["personId"]
    team_q = re.sub(r"\s+", " ", str(params.get("team") or "")).strip().lower()
    opp_q = re.sub(r"\s+", " ", str(params.get("opponent") or "")).strip().lower()
    team_id = int(params["teamId"]) if params.get("teamId") is not None else None
    opp_team_id = int(params["opponentTeamId"]) if params.get("opponentTeamId") is not None else None

    if not game_id:
        if not game_date or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", str(game_date)):
            return {"found": False, "games": []}
        team_sql, team_args = _team_match_sql(team_q)
        opp_sql, opp_args = _team_match_sql(opp_q)
        rows = con.execute(
            f"""
            WITH bref_team AS (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            )
            SELECT g.game_id, strftime(g.game_date, '%Y-%m-%d'), g.season_year, g.season_start, g.season_type,
                   tl_a.season_team_name AS away_season_name, ta.display_name AS away_cur_name,
                   CASE WHEN tsi_a.source_key = 'NYN' THEN 'NYN' ELSE COALESCE(tl_a.season_abbreviation, tsi_a.source_key, ta.abbreviation) END AS away_abbr,
                   tl_h.season_team_name AS home_season_name, th.display_name AS home_cur_name,
                   CASE WHEN tsi_h.source_key = 'NYN' THEN 'NYN' ELSE COALESCE(tl_h.season_abbreviation, tsi_h.source_key, th.abbreviation) END AS home_abbr,
                   r.away_score, r.home_score, r.is_overtime, g.arena_name, g.attendance,
                   tsi_h.source_key AS home_bref, tsi_a.source_key AS away_bref
            FROM core.dim_game g
            LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
            LEFT JOIN core.dim_team th ON th.team_id = g.home_team_id
            LEFT JOIN core.dim_team ta ON ta.team_id = g.away_team_id
            LEFT JOIN core.game_team_labels tl_h ON tl_h.game_id = g.game_id AND tl_h.side = 'home'
            LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.side = 'away'
            LEFT JOIN bref_team tsi_h ON tsi_h.team_id = g.home_team_id AND tsi_h.season_end_year = g.season_start + 1
            LEFT JOIN bref_team tsi_a ON tsi_a.team_id = g.away_team_id AND tsi_a.season_end_year = g.season_start + 1
            WHERE g.game_date = CAST(? AS DATE)
              AND (? IS NULL OR EXISTS (SELECT 1 FROM core.fact_player_game_stats pgs WHERE pgs.game_id = g.game_id AND pgs.person_id = ?))
              AND (? IS NULL OR g.home_team_id = ? OR g.away_team_id = ?)
              AND (? IS NULL OR g.home_team_id = ? OR g.away_team_id = ?)
              AND {team_sql}
              AND {opp_sql}
            ORDER BY g.game_id
            LIMIT 15
            """,
            [game_date, player_id, player_id, team_id, team_id, team_id, opp_team_id, opp_team_id, opp_team_id, *team_args, *opp_args],
        ).fetchall()
        if not rows:
            return {"found": False, "games": []}
        if len(rows) > 1 and not player_id and not team_q and not opp_q and team_id is None and opp_team_id is None:
            return {
                "found": True,
                "multiple": True,
                "games": [
                    {
                        "gameId": r[0], "date": r[1], "season": r[2], "seasonType": r[4],
                        "awayTeam": _era_display_name(r[5], r[17], r[6]), "awayAbbr": r[7],
                        "homeTeam": _era_display_name(r[8], r[16], r[9]), "homeAbbr": r[10],
                        "awayScore": r[11], "homeScore": r[12], "overtime": bool(r[13]),
                        "brefUrl": _bref_box_url(r[1], r[16]),
                    }
                    for r in rows
                ],
            }
        game_id = rows[0][0]

    g = con.execute(
        """
        WITH bref_team AS (
            SELECT team_id, season_end_year, source_key
            FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
            QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
        )
        SELECT g.game_id, strftime(g.game_date, '%Y-%m-%d'), g.season_year, g.season_start, g.season_type,
               g.away_team_id, g.home_team_id,
               tl_a.season_team_name, ta.display_name,
               CASE WHEN tsi_a.source_key = 'NYN' THEN 'NYN' ELSE COALESCE(tl_a.season_abbreviation, tsi_a.source_key, ta.abbreviation) END,
               tl_h.season_team_name, th.display_name,
               CASE WHEN tsi_h.source_key = 'NYN' THEN 'NYN' ELSE COALESCE(tl_h.season_abbreviation, tsi_h.source_key, th.abbreviation) END,
               r.away_score, r.home_score, r.is_overtime, g.arena_name, g.attendance,
               tsi_h.source_key, tsi_a.source_key
        FROM core.dim_game g
        LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
        LEFT JOIN core.dim_team th ON th.team_id = g.home_team_id
        LEFT JOIN core.dim_team ta ON ta.team_id = g.away_team_id
        LEFT JOIN core.game_team_labels tl_h ON tl_h.game_id = g.game_id AND tl_h.side = 'home'
        LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.side = 'away'
        LEFT JOIN bref_team tsi_h ON tsi_h.team_id = g.home_team_id AND tsi_h.season_end_year = g.season_start + 1
        LEFT JOIN bref_team tsi_a ON tsi_a.team_id = g.away_team_id AND tsi_a.season_end_year = g.season_start + 1
        WHERE g.game_id = ?
        """,
        [str(game_id)],
    ).fetchone()
    if not g:
        return {"found": False}

    away_team_name = _era_display_name(g[7], g[19], g[8])
    away_abbr = g[9]
    home_team_name = _era_display_name(g[10], g[18], g[11])
    home_abbr = g[12]

    periods = con.execute(
        "SELECT team_id, period_number, points FROM core.fact_game_period_score WHERE game_id = ? ORDER BY period_number",
        [str(game_id)],
    ).fetchall()
    away_q = [r[2] for r in periods if r[0] == g[5]]
    home_q = [r[2] for r in periods if r[0] == g[6]]

    box_rows = con.execute(
        """
        SELECT p.person_id, p.display_name, pgs.team_id, pgs.num_minutes,
               pgs.points, pgs.reb, pgs.assists, pgs.steals, pgs.blocks, pgs.turnovers,
               pgs.fgm, pgs.fga, pgs.fg3m, pgs.fg3a, pgs.ftm, pgs.fta, pgs.plus_minus
        FROM core.fact_player_game_stats pgs
        JOIN core.dim_person p ON p.person_id = pgs.person_id
        WHERE pgs.game_id = ?
        ORDER BY pgs.team_id, pgs.points DESC NULLS LAST, pgs.num_minutes DESC NULLS LAST
        LIMIT 50
        """,
        [str(game_id)],
    ).fetchall()
    players = [
        {
            "personId": r[0], "name": r[1],
            "side": "home" if r[2] == g[6] else "away",
            "teamAbbr": home_abbr if r[2] == g[6] else away_abbr,
            "min": r[3], "pts": r[4], "reb": r[5], "ast": r[6], "stl": r[7], "blk": r[8], "tov": r[9],
            "fgm": r[10], "fga": r[11], "fg3m": r[12], "fg3a": r[13], "ftm": r[14], "fta": r[15], "plusMinus": r[16],
        }
        for r in box_rows
    ]
    betting = None
    try:
        bl = con.execute(
            """
            SELECT decimal_home, decimal_away
            FROM betting.game_line
            WHERE game_id = ? AND match_status = 'matched'
              AND (decimal_home IS NOT NULL OR decimal_away IS NOT NULL)
            LIMIT 1
            """,
            [str(game_id)],
        ).fetchone()
        if bl:
            dh = round(float(bl[0]), 2) if bl[0] is not None else None
            da = round(float(bl[1]), 2) if bl[1] is not None else None
            home_won = g[14] is not None and g[13] is not None and g[14] > g[13]
            away_won = g[14] is not None and g[13] is not None and g[13] > g[14]
            betting = {
                "homeDecimal": dh,
                "awayDecimal": da,
                "winnerDecimalOdds": dh if home_won else da if away_won else None,
            }
    except Exception:
        betting = None

    return {
        "found": True,
        "game": {
            "gameId": g[0], "date": g[1], "season": g[2], "seasonType": g[4],
            "awayTeam": away_team_name, "awayAbbr": away_abbr, "homeTeam": home_team_name, "homeAbbr": home_abbr,
            "awayScore": g[13], "homeScore": g[14], "overtime": bool(g[15]),
            "arena": g[16], "attendance": g[17],
            "brefUrl": _bref_box_url(g[1], g[18]),
            "quarters": {"away": away_q, "home": home_q},
            **({"betting": betting} if betting else {}),
        },
        "players": players,
    }


def _act_on_this_day(con, _real: str, params: dict) -> dict:
    mmdd = str(params.get("day") or "").strip()
    if not re.fullmatch(r"\d{2}-\d{2}", mmdd):
        return {"events": []}
    # 1. Top scoring & triple-double performances on this calendar date
    explosions = con.execute(
        """
        SELECT g.game_id, strftime(g.game_date, '%Y-%m-%d') AS d, EXTRACT(YEAR FROM g.game_date)::INT AS yr,
               g.season_type, p.display_name,
               COALESCE(tl_p.season_team_name, tp.display_name) AS team,
               COALESCE(tl_o.season_team_name, op.display_name) AS opp,
               pgs.points, pgs.reb, pgs.assists, pgs.fgm, pgs.fga, pgs.fg3m, pgs.fg3a,
               r.away_score, r.home_score,
               COALESCE(tl_a.season_abbreviation, ta.abbreviation) AS away_abbr,
               COALESCE(tl_h.season_abbreviation, th.abbreviation) AS home_abbr,
               tsi.source_key AS home_bref,
               (CASE WHEN pgs.points >= 50 THEN pgs.points + 30
                     WHEN pgs.points >= 30 AND pgs.reb >= 10 AND pgs.assists >= 10 THEN pgs.points + pgs.reb + pgs.assists + 20
                     WHEN g.season_type = 'Playoffs' THEN pgs.points + 15
                     ELSE pgs.points END) AS rank_score
        FROM core.fact_player_game_stats pgs
        JOIN core.dim_game g ON g.game_id = pgs.game_id
        JOIN core.dim_person p ON p.person_id = pgs.person_id
        LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
        LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
        LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
        LEFT JOIN core.dim_team th ON th.team_id = g.home_team_id
        LEFT JOIN core.dim_team ta ON ta.team_id = g.away_team_id
        LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
        LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
        LEFT JOIN core.game_team_labels tl_h ON tl_h.game_id = g.game_id AND tl_h.side = 'home'
        LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.side = 'away'
        LEFT JOIN (
            SELECT team_id, season_end_year, source_key
            FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
            QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
        ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
        WHERE strftime(g.game_date, '%m-%d') = ?
          AND g.season_type IN ('Regular', 'Playoffs')
          AND (pgs.points >= 45 OR (pgs.points >= 30 AND pgs.reb >= 10 AND pgs.assists >= 10))
        ORDER BY rank_score DESC, pgs.points DESC
        LIMIT 12
        """,
        [mmdd],
    ).fetchall()

    # 2. Notable All-Star/legend birthdays on this calendar date
    bdays = con.execute(
        """
        SELECT p.person_id, p.display_name, EXTRACT(YEAR FROM p.birth_date)::INT AS yr,
               count(DISTINCT a.season_end_year) AS all_stars,
               (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1) AS bref_id
        FROM core.dim_person p
        JOIN core.fact_all_star_selection a ON a.person_id = p.person_id
        WHERE p.birth_date IS NOT NULL AND strftime(p.birth_date, '%m-%d') = ?
        GROUP BY 1, 2, 3
        HAVING count(DISTINCT a.season_end_year) >= 3
        ORDER BY all_stars DESC, yr ASC
        LIMIT 4
        """,
        [mmdd],
    ).fetchall()

    # 3. Notable trades on this calendar date
    trades = con.execute(
        """
        SELECT EXTRACT(YEAR FROM transaction_date)::INT AS yr, strftime(transaction_date, '%Y-%m-%d') AS d, description
        FROM core.fact_transaction
        WHERE transaction_date IS NOT NULL AND strftime(transaction_date, '%m-%d') = ?
          AND kind = 'trade' AND length(COALESCE(description, '')) BETWEEN 35 AND 300
        ORDER BY transaction_date DESC
        LIMIT 4
        """,
        [mmdd],
    ).fetchall()

    events = []
    for r in explosions:
        tag = "Playoffs · " if r[3] == "Playoffs" else ""
        line = f"{r[7]} PTS, {r[8] or 0} REB, {r[9] or 0} AST"
        if r[10] is not None and r[11] is not None:
            line += f" ({r[10]}-{r[11]} FG" + (f", {r[12]}-{r[13]} 3P" if r[12] is not None and r[13] else "") + ")"
        score = f"{r[16]} {r[14]}, {r[17]} {r[15]}" if r[14] is not None and r[15] is not None else ""
        events.append({
            "kind": "boxscore",
            "year": int(r[2]),
            "date": r[1],
            "gameId": r[0],
            "title": f"{r[4]} drops {r[7]} for {r[5]} vs {r[6]}",
            "detail": f"{tag}{r[1]}: {r[4]} ({r[5]}) posted {line} vs {r[6]}" + (f" (Final: {score})." if score else "."),
            "source": _bref_box_url(r[1], r[18]) or "",
            "brefUrl": _bref_box_url(r[1], r[18]) or "",
        })
    for r in bdays:
        bref_u = _bref_player_url(r[4]) or ""
        events.append({
            "kind": "birthday",
            "year": int(r[2]),
            "title": f"{r[1]} born ({r[3]}× All-Star)",
            "detail": f"NBA All-Star {r[1]} ({r[3]}× All-Star) was born on this day in {r[2]}.",
            "source": bref_u,
            "brefUrl": bref_u,
        })
    for r in trades:
        events.append({
            "kind": "trade",
            "year": int(r[0]),
            "date": r[1],
            "title": f"Trade ({r[0]}): {r[2][:110]}",
            "detail": f"{r[1]}: {r[2]}",
            "source": "",
        })
    return {"events": events}


def _act_records(con, _real: str, params: dict) -> dict:
    kind = str(params.get("kind") or "top_scoring")
    limit = max(1, min(int(params.get("limit") or 12), 25))
    offset = max(0, min(int(params.get("offset") or 0), 200))
    if kind == "top_scoring":
        rows = con.execute(
            """
            SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type, p.display_name,
                   COALESCE(tl_p.season_team_name, tp.display_name),
                   COALESCE(tl_o.season_team_name, op.display_name),
                   pgs.points, pgs.reb, pgs.assists, pgs.fgm, pgs.fga, r.away_score, r.home_score,
                   pgs.is_home, tsi.source_key, g.game_id
            FROM core.fact_player_game_stats pgs
            JOIN core.dim_game g ON g.game_id = pgs.game_id
            JOIN core.dim_person p ON p.person_id = pgs.person_id
            LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
            LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
            LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
            LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
            LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE g.season_type IN ('Regular', 'Playoffs') AND pgs.points >= 60
            ORDER BY pgs.points DESC, g.game_date DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        out_rows = []
        for r in rows:
            team_score = r[11] if r[12] else r[10]
            opp_score = r[10] if r[12] else r[11]
            score_str = f" ({team_score}-{opp_score})" if team_score is not None and opp_score is not None else ""
            out_rows.append({
                "date": r[0], "seasonType": r[1], "player": r[2], "team": r[3], "opponent": r[4],
                "matchup": f"{r[3]} vs {r[4]}{score_str}",
                "teamScore": team_score, "oppScore": opp_score,
                "pts": r[5], "reb": r[6], "ast": r[7], "fgm": r[8], "fga": r[9],
                "awayScore": r[10], "homeScore": r[11], "isHome": bool(r[12]) if r[12] is not None else None,
                "brefUrl": _bref_box_url(r[0], r[13]), "gameId": r[14],
            })
        return {"kind": kind, "rows": out_rows}
    if kind in ("upsets", "biggest_upsets"):
        rows = con.execute(
            """
            SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_year, g.season_type,
                   COALESCE(tl_a.season_team_name, ta.display_name),
                   COALESCE(tl_h.season_team_name, th.display_name),
                   r.away_score, r.home_score,
                   CASE WHEN r.winner_team_id = g.home_team_id THEN bl.decimal_home ELSE bl.decimal_away END AS win_odds,
                   CASE WHEN r.winner_team_id = g.home_team_id THEN bl.spread_home ELSE bl.spread_away END AS win_spread,
                   CASE WHEN r.winner_team_id = g.home_team_id THEN COALESCE(tl_h.season_team_name, th.display_name) ELSE COALESCE(tl_a.season_team_name, ta.display_name) END AS winner_name,
                   CASE WHEN r.winner_team_id = g.home_team_id THEN COALESCE(tl_a.season_team_name, ta.display_name) ELSE COALESCE(tl_h.season_team_name, th.display_name) END AS loser_name,
                   tsi.source_key, g.game_id
            FROM betting.game_line bl
            JOIN core.dim_game g ON g.game_id = bl.game_id
            JOIN core.fact_game_result r ON r.game_id = g.game_id
            LEFT JOIN core.dim_team th ON th.team_id = g.home_team_id
            LEFT JOIN core.dim_team ta ON ta.team_id = g.away_team_id
            LEFT JOIN core.game_team_labels tl_h ON tl_h.game_id = g.game_id AND tl_h.side = 'home'
            LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.side = 'away'
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE bl.match_status = 'matched'
              AND g.season_type IN ('Regular', 'Playoffs')
              AND (CASE WHEN r.winner_team_id = g.home_team_id THEN bl.decimal_home ELSE bl.decimal_away END) BETWEEN 5.0 AND 30.0
            ORDER BY win_odds DESC, g.game_date DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "kind": kind,
            "rows": [
                {
                    "date": r[0], "season": r[1], "seasonType": r[2], "awayTeam": r[3], "homeTeam": r[4],
                    "awayScore": r[5], "homeScore": r[6],
                    "winner": r[9], "loser": r[10],
                    "score": f"{max(r[5], r[6])}-{min(r[5], r[6])}" if r[5] is not None and r[6] is not None else "",
                    "underdogDecimal": round(float(r[7]), 2), "winnerDecimalOdds": round(float(r[7]), 2),
                    "brefUrl": _bref_box_url(r[0], r[11]), "gameId": r[12],
                }
                for r in rows
            ],
        }
    if kind in ("mvp_races", "mvp_close_races"):
        rows = con.execute(
            """
            WITH top2 AS (
                SELECT season_end_year, player_name, bref_player_id, round(share, 3) AS share, winner,
                       ROW_NUMBER() OVER (PARTITION BY season_end_year ORDER BY share DESC NULLS LAST) AS rk
                FROM core.fact_award_vote
                WHERE award = 'nba mvp' AND share IS NOT NULL
            )
            SELECT w.season_end_year, w.player_name, w.share, r.player_name, r.share, round(w.share - r.share, 3) AS gap,
                   w.bref_player_id, r.bref_player_id
            FROM top2 w
            JOIN top2 r ON w.season_end_year = r.season_end_year AND w.rk = 1 AND r.rk = 2
            ORDER BY gap ASC, w.season_end_year DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "kind": kind,
            "rows": [
                {
                    "year": int(r[0]), "season": str(int(r[0])), "winner": r[1], "winnerShare": r[2],
                    "winnerPts": f"{r[2]} share", "runnerUp": r[3], "runnerUpShare": r[4],
                    "runnerUpPts": f"{r[4]} share", "gap": r[5], "margin": f"{r[5]} share",
                    "winnerUrl": _bref_player_url(r[6]), "runnerUpUrl": _bref_player_url(r[7]),
                }
                for r in rows
            ],
        }
    if kind in ("salaries", "top_salaries"):
        rows = con.execute(
            """
            SELECT s.season_end_year, p.display_name, t.display_name, s.salary_usd,
                   (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1) AS bref_id
            FROM core.fact_player_salary s
            JOIN core.dim_person p ON p.person_id = s.person_id
            LEFT JOIN core.dim_team t ON t.team_id = s.team_id
            WHERE s.salary_usd IS NOT NULL
            ORDER BY s.salary_usd DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "kind": kind,
            "rows": [
                {"year": int(r[0]), "season": str(int(r[0])), "player": r[1], "team": r[2], "salary": int(r[3]), "salaryUsd": int(r[3]), "brefUrl": _bref_player_url(r[4])}
                for r in rows
            ],
        }
    return {"kind": kind, "rows": []}


def _act_fuel_context(con, _real: str, params: dict) -> dict:
    items = (params.get("items") or [])[:20]
    out = {}
    for item in items:
        name = str(item.get("player") or "").strip()
        if not name:
            continue
        row = con.execute(
            """
            SELECT p.display_name, count(*) AS gp, max(pgs.points) AS career_high_pts,
                   max(pgs.fg3a - pgs.fg3m) AS worst_3p_misses,
                   round(avg(pgs.points), 1) AS career_ppg,
                   (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1) AS bref_id
            FROM core.fact_player_game_stats pgs
            JOIN core.dim_person p ON p.person_id = pgs.person_id
            JOIN core.dim_game g ON g.game_id = pgs.game_id
            WHERE lower(p.display_name) = lower(?) AND g.season_type = 'Regular'
              AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0 OR COALESCE(pgs.fga, 0) > 0 OR COALESCE(pgs.reb, 0) > 0 OR COALESCE(pgs.assists, 0) > 0)
            GROUP BY p.person_id, p.display_name
            ORDER BY gp DESC LIMIT 1
            """,
            [name],
        ).fetchone()
        if row:
            out[name] = {
                "games": int(row[1]), "careerHighPts": row[2], "careerPpg": row[4],
                "brefUrl": _bref_player_url(row[5]),
            }
    return {"context": out}


ARCHETYPE_KINDS = (
    "role_player_eruptions",
    "wrong_number_shame",
    "kryptonite_matchups",
    "combine_freaks",
    "long_buzzer_beaters",
    "blown_leads",
    "fired_winning_coaches",
    "boomerang_stints",
    "crowded_jerseys",
    "ghost_arenas",
    "bargain_stars",
    "draft_steals",
    "playoff_risers",
    "triple_double_monsters",
    "five_by_five",
    "suitcase_journeymen",
    "ot_marathons",
    "franchise_lifers",
)


def _act_story_archetypes(con, _real: str, params: dict) -> dict:
    kind = str(params.get("archetype") or "role_player_eruptions").strip()
    limit = max(1, min(int(params.get("limit") or 8), 20))
    offset = max(0, min(int(params.get("offset") or 0), 200))

    if kind == "role_player_eruptions":
        rows = con.execute(
            """
            WITH career AS (
                SELECT person_id, count(*) AS gp, round(avg(points), 1) AS ppg
                FROM core.fact_player_game_stats
                WHERE points IS NOT NULL
                  AND (COALESCE(num_minutes, 0) > 0 OR COALESCE(points, 0) > 0 OR COALESCE(fga, 0) > 0)
                GROUP BY 1
                HAVING count(*) >= 82 AND avg(points) < 11.0
            )
            SELECT strftime(g.game_date, '%Y-%m-%d'), p.display_name,
                   COALESCE(tl_p.season_team_name, tp.display_name),
                   COALESCE(tl_o.season_team_name, op.display_name),
                   pgs.points, pgs.reb, pgs.assists, pgs.fgm, pgs.fga, c.ppg, c.gp,
                   r.away_score, r.home_score, pgs.is_win, tsi.source_key
            FROM core.fact_player_game_stats pgs
            JOIN career c USING (person_id)
            JOIN core.dim_person p USING (person_id)
            JOIN core.dim_game g USING (game_id)
            LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
            LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
            LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
            LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
            LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE pgs.points >= 40 AND g.season_type = 'Regular'
            ORDER BY pgs.points DESC, c.ppg ASC, g.game_date DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "date": r[0], "player": r[1], "team": r[2], "opponent": r[3],
                    "pts": r[4], "reb": r[5] or 0, "ast": r[6] or 0, "fgm": r[7], "fga": r[8],
                    "careerPpg": r[9], "careerGames": int(r[10]),
                    "awayScore": r[11], "homeScore": r[12], "isWin": bool(r[13]) if r[13] is not None else None,
                    "brefUrl": _bref_box_url(r[0], r[14]) or "",
                }
                for r in rows
            ],
        }

    if kind == "wrong_number_shame":
        rows = con.execute(
            """
            SELECT strftime(g.game_date, '%Y-%m-%d'), p.display_name,
                   COALESCE(tl_p.season_team_name, tp.display_name),
                   COALESCE(tl_o.season_team_name, op.display_name),
                   pgs.points, pgs.fgm, pgs.fga, pgs.reb, pgs.assists, pgs.turnovers,
                   round(pgs.num_minutes, 1), pgs.is_win, tsi.source_key
            FROM core.fact_player_game_stats pgs
            JOIN core.dim_person p USING (person_id)
            JOIN core.dim_game g USING (game_id)
            LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
            LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
            LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
            LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE g.season_start >= 1985 AND g.season_type IN ('Regular', 'Playoffs')
              AND ((pgs.fgm = 0 AND pgs.fga >= 12) OR (pgs.points = 0 AND pgs.num_minutes >= 38))
            ORDER BY pgs.fga DESC, pgs.num_minutes DESC, g.game_date DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "date": r[0], "player": r[1], "team": r[2], "opponent": r[3],
                    "pts": r[4], "fgm": r[5], "fga": r[6], "reb": r[7] or 0, "ast": r[8] or 0,
                    "tov": r[9] or 0, "min": r[10], "isWin": bool(r[11]) if r[11] is not None else None,
                    "brefUrl": _bref_box_url(r[0], r[12]) or "",
                }
                for r in rows
            ],
        }

    if kind == "kryptonite_matchups":
        rows = con.execute(
            """
            SELECT m.season_id, po.display_name, pd.display_name, m.gp,
                   round(m.partial_poss, 1), m.player_pts, m.matchup_fgm, m.matchup_fga,
                   round(m.matchup_fg_pct, 3), m.matchup_tov, m.matchup_blk,
                   (SELECT source_key FROM core.person_source_id WHERE person_id = pd.person_id AND source_system = 'basketball_reference' LIMIT 1)
            FROM core.fact_season_matchup m
            JOIN core.dim_person po ON po.person_id = m.off_player_id
            JOIN core.dim_person pd ON pd.person_id = m.def_player_id
            WHERE m.partial_poss >= 50 AND m.matchup_fga >= 20 AND m.matchup_fg_pct <= 0.31
            ORDER BY m.matchup_fg_pct ASC, m.matchup_fga DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "seasonId": str(r[0]), "scorer": r[1], "defender": r[2], "games": int(r[3]),
                    "possessions": r[4], "ptsAllowed": int(r[5] or 0), "fgm": int(r[6] or 0),
                    "fga": int(r[7] or 0), "fgPct": r[8], "tov": int(r[9] or 0), "blk": int(r[10] or 0),
                    "brefUrl": _bref_player_url(r[11]) or "",
                }
                for r in rows
            ],
        }

    if kind == "combine_freaks":
        rows = con.execute(
            """
            WITH career AS (
                SELECT person_id, count(*) AS gp, round(avg(points), 1) AS ppg
                FROM core.fact_player_game_stats
                WHERE points IS NOT NULL
                GROUP BY 1
            )
            SELECT dc.season, dc.player_name, dc.position,
                   dc.height_wo_shoes_ft_in, dc.wingspan_ft_in,
                   round(dc.wingspan - dc.height_wo_shoes, 2) AS plus_ws,
                   dc.max_vertical_leap, c.gp, c.ppg,
                   (SELECT source_key FROM core.person_source_id WHERE person_id = dc.player_id AND source_system = 'basketball_reference' LIMIT 1)
            FROM core.fact_draft_combine dc
            LEFT JOIN career c ON c.person_id = dc.player_id
            WHERE dc.wingspan IS NOT NULL AND dc.height_wo_shoes IS NOT NULL
              AND (dc.wingspan - dc.height_wo_shoes >= 8.0 OR dc.max_vertical_leap >= 42.0)
              AND c.gp IS NOT NULL
            ORDER BY plus_ws DESC, dc.max_vertical_leap DESC NULLS LAST
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "season": str(r[0]), "player": r[1], "position": r[2] or "",
                    "height": r[3] or "", "wingspan": r[4] or "", "plusWingspanIn": r[5],
                    "maxVertIn": r[6], "careerGames": int(r[7]), "careerPpg": r[8],
                    "brefUrl": _bref_player_url(r[9]) or "",
                }
                for r in rows
            ],
        }

    if kind == "long_buzzer_beaters":
        rows = con.execute(
            """
            SELECT strftime(g.game_date, '%Y-%m-%d'), p.display_name,
                   COALESCE(tl_p.season_team_name, tp.display_name),
                   COALESCE(tl_o.season_team_name, op.display_name),
                   s.period, s.seconds_remaining, s.distance_feet, s.source_action,
                   r.away_score, r.home_score, tsi.source_key
            FROM core.fact_shot s
            JOIN core.dim_person p USING (person_id)
            JOIN core.dim_game g USING (game_id)
            LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
            LEFT JOIN core.dim_team tp ON tp.team_id = s.team_id
            LEFT JOIN core.dim_team op ON op.team_id = CASE WHEN s.team_id = g.home_team_id THEN g.away_team_id ELSE g.home_team_id END
            LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = s.team_id
            LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = CASE WHEN s.team_id = g.home_team_id THEN g.away_team_id ELSE g.home_team_id END
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE s.made = true AND s.period >= 4 AND s.seconds_remaining <= 2 AND s.distance_feet >= 38
            ORDER BY s.distance_feet DESC, g.game_date DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "date": r[0], "player": r[1], "team": r[2], "opponent": r[3],
                    "period": int(r[4]), "secondsLeft": int(r[5]), "distanceFeet": int(r[6]),
                    "action": r[7] or "shot", "awayScore": r[8], "homeScore": r[9],
                    "brefUrl": _bref_box_url(r[0], r[10]) or "",
                }
                for r in rows
            ],
        }

    if kind == "blown_leads":
        rows = con.execute(
            """
            SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type,
                   COALESCE(tl_p.season_team_name, tp.display_name) AS loser,
                   COALESCE(tl_o.season_team_name, op.display_name) AS winner,
                   ts.biggest_lead, ts.pts,
                   CASE WHEN ts.is_home THEN r.away_score ELSE r.home_score END AS opp_pts,
                   ts.lead_changes, tsi.source_key
            FROM core.fact_team_game_stats ts
            JOIN core.dim_game g USING (game_id)
            LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
            LEFT JOIN core.dim_team tp ON tp.team_id = ts.team_id
            LEFT JOIN core.dim_team op ON op.team_id = CASE WHEN ts.is_home THEN g.away_team_id ELSE g.home_team_id END
            LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = ts.team_id
            LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = CASE WHEN ts.is_home THEN g.away_team_id ELSE g.home_team_id END
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE ts.is_win = false AND ts.biggest_lead >= 25
            ORDER BY ts.biggest_lead DESC, g.game_date DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "date": r[0], "seasonType": r[1], "loser": r[2], "winner": r[3],
                    "biggestLead": int(r[4]), "loserPts": r[5], "winnerPts": r[6],
                    "leadChanges": r[7], "brefUrl": _bref_box_url(r[0], r[8]) or "",
                }
                for r in rows
            ],
        }

    if kind == "fired_winning_coaches":
        # Distinguish coaches who actually departed mid-season from successful replacements
        # who finished the year: require that this coach did NOT return the next season AND
        # either (a) an in-season coach_change transaction links this exact coach & team, or
        # (b) another coach from the same team-season returned the following year (confirming successor).
        rows = con.execute(
            """
            SELECT cs.season_year, cs.coach_name, t.display_name, cs.wins, cs.losses,
                   round(cs.win_pct, 3), cs.coaches_in_season, cs.source_url,
                   (SELECT string_agg(o.coach_name, ', ')
                    FROM core.fact_coach_season o
                    JOIN core.fact_coach_season nxt
                      ON nxt.team_id = o.team_id
                     AND nxt.coach_bbr_slug = o.coach_bbr_slug
                     AND nxt.season_end_year = o.season_end_year + 1
                    WHERE o.team_id = cs.team_id
                      AND o.season_year = cs.season_year
                      AND o.coach_bbr_slug <> cs.coach_bbr_slug
                   ) AS replaced_by,
                   (SELECT min(strftime(ft.transaction_date, '%Y-%m-%d') || ': ' || ft.description)
                    FROM core.fact_transaction ft
                    JOIN core.bridge_transaction_party bt_team
                      ON bt_team.transaction_id = ft.transaction_id
                     AND bt_team.role = 'from_team'
                     AND bt_team.team_id = cs.team_id
                    JOIN core.bridge_transaction_party bt_coach
                      ON bt_coach.transaction_id = ft.transaction_id
                     AND bt_coach.role = 'coach'
                     AND bt_coach.coach_key = cs.coach_bbr_slug
                    WHERE ft.kind = 'coach_change'
                      AND ft.transaction_date BETWEEN make_date(cs.season_end_year - 1, 10, 1) AND make_date(cs.season_end_year, 4, 20)
                   ) AS departure_note
            FROM core.fact_coach_season cs
            JOIN core.dim_team t USING (team_id)
            WHERE cs.coaches_in_season >= 2 AND cs.wins >= 20 AND cs.win_pct >= 0.50
              AND NOT EXISTS (
                  SELECT 1 FROM core.fact_coach_season nxt
                  WHERE nxt.team_id = cs.team_id
                    AND nxt.coach_bbr_slug = cs.coach_bbr_slug
                    AND nxt.season_end_year = cs.season_end_year + 1
              )
              AND (
                  EXISTS (
                      SELECT 1 FROM core.fact_coach_season o
                      JOIN core.fact_coach_season nxt
                        ON nxt.team_id = o.team_id
                       AND nxt.coach_bbr_slug = o.coach_bbr_slug
                       AND nxt.season_end_year = o.season_end_year + 1
                      WHERE o.team_id = cs.team_id
                        AND o.season_year = cs.season_year
                        AND o.coach_bbr_slug <> cs.coach_bbr_slug
                  )
                  OR EXISTS (
                      SELECT 1 FROM core.fact_transaction ft
                      JOIN core.bridge_transaction_party bt_team
                        ON bt_team.transaction_id = ft.transaction_id
                       AND bt_team.role = 'from_team'
                       AND bt_team.team_id = cs.team_id
                      JOIN core.bridge_transaction_party bt_coach
                        ON bt_coach.transaction_id = ft.transaction_id
                       AND bt_coach.role = 'coach'
                       AND bt_coach.coach_key = cs.coach_bbr_slug
                      WHERE ft.kind = 'coach_change'
                        AND ft.transaction_date BETWEEN make_date(cs.season_end_year - 1, 10, 1) AND make_date(cs.season_end_year, 4, 20)
                  )
              )
            ORDER BY cs.win_pct DESC, cs.wins DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "season": r[0], "coach": r[1], "team": r[2],
                    "wins": int(r[3]), "losses": int(r[4]), "winPct": r[5],
                    "coachesInSeason": int(r[6]), "brefUrl": r[7] or "",
                    "replacedBy": r[8] or "", "departureNote": r[9] or "",
                }
                for r in rows
            ],
        }

    if kind == "boomerang_stints":
        rows = con.execute(
            """
            SELECT p.display_name, t.display_name, count(*) AS stints, sum(rs.games) AS gp,
                   min(strftime(rs.start_date, '%Y-%m-%d')), max(strftime(rs.end_date, '%Y-%m-%d')),
                   (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
            FROM core.fact_roster_spell rs
            JOIN core.dim_person p USING (person_id)
            JOIN core.dim_team t USING (team_id)
            GROUP BY p.person_id, p.display_name, t.display_name
            HAVING count(*) >= 3 AND sum(rs.games) >= 20
            ORDER BY stints DESC, gp DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "player": r[0], "team": r[1], "stints": int(r[2]), "games": int(r[3]),
                    "firstDate": r[4], "lastDate": r[5], "brefUrl": _bref_player_url(r[6]) or "",
                }
                for r in rows
            ],
        }

    if kind == "crowded_jerseys":
        rows = con.execute(
            """
            SELECT t.display_name, b.jersey_number, count(DISTINCT b.person_id) AS players,
                   min(b.season_year), max(b.season_year)
            FROM core.bridge_player_team_season b
            JOIN core.dim_team t USING (team_id)
            WHERE b.jersey_number IS NOT NULL AND b.jersey_number <> ''
            GROUP BY 1, 2
            HAVING count(DISTINCT b.person_id) >= 18
            ORDER BY players DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {"team": r[0], "jersey": str(r[1]), "players": int(r[2]), "fromSeason": r[3], "toSeason": r[4], "brefUrl": ""}
                for r in rows
            ],
        }

    if kind == "ghost_arenas":
        rows = con.execute(
            """
            SELECT g.arena_name, COALESCE(NULLIF(g.arena_city, ''), '') AS city,
                   max(NULLIF(g.arena_state, '')) AS state, count(*) AS games,
                   min(strftime(g.game_date, '%Y-%m-%d')), max(strftime(g.game_date, '%Y-%m-%d'))
            FROM core.dim_game g
            WHERE g.arena_name IS NOT NULL AND g.arena_name <> '' AND g.season_type IN ('Regular', 'Playoffs')
            GROUP BY 1, 2
            HAVING count(*) BETWEEN 1 AND 8
            ORDER BY games ASC, max(g.game_date) DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {"arena": r[0], "city": r[1] or "", "state": r[2] or "", "games": int(r[3]), "firstDate": r[4], "lastDate": r[5], "brefUrl": ""}
                for r in rows
            ],
        }

    if kind == "bargain_stars":
        rows = con.execute(
            """
            WITH season_stats AS (
                SELECT pgs.person_id, (g.season_start + 1) AS season_end_year,
                       count(*) AS gp, round(avg(pgs.points), 1) AS ppg
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_game g USING (game_id)
                WHERE g.season_type = 'Regular' AND g.season_start >= 2010 AND pgs.points IS NOT NULL
                GROUP BY 1, 2
                HAVING count(*) >= 45 AND avg(pgs.points) >= 18.0
            )
            SELECT s.season_end_year, p.display_name, t.display_name, s.salary_usd, st.ppg, st.gp,
                   (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
            FROM core.fact_player_salary s
            JOIN season_stats st ON st.person_id = s.person_id AND st.season_end_year = s.season_end_year
            JOIN core.dim_person p ON p.person_id = s.person_id
            LEFT JOIN core.dim_team t ON t.team_id = s.team_id
            WHERE s.salary_usd IS NOT NULL AND s.salary_usd BETWEEN 500000 AND 4500000
            ORDER BY st.ppg DESC, s.salary_usd ASC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "season": str(int(r[0])), "player": r[1], "team": r[2] or "",
                    "salaryUsd": int(r[3]), "ppg": r[4], "games": int(r[5]),
                    "brefUrl": _bref_player_url(r[6]) or "",
                }
                for r in rows
            ],
        }

    if kind == "draft_steals":
        rows = con.execute(
            """
            WITH latest_pick AS (
                SELECT person_id, draft_year, overall_pick, team_id
                FROM core.fact_draft_pick
                WHERE overall_pick IS NOT NULL
                QUALIFY ROW_NUMBER() OVER (PARTITION BY person_id ORDER BY draft_year DESC, overall_pick ASC) = 1
            ),
            career AS (
                SELECT person_id, count(*) AS gp, round(avg(points), 1) AS ppg
                FROM core.fact_player_game_stats
                WHERE points IS NOT NULL AND (COALESCE(num_minutes, 0) > 0 OR points > 0)
                GROUP BY 1 HAVING count(*) >= 100
            ),
            asg AS (SELECT person_id, count(*) AS all_stars FROM core.fact_all_star_selection GROUP BY 1),
            mvps AS (SELECT person_id, count(*) AS mvps FROM core.fact_award_vote WHERE award = 'nba mvp' AND winner = true GROUP BY 1)
            SELECT dp.draft_year, dp.overall_pick, p.display_name, t.display_name,
                   COALESCE(a.all_stars, 0), COALESCE(m.mvps, 0), c.ppg, c.gp,
                   (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
            FROM latest_pick dp
            JOIN core.dim_person p USING (person_id)
            JOIN career c USING (person_id)
            LEFT JOIN core.dim_team t ON t.team_id = dp.team_id
            LEFT JOIN asg a USING (person_id)
            LEFT JOIN mvps m USING (person_id)
            WHERE dp.draft_year >= 1970 AND dp.overall_pick >= 30 AND (COALESCE(a.all_stars, 0) >= 1 OR c.ppg >= 15.0)
            ORDER BY COALESCE(m.mvps, 0) * 20 + COALESCE(a.all_stars, 0) * 4 + c.ppg DESC, dp.overall_pick DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "draftYear": int(r[0]), "pick": int(r[1]), "player": r[2], "team": r[3] or "",
                    "allStars": int(r[4]), "mvps": int(r[5]), "careerPpg": r[6], "careerGames": int(r[7]),
                    "brefUrl": _bref_player_url(r[8]) or "",
                }
                for r in rows
            ],
        }

    if kind == "playoff_risers":
        rows = con.execute(
            """
            WITH agg AS (
                SELECT person_id, g.season_type, count(*) AS gp, avg(points) AS ppg
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_game g USING (game_id)
                WHERE g.season_type IN ('Regular', 'Playoffs') AND (COALESCE(num_minutes, 0) > 0 OR points > 0)
                GROUP BY 1, 2
            )
            SELECT p.display_name, p.from_year, p.to_year,
                   round(r.ppg, 1), round(po.ppg, 1), round(po.ppg - r.ppg, 1) AS diff, po.gp,
                   (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
            FROM agg r
            JOIN agg po ON r.person_id = po.person_id AND r.season_type = 'Regular' AND po.season_type = 'Playoffs'
            JOIN core.dim_person p ON p.person_id = r.person_id
            WHERE r.gp >= 200 AND po.gp >= 30 AND po.ppg >= 15.0
            ORDER BY diff DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "player": r[0], "fromYear": r[1], "toYear": r[2],
                    "regPpg": r[3], "poPpg": r[4], "diff": r[5], "poGames": int(r[6]),
                    "brefUrl": _bref_player_url(r[7]) or "",
                }
                for r in rows
            ],
        }

    if kind == "triple_double_monsters":
        rows = con.execute(
            """
            SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type, p.display_name,
                   COALESCE(tl_p.season_team_name, tp.display_name),
                   COALESCE(tl_o.season_team_name, op.display_name),
                   pgs.points, pgs.reb, pgs.assists, pgs.is_win, tsi.source_key
            FROM core.fact_player_game_stats pgs
            JOIN core.dim_person p USING (person_id)
            JOIN core.dim_game g USING (game_id)
            LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
            LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
            LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
            LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE g.season_type IN ('Regular', 'Playoffs')
              AND pgs.points >= 30 AND pgs.reb >= 10 AND pgs.assists >= 10
              AND (pgs.points >= 45 OR (pgs.reb >= 18 AND pgs.assists >= 15))
            ORDER BY (pgs.points + pgs.reb + pgs.assists) DESC, g.game_date DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "date": r[0], "seasonType": r[1], "player": r[2], "team": r[3], "opponent": r[4],
                    "pts": r[5], "reb": r[6], "ast": r[7], "isWin": bool(r[8]) if r[8] is not None else None,
                    "brefUrl": _bref_box_url(r[0], r[9]) or "",
                }
                for r in rows
            ],
        }

    if kind == "five_by_five":
        rows = con.execute(
            """
            SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type, p.display_name,
                   COALESCE(tl_p.season_team_name, tp.display_name),
                   COALESCE(tl_o.season_team_name, op.display_name),
                   pgs.points, pgs.reb, pgs.assists, pgs.steals, pgs.blocks, tsi.source_key
            FROM core.fact_player_game_stats pgs
            JOIN core.dim_person p USING (person_id)
            JOIN core.dim_game g USING (game_id)
            LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
            LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
            LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
            LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE g.season_type IN ('Regular', 'Playoffs')
              AND pgs.points >= 5 AND pgs.reb >= 5 AND pgs.assists >= 5 AND pgs.steals >= 5 AND pgs.blocks >= 5
            ORDER BY (pgs.points + pgs.reb + pgs.assists + pgs.steals + pgs.blocks) DESC, g.game_date DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "date": r[0], "seasonType": r[1], "player": r[2], "team": r[3], "opponent": r[4],
                    "pts": r[5], "reb": r[6], "ast": r[7], "stl": r[8], "blk": r[9],
                    "brefUrl": _bref_box_url(r[0], r[10]) or "",
                }
                for r in rows
            ],
        }

    if kind == "suitcase_journeymen":
        rows = con.execute(
            """
            SELECT p.display_name, count(DISTINCT pgs.team_id) AS teams, count(*) AS gp,
                   min(g.season_year), max(g.season_year),
                   (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
            FROM core.fact_player_game_stats pgs
            JOIN core.dim_person p USING (person_id)
            JOIN core.dim_game g USING (game_id)
            WHERE g.season_type = 'Regular' AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0)
            GROUP BY p.person_id, p.display_name
            HAVING count(DISTINCT pgs.team_id) >= 10
            ORDER BY teams DESC, gp DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "player": r[0], "teams": int(r[1]), "games": int(r[2]),
                    "fromSeason": r[3], "toSeason": r[4],
                    "brefUrl": _bref_player_url(r[5]) or "",
                }
                for r in rows
            ],
        }

    if kind == "ot_marathons":
        rows = con.execute(
            """
            WITH periods AS (
                SELECT game_id, max(period_number) AS max_p
                FROM core.fact_game_period_score
                GROUP BY 1
                HAVING max(period_number) >= 7
            )
            SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type,
                   COALESCE(tl_a.season_team_name, ta.display_name), r.away_score,
                   COALESCE(tl_h.season_team_name, th.display_name), r.home_score,
                   (pr.max_p - 4) AS ots, tsi.source_key
            FROM periods pr
            JOIN core.dim_game g USING (game_id)
            JOIN core.fact_game_result r USING (game_id)
            LEFT JOIN core.dim_team th ON th.team_id = g.home_team_id
            LEFT JOIN core.dim_team ta ON ta.team_id = g.away_team_id
            LEFT JOIN core.game_team_labels tl_h ON tl_h.game_id = g.game_id AND tl_h.side = 'home'
            LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.side = 'away'
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE g.season_type IN ('Regular', 'Playoffs')
            ORDER BY pr.max_p DESC, (r.away_score + r.home_score) DESC, g.game_date DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "date": r[0], "seasonType": r[1],
                    "awayTeam": r[2], "awayScore": r[3],
                    "homeTeam": r[4], "homeScore": r[5],
                    "overtimes": int(r[6]),
                    "brefUrl": _bref_box_url(r[0], r[7]) or "",
                }
                for r in rows
            ],
        }

    if kind == "franchise_lifers":
        rows = con.execute(
            """
            WITH player_teams AS (
                SELECT pgs.person_id, count(DISTINCT pgs.team_id) AS nteams,
                       min(pgs.team_id) AS team_id, count(*) AS gp, round(avg(pgs.points), 1) AS ppg,
                       min(g.season_year) AS first_s, max(g.season_year) AS last_s
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_game g USING (game_id)
                WHERE g.season_type = 'Regular' AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0)
                GROUP BY 1
                HAVING count(DISTINCT pgs.team_id) = 1 AND count(*) >= 900
            )
            SELECT p.display_name, t.display_name, pt.gp, pt.ppg, pt.first_s, pt.last_s,
                   (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
            FROM player_teams pt
            JOIN core.dim_person p USING (person_id)
            JOIN core.dim_team t USING (team_id)
            ORDER BY pt.gp DESC
            LIMIT ? OFFSET ?
            """,
            [limit, offset],
        ).fetchall()
        return {
            "archetype": kind,
            "rows": [
                {
                    "player": r[0], "team": r[1], "games": int(r[2]), "ppg": r[3],
                    "fromSeason": r[4], "toSeason": r[5],
                    "brefUrl": _bref_player_url(r[6]) or "",
                }
                for r in rows
            ],
        }

    return {"archetype": kind, "rows": []}


def _act_records_bundle(con, real: str, params: dict) -> dict:
    """Runs all Stats Vault records and story archetypes inside a single DuckDB connection."""
    t0 = time.perf_counter()
    limit = max(1, min(int(params.get("limit") or 15), 25))
    records = {}
    for kind in ("top_scoring", "upsets", "mvp_races", "salaries"):
        records[kind] = _act_records(con, real, {"kind": kind, "limit": limit})["rows"]
    archetypes = {}
    for kind in ARCHETYPE_KINDS:
        archetypes[kind] = _act_story_archetypes(con, real, {"archetype": kind, "limit": limit, "offset": 0})["rows"]
    return {
        "limit": limit,
        "records": records,
        "archetypes": archetypes,
        "queryMs": int((time.perf_counter() - t0) * 1000),
    }


ALCHEMIST_CATEGORIES = (
    "on_this_day",
    "top_scoring",
    "upsets",
    "mvp_races",
    "salaries",
    *ARCHETYPE_KINDS,
)


def _act_alchemist_mine(con, real: str, params: dict) -> dict:
    """Parameterized single-connection Warehouse slicer for Story Alchemist.

    Supports filtering by player, franchise team_id, year range, Regular/Playoffs stage,
    MM-DD calendar day, category subset, and rotating SQL offsets.
    """
    t0 = time.perf_counter()
    mmdd = str(params.get("day") or "").strip()
    if mmdd and not re.fullmatch(r"\d{2}-\d{2}", mmdd):
        mmdd = ""
    raw_cats = params.get("categories") or []
    cats = [str(c).strip() for c in raw_cats if str(c).strip() in ALCHEMIST_CATEGORIES]
    if not cats:
        cats = ["on_this_day", "top_scoring", "upsets", "mvp_races", "salaries", "draft_steals", "playoff_risers", "triple_double_monsters", "five_by_five"]
    cats = list(dict.fromkeys(cats))[:14]

    per_cat = max(1, min(int(params.get("perCategory") or 5), 12))
    offset = max(0, min(int(params.get("offset") or 0), 200))

    person_id = int(params["personId"]) if params.get("personId") is not None else None
    resolved_player = None
    player_q = str(params.get("player") or "").strip()
    if person_id is None and player_q:
        res = _act_resolve_players(con, real, {"names": [player_q], "limit": 1})
        hits = res["matches"].get(player_q, [])
        if hits:
            person_id = hits[0]["personId"]
            resolved_player = hits[0]["name"]
        else:
            return {
                "supported": True,
                "playerNotFound": player_q,
                "resolvedPlayer": None,
                "categories": {},
                "queryMs": int((time.perf_counter() - t0) * 1000),
            }
    elif person_id is not None:
        prow = con.execute("SELECT display_name FROM core.dim_person WHERE person_id = ?", [person_id]).fetchone()
        resolved_player = prow[0] if prow else None

    team_id = int(params["teamId"]) if params.get("teamId") is not None else None
    from_year = int(params["fromYear"]) if params.get("fromYear") is not None else None
    to_year = int(params["toYear"]) if params.get("toYear") is not None else None
    if from_year is not None:
        from_year = max(1946, min(from_year, 2030))
    if to_year is not None:
        to_year = max(1946, min(to_year, 2030))
    if from_year is not None and to_year is not None and from_year > to_year:
        from_year, to_year = to_year, from_year

    season_type = str(params.get("seasonType") or "all").strip()
    if season_type not in ("Regular", "Playoffs"):
        season_type = "all"

    has_filter = any(x is not None for x in (person_id, team_id, from_year, to_year)) or season_type != "all"

    # Unfiltered fast path: reuse existing queries inside the same DuckDB connection with SQL offset rotation.
    if not has_filter:
        out: dict[str, list[dict]] = {}
        for idx, cat in enumerate(cats):
            cat_offset = offset if len(cats) == 1 else (offset * 2 + idx) % 40 if offset > 0 else 0
            if cat == "on_this_day":
                out[cat] = _act_on_this_day(con, real, {"day": mmdd})["events"] if mmdd else []
            elif cat in ("top_scoring", "upsets", "mvp_races", "salaries"):
                out[cat] = _act_records(con, real, {"kind": cat, "limit": per_cat, "offset": cat_offset})["rows"]
            elif cat in ARCHETYPE_KINDS:
                out[cat] = _act_story_archetypes(con, real, {"archetype": cat, "limit": per_cat, "offset": cat_offset})["rows"]
        return {
            "supported": True,
            "filtered": False,
            "resolvedPlayer": resolved_player,
            "categories": out,
            "queryMs": int((time.perf_counter() - t0) * 1000),
        }

    # Filtered deep Warehouse path: strictly parameterized queries with relaxed thresholds for narrow slices.
    narrow_era = from_year is not None and to_year is not None and (to_year - from_year) <= 15
    is_narrow = person_id is not None or team_id is not None or narrow_era or season_type == "Playoffs"
    st_list = [season_type] if season_type in ("Regular", "Playoffs") else ["Regular", "Playoffs"]
    st_sql = "g.season_type = ?" if len(st_list) == 1 else "g.season_type IN (?, ?)"

    def game_year_clause(col: str = "EXTRACT(YEAR FROM g.game_date)::INT") -> tuple[str, list[Any]]:
        parts: list[str] = []
        args: list[Any] = []
        if from_year is not None:
            parts.append(f"{col} >= ?")
            args.append(from_year)
        if to_year is not None:
            parts.append(f"{col} <= ?")
            args.append(to_year)
        return (" AND ".join(parts) if parts else "1=1"), args

    def run_cat(cat: str, cat_off: int) -> list[dict]:
        yr_sql, yr_args = game_year_clause()

        if cat == "on_this_day":
            if not mmdd:
                return []
            min_pts = 20 if person_id is not None else 30 if (team_id is not None or narrow_era or season_type == "Playoffs") else 45
            p_sql, p_args = ("pgs.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("(pgs.team_id = ? OR pgs.opponent_team_id = ?)", [team_id, team_id]) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                SELECT g.game_id, strftime(g.game_date, '%Y-%m-%d') AS d, EXTRACT(YEAR FROM g.game_date)::INT AS yr,
                       g.season_type, p.display_name,
                       COALESCE(tl_p.season_team_name, tp.display_name) AS team,
                       COALESCE(tl_o.season_team_name, op.display_name) AS opp,
                       pgs.points, pgs.reb, pgs.assists, pgs.fgm, pgs.fga, pgs.fg3m, pgs.fg3a,
                       r.away_score, r.home_score,
                       COALESCE(tl_a.season_abbreviation, ta.abbreviation) AS away_abbr,
                       COALESCE(tl_h.season_abbreviation, th.abbreviation) AS home_abbr,
                       tsi.source_key AS home_bref
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_game g ON g.game_id = pgs.game_id
                JOIN core.dim_person p ON p.person_id = pgs.person_id
                LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
                LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
                LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
                LEFT JOIN core.dim_team th ON th.team_id = g.home_team_id
                LEFT JOIN core.dim_team ta ON ta.team_id = g.away_team_id
                LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
                LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
                LEFT JOIN core.game_team_labels tl_h ON tl_h.game_id = g.game_id AND tl_h.side = 'home'
                LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.side = 'away'
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE strftime(g.game_date, '%m-%d') = ?
                  AND {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql}
                  AND pgs.points >= ?
                ORDER BY pgs.points DESC, g.game_date DESC
                LIMIT ? OFFSET ?
                """,
                [mmdd, *st_list, *yr_args, *p_args, *t_args, min_pts, per_cat, cat_off],
            ).fetchall()
            events = []
            for r in rows:
                tag = "Playoffs · " if r[3] == "Playoffs" else ""
                line = f"{r[7]} PTS, {r[8] or 0} REB, {r[9] or 0} AST"
                if r[10] is not None and r[11] is not None:
                    line += f" ({r[10]}-{r[11]} FG" + (f", {r[12]}-{r[13]} 3P" if r[12] is not None and r[13] else "") + ")"
                score = f"{r[16]} {r[14]}, {r[17]} {r[15]}" if r[14] is not None and r[15] is not None else ""
                bref_u = _bref_box_url(r[1], r[18]) or ""
                events.append({
                    "kind": "boxscore", "year": int(r[2]), "date": r[1], "gameId": r[0],
                    "title": f"{r[4]} drops {r[7]} for {r[5]} vs {r[6]}",
                    "detail": f"{tag}{r[1]}: {r[4]} ({r[5]}) posted {line} vs {r[6]}" + (f" (Final: {score})." if score else "."),
                    "source": bref_u, "brefUrl": bref_u,
                })
            return events

        if cat == "top_scoring":
            min_pts = 20 if person_id is not None else 40 if (team_id is not None or season_type == "Playoffs") else 50
            p_sql, p_args = ("pgs.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("pgs.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type, p.display_name,
                       COALESCE(tl_p.season_team_name, tp.display_name),
                       COALESCE(tl_o.season_team_name, op.display_name),
                       pgs.points, pgs.reb, pgs.assists, pgs.fgm, pgs.fga, r.away_score, r.home_score,
                       pgs.is_home, tsi.source_key, g.game_id
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_game g ON g.game_id = pgs.game_id
                JOIN core.dim_person p ON p.person_id = pgs.person_id
                LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
                LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
                LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
                LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
                LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql} AND pgs.points >= ?
                ORDER BY pgs.points DESC, g.game_date DESC
                LIMIT ? OFFSET ?
                """,
                [*st_list, *yr_args, *p_args, *t_args, min_pts, per_cat, cat_off],
            ).fetchall()
            out_rows = []
            for r in rows:
                team_score = r[11] if r[12] else r[10]
                opp_score = r[10] if r[12] else r[11]
                score_str = f" ({team_score}-{opp_score})" if team_score is not None and opp_score is not None else ""
                out_rows.append({
                    "date": r[0], "seasonType": r[1], "player": r[2], "team": r[3], "opponent": r[4],
                    "matchup": f"{r[3]} vs {r[4]}{score_str}",
                    "teamScore": team_score, "oppScore": opp_score,
                    "pts": r[5], "reb": r[6], "ast": r[7], "fgm": r[8], "fga": r[9],
                    "awayScore": r[10], "homeScore": r[11], "isHome": bool(r[12]) if r[12] is not None else None,
                    "brefUrl": _bref_box_url(r[0], r[13]) or "", "gameId": r[14],
                })
            return out_rows

        if cat == "upsets":
            min_odds = 2.6 if is_narrow else 5.0
            p_sql, p_args = (
                "EXISTS (SELECT 1 FROM core.fact_player_game_stats pgs WHERE pgs.game_id = g.game_id AND pgs.person_id = ? AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0))",
                [person_id],
            ) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("(g.home_team_id = ? OR g.away_team_id = ?)", [team_id, team_id]) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_year, g.season_type,
                       COALESCE(tl_a.season_team_name, ta.display_name),
                       COALESCE(tl_h.season_team_name, th.display_name),
                       r.away_score, r.home_score,
                       CASE WHEN r.winner_team_id = g.home_team_id THEN bl.decimal_home ELSE bl.decimal_away END AS win_odds,
                       CASE WHEN r.winner_team_id = g.home_team_id THEN COALESCE(tl_h.season_team_name, th.display_name) ELSE COALESCE(tl_a.season_team_name, ta.display_name) END AS winner_name,
                       CASE WHEN r.winner_team_id = g.home_team_id THEN COALESCE(tl_a.season_team_name, ta.display_name) ELSE COALESCE(tl_h.season_team_name, th.display_name) END AS loser_name,
                       tsi.source_key, g.game_id
                FROM betting.game_line bl
                JOIN core.dim_game g ON g.game_id = bl.game_id
                JOIN core.fact_game_result r ON r.game_id = g.game_id
                LEFT JOIN core.dim_team th ON th.team_id = g.home_team_id
                LEFT JOIN core.dim_team ta ON ta.team_id = g.away_team_id
                LEFT JOIN core.game_team_labels tl_h ON tl_h.game_id = g.game_id AND tl_h.side = 'home'
                LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.side = 'away'
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE bl.match_status = 'matched'
                  AND {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql}
                  AND (CASE WHEN r.winner_team_id = g.home_team_id THEN bl.decimal_home ELSE bl.decimal_away END) BETWEEN ? AND 30.0
                ORDER BY win_odds DESC, g.game_date DESC
                LIMIT ? OFFSET ?
                """,
                [*st_list, *yr_args, *p_args, *t_args, min_odds, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "date": r[0], "season": r[1], "seasonType": r[2], "awayTeam": r[3], "homeTeam": r[4],
                    "awayScore": r[5], "homeScore": r[6], "winner": r[8], "loser": r[9],
                    "score": f"{max(r[5], r[6])}-{min(r[5], r[6])}" if r[5] is not None and r[6] is not None else "",
                    "underdogDecimal": round(float(r[7]), 2), "winnerDecimalOdds": round(float(r[7]), 2),
                    "brefUrl": _bref_box_url(r[0], r[10]) or "", "gameId": r[11],
                }
                for r in rows
            ]

        if cat == "mvp_races":
            if season_type == "Playoffs":
                return []
            my_sql, my_args = game_year_clause("w.season_end_year")
            p_sql, p_args = ("(w.person_id = ? OR r.person_id = ?)", [person_id, person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = (
                """(EXISTS (SELECT 1 FROM core.bridge_player_team_season b WHERE b.person_id = w.person_id AND b.team_id = ? AND TRY_CAST(substr(b.season_year, 1, 4) AS INT) + 1 = w.season_end_year)
                    OR EXISTS (SELECT 1 FROM core.bridge_player_team_season b WHERE b.person_id = r.person_id AND b.team_id = ? AND TRY_CAST(substr(b.season_year, 1, 4) AS INT) + 1 = r.season_end_year))""",
                [team_id, team_id],
            ) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                WITH top2 AS (
                    SELECT season_end_year, person_id, player_name, bref_player_id, round(share, 3) AS share,
                           ROW_NUMBER() OVER (PARTITION BY season_end_year ORDER BY share DESC NULLS LAST) AS rk
                    FROM core.fact_award_vote
                    WHERE award = 'nba mvp' AND share IS NOT NULL
                )
                SELECT w.season_end_year, w.player_name, w.share, r.player_name, r.share, round(w.share - r.share, 3) AS gap,
                       w.bref_player_id, r.bref_player_id
                FROM top2 w
                JOIN top2 r ON w.season_end_year = r.season_end_year AND w.rk = 1 AND r.rk = 2
                WHERE {my_sql} AND {p_sql} AND {t_sql}
                ORDER BY gap ASC, w.season_end_year DESC
                LIMIT ? OFFSET ?
                """,
                [*my_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "year": int(r[0]), "season": str(int(r[0])), "winner": r[1], "winnerShare": r[2],
                    "winnerPts": f"{r[2]} share", "runnerUp": r[3], "runnerUpShare": r[4],
                    "runnerUpPts": f"{r[4]} share", "gap": r[5], "margin": f"{r[5]} share",
                    "winnerUrl": _bref_player_url(r[6]) or "", "runnerUpUrl": _bref_player_url(r[7]) or "",
                }
                for r in rows
            ]

        if cat == "salaries":
            if season_type == "Playoffs":
                return []
            sy_sql, sy_args = game_year_clause("s.season_end_year")
            p_sql, p_args = ("s.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("s.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                SELECT s.season_end_year, p.display_name, t.display_name, s.salary_usd,
                       (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1) AS bref_id
                FROM core.fact_player_salary s
                JOIN core.dim_person p ON p.person_id = s.person_id
                LEFT JOIN core.dim_team t ON t.team_id = s.team_id
                WHERE s.salary_usd IS NOT NULL AND {sy_sql} AND {p_sql} AND {t_sql}
                ORDER BY s.salary_usd DESC
                LIMIT ? OFFSET ?
                """,
                [*sy_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {"year": int(r[0]), "season": str(int(r[0])), "player": r[1], "team": r[2] or "", "salary": int(r[3]), "salaryUsd": int(r[3]), "brefUrl": _bref_player_url(r[4]) or ""}
                for r in rows
            ]

        if cat == "triple_double_monsters":
            p_sql, p_args = ("pgs.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("pgs.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            extra_td = "1=1" if is_narrow else "(pgs.points >= 45 OR (pgs.reb >= 18 AND pgs.assists >= 15))"
            min_pts = 10 if is_narrow else 30
            rows = con.execute(
                f"""
                SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type, p.display_name,
                       COALESCE(tl_p.season_team_name, tp.display_name),
                       COALESCE(tl_o.season_team_name, op.display_name),
                       pgs.points, pgs.reb, pgs.assists, pgs.is_win, tsi.source_key
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_person p USING (person_id)
                JOIN core.dim_game g USING (game_id)
                LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
                LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
                LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
                LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql}
                  AND pgs.points >= ? AND pgs.reb >= 10 AND pgs.assists >= 10 AND {extra_td}
                ORDER BY (pgs.points + pgs.reb + pgs.assists) DESC, g.game_date DESC
                LIMIT ? OFFSET ?
                """,
                [*st_list, *yr_args, *p_args, *t_args, min_pts, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "date": r[0], "seasonType": r[1], "player": r[2], "team": r[3], "opponent": r[4],
                    "pts": r[5], "reb": r[6], "ast": r[7], "isWin": bool(r[8]) if r[8] is not None else None,
                    "brefUrl": _bref_box_url(r[0], r[9]) or "",
                }
                for r in rows
            ]

        if cat == "five_by_five":
            p_sql, p_args = ("pgs.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("pgs.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type, p.display_name,
                       COALESCE(tl_p.season_team_name, tp.display_name),
                       COALESCE(tl_o.season_team_name, op.display_name),
                       pgs.points, pgs.reb, pgs.assists, pgs.steals, pgs.blocks, tsi.source_key
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_person p USING (person_id)
                JOIN core.dim_game g USING (game_id)
                LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
                LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
                LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
                LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql}
                  AND pgs.points >= 5 AND pgs.reb >= 5 AND pgs.assists >= 5 AND pgs.steals >= 5 AND pgs.blocks >= 5
                ORDER BY (pgs.points + pgs.reb + pgs.assists + pgs.steals + pgs.blocks) DESC, g.game_date DESC
                LIMIT ? OFFSET ?
                """,
                [*st_list, *yr_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "date": r[0], "seasonType": r[1], "player": r[2], "team": r[3], "opponent": r[4],
                    "pts": r[5], "reb": r[6], "ast": r[7], "stl": r[8], "blk": r[9],
                    "brefUrl": _bref_box_url(r[0], r[10]) or "",
                }
                for r in rows
            ]

        if cat == "wrong_number_shame":
            p_sql, p_args = ("pgs.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("pgs.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            cond = (
                "(pgs.fga >= 10 AND pgs.fgm <= 2)"
                if person_id is not None
                else "((pgs.fgm <= 1 AND pgs.fga >= 12) OR (pgs.points = 0 AND pgs.num_minutes >= 35))"
                if is_narrow
                else "((pgs.fgm = 0 AND pgs.fga >= 12) OR (pgs.points = 0 AND pgs.num_minutes >= 38))"
            )
            order_sql = "(CAST(pgs.fgm AS DOUBLE) / NULLIF(pgs.fga, 0)) ASC NULLS LAST, pgs.fga DESC, g.game_date DESC" if person_id is not None else "pgs.fgm ASC, pgs.fga DESC, pgs.num_minutes DESC, g.game_date DESC"
            rows = con.execute(
                f"""
                SELECT strftime(g.game_date, '%Y-%m-%d'), p.display_name,
                       COALESCE(tl_p.season_team_name, tp.display_name),
                       COALESCE(tl_o.season_team_name, op.display_name),
                       pgs.points, pgs.fgm, pgs.fga, pgs.reb, pgs.assists, pgs.turnovers,
                       round(pgs.num_minutes, 1), pgs.is_win, tsi.source_key
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_person p USING (person_id)
                JOIN core.dim_game g USING (game_id)
                LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
                LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
                LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
                LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql} AND {cond}
                ORDER BY {order_sql}
                LIMIT ? OFFSET ?
                """,
                [*st_list, *yr_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "date": r[0], "player": r[1], "team": r[2], "opponent": r[3],
                    "pts": r[4], "fgm": r[5], "fga": r[6], "reb": r[7] or 0, "ast": r[8] or 0,
                    "tov": r[9] or 0, "min": r[10], "isWin": bool(r[11]) if r[11] is not None else None,
                    "brefUrl": _bref_box_url(r[0], r[12]) or "",
                }
                for r in rows
            ]

        if cat == "role_player_eruptions":
            p_sql, p_args = ("pgs.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("pgs.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            min_pts = 30 if is_narrow else 40
            rows = con.execute(
                f"""
                WITH career AS (
                    SELECT person_id, count(*) AS gp, round(avg(points), 1) AS ppg
                    FROM core.fact_player_game_stats
                    WHERE points IS NOT NULL
                      AND (COALESCE(num_minutes, 0) > 0 OR COALESCE(points, 0) > 0 OR COALESCE(fga, 0) > 0)
                    GROUP BY 1
                    HAVING count(*) >= 82 AND avg(points) < 11.5
                )
                SELECT strftime(g.game_date, '%Y-%m-%d'), p.display_name,
                       COALESCE(tl_p.season_team_name, tp.display_name),
                       COALESCE(tl_o.season_team_name, op.display_name),
                       pgs.points, pgs.reb, pgs.assists, pgs.fgm, pgs.fga, c.ppg, c.gp,
                       r.away_score, r.home_score, pgs.is_win, tsi.source_key
                FROM core.fact_player_game_stats pgs
                JOIN career c USING (person_id)
                JOIN core.dim_person p USING (person_id)
                JOIN core.dim_game g USING (game_id)
                LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
                LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
                LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
                LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
                LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql} AND pgs.points >= ?
                ORDER BY pgs.points DESC, c.ppg ASC, g.game_date DESC
                LIMIT ? OFFSET ?
                """,
                [*st_list, *yr_args, *p_args, *t_args, min_pts, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "date": r[0], "player": r[1], "team": r[2], "opponent": r[3],
                    "pts": r[4], "reb": r[5] or 0, "ast": r[6] or 0, "fgm": r[7], "fga": r[8],
                    "careerPpg": r[9], "careerGames": int(r[10]),
                    "awayScore": r[11], "homeScore": r[12], "isWin": bool(r[13]) if r[13] is not None else None,
                    "brefUrl": _bref_box_url(r[0], r[14]) or "",
                }
                for r in rows
            ]

        if cat == "long_buzzer_beaters":
            p_sql, p_args = ("s.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("s.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            min_dist = 24 if (person_id is not None or team_id is not None) else 32 if is_narrow else 38
            max_sec = 3 if is_narrow else 2
            rows = con.execute(
                f"""
                SELECT strftime(g.game_date, '%Y-%m-%d'), p.display_name,
                       COALESCE(tl_p.season_team_name, tp.display_name),
                       COALESCE(tl_o.season_team_name, op.display_name),
                       s.period, s.seconds_remaining, s.distance_feet, s.source_action,
                       r.away_score, r.home_score, tsi.source_key
                FROM core.fact_shot s
                JOIN core.dim_person p USING (person_id)
                JOIN core.dim_game g USING (game_id)
                LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
                LEFT JOIN core.dim_team tp ON tp.team_id = s.team_id
                LEFT JOIN core.dim_team op ON op.team_id = CASE WHEN s.team_id = g.home_team_id THEN g.away_team_id ELSE g.home_team_id END
                LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = s.team_id
                LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = CASE WHEN s.team_id = g.home_team_id THEN g.away_team_id ELSE g.home_team_id END
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE s.made = true AND s.period >= 4 AND s.seconds_remaining <= ? AND s.distance_feet >= ?
                  AND {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql}
                ORDER BY s.distance_feet DESC, g.game_date DESC
                LIMIT ? OFFSET ?
                """,
                [max_sec, min_dist, *st_list, *yr_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "date": r[0], "player": r[1], "team": r[2], "opponent": r[3],
                    "period": int(r[4]), "secondsLeft": int(r[5]), "distanceFeet": int(r[6]),
                    "action": r[7] or "shot", "awayScore": r[8], "homeScore": r[9],
                    "brefUrl": _bref_box_url(r[0], r[10]) or "",
                }
                for r in rows
            ]

        if cat == "blown_leads":
            min_lead = 16 if is_narrow else 25
            p_sql, p_args = (
                "EXISTS (SELECT 1 FROM core.fact_player_game_stats pgs WHERE pgs.game_id = g.game_id AND pgs.person_id = ? AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0))",
                [person_id],
            ) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("(g.home_team_id = ? OR g.away_team_id = ?)", [team_id, team_id]) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type,
                       COALESCE(tl_p.season_team_name, tp.display_name) AS loser,
                       COALESCE(tl_o.season_team_name, op.display_name) AS winner,
                       ts.biggest_lead, ts.pts,
                       CASE WHEN ts.is_home THEN r.away_score ELSE r.home_score END AS opp_pts,
                       ts.lead_changes, tsi.source_key
                FROM core.fact_team_game_stats ts
                JOIN core.dim_game g USING (game_id)
                LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
                LEFT JOIN core.dim_team tp ON tp.team_id = ts.team_id
                LEFT JOIN core.dim_team op ON op.team_id = CASE WHEN ts.is_home THEN g.away_team_id ELSE g.home_team_id END
                LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = ts.team_id
                LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = CASE WHEN ts.is_home THEN g.away_team_id ELSE g.home_team_id END
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE ts.is_win = false AND ts.biggest_lead >= ?
                  AND {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql}
                ORDER BY ts.biggest_lead DESC, g.game_date DESC
                LIMIT ? OFFSET ?
                """,
                [min_lead, *st_list, *yr_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "date": r[0], "seasonType": r[1], "loser": r[2], "winner": r[3],
                    "biggestLead": int(r[4]), "loserPts": r[5], "winnerPts": r[6],
                    "leadChanges": r[7], "brefUrl": _bref_box_url(r[0], r[8]) or "",
                }
                for r in rows
            ]

        if cat == "ot_marathons":
            min_p = 6 if is_narrow else 7
            p_sql, p_args = (
                "EXISTS (SELECT 1 FROM core.fact_player_game_stats pgs WHERE pgs.game_id = g.game_id AND pgs.person_id = ? AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0))",
                [person_id],
            ) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("(g.home_team_id = ? OR g.away_team_id = ?)", [team_id, team_id]) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                WITH periods AS (
                    SELECT game_id, max(period_number) AS max_p
                    FROM core.fact_game_period_score
                    GROUP BY 1
                    HAVING max(period_number) >= ?
                )
                SELECT strftime(g.game_date, '%Y-%m-%d'), g.season_type,
                       COALESCE(tl_a.season_team_name, ta.display_name), r.away_score,
                       COALESCE(tl_h.season_team_name, th.display_name), r.home_score,
                       (pr.max_p - 4) AS ots, tsi.source_key
                FROM periods pr
                JOIN core.dim_game g USING (game_id)
                JOIN core.fact_game_result r USING (game_id)
                LEFT JOIN core.dim_team th ON th.team_id = g.home_team_id
                LEFT JOIN core.dim_team ta ON ta.team_id = g.away_team_id
                LEFT JOIN core.game_team_labels tl_h ON tl_h.game_id = g.game_id AND tl_h.side = 'home'
                LEFT JOIN core.game_team_labels tl_a ON tl_a.game_id = g.game_id AND tl_a.side = 'away'
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE {st_sql} AND {yr_sql} AND {p_sql} AND {t_sql}
                ORDER BY pr.max_p DESC, (r.away_score + r.home_score) DESC, g.game_date DESC
                LIMIT ? OFFSET ?
                """,
                [min_p, *st_list, *yr_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "date": r[0], "seasonType": r[1],
                    "awayTeam": r[2], "awayScore": r[3],
                    "homeTeam": r[4], "homeScore": r[5],
                    "overtimes": int(r[6]), "brefUrl": _bref_box_url(r[0], r[7]) or "",
                }
                for r in rows
            ]

        if cat == "kryptonite_matchups":
            if season_type == "Playoffs":
                return []
            my_sql, my_args = game_year_clause("TRY_CAST(substr(CAST(m.season_id AS VARCHAR), 1, 4) AS INT) + 1")
            p_sql, p_args = ("(m.off_player_id = ? OR m.def_player_id = ?)", [person_id, person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = (
                "EXISTS (SELECT 1 FROM core.bridge_player_team_season b WHERE (b.person_id = m.off_player_id OR b.person_id = m.def_player_id) AND b.team_id = ? AND b.season_year = CAST(m.season_id AS VARCHAR))",
                [team_id],
            ) if team_id is not None else ("1=1", [])
            min_poss = 25 if person_id is not None else 40 if is_narrow else 50
            min_fga = 12 if person_id is not None else 16 if is_narrow else 20
            max_pct = 0.38 if person_id is not None else 0.34 if is_narrow else 0.31
            rows = con.execute(
                f"""
                SELECT m.season_id, po.display_name, pd.display_name, m.gp,
                       round(m.partial_poss, 1), m.player_pts, m.matchup_fgm, m.matchup_fga,
                       round(m.matchup_fg_pct, 3), m.matchup_tov, m.matchup_blk,
                       (SELECT source_key FROM core.person_source_id WHERE person_id = pd.person_id AND source_system = 'basketball_reference' LIMIT 1)
                FROM core.fact_season_matchup m
                JOIN core.dim_person po ON po.person_id = m.off_player_id
                JOIN core.dim_person pd ON pd.person_id = m.def_player_id
                WHERE m.partial_poss >= ? AND m.matchup_fga >= ? AND m.matchup_fg_pct <= ?
                  AND {my_sql} AND {p_sql} AND {t_sql}
                ORDER BY m.matchup_fg_pct ASC, m.matchup_fga DESC
                LIMIT ? OFFSET ?
                """,
                [min_poss, min_fga, max_pct, *my_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "seasonId": str(r[0]), "scorer": r[1], "defender": r[2], "games": int(r[3]),
                    "possessions": r[4], "ptsAllowed": int(r[5] or 0), "fgm": int(r[6] or 0),
                    "fga": int(r[7] or 0), "fgPct": r[8], "tov": int(r[9] or 0), "blk": int(r[10] or 0),
                    "brefUrl": _bref_player_url(r[11]) or "",
                }
                for r in rows
            ]

        if cat == "draft_steals":
            if season_type == "Playoffs":
                return []
            dy_sql, dy_args = game_year_clause("dp.draft_year")
            p_sql, p_args = ("dp.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("dp.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            min_pick = 15 if person_id is not None else 20 if is_narrow else 30
            rows = con.execute(
                f"""
                WITH latest_pick AS (
                    SELECT person_id, draft_year, overall_pick, team_id
                    FROM core.fact_draft_pick
                    WHERE overall_pick IS NOT NULL
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY person_id ORDER BY draft_year DESC, overall_pick ASC) = 1
                ),
                career AS (
                    SELECT person_id, count(*) AS gp, round(avg(points), 1) AS ppg
                    FROM core.fact_player_game_stats
                    WHERE points IS NOT NULL AND (COALESCE(num_minutes, 0) > 0 OR points > 0)
                    GROUP BY 1 HAVING count(*) >= 80
                ),
                asg AS (SELECT person_id, count(*) AS all_stars FROM core.fact_all_star_selection GROUP BY 1),
                mvps AS (SELECT person_id, count(*) AS mvps FROM core.fact_award_vote WHERE award = 'nba mvp' AND winner = true GROUP BY 1)
                SELECT dp.draft_year, dp.overall_pick, p.display_name, t.display_name,
                       COALESCE(a.all_stars, 0), COALESCE(m.mvps, 0), c.ppg, c.gp,
                       (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
                FROM latest_pick dp
                JOIN core.dim_person p USING (person_id)
                JOIN career c USING (person_id)
                LEFT JOIN core.dim_team t ON t.team_id = dp.team_id
                LEFT JOIN asg a USING (person_id)
                LEFT JOIN mvps m USING (person_id)
                WHERE dp.overall_pick >= ? AND (COALESCE(a.all_stars, 0) >= 1 OR c.ppg >= 13.0)
                  AND {dy_sql} AND {p_sql} AND {t_sql}
                ORDER BY COALESCE(m.mvps, 0) * 20 + COALESCE(a.all_stars, 0) * 4 + c.ppg DESC, dp.overall_pick DESC
                LIMIT ? OFFSET ?
                """,
                [min_pick, *dy_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "draftYear": int(r[0]), "pick": int(r[1]), "player": r[2], "team": r[3] or "",
                    "allStars": int(r[4]), "mvps": int(r[5]), "careerPpg": r[6], "careerGames": int(r[7]),
                    "brefUrl": _bref_player_url(r[8]) or "",
                }
                for r in rows
            ]

        if cat == "playoff_risers":
            if season_type == "Regular":
                return []
            p_sql, p_args = ("p.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = (
                "EXISTS (SELECT 1 FROM core.fact_player_game_stats x WHERE x.person_id = p.person_id AND x.team_id = ?)",
                [team_id],
            ) if team_id is not None else ("1=1", [])
            era_parts: list[str] = []
            era_args: list[Any] = []
            if from_year is not None:
                era_parts.append("COALESCE(p.to_year, 2026) >= ?")
                era_args.append(from_year)
            if to_year is not None:
                era_parts.append("COALESCE(p.from_year, 1946) <= ?")
                era_args.append(to_year)
            era_sql = " AND ".join(era_parts) if era_parts else "1=1"
            min_reg = 40 if person_id is not None else 150 if is_narrow else 200
            min_po = 8 if person_id is not None else 20 if is_narrow else 30
            min_po_ppg = 10.0 if person_id is not None else 15.0
            rows = con.execute(
                f"""
                WITH agg AS (
                    SELECT person_id, g.season_type, count(*) AS gp, avg(points) AS ppg
                    FROM core.fact_player_game_stats pgs
                    JOIN core.dim_game g USING (game_id)
                    WHERE g.season_type IN ('Regular', 'Playoffs') AND (COALESCE(num_minutes, 0) > 0 OR points > 0)
                    GROUP BY 1, 2
                )
                SELECT p.display_name, p.from_year, p.to_year,
                       round(r.ppg, 1), round(po.ppg, 1), round(po.ppg - r.ppg, 1) AS diff, po.gp,
                       (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
                FROM agg r
                JOIN agg po ON r.person_id = po.person_id AND r.season_type = 'Regular' AND po.season_type = 'Playoffs'
                JOIN core.dim_person p ON p.person_id = r.person_id
                WHERE r.gp >= ? AND po.gp >= ? AND po.ppg >= ?
                  AND {p_sql} AND {t_sql} AND {era_sql}
                ORDER BY diff DESC
                LIMIT ? OFFSET ?
                """,
                [min_reg, min_po, min_po_ppg, *p_args, *t_args, *era_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "player": r[0], "fromYear": r[1], "toYear": r[2],
                    "regPpg": r[3], "poPpg": r[4], "diff": r[5], "poGames": int(r[6]),
                    "brefUrl": _bref_player_url(r[7]) or "",
                }
                for r in rows
            ]

        if cat == "bargain_stars":
            if season_type == "Playoffs":
                return []
            sy_sql, sy_args = game_year_clause("s.season_end_year")
            p_sql, p_args = ("s.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("s.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            min_start = 1984 if (from_year is not None or person_id is not None or team_id is not None) else 2010
            min_ppg = 15.0 if is_narrow else 18.0
            rows = con.execute(
                f"""
                WITH season_stats AS (
                    SELECT pgs.person_id, (g.season_start + 1) AS season_end_year,
                           count(*) AS gp, round(avg(pgs.points), 1) AS ppg
                    FROM core.fact_player_game_stats pgs
                    JOIN core.dim_game g USING (game_id)
                    WHERE g.season_type = 'Regular' AND g.season_start >= ? AND pgs.points IS NOT NULL
                    GROUP BY 1, 2
                    HAVING count(*) >= 45 AND avg(pgs.points) >= ?
                )
                SELECT s.season_end_year, p.display_name, t.display_name, s.salary_usd, st.ppg, st.gp,
                       (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
                FROM core.fact_player_salary s
                JOIN season_stats st ON st.person_id = s.person_id AND st.season_end_year = s.season_end_year
                JOIN core.dim_person p ON p.person_id = s.person_id
                LEFT JOIN core.dim_team t ON t.team_id = s.team_id
                WHERE s.salary_usd IS NOT NULL AND s.salary_usd BETWEEN 250000 AND 4500000
                  AND {sy_sql} AND {p_sql} AND {t_sql}
                ORDER BY st.ppg DESC, s.salary_usd ASC
                LIMIT ? OFFSET ?
                """,
                [min_start, min_ppg, *sy_args, *p_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "season": str(int(r[0])), "player": r[1], "team": r[2] or "",
                    "salaryUsd": int(r[3]), "ppg": r[4], "games": int(r[5]),
                    "brefUrl": _bref_player_url(r[6]) or "",
                }
                for r in rows
            ]

        if cat == "fired_winning_coaches":
            if person_id is not None or season_type == "Playoffs":
                return []
            cy_sql, cy_args = game_year_clause("cs.season_end_year")
            t_sql, t_args = ("cs.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                SELECT cs.season_year, cs.coach_name, t.display_name, cs.wins, cs.losses,
                       round(cs.win_pct, 3), cs.coaches_in_season, cs.source_url,
                       (SELECT string_agg(o.coach_name, ', ')
                        FROM core.fact_coach_season o
                        JOIN core.fact_coach_season nxt
                          ON nxt.team_id = o.team_id AND nxt.coach_bbr_slug = o.coach_bbr_slug
                         AND nxt.season_end_year = o.season_end_year + 1
                        WHERE o.team_id = cs.team_id AND o.season_year = cs.season_year
                          AND o.coach_bbr_slug <> cs.coach_bbr_slug) AS replaced_by,
                       '' AS departure_note
                FROM core.fact_coach_season cs
                JOIN core.dim_team t USING (team_id)
                WHERE cs.coaches_in_season >= 2 AND cs.wins >= 20 AND cs.win_pct >= 0.50
                  AND {cy_sql} AND {t_sql}
                  AND NOT EXISTS (
                      SELECT 1 FROM core.fact_coach_season nxt
                      WHERE nxt.team_id = cs.team_id AND nxt.coach_bbr_slug = cs.coach_bbr_slug
                        AND nxt.season_end_year = cs.season_end_year + 1
                  )
                ORDER BY cs.win_pct DESC, cs.wins DESC
                LIMIT ? OFFSET ?
                """,
                [*cy_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "season": r[0], "coach": r[1], "team": r[2],
                    "wins": int(r[3]), "losses": int(r[4]), "winPct": r[5],
                    "coachesInSeason": int(r[6]), "brefUrl": r[7] or "",
                    "replacedBy": r[8] or "", "departureNote": r[9] or "",
                }
                for r in rows
            ]

        if cat == "boomerang_stints":
            if season_type == "Playoffs":
                return []
            p_sql, p_args = ("rs.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("rs.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            by_parts: list[str] = []
            by_args: list[Any] = []
            if from_year is not None:
                by_parts.append("EXTRACT(YEAR FROM max(rs.end_date))::INT >= ?")
                by_args.append(from_year)
            if to_year is not None:
                by_parts.append("EXTRACT(YEAR FROM min(rs.start_date))::INT <= ?")
                by_args.append(to_year)
            having_extra = (" AND " + " AND ".join(by_parts)) if by_parts else ""
            min_stints = 2 if (person_id is not None or team_id is not None) else 3
            rows = con.execute(
                f"""
                SELECT p.display_name, t.display_name, count(*) AS stints, sum(rs.games) AS gp,
                       min(strftime(rs.start_date, '%Y-%m-%d')), max(strftime(rs.end_date, '%Y-%m-%d')),
                       (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
                FROM core.fact_roster_spell rs
                JOIN core.dim_person p USING (person_id)
                JOIN core.dim_team t USING (team_id)
                WHERE {p_sql} AND {t_sql}
                GROUP BY p.person_id, p.display_name, t.display_name
                HAVING count(*) >= ? AND sum(rs.games) >= 20{having_extra}
                ORDER BY stints DESC, gp DESC
                LIMIT ? OFFSET ?
                """,
                [*p_args, *t_args, min_stints, *by_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "player": r[0], "team": r[1], "stints": int(r[2]), "games": int(r[3]),
                    "firstDate": r[4], "lastDate": r[5], "brefUrl": _bref_player_url(r[6]) or "",
                }
                for r in rows
            ]

        if cat == "combine_freaks":
            if season_type == "Playoffs" or team_id is not None:
                return []
            cy_sql, cy_args = game_year_clause("TRY_CAST(dc.season AS INT)")
            p_sql, p_args = ("dc.player_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            extra_c = "1=1" if person_id is not None else "(dc.wingspan - dc.height_wo_shoes >= 7.5 OR dc.max_vertical_leap >= 41.0)"
            rows = con.execute(
                f"""
                WITH career AS (
                    SELECT person_id, count(*) AS gp, round(avg(points), 1) AS ppg
                    FROM core.fact_player_game_stats WHERE points IS NOT NULL GROUP BY 1
                )
                SELECT dc.season, dc.player_name, dc.position,
                       dc.height_wo_shoes_ft_in, dc.wingspan_ft_in,
                       round(dc.wingspan - dc.height_wo_shoes, 2) AS plus_ws,
                       dc.max_vertical_leap, c.gp, c.ppg,
                       (SELECT source_key FROM core.person_source_id WHERE person_id = dc.player_id AND source_system = 'basketball_reference' LIMIT 1)
                FROM core.fact_draft_combine dc
                LEFT JOIN career c ON c.person_id = dc.player_id
                WHERE dc.wingspan IS NOT NULL AND dc.height_wo_shoes IS NOT NULL AND c.gp IS NOT NULL
                  AND {extra_c} AND {cy_sql} AND {p_sql}
                ORDER BY plus_ws DESC, dc.max_vertical_leap DESC NULLS LAST
                LIMIT ? OFFSET ?
                """,
                [*cy_args, *p_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "season": str(r[0]), "player": r[1], "position": r[2] or "",
                    "height": r[3] or "", "wingspan": r[4] or "", "plusWingspanIn": r[5],
                    "maxVertIn": r[6], "careerGames": int(r[7]), "careerPpg": r[8],
                    "brefUrl": _bref_player_url(r[9]) or "",
                }
                for r in rows
            ]

        if cat == "crowded_jerseys":
            if person_id is not None or season_type == "Playoffs":
                return []
            jy_sql, jy_args = game_year_clause("TRY_CAST(substr(b.season_year, 1, 4) AS INT) + 1")
            t_sql, t_args = ("b.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            min_players = 5 if (team_id is not None and (from_year is not None or to_year is not None)) else 10 if (team_id is not None or from_year is not None or to_year is not None) else 18
            rows = con.execute(
                f"""
                SELECT t.display_name, b.jersey_number, count(DISTINCT b.person_id) AS players,
                       min(b.season_year), max(b.season_year)
                FROM core.bridge_player_team_season b
                JOIN core.dim_team t USING (team_id)
                WHERE b.jersey_number IS NOT NULL AND b.jersey_number <> '' AND {jy_sql} AND {t_sql}
                GROUP BY 1, 2
                HAVING count(DISTINCT b.person_id) >= ?
                ORDER BY players DESC
                LIMIT ? OFFSET ?
                """,
                [*jy_args, *t_args, min_players, per_cat, cat_off],
            ).fetchall()
            return [
                {"team": r[0], "jersey": str(r[1]), "players": int(r[2]), "fromSeason": r[3], "toSeason": r[4], "brefUrl": ""}
                for r in rows
            ]

        if cat == "ghost_arenas":
            if person_id is not None:
                return []
            t_sql, t_args = ("(g.home_team_id = ? OR g.away_team_id = ?)", [team_id, team_id]) if team_id is not None else ("1=1", [])
            rows = con.execute(
                f"""
                WITH lifetime AS (
                    SELECT g.arena_name, COALESCE(NULLIF(g.arena_city, ''), '') AS city,
                           max(NULLIF(g.arena_state, '')) AS state, count(*) AS games,
                           min(strftime(g.game_date, '%Y-%m-%d')) AS first_d,
                           max(strftime(g.game_date, '%Y-%m-%d')) AS last_d,
                           max(g.game_date) AS max_d
                    FROM core.dim_game g
                    WHERE g.arena_name IS NOT NULL AND g.arena_name <> ''
                      AND g.season_type IN ('Regular', 'Playoffs')
                    GROUP BY 1, 2
                    HAVING count(*) BETWEEN 1 AND 8
                )
                SELECT l.arena_name, l.city, l.state, l.games, l.first_d, l.last_d
                FROM lifetime l
                WHERE EXISTS (
                    SELECT 1 FROM core.dim_game g
                    WHERE g.arena_name = l.arena_name
                      AND COALESCE(NULLIF(g.arena_city, ''), '') = l.city
                      AND {st_sql} AND {yr_sql} AND {t_sql}
                )
                ORDER BY l.games ASC, l.max_d DESC
                LIMIT ? OFFSET ?
                """,
                [*st_list, *yr_args, *t_args, per_cat, cat_off],
            ).fetchall()
            return [
                {"arena": r[0], "city": r[1] or "", "state": r[2] or "", "games": int(r[3]), "firstDate": r[4], "lastDate": r[5], "brefUrl": ""}
                for r in rows
            ]

        if cat == "suitcase_journeymen":
            if season_type == "Playoffs":
                return []
            p_sql, p_args = ("p.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = (
                "EXISTS (SELECT 1 FROM core.fact_player_game_stats x WHERE x.person_id = p.person_id AND x.team_id = ?)",
                [team_id],
            ) if team_id is not None else ("1=1", [])
            era_parts: list[str] = []
            era_args: list[Any] = []
            if from_year is not None:
                era_parts.append("COALESCE(p.to_year, 2026) >= ?")
                era_args.append(from_year)
            if to_year is not None:
                era_parts.append("COALESCE(p.from_year, 1946) <= ?")
                era_args.append(to_year)
            era_sql = " AND ".join(era_parts) if era_parts else "1=1"
            min_teams = 5 if person_id is not None else 8 if is_narrow else 10
            rows = con.execute(
                f"""
                SELECT p.display_name, count(DISTINCT pgs.team_id) AS teams, count(*) AS gp,
                       min(g.season_year), max(g.season_year),
                       (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_person p USING (person_id)
                JOIN core.dim_game g USING (game_id)
                WHERE g.season_type = 'Regular' AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0)
                  AND {p_sql} AND {t_sql} AND {era_sql}
                GROUP BY p.person_id, p.display_name
                HAVING count(DISTINCT pgs.team_id) >= ?
                ORDER BY teams DESC, gp DESC
                LIMIT ? OFFSET ?
                """,
                [*p_args, *t_args, *era_args, min_teams, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "player": r[0], "teams": int(r[1]), "games": int(r[2]),
                    "fromSeason": r[3], "toSeason": r[4], "brefUrl": _bref_player_url(r[5]) or "",
                }
                for r in rows
            ]

        if cat == "franchise_lifers":
            if season_type == "Playoffs":
                return []
            p_sql, p_args = ("p.person_id = ?", [person_id]) if person_id is not None else ("1=1", [])
            t_sql, t_args = ("pt.team_id = ?", [team_id]) if team_id is not None else ("1=1", [])
            era_parts = []
            era_args = []
            if from_year is not None:
                era_parts.append("COALESCE(p.to_year, 2026) >= ?")
                era_args.append(from_year)
            if to_year is not None:
                era_parts.append("COALESCE(p.from_year, 1946) <= ?")
                era_args.append(to_year)
            era_sql = " AND ".join(era_parts) if era_parts else "1=1"
            min_gp = 300 if person_id is not None else 500 if is_narrow else 900
            rows = con.execute(
                f"""
                WITH player_teams AS (
                    SELECT pgs.person_id, count(DISTINCT pgs.team_id) AS nteams,
                           min(pgs.team_id) AS team_id, count(*) AS gp, round(avg(pgs.points), 1) AS ppg,
                           min(g.season_year) AS first_s, max(g.season_year) AS last_s
                    FROM core.fact_player_game_stats pgs
                    JOIN core.dim_game g USING (game_id)
                    WHERE g.season_type = 'Regular' AND (COALESCE(pgs.num_minutes, 0) > 0 OR COALESCE(pgs.points, 0) > 0)
                    GROUP BY 1
                    HAVING count(DISTINCT pgs.team_id) = 1 AND count(*) >= ?
                )
                SELECT p.display_name, t.display_name, pt.gp, pt.ppg, pt.first_s, pt.last_s,
                       (SELECT source_key FROM core.person_source_id WHERE person_id = p.person_id AND source_system = 'basketball_reference' LIMIT 1)
                FROM player_teams pt
                JOIN core.dim_person p USING (person_id)
                JOIN core.dim_team t USING (team_id)
                WHERE {p_sql} AND {t_sql} AND {era_sql}
                ORDER BY pt.gp DESC
                LIMIT ? OFFSET ?
                """,
                [min_gp, *p_args, *t_args, *era_args, per_cat, cat_off],
            ).fetchall()
            return [
                {
                    "player": r[0], "team": r[1], "games": int(r[2]), "ppg": r[3],
                    "fromSeason": r[4], "toSeason": r[5], "brefUrl": _bref_player_url(r[6]) or "",
                }
                for r in rows
            ]

        return []

    out_filtered: dict[str, list[dict]] = {}
    for cat in cats:
        out_filtered[cat] = run_cat(cat, offset)
    return {
        "supported": True,
        "filtered": True,
        "resolvedPlayer": resolved_player,
        "categories": out_filtered,
        "queryMs": int((time.perf_counter() - t0) * 1000),
    }


def _act_player_collisions(con, _real: str, params: dict) -> dict:
    """Mines deep historical/matchup/combine/worst-night anomalies for trending live players."""
    names = [str(x).strip() for x in (params.get("names") or []) if str(x).strip()][:8]
    out = []
    for name in names:
        res = _act_resolve_players(con, _real, {"names": [name], "limit": 1})
        hits = res["matches"].get(name, [])
        if not hits:
            continue
        p = hits[0]
        pid = p["personId"]

        # 1. Kryptonite defender (min 30 partial possessions, 12+ FGA)
        krypt = con.execute(
            """
            SELECT m.season_id, pd.display_name, m.gp, round(m.partial_poss, 1),
                   m.matchup_fgm, m.matchup_fga, round(m.matchup_fg_pct, 3), m.matchup_tov
            FROM core.fact_season_matchup m
            JOIN core.dim_person pd ON pd.person_id = m.def_player_id
            WHERE m.off_player_id = ? AND m.partial_poss >= 30 AND m.matchup_fga >= 12
            ORDER BY m.matchup_fg_pct ASC, m.matchup_fga DESC
            LIMIT 1
            """,
            [pid],
        ).fetchone()

        # 2. Career worst shooting night (min 12 FGA)
        worst = con.execute(
            """
            SELECT strftime(g.game_date, '%Y-%m-%d'), pgs.points, pgs.fgm, pgs.fga,
                   COALESCE(tl_o.season_team_name, op.display_name), pgs.is_win, tsi.source_key
            FROM core.fact_player_game_stats pgs
            JOIN core.dim_game g USING (game_id)
            LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
            LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
            LEFT JOIN (
                SELECT team_id, season_end_year, source_key
                FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
            ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
            WHERE pgs.person_id = ? AND pgs.fga >= 12 AND g.season_type IN ('Regular', 'Playoffs')
            ORDER BY (CAST(pgs.fgm AS DOUBLE) / pgs.fga) ASC, pgs.fga DESC
            LIMIT 1
            """,
            [pid],
        ).fetchone()

        # 3. Combine outlier (if available)
        comb = con.execute(
            """
            SELECT season, height_wo_shoes_ft_in, wingspan_ft_in,
                   round(wingspan - height_wo_shoes, 2), max_vertical_leap
            FROM core.fact_draft_combine
            WHERE player_id = ? AND wingspan IS NOT NULL AND height_wo_shoes IS NOT NULL
            LIMIT 1
            """,
            [pid],
        ).fetchone()

        # 4. Career high & salary range
        sal = con.execute(
            "SELECT min(salary_usd), max(salary_usd), count(*) FROM core.fact_player_salary WHERE person_id = ? AND salary_usd IS NOT NULL",
            [pid],
        ).fetchone()

        out.append({
            "query": name,
            "player": p["name"],
            "personId": pid,
            "brefUrl": p["brefUrl"] or "",
            "games": p["games"],
            "highPts": p["highPts"],
            "allStars": p["allStars"],
            "kryptonite": {
                "seasonId": str(krypt[0]), "defender": krypt[1], "games": int(krypt[2]),
                "possessions": krypt[3], "fgm": int(krypt[4] or 0), "fga": int(krypt[5] or 0),
                "fgPct": krypt[6], "tov": int(krypt[7] or 0),
            } if krypt else None,
            "worstNight": {
                "date": worst[0], "pts": worst[1], "fgm": worst[2], "fga": worst[3],
                "opponent": worst[4], "isWin": bool(worst[5]) if worst[5] is not None else None,
                "brefUrl": _bref_box_url(worst[0], worst[6]) or "",
            } if worst else None,
            "combine": {
                "season": str(comb[0]), "height": comb[1], "wingspan": comb[2],
                "plusWingspanIn": comb[3], "maxVertIn": comb[4],
            } if comb else None,
            "salary": {
                "minUsd": int(sal[0]), "maxUsd": int(sal[1]), "seasons": int(sal[2]),
            } if sal and sal[2] and sal[0] is not None else None,
        })
    return {"collisions": out}


def _act_asset_forensics(con, _real: str, params: dict) -> dict:
    """Reverse-matches local saved photo/clip metadata (player + optional date) to exact game/career records."""
    queries = (params.get("queries") or [])[:12]
    results = []
    for q in queries:
        file_id = str(q.get("file") or "")
        player_name = str(q.get("player") or "").strip()
        game_date = str(q.get("date") or "").strip()
        if not player_name:
            continue
        res = _act_resolve_players(con, _real, {"names": [player_name], "limit": 1})
        hits = res["matches"].get(player_name, [])
        if not hits:
            continue
        p = hits[0]
        pid = p["personId"]
        game = None
        if re.fullmatch(r"\d{4}-\d{2}-\d{2}", game_date):
            row = con.execute(
                """
                SELECT strftime(g.game_date, '%Y-%m-%d'),
                       COALESCE(tl_p.season_team_name, tp.display_name),
                       COALESCE(tl_o.season_team_name, op.display_name),
                       pgs.points, pgs.reb, pgs.assists, pgs.fgm, pgs.fga, pgs.fg3m, pgs.fg3a,
                       r.away_score, r.home_score, pgs.is_win, tsi.source_key
                FROM core.fact_player_game_stats pgs
                JOIN core.dim_game g USING (game_id)
                LEFT JOIN core.fact_game_result r ON r.game_id = g.game_id
                LEFT JOIN core.dim_team tp ON tp.team_id = pgs.team_id
                LEFT JOIN core.dim_team op ON op.team_id = pgs.opponent_team_id
                LEFT JOIN core.game_team_labels tl_p ON tl_p.game_id = g.game_id AND tl_p.team_id = pgs.team_id
                LEFT JOIN core.game_team_labels tl_o ON tl_o.game_id = g.game_id AND tl_o.team_id = pgs.opponent_team_id
                LEFT JOIN (
                    SELECT team_id, season_end_year, source_key
                    FROM core.team_source_id WHERE source_system = 'basketball_reference' AND league IN ('NBA', 'BAA')
                    QUALIFY ROW_NUMBER() OVER (PARTITION BY team_id, season_end_year ORDER BY source_key) = 1
                ) tsi ON tsi.team_id = g.home_team_id AND tsi.season_end_year = g.season_start + 1
                WHERE pgs.person_id = ? AND g.game_date = CAST(? AS DATE)
                LIMIT 1
                """,
                [pid, game_date],
            ).fetchone()
            if row:
                game = {
                    "date": row[0], "team": row[1], "opponent": row[2],
                    "pts": row[3], "reb": row[4] or 0, "ast": row[5] or 0,
                    "fgm": row[6], "fga": row[7], "fg3m": row[8], "fg3a": row[9],
                    "awayScore": row[10], "homeScore": row[11],
                    "isWin": bool(row[12]) if row[12] is not None else None,
                    "brefUrl": _bref_box_url(row[0], row[13]) or "",
                }
        top_high = _player_highs(con, pid, "Regular", "points", 1)
        results.append({
            "file": file_id,
            "player": p["name"],
            "personId": pid,
            "fromYear": p["fromYear"],
            "toYear": p["toYear"],
            "games": p["games"],
            "highPts": p["highPts"],
            "allStars": p["allStars"],
            "brefUrl": (game or {}).get("brefUrl") or (top_high[0]["brefUrl"] if top_high else "") or p["brefUrl"] or "",
            "exactGame": game,
            "careerHigh": top_high[0] if top_high else None,
        })
    return {"forensics": results}


# ---------------------------------------------------------------------------
# Polite, fcntl-locked Basketball-Reference Fetcher (shared lock protocol)
# ---------------------------------------------------------------------------
class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _validate_bref_path(raw_path: str) -> str:
    if not raw_path or "\n" in raw_path or "\r" in raw_path or ".." in raw_path or "%2e" in raw_path.lower():
        raise ValueError("Invalid Basketball-Reference path")
    if raw_path.startswith("http://") or raw_path.startswith("https://"):
        u = urllib.parse.urlsplit(raw_path)
        if u.scheme != "https" or u.hostname not in ("www.basketball-reference.com", "basketball-reference.com", "m.basketball-reference.com") or u.port or u.username or u.password:
            raise ValueError("Only https://www.basketball-reference.com URLs are allowed")
        path = u.path + (f"?{u.query}" if u.query else "")
    else:
        path = raw_path if raw_path.startswith("/") else "/" + raw_path
    low = path.lower()
    for bad in BREF_HARD_DISALLOW:
        if bad in low:
            raise PermissionError(f"Basketball-Reference robots.txt disallows {path}")
    if not any(rx.match(path) for rx in ALLOWED_BREF_PATHS):
        raise PermissionError(f"Unsupported Basketball-Reference path: {path}")
    return path


def _sleep_for_interval(stamp_file: Path) -> None:
    last = 0.0
    if stamp_file.is_file():
        try:
            last = float(stamp_file.read_text().strip())
        except ValueError:
            last = 0.0
    wait = BREF_MIN_INTERVAL - (time.time() - last)
    if wait > 0:
        time.sleep(min(wait, 5.0))


def _check_cooldown(blocked_file: Path) -> None:
    if blocked_file.is_file():
        try:
            until = float(blocked_file.read_text().strip())
            if time.time() < until:
                rem = int(until - time.time())
                raise RuntimeError(f"Basketball-Reference rate-limit cooldown active ({rem}s remaining)")
        except ValueError:
            pass


def _robots_ok_locked(path: str, stamp_file: Path, blocked_file: Path, opener) -> bool:
    """Checks cached robots.txt or fetches it under the already-held cross-process lock."""
    global _robots_cache
    now = time.time()
    if _robots_cache and now - _robots_cache[0] < 6 * 3600:
        return _robots_cache[1].can_fetch(BREF_AGENT, BREF_ORIGIN + path)
    _check_cooldown(blocked_file)
    _sleep_for_interval(stamp_file)
    rp = urllib.robotparser.RobotFileParser()
    try:
        req = urllib.request.Request(BREF_ORIGIN + "/robots.txt", headers={"User-Agent": BREF_AGENT, "Accept-Encoding": "identity"})
        with opener.open(req, timeout=15) as r:
            stamp_file.write_text(str(time.time()))
            if r.status != 200:
                return False
            robots_text = r.read(256 * 1024).decode("utf-8", "replace")
            head = robots_text[:4000].lower()
            if "challenge-platform" in head or "just a moment" in head or "<html" in head or "<!doctype" in head:
                blocked_file.write_text(str(time.time() + BREF_COOLDOWN_SECONDS))
                raise RuntimeError("Basketball-Reference returned challenge HTML for robots.txt; cooldown set")
            rp.parse(robots_text.splitlines())
        _robots_cache = (time.time(), rp)
        return rp.can_fetch(BREF_AGENT, BREF_ORIGIN + path)
    except urllib.error.HTTPError as e:
        stamp_file.write_text(str(time.time()))
        if e.code in (403, 429):
            blocked_file.write_text(str(time.time() + BREF_COOLDOWN_SECONDS))
            raise RuntimeError(f"Basketball-Reference HTTP {e.code} fetching robots.txt; cooldown set") from e
        # Conservative fail-closed when robots policy cannot be verified
        return False
    except RuntimeError:
        raise
    except Exception:
        stamp_file.write_text(str(time.time()))
        return False


def _safe_cache_file(base: Path, rel_path: str) -> Path:
    clean = rel_path.lstrip("/").replace("?", "_q_")
    if clean.endswith("/") or not clean:
        clean = clean + "index.html"
    dest = (base / clean).resolve()
    root = base.resolve()
    if root != dest and root not in dest.parents:
        raise ValueError("Cache path escapes root")
    return dest


def _act_bref_fetch(_con, _real, params: dict) -> dict:
    path = _validate_bref_path(str(params.get("path") or params.get("url") or ""))
    write_cache = Path(params["cacheDir"]).resolve()
    shared_cache = Path(params["sharedCacheDir"]).resolve() if params.get("sharedCacheDir") else None
    lock_dir = Path(params["lockDir"]).resolve() if params.get("lockDir") else write_cache
    refresh = bool(params.get("refresh"))

    # 1. Check local Buckets HQ cache & shared read-only NBA Warehouse cache first
    if not refresh:
        for base in [write_cache, shared_cache]:
            if not base or not base.is_dir():
                continue
            cand = _safe_cache_file(base, path)
            if cand.is_file():
                return {"url": BREF_ORIGIN + path, "path": path, "cached": True, "html": cand.read_text("utf-8", "replace")}
            neg = cand.with_suffix(cand.suffix + ".404")
            if neg.is_file() and (time.time() - neg.stat().st_mtime) < 7 * 86400:
                raise FileNotFoundError(f"Basketball-Reference 404 (cached): {path}")

    blocked_file = lock_dir / ".blocked_until"
    _check_cooldown(blocked_file)

    lock_dir.mkdir(parents=True, exist_ok=True)
    write_cache.mkdir(parents=True, exist_ok=True)
    lock_file = lock_dir / ".lock"
    stamp_file = lock_dir / ".last_request"

    # 2. Acquire shared fcntl.flock across processes (compatible with nba-warehouse/bref_fetch.py)
    with lock_file.open("a+") as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        # Re-check cache & cooldown AFTER acquiring lock
        if not refresh:
            for base in [write_cache, shared_cache]:
                if not base or not base.is_dir():
                    continue
                cand = _safe_cache_file(base, path)
                if cand.is_file():
                    return {"url": BREF_ORIGIN + path, "path": path, "cached": True, "html": cand.read_text("utf-8", "replace")}
        _check_cooldown(blocked_file)

        opener = urllib.request.build_opener(_NoRedirect)
        if not _robots_ok_locked(path, stamp_file, blocked_file, opener):
            raise PermissionError(f"Basketball-Reference robots.txt disallows or could not be verified for {path}")

        cur_url = BREF_ORIGIN + path
        body = b""
        status = 0
        try:
            for _hop in range(3):
                _sleep_for_interval(stamp_file)
                req = urllib.request.Request(cur_url, headers={"User-Agent": BREF_AGENT, "Accept-Encoding": "identity"})
                try:
                    with opener.open(req, timeout=25) as r:
                        status = r.status
                        body = r.read(BREF_MAX_BYTES + 1)
                        stamp_file.write_text(str(time.time()))
                        break
                except urllib.error.HTTPError as e:
                    stamp_file.write_text(str(time.time()))
                    if e.code in (301, 302, 303, 307, 308):
                        loc = e.headers.get("Location")
                        if not loc:
                            raise
                        next_url = urllib.parse.urljoin(cur_url, loc)
                        next_path = _validate_bref_path(next_url)
                        if not _robots_ok_locked(next_path, stamp_file, blocked_file, opener):
                            raise PermissionError(f"Basketball-Reference robots.txt disallows redirect target {next_path}") from e
                        cur_url = BREF_ORIGIN + next_path
                        continue
                    if e.code in (403, 429):
                        blocked_file.write_text(str(time.time() + BREF_COOLDOWN_SECONDS))
                        raise RuntimeError(f"Basketball-Reference HTTP {e.code} on {path}; cooldown set") from e
                    if e.code == 404:
                        dest = _safe_cache_file(write_cache, path)
                        dest.parent.mkdir(parents=True, exist_ok=True)
                        dest.with_suffix(dest.suffix + ".404").write_text(time.strftime("%FT%TZ", time.gmtime()))
                        raise FileNotFoundError(f"Basketball-Reference 404: {path}") from e
                    raise
            else:
                raise RuntimeError("Too many redirects on Basketball-Reference")
        except urllib.error.URLError:
            stamp_file.write_text(str(time.time()))
            raise

        if len(body) > BREF_MAX_BYTES:
            raise ValueError(f"Basketball-Reference response exceeded 12 MiB cap: {path}")
        text = body.decode("utf-8", "replace")
        if status != 200 or "challenge-platform" in text[:5000] or "Just a moment" in text[:2000]:
            blocked_file.write_text(str(time.time() + BREF_COOLDOWN_SECONDS))
            raise RuntimeError(f"Basketball-Reference challenge or HTTP {status} on {path}")

    dest = _safe_cache_file(write_cache, path)
    dest.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(dest.parent), prefix=".bref-")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp, dest)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    meta = {"url": cur_url, "sha256": hashlib.sha256(body).hexdigest(), "fetched_at": time.strftime("%FT%TZ", time.gmtime()), "bytes": len(body)}
    dest.with_suffix(dest.suffix + ".json").write_text(json.dumps(meta), encoding="utf-8")
    return {"url": cur_url, "path": path, "cached": False, "html": text}


DB_ACTIONS = {
    "status": _act_status,
    "player_directory": _act_player_directory,
    "resolve_players": _act_resolve_players,
    "player_ledger": player_ledger,
    "scoring_evidence": scoring_evidence,
    "player_dossier": _act_player_dossier,
    "compare_players": _act_compare_players,
    "game_boxscore": _act_game_boxscore,
    "on_this_day": _act_on_this_day,
    "records": _act_records,
    "records_bundle": _act_records_bundle,
    "alchemist_mine": _act_alchemist_mine,
    "fuel_context": _act_fuel_context,
    "story_archetypes": _act_story_archetypes,
    "player_collisions": _act_player_collisions,
    "asset_forensics": _act_asset_forensics,
}


def main() -> None:
    db_path = sys.argv[1] if len(sys.argv) > 1 else ""
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            action = req.get("action")
            params = req.get("params") or {}
            if action == "bref_fetch":
                res = _act_bref_fetch(None, "", params)
            elif action in DB_ACTIONS:
                target_db = params.get("dbPath") or db_path
                res = _with_db(target_db, lambda con, real: DB_ACTIONS[action](con, real, params))
            else:
                raise ValueError(f"Unknown action: {action}")
            sys.stdout.write(json.dumps({"id": req_id, "ok": True, "result": res}) + "\n")
            sys.stdout.flush()
        except Exception as e:
            sys.stdout.write(json.dumps({"id": req_id, "ok": False, "error": str(e), "kind": type(e).__name__}) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()
