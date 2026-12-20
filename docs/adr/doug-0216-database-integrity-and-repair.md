# doug-0216 — The database is checked at every start and before every update, and "Reparar banco" rebuilds it from a backup file

Accepted 2026-12-20. Extends [doug-0063](doug-0063-update-from-the-app.md), [doug-0077](doug-0077-self-host-updates.md) and
[doug-0174](doug-0174-contbot-daily-update.md). Leaves the migration guard (`packages/db/src/migration-guard.ts`) as it is.

Until now nothing read the database before an update or a start: a broken one was found by the first query that failed, and the
migration guard only refused a database another build had migrated. The updater's backup and its 180-second rollback already keep
"nothing is deleted" and stay as they are.

## What is checked

The database is PostgreSQL (a server, Docker) or PGlite (the built-in one), so there is no `PRAGMA integrity_check`. The check is
one `DO` block (`INTEGRITY_SQL`, `packages/db/src/integrity.ts`) that reads, one row at most each, the migration history and the
critical tables of migration 0000 (`users`, `organizations`, `agents`, `channels`, `messages`, `outbox`), named column by column.

It **detects**: a database that doesn't answer, a missing or renamed critical table or column, an empty migration history, and a
table whose pages can't be read (the query errors). It does **not** detect: damage in rows the one-row read doesn't touch, a corrupt
index, missing rows, or a partly migrated schema in a table outside the list. It is a smoke test of "this database can be read and
is the one this app expects", not `amcheck`. A false pass is possible and the PR says so.

Where it runs:

- every start, before the migrations (`prepareDatabase` in `apps/server/src/start.ts`; a first start with no tables at all is the
  only database allowed to be empty, and is checked again after it migrated). Result logged as `database integrity check`.
  The built-in server exits 7 (`EXIT.integrity`) and `db check` runs it too.
- before every update, in the updater (`integrity_sql` in `deploy/update/doug-update.sh`, which a test holds equal to
  `INTEGRITY_SQL`), before anything is built. A failing database **holds** the update (`status.state: "held"`, `reason: "database"`).

## What a repair is

"Reparar banco" rebuilds every table, index and catalog from the rows that can still be read. It can't bring back rows the damage
took, so a copy that still fails the check never replaces the original. Both paths do the same four steps:

1. a backup **file** of the database (`repair-<stamp>.dump`, read back with `pg_restore --list`; on the built-in database a copy of
   its folder and `backup.sql`, in `backups/repair-*`), never one of the rotating backups;
2. the app stopped and the backup restored into a **new** database;
3. the copy checked like any start (and its migration history compared with this build's);
4. only then the names swap. The old database stays beside the new one, renamed (`<db>_before_repair_<stamp>`, or
   `backups/repair-*/original`), and the swap is committed by the first successful start. If the app doesn't come up healthy on the
   rebuilt database, the names swap back. A process killed between steps is rolled back by the next start under the folder's lock.

Nothing is dropped or deleted on any path. Disk: a repair needs room for the folder (or dump), the backup and the copy.

## Where it is offered

- Docker/updater: `sudo sh deploy/update/doug-update.sh repair`, or the owner's button (`POST /api/app/server-update/repair`, only
  while the updater holds an update for the database or a repair failed; web `ServerUpdateDialog`). Phone apps show the hold as
  "idle" and have no button yet.
- Desktop app: a start that exits 7 or 8 stops at once (no three tries, no going back to a previous copy) and the cover says why
  once (a word from a fixed list, never the server's text), where the logs are, and offers Reparar banco, Try again and Copy
  details. `agentes-server db repair` is the same repair for the terminal.
