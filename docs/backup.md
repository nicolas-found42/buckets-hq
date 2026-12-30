# Back up and restore Buckets HQ

## Back up the database

Keep a dated JSON export and a separate copy of your [project files](README.md#project-files) outside the repository. A fresh checkout contains neither.

1. Pick a quiet time between posts, writer jobs and syncs. For a consistent move, have the owner quit HQ after active work finishes. Quitting stops scheduled sends. Closing the window leaves them running.
2. From the repository root, check the [database path and counts](cli.md#db-status).

```sh
node hq.mjs db status
```

3. Make a [default export](cli.md#db-export) in your home directory.

```sh
backup="$HOME/Buckets-HQ-$(date +%Y%m%d-%H%M%S).json"
(umask 077 && node hq.mjs db export "$backup")
```

4. Check the printed path. For a full export, add `--all` to the export command and use a new filename. Full exports can contain private comments and pending writer work. Keep either kind private and copy it to secure storage off this Mac. Never put exports in the repository, where a daily save could commit them.
5. Keep the matching [project files](README.md#project-files) and any [local media](README.md#other-local-files) you need. Neither export includes those files.

## Test a backup

Check the [export](cli.md#db-export) without changing your working database. In the same shell, run the following with `backup` set to the file you saved.

```sh
scratch="$(mktemp -d "${TMPDIR:-/tmp}/hq-restore.XXXXXXXX")" &&
  HQ_ROOT="$scratch" node hq.mjs db import "$backup" &&
  HQ_ROOT="$scratch" node hq.mjs db status
```

Look for `"ok": true` in the [import result](cli.md#db-import). Confirm that `file` is under the temporary directory. Compare the included table counts and keys with the source. A default export omits some records by design. Remove the temporary database after checking it.

## Restore on another Mac

Restore a matching set of [project files](README.md#project-files) and [database records](README.md#local-database) before starting the app.

1. Keep the old installation intact. On the destination, install Node.js 24, get the matching checkout and restore your configuration, ideas, posts and [local media](README.md#other-local-files) into the same relative paths. Keep HQ closed there.
2. Transfer the JSON export privately. Set `backup` to its absolute path and [test it](#test-a-backup). If the destination already has data you need, [back it up](#back-up-the-database) under another name before continuing.
3. From the destination checkout, verify the [target path](cli.md#db-status). If you backed up the destination in the same shell, set `backup` back to the transferred file. Check for existing records before restoring.

```sh
node hq.mjs db status
```

4. Only when the export should supersede the destination, use [replacement import](cli.md#db-import). This clears the included data before loading it. An ordinary import can duplicate history.

```sh
node hq.mjs db import "${backup:?Set backup first}" --replace &&
  node hq.mjs db status
```

5. Compare counts as in the test. Before reconnecting, have the owner check queued and scheduled posts against Instagram. A stale checkout can still contain approvals. A full restore can also resume pending generation. Keep the old app off when starting the new one.
6. Restore [Instagram access](../README.md#connect-instagram) and the [slide upload key](../README.md#sending-slides) privately. Open the destination app and check **Today**, **Queue**, **Generation** and **Analytics**.

## Upgrade from JSON files

Keep the newest local records when upgrading an older checkout to the [local database](README.md#local-database).

1. Before updating, preserve a private copy of the old `data/` directory outside the repository, including ignored files. Keep its directory structure. If local edits block the update, keep that checkout intact. Use a separate updated checkout and rehearse the import from your copy. Do not commit private files or discard changes to unblock a pull.
2. After updating, run [status](cli.md#db-status) to trigger the first open. Check the counts against your copy. A shallow clone may lack the old Git history.
3. If records are missing, rehearse [migration](cli.md#db-migrate) in a fresh directory. Set `legacy` to the absolute path of the copied `data/` directory. It should contain files such as `queue.json` directly.

```sh
scratch="$(mktemp -d "${TMPDIR:-/tmp}/hq-restore.XXXXXXXX")" &&
  HQ_ROOT="$scratch" node hq.mjs db migrate --from="${legacy:?Set legacy first}" &&
  HQ_ROOT="$scratch" node hq.mjs db status
```

4. Check `errors` even if the command succeeded. Compare counts with the source, including analytics and decisions. Preserve the original if lines were skipped. Remove the temporary database after checking it.
5. [Back up the destination](#back-up-the-database) before importing missing data. With the owner's approval, repeat the [migration](cli.md#db-migrate) against the intended checkout without the temporary `HQ_ROOT`. Existing history tables can block newer rows from the copy. Review conflicts before considering `--force`. Keep cleanup separate from recovery.
