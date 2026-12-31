"""Build a local reference catalog. Run offline at the HQ root with Python 3 and Pillow."""
import csv
import hashlib
import json
import os
import re
import sqlite3
import statistics
import subprocess
import tempfile
from collections import defaultdict
from pathlib import Path

from PIL import Image

ROOT = Path(os.environ.get("HQ_ROOT", ".")).resolve()
ROUNDS = ROOT / "nba-corpus/rounds"
OUT = ROOT / "research/corpus"


def read(stem, default):
    file = OUT / (stem + ".json")
    return json.loads(file.read_text()) if file.exists() else default


def labels():
    # Only categorical judgments. Never include captions, OCR, free text or URLs.
    result = defaultdict(dict)
    for code, item in read("carousel-judged", {}).get("posts", {}).items():
        a = item.get("main", {}).get("answers", {})
        for key in ["story_shape", "ending", "appeal", "s1_role"]:
            if a.get(key):
                result[code][key] = a[key]
        for key in ["second_delivers", "payoff_cover", "cover_stop"]:
            if isinstance(a.get(key), (int, float)):
                result[code][key] = round(a[key], 2)
    for file, keys in [("design-judged", ["format", "lead", "text_amount", "photo_role"]),
                       ("humor-posts", ["mechanism"])]:
        for row in read(file, []):
            a = row.get("answers") or {}
            for key in keys:
                if a.get(key) and a[key] != "none":
                    result[row["code"]][key] = a[key]
    for row in read("photo-judgments", {}).get("items", []):
        for key in ["reaction", "gesture", "archive", "candid", "iconic", "stock"]:
            if (row.get("answers") or {}).get(key, {}).get("noul", 0) >= .8:
                result[row["code"]][key] = True
    video = read("video-results", {})
    for name, item in video.get("jev", {}).items():
        code = video.get("targets", {}).get(name, {}).get("target", {}).get("code")
        a = item.get("main", {}).get("answers", {})
        for key in ["clip_type", "first_frame_type"]:
            if code and a.get(key, {}).get("choice"):
                result[code][key] = a[key]["choice"]
    return result


def thumbnail(file):
    if file.suffix.lower() == ".mp4":
        data = subprocess.check_output(["ffmpeg", "-v", "error", "-i", str(file),
                                        "-frames:v", "1", "-vf", "scale=9:8",
                                        "-pix_fmt", "gray", "-f", "rawvideo", "-"])
    else:
        with Image.open(file) as im:
            data = im.convert("L").resize((9, 8)).tobytes()
    if len(data) != 72 or max(data) - min(data) < 25:
        return None
    bits = [int(v > data[i+1]) for i, v in enumerate(data) if i % 9 < 8]
    return int("".join(map(str, bits)), 2)


def build():
    OUT.mkdir(parents=True, exist_ok=True)
    tags = labels()
    indexed, seen, groups = set(), {}, defaultdict(list)
    similar, fingerprints = [], {}
    # Existing measurements are optional. Check digest before reusing them.
    features = {}
    db = OUT / "index.sqlite3"
    if db.exists():
        with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as con:
            features = {sha: [faces, words, motion] for sha, faces, words, motion in con.execute(
                "SELECT m.sha256, f.faces, f.ocr_words, f.motion FROM media m JOIN media_features f ON m.id=f.media_id")}
    rows = []
    codes = set()
    all_media = set()
    indexes = sorted(ROUNDS.glob("round-*/index.csv"))
    if not indexes:
        raise ValueError("No local round indexes found.")
    for index in indexes:
        all_media.update(x for x in index.parent.rglob("*") if x.suffix.lower() in {".jpg", ".jpeg", ".mp4", ".png", ".webp"})
        with index.open(encoding="utf-8-sig") as src:
            for r in csv.DictReader(src):
                if r["status"] != "complete":
                    continue
                code = r["code"]
                folder = index.parent / r["folder"]
                if code in codes or not re.fullmatch(r"[\w-]+", code) or not folder.resolve().is_relative_to(index.parent.resolve()):
                    raise ValueError("Duplicate code or invalid directory")
                codes.add(code)
                files = sorted((x for x in folder.iterdir() if x in all_media), key=lambda x: int(x.stem))
                if not files or len(files) != int(r["expected"]):
                    raise ValueError("Incomplete indexed sequence " + code)
                media = []
                for file in files:
                    if file in indexed or file.is_symlink() or not file.is_file():
                        raise ValueError("Invalid media path")
                    indexed.add(file)
                    with file.open("rb") as stream:
                        sha = hashlib.file_digest(stream, "sha256").hexdigest()
                    item = dict(path=file.relative_to(ROOT).as_posix(), sha=sha)
                    if sha in features:
                        item["features"] = features[sha]
                    if sha in seen:
                        item["duplicate"] = seen[sha]
                    else:
                        seen[sha] = code
                        h = thumbnail(file)
                        if h is not None:
                            # Similar opening frames are leads for manual review, never automatic exclusions.
                            match = next((other for old, other in fingerprints.items()
                                          if other != code and (old ^ h).bit_count() <= 3), None)
                            if match:
                                item["similar"] = match
                                similar.append(match)
                            fingerprints.setdefault(h, code)
                    media.append(item)
                likes = int(r["likes"]) if r["likes"] and r["likes_hidden"].lower() == "false" else None
                cover = media[0].get("features")
                if cover:
                    faces, words, motion = cover
                    if faces and faces > 0:
                        tags[code]["faces"] = True
                    if words is not None:
                        tags[code]["detected_text"] = "sparse_text" if words <= 5 else "dense_text" if words > 25 else "some_text"
                    if motion is not None:
                        tags[code]["movement"] = "motion_detected" if motion > .1 else "low_motion"
                row = dict(code=code, account=r["account"], kind=r["kind"], date=r["posted_utc"] or None,
                           likes=likes, round=index.parent.name, media=media, labels=tags[code])
                rows.append(row)
                if likes is not None:
                    groups[(r["account"], r["kind"])].append(row)
    for group in groups.values():
        for row in group:
            peers = [x["likes"] for x in group if x is not row]
            row["peers"] = len(peers)
            if len(peers) >= 3 and (base := statistics.median(peers)):
                row["relative"] = round(row["likes"] / base, 2)
    summary = dict(posts=len(rows), accounts=len({r["account"] for r in rows}), files=len(indexed),
                   excluded=len(all_media - indexed), duplicates=len(indexed)-len(seen), similar=len(similar),
                   annotated=sum(bool(set(r["labels"]) - {"faces","detected_text","movement"}) for r in rows), features=sum("features" in m for r in rows for m in r["media"]))
    doc = dict(version=1, summary=summary, posts=rows)
    doc["fingerprint"] = hashlib.sha256(json.dumps(doc, sort_keys=True).encode()).hexdigest()
    with tempfile.NamedTemporaryFile(mode="w", dir=OUT, delete=False) as tmp:
        json.dump(doc, tmp, separators=(",", ":"))
    os.replace(tmp.name, OUT / "creative-index.json")
    print(summary, doc["fingerprint"])


if __name__ == "__main__":
    build()
