"""Archive MP4 files whose HTTP representation has only video tracks."""

import re
import shutil
import struct
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.error import HTTPError, URLError
from urllib.request import Request

from inventory import silent_video

MAX_VIDEO = 512 * 1024**2
MAX_METADATA = 12 * 1024**2
RESERVE = 15 * 1024**3


class Unavailable(ValueError):
    pass


class Ranges:
    def __init__(self, url, opener):
        self.url = url
        self.opener = opener
        self.etag = None
        self.total = None

    def read(self, offset, length, out=None):
        """Match a single strong entity validator and exact byte ranges."""
        end = offset + length - 1
        headers = {"Range": f"bytes={offset}-{end}", "Accept-Encoding": "identity"}
        if self.etag:
            headers["If-Match"] = self.etag
        request = Request(self.url, headers=headers)
        try:
            with self.opener(request, timeout=30) as stream:
                range_ = re.fullmatch(r"bytes (\d+)-(\d+)/(\d+)", stream.headers.get("Content-Range", ""))
                tag = stream.headers.get("ETag", "")
                if (
                    stream.status != 206 or not range_ or not re.fullmatch(r'"[^"\r\n]+"', tag)
                    or stream.headers.get("Content-Encoding", "identity") != "identity"
                    or self.etag is not None and tag != self.etag
                ):
                    raise Unavailable("Media does not provide a stable byte range")
                start, stop, total = map(int, range_.groups())
                if (
                    start != offset or stop != end or not stop < total <= MAX_VIDEO
                    or self.total is not None and total != self.total
                ):
                    raise Unavailable("Media byte range is inconsistent")
                self.etag, self.total = tag, total
                if out is None:
                    data = stream.read(length + 1)
                    if len(data) != length:
                        raise Unavailable("Media byte range is truncated")
                    return data
                remaining = length
                while remaining:
                    chunk = stream.read(min(remaining, 256 * 1024))
                    if not chunk:
                        raise Unavailable("Media download is truncated")
                    out.write(chunk)
                    remaining -= len(chunk)
                if stream.read(1):
                    raise Unavailable("Media byte range is oversized")
        except HTTPError as err:
            if err.code == 429 or err.code >= 500:
                raise RuntimeError(f"Video service asked to pause (HTTP {err.code})") from None
            raise Unavailable("Media byte range is unavailable") from None
        except (URLError, TimeoutError):
            raise RuntimeError("Video download interrupted") from None
        return None


def box_header(header, extended, remaining):
    size, kind = struct.unpack(">I4s", header)
    width = 8
    if size == 1:
        size = int.from_bytes(extended(), "big")
        width = 16
    elif size == 0:
        size = remaining
    if size is None or not width <= size <= remaining:
        raise Unavailable("Invalid MP4 box")
    return size, kind, width


def child_boxes(data):
    offset = 0
    while offset < len(data):
        if offset + 8 > len(data):
            raise Unavailable("Truncated MP4 box")
        size, kind, width = box_header(
            data[offset:offset + 8], lambda: data[offset + 8:offset + 16], len(data) - offset,
        )
        yield kind, data[offset + width:offset + size]
        offset += size


def track_handlers(moov):
    handlers = []
    for kind, trak in child_boxes(moov):
        if kind != b"trak":
            continue
        track = [
            handler[8:12] for kind, mdia in child_boxes(trak) if kind == b"mdia"
            for kind, handler in child_boxes(mdia) if kind == b"hdlr"
        ]
        if len(track) != 1:
            raise Unavailable("MP4 has an unknown track")
        handlers.extend(track)
    return handlers


def check_video_only(ranges):
    # Read only box headers and the track directory. Skip every media payload.
    offset = 0
    moov_seen = False
    mdat_seen = False
    for _ in range(256):
        if offset == ranges.total:
            if moov_seen and mdat_seen:
                return
            break
        header = ranges.read(offset, 8)
        size, kind, width = box_header(header, lambda: ranges.read(offset + 8, 8), ranges.total - offset)
        if offset == 0 and kind != b"ftyp":
            break
        if kind == b"moov":
            if moov_seen or not width < size <= MAX_METADATA:
                break
            handlers = track_handlers(ranges.read(offset + width, size - width))
            if not handlers or any(handler != b"vide" for handler in handlers):
                raise Unavailable("The MP4 has other tracks")
            moov_seen = True
        elif kind == b"mdat":
            mdat_seen = True
        offset += size
    raise Unavailable("Unable to establish MP4 track types")


def download_video(url, target, opener):
    if target.is_file() and silent_video(target):
        return True
    chunks = Ranges(url, opener)
    try:
        check_video_only(chunks)
        if shutil.disk_usage(target.parent).free < RESERVE + 2 * chunks.total:
            raise RuntimeError("Disk reserve reached")
        with TemporaryDirectory(dir=target.parent, prefix=".video-") as scratch:
            source = Path(scratch) / "source.mp4"
            muted = Path(scratch) / "video.mp4"
            with source.open("wb") as store:
                chunks.read(0, chunks.total, out=store)
            result = subprocess.run(
                [
                    "ffmpeg", "-nostdin", "-v", "error", "-i", str(source),
                    "-map", "0:v:0", "-an", "-sn", "-dn", "-map_metadata", "-1",
                    "-c:v", "copy", "-movflags", "+faststart", str(muted),
                ],
                capture_output=True, check=False, timeout=180,
            )
            if result.returncode or not silent_video(muted):
                return False
            muted.replace(target)
    except Unavailable:
        return False
    except subprocess.TimeoutExpired as err:
        raise RuntimeError("FFmpeg video processing timed out") from err
    return True
