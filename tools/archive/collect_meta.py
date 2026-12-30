#!/usr/bin/env python3
"""Collect delegated, public creator and business metadata through Meta Business Discovery."""

import argparse
import fcntl
import json
import os
import re
import shutil
import sqlite3
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

from inventory import CODE, number, read_rankings
from video import download_video

MEDIA_FIELDS = (
    "id,media_type,permalink,timestamp,caption,like_count,comments_count,view_count,"
    "media_url,thumbnail_url,children.limit(50){media_type,media_url,thumbnail_url}"
)
RESERVE = 15 * 1024**3
MAX_PHOTO = 32 * 1024**2
LINK = re.compile(r"https://www\.instagram\.com/(?:p|reel|tv)/([^/?]+)(?:/|\?|$)")
RETRY_CODES = {4, 17, 32, 190, 341, 613, 80002}


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *_):
        return None


OPEN = build_opener(NoRedirect()).open


def discovery_request(version, caller, token, handle, after=None):
    paging = ""
    if after is not None:
        if not re.fullmatch(r"[A-Za-z0-9_+/=-]{1,4096}", after):
            raise ValueError("Unexpected cursor format")
        paging = f".after({after})"
    fields = f"business_discovery.username({handle}){{media_count,media.limit(25){paging}{{{MEDIA_FIELDS}}}}}"
    query = urlencode({"fields": fields})
    return Request(
        f"https://graph.facebook.com/{version}/{caller}?{query}",
        headers={"Authorization": f"Bearer {token}", "Accept": "application/json"},
    )


def fetch_page(request):
    try:
        with OPEN(request, timeout=30) as response:
            payload = json.load(response)
    except HTTPError as err:
        try:
            code = json.loads(err.read(64 * 1024)).get("error", {}).get("code")
        except (ValueError, TypeError):
            code = None
        if err.code in {401, 403, 429} or code in RETRY_CODES or err.code >= 500:
            raise RuntimeError(f"Meta stopped the run (HTTP {err.code}, API code {code})") from None
        raise ValueError(f"Meta skipped profile (HTTP {err.code}, API code {code})") from None
    except (ValueError, URLError, TimeoutError):
        raise RuntimeError("Meta request did not return valid data. Resume after checking service availability.") from None
    profile = payload.get("business_discovery")
    if not isinstance(profile, dict) or number(profile.get("media_count")) is None:
        raise ValueError("Business Discovery did not return this account")
    media = profile.get("media")
    if media is None and profile["media_count"] == 0:
        return 0, [], None
    if not isinstance(media, dict) or not isinstance(media.get("data"), list):
        raise ValueError("Business Discovery did not return a media list")
    after = (media.get("paging") or {}).get("cursors", {}).get("after")
    return profile["media_count"], media["data"], after


def trusted_media_url(url):
    if not isinstance(url, str):
        return False
    try:
        parsed = urlsplit(url)
        port = parsed.port
    except ValueError:
        return False
    return (
        parsed.scheme == "https" and parsed.hostname
        and parsed.hostname.endswith((".cdninstagram.com", ".fbcdn.net"))
        and parsed.username is None and parsed.password is None and port in {None, 443}
    )


def download_photo(url, target):
    if not trusted_media_url(url):
        return False
    if target.is_file() and target.stat().st_size:
        return True
    if shutil.disk_usage(target.parent).free < RESERVE + MAX_PHOTO:
        raise RuntimeError("Disk reserve reached")
    try:
        with OPEN(url, timeout=30) as response:
            if response.headers.get_content_type() != "image/jpeg":
                return False
            data = response.read(MAX_PHOTO + 1)
            length = number(response.headers.get("Content-Length"))
    except HTTPError as err:
        if err.code == 429 or err.code >= 500:
            raise RuntimeError(f"Photo service asked to pause (HTTP {err.code})") from None
        return False
    except (URLError, TimeoutError):
        raise RuntimeError("Photo download interrupted") from None
    if (
        len(data) > MAX_PHOTO or length is not None and len(data) != length
        or not data.startswith(b"\xff\xd8\xff") or not data.endswith(b"\xff\xd9")
    ):
        return False
    temporary = target.with_suffix(".partial")
    with temporary.open("wb") as out:
        out.write(data)
    temporary.replace(target)
    return True


def normalize(handle, node, captured, output, photos, videos=False):
    match = LINK.match(node.get("permalink", ""))
    if not match or not CODE.fullmatch(match[1]):
        return None
    code = match[1]
    kind = node.get("media_type")
    children = node.get("children") or {}
    slides = children.get("data") or [] if kind == "CAROUSEL_ALBUM" else [node]
    row = {
        "handle": handle, "code": code, "observed_utc": captured, "posted_utc": node.get("timestamp"),
        "caption": node.get("caption"), "likes": number(node.get("like_count")),
        "comments": number(node.get("comments_count")), "views": number(node.get("view_count")),
        "expected_slides": None if children.get("paging") else len(slides), "assets": [],
    }
    for position, slide in enumerate(slides, 1):
        is_photo = slide.get("media_type") == "IMAGE"
        media_url = slide.get("media_url")
        if videos and slide.get("media_type") == "VIDEO" and trusted_media_url(media_url):
            path = Path("videos") / code / f"{position:02}.mp4"
            destination = output / path
            destination.parent.mkdir(parents=True, exist_ok=True)
            if download_video(media_url, destination, OPEN):
                row["assets"].append({"kind": "video", "position": position, "path": str(path)})
                continue
        url = media_url if is_photo else slide.get("thumbnail_url")
        if photos and trusted_media_url(url):
            path = Path("photos") / code / f"{position:02}.jpg"
            destination = output / path
            destination.parent.mkdir(parents=True, exist_ok=True)
            if download_photo(url, destination):
                row["assets"].append({
                    "kind": "photo" if is_photo else "preview", "position": position, "path": str(path),
                })
    return row


