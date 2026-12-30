#!/usr/bin/env python3
"""Inventory Instagram reference material from read-only local snapshots."""

import argparse
import csv
import json
import re
import sqlite3
import subprocess
import sys
import tempfile
from collections import Counter
from hashlib import sha256
from datetime import datetime, timezone
from pathlib import Path

HANDLE = re.compile(r"[a-z0-9._]{1,30}")
PROFILE_LINK = re.compile(r"^\| \[@[^\]]+\]\(https://www\.instagram\.com/([a-z0-9._]+)/\)")
CODE = re.compile(r"[A-Za-z0-9_-]{5,30}")
SAMPLE_LINK = re.compile(
    r"\[([\d,]+|—) / ([\d,]+|—)\]\(https://www\.instagram\.com/(?:p|reel|tv)/([A-Za-z0-9_-]+)/\)"
)
SCHEMA = """
create table account(
  handle text primary key, expected integer, history_status text, history_terminal integer);
create table post(
  code text primary key, url text not null, complete_media integer default 0,
  has_preview integer default 0);
create table membership(
  handle text references account, code text references post, primary key(handle,code));
create table observation(
  handle text, code text, source text, observed_utc text, posted_utc text, caption text,
  likes integer, likes_hidden integer, comments integer, plays integer, views integer,
  shares integer, reposts integer,
  primary key(handle,code,source),
  foreign key(handle, code) references membership(handle, code));
create table asset(
  code text references post, source text, path text, kind text, position integer,
  bytes integer, primary key(code, source, path));
create table comment(
  code text references post, id text, source text, text text, posted_utc text,
  primary key(code, id, source));
create table run(captured_utc text);
"""


def rows(path):
    if path.is_file():
        with path.open(encoding="utf-8", newline="") as source:
            yield from csv.DictReader(source)


def number(value):
    if type(value) is int and value >= 0:
        return value
    if isinstance(value, str) and re.fullmatch(r"\d+(?:,\d{3})*", value):
        return int(value.replace(",", ""))
    return None


def boolean(value):
    if type(value) is bool or type(value) is int and value in (0, 1):
        return int(value)
    return {"True": 1, "False": 0, "1": 1, "0": 0}.get(value)


def media_file(base, relative):
    """Return only nonempty regular files inside the stated archive source."""
    root = base.resolve()
    path = (root / relative).resolve()
    try:
        if path.is_relative_to(root) and path.is_file() and path.stat().st_size:
            return path
    except OSError:
        return None
    return None


def silent_video(path):
    result = subprocess.run(
        ["ffprobe", "-v", "error", "-show_entries", "stream=codec_type", "-of", "json", str(path)],
        capture_output=True, check=False, timeout=20,
    )
    if result.returncode != 0:
        return False
    kinds = {stream.get("codec_type") for stream in json.loads(result.stdout)["streams"]}
    return "video" in kinds and "audio" not in kinds


