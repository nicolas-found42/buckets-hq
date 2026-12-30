# Instagram reference archive

Use this archive to study research posts and their engagement measurements. Buckets HQ keeps reference media out of Studio posts.

## Reconcile files already on disk

Run from the repository root with Python 3.10 or later. Keep the output at a private path outside the repository.

```sh
python3 -B tools/archive/inventory.py \
  --rankings "$RANKINGS" \
  --history "$HISTORY" \
  --previews "$OLD_HQ/research/meme-pages" \
  --output "$EXTERNAL_ARCHIVE"
```

- `RANKINGS` is the attached NBA rankings Markdown file. The roster and recent sample come from its **Page and post index**.
- `HISTORY` is the existing history directory containing `archive.sqlite3`, `Round-01/index.csv`, and `MP4/index.csv`. The collector that generated those files uses [Instaloader](https://github.com/instaloader/instaloader). The inventory can refresh while the existing download runs. It opens the history database read-only.
- `OLD_HQ` is the original HQ checkout containing the existing reference previews.
- Add `--bright PATH` for a CSV from the provider-published [Posts sample](https://github.com/luminati-io/Instagram-Posts-dataset-samples) or [Reels sample](https://github.com/luminati-io/Instagram-Reels-dataset-samples). The importer selects listed authors and retains comment text without the commenter profile fields or media URLs.
- Add `--export PATH` for an authorized JSONL import. Both flags can repeat.

The command replaces `inventory.sqlite3` and `coverage.json` after each scan. The SQLite index records one canonical shortcode per unique post, distinct per-profile membership, and separate snapshots by source. Media stays in its current folders. The report preserves zero, hidden and unknown counts, and separates downloaded sets from reduced still previews. A round folder counts as complete when its index says complete and each expected file is present. A Reel in the earlier clip index qualifies when the full video exists. An isolated carousel video never establishes that the other slides exist. Existing round and clip files inherit their source verification. Verify their streams directly before distributing the index.

A report can show substantial picture coverage while most posts still lack a complete media set. For example, saved carousel thumbnails may be missing some slides and a Reel still cannot exercise pacing. A count captured on one day cannot fill a hidden value at another. The history status tracks timeline completion and separate capture steps. The inventory counts available observations across dates without selecting one as definitive.

### Authorized JSONL

A record has `handle`, `code`, and timezone-aware `observed_utc`. Optional fields are `posted_utc`, `caption`, `likes`, `likes_hidden`, `comments`, `plays`, `views`, `shares`, `reposts`, `comment_text`, `expected_slides`, and `assets`. Use null or omit any unavailable metric. Comment entries use `id`, `text`, and optional `posted_utc`. An asset entry uses `path` relative to the JSONL file, a one-based `position` and `kind` of `photo`, `video`, or `preview`.

Video entries use local files. FFprobe checks that each indexed file has a video stream and no audio stream. For an authorized local video with an audio stream, FFmpeg can extract its picture track to a new file.

```sh
ffmpeg -n -i "$LOCAL_VIDEO" -map 0:v:0 -c:v copy -an "$SILENT_MP4"
```

## Collect through the official API

[Meta Business Discovery](https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/business_discovery) can return account counts and available public media for eligible professional accounts. Use the access token of an authorized Meta app that has the documented Business Discovery permissions. Use the caller's Instagram professional user ID. The collector reads these from `IG_REFERENCE_TOKEN` and `IG_REFERENCE_USER_ID`. Keep credentials out of command arguments and files.

```sh
python3 -B tools/archive/collect_meta.py \
  --rankings "$RANKINGS" --version "$GRAPH_API_VERSION" \
  --output "$EXTERNAL_ARCHIVE/meta" --photos --videos --handle nba
```

Omit `--handle` to walk all eligible accounts in the attachment. The collector requests each next cursor on the field expansion, checkpoints each saved page, and resumes from the last committed cursor. Use `--photos` to include JPEG photos and video covers and `--videos` to include video-only MP4s where available. Use a separate output directory if you add downloads after a metadata-only run. The command pauses on rate and authentication errors. Photo transfers stop with 15 GiB of disk reserve. It continues to other accounts on an unsupported-profile response. `meta-coverage.json` reconciles unique post count against the provider's reported count at the last page. A discrepancy stays unreconciled even when cursor pagination ends. Import the resulting `meta.jsonl` with the inventory command.

This route covers the media Meta exposes for a professional account. It doesn't cover private, age-gated, deleted or hidden content. `meta.jsonl` can record public likes, comments and views where returned. It leaves share and repost counts and comment text unavailable. Meta's comment and Insights APIs have separate authorized access to an app user's media. For remote video, the collector first inspects the MP4 container metadata with HTTP range reads tied to a strong ETag. It fetches a payload only if every track is video. FFmpeg copies the picture track into an MP4 and FFprobe validates the result. Mixed audio/video and resources without suitable range support stay at cover or metadata coverage. The local import accepts authorized clips separately. [HTTP range and validator behavior](https://www.rfc-editor.org/rfc/rfc9110.html) [Meta's API guide](https://www.postman.com/meta/instagram/documentation/6yqw8pt/instagram-api) · [Instagram Terms of Use](https://help.instagram.com/581066165581870)

## December 30 pilot

The live archive and vendor snapshots stayed in the user's external scratch directory. The verified local archives covered 65,043 unique posts on the attachment's 200-page roster at 11:23 UTC. Of those, 64,345 had a still or preview and 383 had their complete media set. Of the 730 posts in the rankings sample, 201 had a complete media set. FFprobe checked the 152 unique video files represented in that inventory and found video-only streams in every file.

| Field | Posts with a value |
| --- | ---: |
| Visible likes observed | 62,113 |
| Hidden likes confirmed with no visible observation | 99 |
| Comment count | 65,036 |
| Plays | 7,605 |
| Views | 1 |
| Comment text | 1 |
| Shares | 0 |
| Reposts | 0 |

The two vendor CSVs contained 1,000 rows each and contributed one matched post with four sampled comment records, three containing text. Its image host did not resolve. The older history checkpoint supplied displayed post totals for 126 of the exact 200 handles, totaling 2,388,040 displayed posts across those accounts. None of the exact roster's histories was verified complete. The prior sample downloader continued to add local files while the inventory was built. No authorized Business Discovery credential was available for a live run in this workspace. Tests exercised cursor advancement, an interruption and resume, repeated-cursor detection, and the distinction between full media and a cover. The video tests use real FFmpeg-generated MP4 fixtures behind a simulated CDN. They check successful remuxing, payload avoidance for files with audio, and rejection of a changed representation. An existing archive clip also passed the simulated CDN transfer, remux, silent-stream check and full decode.

A second read-only inventory at 11:47 UTC followed Round 01's cancellation at 11:30. The 200-account subset had 65,205 distinct posts with 64,538 previews, 759 complete media sets, 62,263 visible like counts, 114 confirmed hidden-only counts and 65,201 comment counts. Of 730 ranked posts, 384 had complete media. Share and repost coverage remained zero. The earlier 152-file stream check covers the first inventory only.

If complete archives are required, secure an authorized dataset with matching post IDs for the gaps. Verify row coverage, date range and rights to download the media before using it in the archive. A vendor's claim of complete coverage still needs reconciliation against independently observed profile totals. One vendor's NBA collection covers official team accounts across platforms. It is a different population from the attachment. [ScanSocial NBA dataset](https://scansocial.com/datasets/sports/nba)

```sh
python3 -B -m unittest discover -s tools/archive
```
