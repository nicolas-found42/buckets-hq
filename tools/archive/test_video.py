"""Exercise the range preflight against real MP4s and deterministic CDN responses."""

from io import BytesIO
import re
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from inventory import silent_video
from video import download_video


class TestCDN:
    def __init__(self, path, changed=False):
        self.media = path.read_bytes()
        self.changed = changed
        self.calls = []

    def open(self, request, timeout):
        first, last = map(int, re.fullmatch(r"bytes=(\d+)-(\d+)", request.headers["Range"]).groups())
        self.calls.append((first, last, request.get_header("If-match")))
        stream = BytesIO(self.media[first:last + 1])
        stream.status = 206
        version = '"changed"' if self.changed and last - first + 1 == len(self.media) else '"v1"'
        stream.headers = {
            "Content-Range": f"bytes {first}-{last}/{len(self.media)}", "ETag": version,
        }
        return stream


@unittest.skipUnless(shutil.which("ffmpeg") and shutil.which("ffprobe"), "requires FFmpeg")
class VideoArchiveTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.target = self.root / "archive.mp4"

    def fixture(self, audio):
        source = self.root / "source.mp4"
        cmd = [
            "ffmpeg", "-nostdin", "-v", "error", "-f", "lavfi", "-i", "color=s=32x32:d=0.2",
        ]
        if audio:
            cmd += ["-f", "lavfi", "-i", "anullsrc=r=44100", "-shortest", "-c:a", "aac"]
        subprocess.run([*cmd, "-c:v", "libx264", str(source)], check=True)
        return TestCDN(source)

    def test_verified_picture_track_downloads_and_resumes_from_existing_file(self):
        source = self.fixture(audio=False)
        url = "https://cdn.cdninstagram.com/ready.mp4"
        self.assertTrue(download_video(url, self.target, source.open))
        self.assertTrue(silent_video(self.target))
        self.assertEqual(source.calls[-1], (0, len(source.media) - 1, '"v1"'))
        prior_calls = len(source.calls)
        self.assertTrue(download_video(url, self.target, source.open))
        self.assertEqual(len(source.calls), prior_calls)

    def test_mixed_mp4_never_requests_media_payload(self):
        source = self.fixture(audio=True)
        # FFmpeg places this test's moov after mdat. The probe must skip mdat's payload.
        start = source.media.index(b"mdat") - 4
        end = start + int.from_bytes(source.media[start:start + 4], "big")
        self.assertFalse(download_video("https://cdn.cdninstagram.com/mixed.mp4", self.target, source.open))
        self.assertTrue(all(last < start + 8 or first >= end for first, last, _ in source.calls))
        self.assertFalse(self.target.exists())

    def test_immutable_response_required_before_saving(self):
        source = self.fixture(audio=False)
        source.changed = True
        self.assertFalse(download_video("https://cdn.cdninstagram.com/changed.mp4", self.target, source.open))
        self.assertFalse(self.target.exists())
        self.assertEqual(list(self.root.iterdir()), [self.root / "source.mp4"])


if __name__ == "__main__":
    unittest.main()
