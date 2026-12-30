import json
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import collect_meta
from inventory import Inventory, read_rankings, summarize


class ArchiveTests(unittest.TestCase):
    def setUp(self):
        store = tempfile.TemporaryDirectory()
        self.addCleanup(store.cleanup)
        self.root = Path(store.name)
        self.db = sqlite3.connect(":memory:")
        self.addCleanup(self.db.close)

    def test_rankings_and_shared_codes(self):
        attachment = self.root / "rankings.md"
        attachment.write_text(
            "# NBA pages on Instagram\n\n## Page and post index\n"
            "| [@handles](https://www.instagram.com/handles/) | [— / 0](https://www.instagram.com/p/Abcde12/) |\n"
            "| [@other](https://www.instagram.com/other/) | [0 / 2](https://www.instagram.com/reel/Abcde12/) |\n"
        )
        handles, posts = read_rankings(attachment)
        archive = Inventory(self.db, handles)
        for handle, code, likes, comments in posts:
            archive.observe(handle, code, "rankings", {
                "likes": likes, "likes_hidden": likes == "—", "comments": comments,
            })
        report = summarize(self.db)
        self.assertEqual(report["totals"]["discovered"], 1)
        self.assertEqual(report["totals"]["likes_visible"], 1)
        self.assertEqual(report["totals"]["likes_hidden_only"], 0)
        self.assertEqual([profile["discovered"] for profile in report["per_profile"]], [1, 1])

    def test_export_tracks_rollups_and_rejects_audio_and_external_paths(self):
        archive = Inventory(self.db, ["handles"])
        for name in ("cover.jpg", "video.mp4", "audio.mp4"):
            (self.root / name).write_bytes(b"media")
        outside = self.root.parent / "outside-photo.jpg"
        (self.root / "symlink.jpg").symlink_to(outside)
        export = self.root / "export.jsonl"
        row = {
            "handle": "handles", "code": "PhotoA1", "observed_utc": "2026-12-28T01:00:00Z",
            "expected_slides": 2, "shares": 0, "reposts": 3,
            "assets": [
                {"kind": "photo", "position": 1, "path": "cover.jpg"},
                {"kind": "video", "position": 2, "path": "video.mp4"},
            ],
            "comment_text": [{"id": "61", "text": "Great pass."}],
        }
        invalid = {
            **{k: v for k, v in row.items() if k != "comment_text"},
            "code": "PhotoB2",
            "assets": [
                {"kind": "photo", "position": 1, "path": "symlink.jpg"},
                {"kind": "video", "position": 2, "path": "audio.mp4"},
            ],
        }
        export.write_text("".join(json.dumps(record) + "\n" for record in (row, invalid)))
        with patch("inventory.silent_video", side_effect=lambda path: path.name == "video.mp4"):
            archive.from_exports(export)
            archive.from_exports(export)
        report = summarize(self.db)
        self.assertEqual(report["totals"]["complete_media"], 1)
        self.assertEqual(report["totals"]["shares"], 2)
        self.assertEqual(report["totals"]["reposts"], 2)
        self.assertEqual(report["totals"]["comment_text"], 1)
        self.assertEqual(report["assets_by_kind"], {"photo": 1, "video": 1})

    def node(self, code):
        return {"media_type": "VIDEO", "permalink": f"https://www.instagram.com/reel/{code}/"}

    @patch("collect_meta.time.sleep")
    def test_resume_commits_page_before_advancing_after_error(self, _):
        self.db.executescript(collect_meta.SCHEMA)
        calls = []

        def first_fetch(cursor):
            calls.append(cursor)
            if cursor:
                raise RuntimeError("429")
            return 2, [self.node("First123")], "next"

        with self.assertRaises(RuntimeError):
            collect_meta.checkpoint(self.db, "handles", first_fetch, self.root, False)

        def resume_fetch(cursor):
            calls.append(cursor)
            return 2, [self.node("Second123")], None

        collect_meta.checkpoint(self.db, "handles", resume_fetch, self.root, False)
        collect_meta.checkpoint(self.db, "handles", resume_fetch, self.root, False)
        self.assertEqual(calls, [None, "next", "next"])
        status = collect_meta.publish(self.db, self.root)
        self.assertEqual(status, [{
            "handle": "handles", "expected": 2, "discovered": 2, "terminal": 1, "reconciled": 1,
        }])
        records = [json.loads(line) for line in (self.root / "meta.jsonl").read_text().splitlines()]
        self.assertEqual([row["assets"] for row in records], [[], []])
        self.assertTrue(all(row["likes"] is None for row in records))

    @patch("collect_meta.time.sleep")
    def test_repeated_cursor_stays_partial(self, _):
        self.db.executescript(collect_meta.SCHEMA)
        with self.assertRaisesRegex(ValueError, "Repeated cursor"):
            collect_meta.checkpoint(
                self.db, "handles", lambda _: (4, [self.node("First123")], "again"), self.root, False,
            )
        self.assertEqual(collect_meta.publish(self.db, self.root)[0]["reconciled"], 0)

    @patch("collect_meta.download_photo", side_effect=[True, True])
    def test_photo_collection_only_sends_image_and_thumbnail_urls(self, download):
        row = collect_meta.normalize(
            "handles", {
                "media_type": "CAROUSEL_ALBUM", "permalink": "https://www.instagram.com/p/Carous421/",
                "children": {"data": [
                    {"media_type": "IMAGE", "media_url": "https://cdn.cdninstagram.com/image.jpg"},
                    {"media_type": "VIDEO", "media_url": "https://cdn.cdninstagram.com/mixed.mp4", "thumbnail_url": "https://cdn.cdninstagram.com/still.jpg"},
                ]},
            }, "2026-12-30T11:00:00Z", self.root, True,
        )
        self.assertEqual([call.args[0] for call in download.call_args_list], ["https://cdn.cdninstagram.com/image.jpg", "https://cdn.cdninstagram.com/still.jpg"])
        self.assertEqual(row["expected_slides"], 2)
        self.assertEqual([asset["kind"] for asset in row["assets"]], ["photo", "preview"])

    def test_request_has_cursor_and_token_stays_out_of_url(self):
        request = collect_meta.discovery_request("v26.0", "42", "redacted", "handles", "next")
        self.assertIn(".after%28next%29", request.full_url)
        self.assertNotIn("redacted", request.full_url)
        self.assertEqual(request.get_header("Authorization"), "Bearer redacted")


if __name__ == "__main__":
    unittest.main()
