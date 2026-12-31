# Learn how Buckets HQ stores your work

[Quick start](../README.md#quick-start) · [Backup and recovery](backup.md) · [Command reference](cli.md)

## Ideas and posts

Start with an [idea](../README.md#refine-an-idea) when you have a lead to check. A writer turns it into a draft you can review in Studio. Regenerating creates a separate draft so you can compare versions.

The draft follows the chosen genre. The writer gets a genre brief and rubric, compares distinct angles, decides whether the idea deserves a single image, a short post or a longer sequence, inspects real photographs or footage, and then receives a phone-size review of the actual export plus genre-specific feedback. That feedback can revise the writing, media, crop or slide order before saving. The public creative principles ship in `studio/creative-principles.mjs`; a local research folder can add further lessons without being required for a public checkout or tests. The older 100-question score remains as a diagnostic record, not a pass/fail gate.

New ideas point to private, content-addressed research in SQLite under `editorial:` keys. Each saved execution links its copy, evidence, checks and export files. Keep the project files and database together when backing up. Missing evidence or conflicting season and game totals can stop generation for investigation. Legacy drafts remain readable.

Run `node tools/editorial-replay.mjs` to list the 24 synthetic assignments. For private evaluations, pass two result arrays on standard input to `node tools/editorial-replay.mjs --compare`. Each row needs `id`, `outcome` (draft, hold or error), numeric `requests`, `dollars`, `seconds`, `editing` (seconds), and matching nonempty strings for `writer`, `model`, `date`, `limits`, `evidence` and `assets` (use fingerprints for the last three). Drafts need booleans for `supported`, `retained`, `reveal`, `media` and `wouldUse`. On paired drafts the second array can record a blind `preference` of before, after, both, neither or tie. Keep private results outside Git.

The **Generation** queue holds requests for drafts. The [posting queue](../README.md#the-queue) holds posts the owner has approved. Pausing one leaves the other running. A post with its own scheduled time can still go out while both queues are paused.

## Creative Library

Open **Research → Creative Library** to browse local reference posts. Search for a technique such as `reveal`, `reaction`, `sparse text` or `second slide`, then filter by format or your saved preferences. Use the arrows below a carousel to see the sequence. Video starts muted. A reference stays separate from Photos and Clips. It cannot supply a draft asset or prove a basketball fact.

Build the optional catalog from the project root with Python 3.11 or newer, Pillow and FFmpeg.

```sh
python3 tools/creative-index.py
```

The builder checks complete rows in each local round index against the corresponding numbered media. It writes `research/corpus/creative-index.json` atomically. Run it again after adding a round or updating the local studies. Leave both folders private. A missing catalog leaves the built-in writing guidance available.

The fingerprint covers the media hashes, labels and counts. Identical files share a digest. A similar first frame is a suggestion to inspect the pair. The index keeps both files. Optional measurements include detected faces, OCR word count and movement. Editorial annotations come from the corresponding local photo, humor, carousel, design and video studies. Unannotated posts remain searchable by account and format. A likes multiple uses the median of at least three other visible counts from that account and format across rounds. Publication age, subject and capture time can differ. Use the comparison to find examples, never to forecast reach.

Choose **My preferences** to mark the aspects you like. Ratings stay in local SQLite. A saved reaction can influence which writing or visual techniques appear in a brief. The writer receives general instructions, limitations and counts. Reference identifiers, media and captions stay in the library. Use **Avoid** to exclude an example from suggestions. Clicking a selected rating again removes it.

In **Generation → Compare drafts**, compare the covers, then the full posts, then the captions. Rate individual aspects or skip them. A tie, both or neither is a valid overall answer. A vote records feedback for those versions only. It does not approve a post. Repeated signals for a genre can suggest a check on a future draft once five distinct decisions are available.

To check media and genre guidance without calling a writer, pipe a JSON object containing a `briefs` array into `node tools/creative-benchmark.mjs`. Each brief has a unique `id`, `sentence`, `genre` and `mediaMode`. Add `--checkout /path/to/baseline` to compare the selector in an isolated checkout. Stage the same optional lessons in each root and check that the printed input fingerprints match. This exercise measures guidance coverage only.

For a completed experiment, pipe a JSON object containing `assignments` and `runs` into `node tools/creative-benchmark.mjs --audit`. Supply each assignment's `id`, `genre` and `expected` outcome of draft or hold. Supply two arrays of results in the [replay format](#ideas-and-posts). For paired drafts, add optional `facets` to the second result with `cover`, `design`, `sequence` or `humor` votes using the same choices as `preference`. Convert blind A/B choices to before/after only after voting. Review failures, costs per usable draft and the 95% Wilson intervals for decisive votes together. Reserve unseen story and asset groups for the final comparison.

## Project files

These files belong to your installation. Keep a private backup of them alongside your database export.

| Path | Contents |
| --- | --- |
| `ideas/*.md` | Lead, notes, star and link to a draft |
| `posts/<date>/<slug>/post.json` | Caption, slides, sources, approval, queue membership and publication status |
| `posts/<date>/<slug>/export/` | Rendered media and caption |
| `posts/<date>/<slug>/versions/<version>/` | Private saved exports for reviewing earlier executions |
| `photos/`, `footage/clips/` | Saved pictures and tracked clips |
| `photos/cut/` | People and objects cut out of a photo, used by slides with `cutout` |
| `photos/plates/` | Inked prints of photos. Git ignores them and an export makes them again |
| `research/*.md` | Research notes |
| `config.json` ([example](../config.example.json)) | Account handle, time zone, port and daily mix |

## Local database

[Idea research](cli.md#idea-sources) keeps its publisher catalog and article references in `kv_store` under `idea_publishers`. The separate six-hour search cache in `vault_cache` can expire without removing publishers. Use a full database backup to retain the catalog. `idea_engine_seen` remembers which suggestions were shown, saved or dismissed. **Stats vault → Story Alchemist** tracks shown, saved and dismissed pitches in `alchemist_seen` (with per-query rotation rounds in `alchemist_rounds`) and stores recent runs in `vault_cache` under `alchemist`.

Player profiles open from a saved copy in `player_profiles`. HQ also keeps source versions, excerpts, claims, quotations, statistics, relationships, open questions and research attempts in `player_research`. Each entry in `player_revisions` identifies the records used to assemble that version. If the saved copy becomes unreadable, HQ can reconstruct it locally. Earlier findings remain available after a correction or full rebuild.

When a profile opens full articles, repeat links share one read. HQ reuses saved text for seven days and can fall back to it during outages. When the news feed reports a correction, HQ keeps the old text out of new checks until it can read the page again.

To check a full local warehouse independently, run `NBA_WAREHOUSE_PATH="/absolute/path/to/nba-warehouse.duckdb" node --test test/player-warehouse.acceptance.mjs`. The test builds ten profiles in a temporary workspace without online research, measures reopening them, and compares the evidence in each saved idea with its story card. It expects a warehouse with NBA and ABA records including the 2025–26 season.

In **Stats vault → Player profile**, **Research next gap** investigates the question shown beside it. You can keep reading or leave the profile. Reopen it to see progress, the result or a **Resume research** button after an interruption. HQ saves progress in `kv_store` and records the outcome in the research archive. New leads appear in the Source vault. Historical searches rotate between Internet Archive, Library of Congress newspapers and university collections. Catalog entries are leads only.

A pass allows up to three searches, two page reads, four Jev checks through OpenRouter and one writing request through OpenCode Go. Searches and reads can contact several services. These limits count operations, so the price can vary. If a source is unavailable or accounts disagree, the question stays open. **Refine** in Tone & perception focuses on an underrepresented source group. Its confidence estimate groups repeated recordings, long quotations and identical openings while retaining the original stories.

**Worth a closer look** opens each featured account beside its checked passage or season record. **Changes from the last update** lists new and revised coverage, scan leads, supported findings and withdrawn support. These details cover the full profile across all time periods. Expand **Career metrics and tone** for advanced numbers. The progress bar tracks research stages. Saved records stay readable during an update, with season averages available as the research continues. If a section fails, use its retry button while reading the others.

**Story ideas** compares the full career with saved ideas and posts. Open a pitch for the underlying season totals, contrasting reports or verified passage. Similar titles are flagged. Saving a pitch or finding adds one editable idea with links to the research. The writer checks its evidence again before generation and draft storage. If a correction invalidates it, reopen the player and choose the revised finding. Only the owner can approve or publish.

For players who debuted by 2000, online profile creation, **Update profile** and **Full rebuild** also search [Georgia Historic Newspapers](https://gahistoricnewspapers.galileo.usg.edu/), [DigitalNC](https://newspapers.digitalnc.org/) and [Historic Newspapers of South Carolina](https://historicnewspapers.sc.edu/). Each archive supplies machine-readable page text (OCR). HQ stores matching career-era excerpts, dates, scan links and search positions locally. Open **Newspaper scans** to check the original page. A scan can be saved as a research lead. Confirm names, dates, column order and quotes before using it. Scans stay outside verified facts and attention counts. Archive availability, regional coverage and OCR quality vary.

The time lens limits **Views by topic**, **Narrative history** and **Co-mentions** to dated reports in that period. Each topic entry links to the report behind a statement about the player. Jev can classify one named statement per report as praise, criticism or a mixed view. **Update profile** and **Refine** can classify previously saved reports in batches. Reports with unclear topics or positions stay in the reading list.

**Career chapters** use transactions, team changes, recorded postseason appearances, MVP seasons, gaps and changes of at least eight minutes per game across two seasons with at least 20 games each. These are comparisons across seasons. The underlying data cannot establish the cause of a change. **Actions & accounts** shows checked passages with their attribution. **Career comparisons** ranks up to five players per view from the saved pool. Update older profiles to include candidates for each view and season records for frequent teammates and opponents. Game history covers the career regardless of the coverage window.

On first open after upgrading, HQ indexes existing profiles and any matching cached articles without changing the saved profiles or contacting providers. Both archive tables travel with the default database export. Restoring an older snapshot preserves research history already on this computer. Keep backups private because they contain source text and research notes.

A checkout alone cannot tell you the latest queue order or how a post performed. Each copy of HQ keeps changing records in its own `data/hq.sqlite`. The dashboard, command line and writer share that database when they use the same folder.

For local scheduling, a post's file says it is queued. SQLite holds the order, pace, next turn and pause setting. With [hosted posting](../README.md#hosted-posting), Cloudflare owns that schedule. SQLite caches the latest confirmed settings and each post file holds its hosted approval ID and state. Restoring files does not change the remote schedule. The file and database need to come from the same point in time when you [restore](backup.md#restore-on-another-mac).

The database also holds media credits and source links, Instagram measurements, comments, editorial decisions, writer settings and requests, daily receipts, feeds and caches. [Check its path and row counts](cli.md#db-status) before troubleshooting a missing record.

<details>
<summary>What happens on first open?</summary>

[The storage layer](../lib/db.mjs) creates the schema and enables write-ahead logging (WAL). Recent writes can still be in `hq.sqlite-wal`. Copying just the open database file can miss them.

On first open, HQ creates a local database and [migrates old files](cli.md#db-migrate) if present. A new checkout contains no historical records.

</details>

## Other local files

[Git ignores](../.gitignore) the entire `data/` directory, including the writer log, file locks, Basketball Reference cache and optional NBA Warehouse DuckDB link. The warehouse is a separate data source.

Git also excludes account settings, private deployments, research, photos, clips, posts and ideas.

## Daily run

The daily job records its start, collects stats and news, and asks the selected writer for drafts. A receipt tells **Today** what finished and what needs attention. The [daily procedure](../AGENTS.md#daily-run) leaves approval and publishing to the owner.

## Reference grading

The [reference archive](../README.md#follow-reference-grading) lets you compare other pages' posts and study formats. Downloading and grading can spend credits. Rebuilding lessons uses saved grades. The archive and its reports stay separate from Studio posts and the database.