class Inventory:
    def __init__(self, database, handles):
        self.db = database
        self.handles = set(handles)
        self.db.execute("pragma foreign_keys=on")
        self.db.executescript(SCHEMA)
        self.db.executemany("insert into account(handle) values(?)", ((h,) for h in handles))
        self.db.execute("insert into run values(?)", (datetime.now(timezone.utc).isoformat(),))

    def link(self, handle, code):
        if handle not in self.handles or not isinstance(code, str) or not CODE.fullmatch(code):
            return False
        self.db.execute(
            "insert or ignore into post(code,url) values(?,?)",
            (code, f"https://www.instagram.com/p/{code}/"),
        )
        self.db.execute("insert or ignore into membership values(?,?)", (handle, code))
        return True

    def observe(self, handle, code, source, record):
        if self.link(handle, code):
            hidden = boolean(record.get("likes_hidden"))
            self.db.execute(
                """insert or replace into observation
                   values(?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    handle, code, source, record.get("observed_utc"), record.get("posted_utc"),
                    record.get("caption"), None if hidden else number(record.get("likes")),
                    hidden, number(record.get("comments")), number(record.get("plays")), number(record.get("views")),
                    number(record.get("shares")), number(record.get("reposts")),
                ),
            )

    def asset(self, code, source, path, kind, position):
        self.db.execute(
            "insert or ignore into asset values(?,?,?,?,?,?)",
            (code, source, str(path), kind, position, path.stat().st_size),
        )
        if kind in {"photo", "preview"}:
            self.db.execute("update post set has_preview=1 where code=?", (code,))

    def complete(self, code):
        self.db.execute("update post set complete_media=1 where code=?", (code,))

    def from_history(self, path):
        url = path.resolve().as_uri() + "?mode=ro"
        with sqlite3.connect(url, uri=True) as source:
            source.row_factory = sqlite3.Row
            source.execute("begin")
            for row in source.execute("select handle, expected, status, terminal from accounts"):
                self.db.execute(
                    "update account set expected=?,history_status=?,history_terminal=? where handle=?",
                    (row["expected"], row["status"], row["terminal"], row["handle"]),
                )
            for row in source.execute("select handle, code from items"):
                self.link(row["handle"], row["code"])
            for row in source.execute(
                """select p.handle, p.code, p.posted_utc, p.likes, p.hidden as likes_hidden,
                          p.comments, p.captured_utc as observed_utc, m.plays
                   from posts p left join media m on p.handle=m.handle and p.code=m.code"""
            ):
                record = dict(row)
                self.observe(record["handle"], record["code"], "timeline", record)

    def from_round(self, directory):
        for row in rows(directory / "index.csv"):
            handles = set((row.get("aliases") or "").split()) | {row["account"]}
            code = row["code"]
            matches = [handle for handle in sorted(handles) if self.link(handle, code)]
            if not matches:
                continue
            for handle in matches:
                self.observe(handle, code, "round", row)
            slides = row["slides"]
            if not slides or any(kind not in "pv" for kind in slides):
                continue
            found = 0
            for pos, kind in enumerate(slides, 1):
                name = f"{pos:02d}.jpg" if kind == "p" else f"{pos:02d}.mp4"
                path = media_file(directory, Path(row["folder"]) / name)
                if path:
                    self.asset(code, "round", path, "photo" if kind == "p" else "video", pos)
                    found += 1
            if row["status"] == "complete" and number(row["expected"]) == found == len(slides):
                self.complete(code)

    def from_clips(self, directory):
        for row in rows(directory / "index.csv"):
            code = row["shortcode"]
            matches = self.db.execute("select 1 from post where code=?", (code,)).fetchone()
            if not (self.link(row["account"], code) or matches):
                continue
            path = media_file(directory, row["filename"])
            pos = number(row["slide"])
            if path and pos:
                self.asset(code, "clips", path, "video", pos)
                if row["post_type"] in {"reel", "video"} and pos == 1:
                    self.complete(code)

    def from_previews(self, directory):
        for handle in sorted(self.handles):
            base = directory / handle
            saved = media_file(directory, Path(handle) / "posts.jsonl")
            if not saved:
                continue
            with saved.open(encoding="utf-8") as source:
                for index, line in enumerate(source, 1):
                    try:
                        row = json.loads(line)
                    except json.JSONDecodeError:
                        if not line.endswith("\n"):
                            # The live preview worker may still be appending this line.
                            break
                        raise ValueError(f"Invalid preview record {handle} line {index}") from None
                    code = row.get("code")
                    if not self.link(handle, code):
                        continue
                    self.observe(
                        handle, code, "previews",
                        {**row, "posted_utc": row.get("at")},
                    )
                    for pos, name in enumerate(row.get("pics") or (), 1):
                        path = media_file(base, name)
                        if path:
                            self.asset(code, "previews", path, "preview", pos)

    def from_exports(self, source_path):
        """Load normalized records from an authorized export, optionally with local media."""
        with source_path.open(encoding="utf-8") as source:
            for i, line in enumerate(source, 1):
                try:
                    row = json.loads(line)
                    handle, code = row["handle"], row["code"]
                    if not self.link(handle, code):
                        continue
                    observed = row["observed_utc"]
                    captured = datetime.fromisoformat(observed)
                    if captured.tzinfo is None:
                        raise ValueError("observation timezone required")
                    label = "export@" + captured.astimezone(timezone.utc).isoformat()
                    self.observe(handle, code, label, row)
                    slots = set()
                    for asset in row.get("assets", ()):
                        kind = asset["kind"]
                        pos = number(asset["position"])
                        path = media_file(source_path.parent, asset["path"])
                        if not path or kind not in {"photo", "preview", "video"} or not pos:
                            continue
                        if kind == "video" and not silent_video(path):
                            continue
                        self.asset(code, label, path, kind, pos)
                        if kind != "preview":
                            slots.add(pos)
                    expected = number(row.get("expected_slides"))
                    if expected and len(slots) == expected and min(slots) == 1 and max(slots) == expected:
                        self.complete(code)
                    for comment in row.get("comment_text", ()):
                        self.db.execute(
                            "insert or replace into comment values(?,?,?,?,?)",
                            (code, str(comment["id"]), label, comment["text"], comment.get("posted_utc")),
                        )
                except (ValueError, KeyError, TypeError):
                    raise ValueError(f"Invalid export record at line {i}") from None


    def from_bright(self, source_path):
        """Index vendor-published sample data without retaining user names or signed media URLs."""
        for row in rows(source_path):
            handle, code = row["user_posted"].lower(), row["shortcode"]
            if not self.link(handle, code):
                continue
            source = "bright-posts" if "latest_comments" in row else "bright-reels"
            self.observe(handle, code, source, {
                "caption": row.get("description"),
                "posted_utc": row.get("date_posted"),
                "likes": row.get("likes"),
                "comments": row.get("num_comments"),
                "plays": row.get("video_play_count"),
                "views": row.get("video_view_count") or row.get("views"),
            })
            for comment in json.loads(row.get("latest_comments") or row.get("top_comments") or "[]") or ():
                body = comment.get("comments") or comment.get("text")
                if isinstance(body, str) and body.strip():
                    identity = sha256(body.encode()).hexdigest()
                    self.db.execute(
                        "insert or ignore into comment values(?,?,?,?,null)",
                        (code, identity, source, body),
                    )


def read_rankings(path):
    handles, posts = {}, []
    body = path.read_text(encoding="utf-8")
    _, marker, index = body.partition("\n## Page and post index\n")
    if not marker:
        raise ValueError("Missing 'Page and post index' in the rankings")
    for line in index.splitlines():
        match = PROFILE_LINK.match(line)
        if not match:
            continue
        handle = match[1]
        if handle in handles:
            raise ValueError("Duplicate page in rankings")
        handles[handle] = True
        posts.extend((handle, code, likes, comments) for likes, comments, code in SAMPLE_LINK.findall(line))
    if not handles or not posts:
        raise ValueError("No pages or posts found in rankings index")
    return list(handles), posts


def summarize(db):
    """Report unique posts globally and per-account counts for coverage decisions."""
    columns = """
        count(*) as discovered,
        sum(complete_media) as complete_media,
        sum(has_preview) as has_preview,
        sum(coalesce(has_likes,0)) as likes_visible,
        sum(coalesce(has_hidden,0) and not coalesce(has_likes,0)) as likes_hidden_only,
        sum(coalesce(has_comments,0)) as comment_count,
        sum(coalesce(has_plays,0)) as plays,
        sum(coalesce(has_views,0)) as views,
        sum(coalesce(has_shares,0)) as shares,
        sum(coalesce(has_reposts,0)) as reposts,
        sum(text_present) as comment_text
    """
    counts = """
        with metrics as (
          select code, max(likes is not null) as has_likes, max(likes_hidden is 1) as has_hidden,
                 max(comments is not null) as has_comments, max(plays is not null) as has_plays,
                 max(views is not null) as has_views,
                 max(shares is not null) as has_shares, max(reposts is not null) as has_reposts
          from observation group by code
        ), observed as (
          select post.*, metrics.*, exists(select 1 from comment where comment.code=post.code)
                 as text_present
          from post left join metrics using(code)
        )
    """
    db.row_factory = sqlite3.Row
    totals = dict(db.execute(counts + f"select {columns} from observed").fetchone())
    profiles = [
        dict(row) for row in db.execute(counts + f"""
          select account.handle, expected, history_status, history_terminal, {columns}
          from account join membership using(handle) join observed using(code)
          group by account.handle order by account.handle
        """)
    ]
    observed_handles = {row["handle"] for row in profiles}
    for row in db.execute("select * from account order by handle"):
        if row["handle"] not in observed_handles:
            profiles.append({**dict(row), **dict.fromkeys(totals, 0)})
    statuses = Counter(row["history_status"] or "outside-history-roster" for row in profiles)
    return {
        "snapshot_utc": db.execute("select captured_utc from run").fetchone()[0],
        "profiles": len(profiles), "with_expected_counts": sum(row["expected"] is not None for row in profiles),
        "displayed_posts_sum": sum(row["expected"] or 0 for row in profiles),
        "rankings_sample_posts": db.execute(
            "select count(distinct code) from observation where source='rankings'"
        ).fetchone()[0],
        "rankings_sample_complete_media": db.execute(
            """select count(*) from post where complete_media=1 and exists (
               select 1 from observation where observation.code=post.code and source='rankings')"""
        ).fetchone()[0],
        "totals": totals, "timeline_status": dict(statuses),
        "assets_by_kind": dict(db.execute("select kind,count(*) from asset group by kind")),
        "per_profile": sorted(profiles, key=lambda row: row["handle"]),
    }


def scan(args):
    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=True, mode=0o700)
    handles, posts = read_rankings(args.rankings)
    with tempfile.TemporaryDirectory(dir=output, prefix=".inventory-") as scratch:
        database = Path(scratch) / "inventory.sqlite3"
        with sqlite3.connect(database) as db:
            inventory = Inventory(db, handles)
            for handle, code, likes, comments in posts:
                inventory.observe(
                    handle, code, "rankings",
                    {"likes": likes, "likes_hidden": likes == "—", "comments": comments},
                )
            if args.history:
                inventory.from_history(args.history / "archive.sqlite3")
                inventory.from_round(args.history / "Round-01")
                inventory.from_clips(args.history / "MP4")
            if args.previews:
                inventory.from_previews(args.previews)
            for bright in args.bright:
                inventory.from_bright(bright)
            for export in args.export:
                inventory.from_exports(export)
            report = summarize(db)
        coverage = Path(scratch) / "coverage.json"
        coverage.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
        database.chmod(0o600)
        coverage.chmod(0o600)
        database.replace(output / database.name)
        coverage.replace(output / coverage.name)
    return {key: value for key, value in report.items() if key != "per_profile"}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rankings", required=True, type=Path)
    parser.add_argument("--history", type=Path, help="Existing history directory with archive.sqlite3")
    parser.add_argument("--previews", type=Path, help="Existing research/meme-pages directory")
    parser.add_argument("--export", type=Path, action="append", default=[], help="Authorized JSONL export")
    parser.add_argument("--bright", type=Path, action="append", default=[], help="Published Bright Data sample CSV")
    parser.add_argument("--output", required=True, type=Path, help="External directory for private index and coverage")
    try:
        print(json.dumps(scan(parser.parse_args()), indent=2))
    except (OSError, ValueError, sqlite3.Error, subprocess.SubprocessError) as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