def checkpoint(db, handle, fetch, output, photos, videos=False):
    row = db.execute("select after, terminal from profile where handle=?", (handle,)).fetchone()
    if row and row[1]:
        return
    prior = row[0] if row else None
    while True:
        if shutil.disk_usage(output).free < RESERVE:
            raise RuntimeError("Disk reserve reached")
        expected, media, after = fetch(prior)
        if after is not None and db.execute(
            "select 1 from cursor where handle=? and after=?", (handle, after),
        ).fetchone():
            raise ValueError("Repeated cursor, profile remains partial")
        captured = datetime.now(timezone.utc).isoformat()
        posts = [normalize(handle, node, captured, output, photos, videos) for node in media]
        posts = [post for post in posts if post is not None]
        if posts and not any(
            not db.execute("select 1 from post where handle=? and code=?", (handle, post["code"])).fetchone()
            for post in posts
        ):
            raise ValueError("Page repeated previously seen posts, profile remains partial")
        terminal = after is None
        if not posts and after is not None:
            raise ValueError("Page carried a cursor without readable posts, profile remains partial")
        with db:
            db.executemany(
                "insert or replace into post values(?,?,?)",
                [(handle, post["code"], json.dumps(post, ensure_ascii=False)) for post in posts],
            )
            db.execute("insert or replace into profile values(?,?,?,?)", (handle, expected, after, terminal))
            if after is not None:
                db.execute("insert into cursor values(?,?)", (handle, after))
        if terminal:
            return
        prior = after
        time.sleep(1)


SCHEMA = """
create table if not exists profile(
  handle text primary key, expected integer, after text, terminal integer);
create table if not exists cursor(handle text, after text, primary key(handle,after));
create table if not exists post(handle text, code text, record text, primary key(handle,code));
"""


def publish(db, output):
    tmp = output / "meta.partial"
    with tmp.open("w", encoding="utf-8") as stream:
        for (record,) in db.execute("select record from post order by handle,code"):
            stream.write(record + "\n")
    tmp.replace(output / "meta.jsonl")
    db.row_factory = sqlite3.Row
    status = [dict(row) for row in db.execute(
        """select profile.handle, expected, sum(post.code is not null) as discovered,
           terminal, (terminal=1 and expected=sum(post.code is not null)) as reconciled
           from profile left join post using(handle) group by profile.handle order by profile.handle"""
    )]
    tmp.write_text(json.dumps(status, indent=2) + "\n", encoding="utf-8")
    tmp.replace(output / "meta-coverage.json")
    return status


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rankings", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--version", required=True, help="Graph API version approved for the app")
    parser.add_argument("--handle", action="append", default=[], help="Limit the run to selected handles")
    parser.add_argument("--photos", action="store_true", help="Download images and video covers")
    parser.add_argument("--videos", action="store_true", help="Download verified video-only MP4s with FFmpeg")
    args = parser.parse_args()
    token = os.environ.get("IG_REFERENCE_TOKEN", "")
    caller = os.environ.get("IG_REFERENCE_USER_ID", "")
    if not re.fullmatch(r"v\d+\.\d+", args.version) or not token or not caller.isdecimal():
        parser.error("Set IG_REFERENCE_TOKEN and IG_REFERENCE_USER_ID and provide the app's --version")
    handles, _ = read_rankings(args.rankings)
    selected = args.handle or handles
    if any(handle not in handles for handle in selected):
        parser.error("Every selected handle must be in the supplied rankings")
    os.umask(0o077)
    args.output.mkdir(parents=True, exist_ok=True)
    try:
        with (args.output / ".meta.lock").open("a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            with sqlite3.connect(args.output / "meta.sqlite3") as db:
                db.executescript(SCHEMA)
                try:
                    for handle in selected:
                        try:
                            checkpoint(
                                db, handle,
                                lambda after: fetch_page(discovery_request(args.version, caller, token, handle, after)),
                                args.output, args.photos, args.videos,
                            )
                        except ValueError as err:
                            print(f"@{handle} · {err}", file=sys.stderr)
                        time.sleep(1)
                finally:
                    status = publish(db, args.output)
                    print(f"{len(status)} profiles with checkpoints, {sum(row['reconciled'] for row in status)} reconciled")
    except (RuntimeError, OSError, sqlite3.Error) as err:
        print(str(err), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
