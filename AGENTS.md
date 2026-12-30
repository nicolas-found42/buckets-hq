# Buckets HQ

Run commands from the repository root. Read the [playbook](PLAYBOOK.md) before writing a post. Use the [storage map](docs/README.md) and [command reference](docs/cli.md) when working on the app.

## Never

- Only the owner may approve, schedule, enqueue, pause, resume or publish posts. Leave drafts for review. Never comment or message on the owner's behalf.
- Do not invoke `lib/publish.mjs`, `lib/schedule.mjs`, `lib/queue.mjs`, `/api/approve`, `/api/publish` or `/api/queue/*` against real data. Never write the SQLite `queue` record or a post's `status`, `approved` or `publishAt` by hand. Leave approved, queued, in-flight and posted work alone. Instagram sync recognizes published posts.
- Never delete ideas, posts or data files. Shelve or skip instead. Do not use material from `research/meme-pages/` in a post.
- Never print or commit `.env`, tokens, database files or database exports. Keep private backups outside the repository.
- Never edit live tables by hand. Use the dashboard or CLI. Imports and forced migrations can overwrite the posting queue. Do not run recovery or cleanup on live data as a test.

## Daily run

Follow this procedure only for an assigned daily run. The [posting queue and Generation](docs/README.md#ideas-and-posts) have separate controls.

1. Confirm that the owner has a private backup. Run [`node hq.mjs daily start`](docs/cli.md#daily).
2. Run [`node hq.mjs sync`](docs/cli.md#sync), [`node hq.mjs ingest`](docs/cli.md#ingest) and [`node hq.mjs brief`](docs/cli.md#brief) in order. Report a failed sync and continue.
3. Count `todaysPosts` toward the four daily drafts. Leave existing posts alone. Start with starred open ideas, then fill gaps in `dailyMix`. Favor rested series when they fit. Check `onThisDay` facts for White Pages. Use [the retired-player draw](docs/cli.md#draw) when appropriate. [Save unused ideas](docs/cli.md#idea).
4. Save each new idea before requesting its draft. Use only [`node hq.mjs generate <idea-id> [writer]`](docs/cli.md#generate) with the running dashboard. Use the owner's explicit choice or the brief's `dailyWriter`. If neither is set, keep the ideas and report it. Respect pauses and provider limits. Never switch writers on retry or substitute a hand-built post.
5. Match the returned job keys in **Generation**. Wait for completion. If blocked or paused, report pending jobs. Leave scoring out of the daily run. Only start [reference grading](README.md#follow-reference-grading) on request and never start a second worker.
6. [Log the choices](docs/cli.md#decide). Even after failures, finish with [`node hq.mjs daily done -`](docs/cli.md#daily). Send JSON on stdin with `missing` and `problems` arrays of short sentences for **Today**. Use empty arrays when there is nothing to report.
7. Leave work local. Never push editorial data to GitHub.

## Saving

For development, use a short descriptive branch without the `codex/` prefix. Verify the changes, commit only task files and push. Use the `pr` skill before creating or updating a pull request, inspect the saved PR and report its URL. Merge only on explicit request.

After GitHub confirms a merge into `main`, sync the clean primary checkout with `git pull --ff-only` on `main`. Switch from the task branch if needed. Leave unrelated branches and dirty checkouts alone. Delete the local task branch only when its tip matches the verified final PR head and no worktree has it checked out. Report any pending sync or cleanup.

Keep all editorial work and credentials local. Never force-add ignored files. Git saves do not [back up SQLite](docs/backup.md).

## Post file

Give each still slide a distinct, relevant photo, including the cover and ending. Verify the date and opponents for game photos. If no game photo exists, look for the player and label archive photos clearly. Show the actual subject of a joke. Document any exception after checking multiple sources. A clip can stand on its own. Inspect every export for visible media, crop and credit.

A post ID is `<date>_<slug>`. See [project files](docs/README.md#project-files) for the layout. Use an existing draft as a schema example. `look` and `ink` name a design in [studio/looks.mjs](studio/looks.mjs). Posts without `look` keep their original design, so never add one to an approved, queued or posted post. Match `pillar` and `format` to `PILLARS`, and slide fields to `TEMPLATES` in [studio/templates.mjs](studio/templates.mjs). The `no` field is the series number. Sources have `label` and `url`. Hashtags omit `#`. A clip slide without `file` stays out of exports. Put the description in `wanted` and search terms in `find`.

## Code

- Use [lib/db.mjs](lib/db.mjs) for runtime records. Keep transactions synchronous. Use [lib/store.mjs](lib/store.mjs) for project paths, locked edits and atomic file writes. Avoid reintroducing JSON stores under `data/`.
- Run `npm test` after changes to the server, CLI, library or Studio. For storage work, start with `node --test test/db.test.mjs`. Run `node server.mjs --check` to check startup without listening or starting the scheduler.
- Use [test/helper.mjs](test/helper.mjs) for a temporary `HQ_ROOT`, fake Instagram and local upload endpoint. Set the root before importing storage modules. For a separate dashboard use an isolated copy, fake credentials, a local `IG_API_BASE` and a distinct `PORT`. A second port alone still allows real sends.
- Never stop or restart the owner's dashboard. The [Mac app](app/HQ.swift) checks changes when opened or clicked. To test a build, run `app/build.sh <temporary-directory>/Test.app` from an isolated copy. Omitting the destination replaces the installed app.
- Keep the [CLI reference](docs/cli.md) in sync with [hq.mjs](hq.mjs). List new pages and headings in [docs/urls.txt](docs/urls.txt). Preserve old anchors with aliases. Run `node --test test/docs.test.mjs` after documentation changes.
