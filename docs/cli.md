# Command reference

Run `node hq.mjs` from the project root for help. Each entry below gives the arguments after `node hq.mjs`. Angle brackets mark required values and square brackets mark optional ones. Quote text containing spaces. Dates use `YYYY-MM-DD`. A post ID looks like `2026-12-23_example`. See [the post format](../AGENTS.md#post-file).

The [CLI](../hq.mjs) prints results to stdout. Unknown commands and thrown errors exit with status 1. Check the returned warnings and counts even on success. For JSON inputs written as `[file|-]`, use a file or pipe JSON to `-`.

## Database

### db

`db [status|migrate|export|import]` operates on the [local database](README.md#local-database). The default is [status](#db-status). Set `HQ_ROOT` to an absolute scratch directory to isolate these commands. It redirects HQ data paths. CLI input and output filenames still resolve from the shell's working directory.

### db status

`db status` opens the [database](README.md#local-database) and returns its absolute path, database and WAL sizes in bytes, journal mode, table counts, keys and snapshot counts by kind. First open can create and populate the database. Status does not report migration errors.

### db export

`db export [file|-] [--all]` writes a version 1 JSON backup of [database records](README.md#local-database). With a filename it overwrites the target and prints its path and `includeAll`. Omitting the filename or using `-` prints the backup itself. Keep that output out of logs.

| Export | Contents |
| --- | --- |
| Default | Queue settings and order, creation settings, analytics sync state and retired pool when present. Also custom history, asset metadata, post/account/reach analytics, decisions, creation history, preferences and swipe file. |
| `--all` | Everything above plus all other keys (including writer progress, generation queue, rosters and NBA history), daily snapshots and receipts, photo search cache, comments and vault cache. |

Neither includes [project files](README.md#project-files), secrets or media bytes. See [backup steps](backup.md#back-up-the-database).

### db import

`db import <file|-> [--replace]` loads a version 1 JSON export into the [local database](README.md#local-database) and returns `ok` and counts. Missing input, malformed JSON or an unsupported version fails. Use a trusted, complete export.

- By default, incoming keys and matching asset records overwrite existing values. History lists append, so importing twice can duplicate analytics and decisions. Existing comment IDs are skipped.
- `--replace` clears each supplied collection before loading it, even for empty arrays. For a default export it clears the four default keys first. For a full export it clears all keys first. Keys outside the selected scope stay untouched. An omitted collection stays untouched.

[Rehearse a restore](backup.md#test-a-backup) before replacing live records.

### db migrate

`db migrate [--from=<dir>] [--git-ref=<ref>] [--force] [--cleanup]` imports legacy JSON and JSONL into the [local database](README.md#local-database). For a JSON export, use [import](#db-import) instead.

| Option | Effect |
| --- | --- |
| No options | Read the checkout's `data/` first, then try the parent of the Git commit that removed tracked data. Existing keys win. Append-only histories load only into empty tables. |
| `--from=<dir>` | Read a legacy data directory. A different directory disables automatic Git fallback for this pass. |
| `--git-ref=<ref>` | Read only `data/` from that Git revision for this pass, even if a directory was supplied. |
| `--force` | Overwrite matching records and clear corresponding history or cache tables before loading them. This can discard newer data. |
| `--cleanup` | After an error-free pass, attempt to delete disk files recorded as imported or matching. This can remove files from the supplied source directory. |

First open can run the automatic pass before the explicit one. Check `imported`, `errors`, `cleaned`, `filesSeen` and `recoveredFromGit`. The file count covers recorded disk files only. A pass can skip malformed lines and still commit valid rows. An empty import can mean that the source was unavailable or records already existed. See [upgrade steps](backup.md#upgrade-from-json-files).

## Plan and draft

### daily

`daily start` records the [daily run](README.md#daily-run) start time. `daily done [file|-]` finishes it and prints the receipt with drafts made and any shortfall. Supply `missing` and `problems` as JSON arrays of strings. With no argument it uses an empty object.

### sync

`sync` uses [Instagram credentials](../README.md#connect-instagram) to collect measurements and comments in the [database](README.md#local-database). It can mark matching posts as published. Check the result for partial metrics and warnings.

### ingest

`ingest` refreshes NBA history, games, news, injuries, moves and trends for the [daily run](README.md#daily-run). Check feed errors and the `channelFallbacks` count. The `quiet` list identifies sources whose latest dated item is outside the seven-day window. See [News wire](../README.md#news-wire-and-trends) for optional X and Reddit access. Headline grading can use Jev credits.

### brief

`brief` prints the [daily plan](README.md#daily-run), including writer choice, series rotation, news, separate unverified social leads, open ideas, existing drafts and queue counts. Missing snapshots can leave sections empty.

The `plan.coverage` rows show the target, drafted, ready and missing counts for each slot. Linked versions count once. Starred and open lists exclude assignments with a linked draft.

### generate

`generate <idea-id> [writer] [model]` submits an [idea](README.md#ideas-and-posts) to the running dashboard. It requires an unfinished daily run and a writer (`codex`, `claude`, `antigravity` or `opencode-go`), defaulting to the daily choice and optional daily model. The returned job identifies a request. Check Generation for completion.

### decide

`decide [file|-]` logs one [daily decision](README.md#daily-run) or an array. Each needs `tool`, `question` and `picked`. It prints `logged` on success.

### draw

`draw` prints up to six retired players whose names are absent from eligible retired-player [posts](README.md#ideas-and-posts). Skipped posts do not count.

### topics

`topics [file|-]` takes a JSON map of URL to topic, updates matching news in [stored snapshots](README.md#local-database) and prints the count. Unknown topics for matching stories fail the transaction.

### idea-sources

`idea-sources <id>` searches for a saved idea and remembers relevant publishers in the [local database](README.md#local-database). Jev screens for non-statistical reporting. Statistics and multiple articles from one publisher cannot fill the two-source requirement. The command reports matching links, saved publishers, search failures and the players or topic lacking recent coverage. It may spend search and Jev credits. It leaves the idea unchanged.

### discover

`discover [--focus=<source>] [--limit=<n>]` ranks [ideas](README.md#ideas-and-posts) from sources such as current news and the warehouse. Choose `all`, `live`, `warehouse`, `media`, `debates` or `collisions`. The defaults are `all` and 12. The CLI bounds the requested size to 4–18. Jev can spend credits. Check `jevChecked` in the result. Each run replaces the list under **Suggestions** and skips what earlier runs showed. `nothingNew` means the previous list was kept.

### idea

`idea "<title>" [pillar]` saves an [idea](README.md#ideas-and-posts) and prints its ID. The default pillar is `meme`.

### use-idea

`use-idea <idea-id> <post-id>` links an existing [post and idea](README.md#ideas-and-posts) and marks the idea used. The post must exist.

### add-post

`add-post [file|-]` reads a JSON [post](README.md#project-files) or array and saves drafts. It rejects missing slides, generated work and protected existing posts. Use [generate](#generate) for daily drafts.

### render

`render <post-id|date|all>` writes [post exports](README.md#project-files) and reports slide counts and warnings. Date and `all` select drafts and skipped posts. Naming an approved post directly can revoke approval. No matches produce an error.

### check

`check [post-id|date]` lists blockers, notes and editorial suggestions for [posts](README.md#ideas-and-posts). Exit status 1 indicates a blocker or command error.

### small

`small <post-id>` uses ffmpeg to make a temporary profile-size JPEG of a [post cover](README.md#project-files) and prints the path. Render the post first.

## Media and research

### photos

`photos "<words>"` returns up to 40 photo matches and reports skipped providers. Search IDs go into the [photo cache](README.md#local-database).

### save-photo

`save-photo <id>` downloads a search result into [photos](README.md#project-files) and records its credit and source. A Commons file title also works. Search again if the cache no longer holds the ID.

### clips

`clips "<words-or-link>"` searches ESPN and YouTube for [clips](README.md#other-local-files) or looks up a supported URL. Returns up to 40 matches.

### save-clip

`save-clip <id> <start> <end>` downloads a [local clip](README.md#other-local-files) and records its source. Times are in seconds and the segment must be at most 60 seconds. See [media tools](../README.md#photos-and-clips).

### research

`research "<question>"` searches Keenable, TinyFish and Firecrawl for [post research](README.md#ideas-and-posts). It prints excerpts and reports skipped providers. Searches can cost credits.

### transcript

`transcript <wire-url> [words]` reads timestamped English captions for a YouTube upload or supported podcast in the latest [News wire](README.md#local-database) snapshot. Quote the exact item URL. Optional words filter passages by case-insensitive substring. Video captions require yt-dlp. Podcast tracks must come from Omny, Spreaker, Buzzsprout or the supported public transcript bucket. Unavailable or oversized tracks return an error. A YouTube rate limit pauses new caption downloads for 15 minutes. Use the dashboard’s Transcript action to import timed captions during the pause. The transcript command saves no passages. Player profiles separately retain matching excerpts and timestamps in the local database.

### read

`read <url>` prints a page title, URL, date and text for [post research](README.md#ideas-and-posts). Check the original before citing it.

## Grading

### pull-pages

`pull-pages [handle ...] [--calls=<n>]` resumes [archive](README.md#reference-grading) downloads using paid Firecrawl calls. Set `FIRECRAWL_API_KEY`. Use handles without `@`.

### lessons

`lessons` rebuilds [archive reports](README.md#reference-grading) locally and prints counts and validation results without calling Jev.

### score-pages

`score-pages [handle ...] [--sample] [--max=<n>]` grades the [archive](README.md#reference-grading) with paid Jev calls. A carousel sample requires a maximum. Omitting both flags allows unrestricted grading across formats.

### finish-carousels

`finish-carousels` checks the latest [archive validation](README.md#reference-grading). It reports a stop without confirmed improvement. A passing result can spend credits on every remaining carousel.

### watch-grading

`watch-grading` opens the [archive grading](README.md#reference-grading) viewer. See [viewer controls](../README.md#follow-reference-grading).

### score

`score [post-id|date]` uses Jev to grade exported [Studio posts](README.md#ideas-and-posts) and saves scores. Without a filter it includes all exported posts except skipped ones. Re-export changed slides first. If the copy or export changes during grading, the result is discarded. Run again on the latest version.

### visuals

`visuals [post-id|date]` sends [exported slides](README.md#project-files) to Jev for paid visual review. It prints one JSON line per post without saving scores. An unfiltered run includes skipped and published posts. It fails if no exports match.
