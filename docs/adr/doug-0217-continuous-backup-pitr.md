# doug-0217: Continuous backup with WAL-G, restore to a moment, and the times of the dumps

Status: accepted, 20 December 2026. This instance's own. Extends the `backup` service of `deploy/backup/` (documented in
`SELF_HOSTING.md`, Backups and restore) and leaves its default behavior as it was.

## Context

The `backup` service takes one `pg_dump` a day at 03:00 UTC (or every `BACKUP_INTERVAL_HOURS` from then), with
retention, and a restore brings the database back as it was at one of those dumps. Up to a day of writes is lost if
the server is lost, and a mistake noticed at noon (a dropped table, a bad bulk change) can only be undone to the
night's dump. The only way to dump more often is every N hours from 03:00, not at times the owner chooses, and a dump is
the whole database each time.

The owner wants three things: a continuous backup that restores to any moment (point-in-time recovery), the dump's times
configurable, and nothing changed for an installation that sets none of it.

## Decision

1. **BACKUP_HOURS.** A list of UTC times of day, `3,15` or `02:30 14:30`, read by `deploy/backup/schedule.sh` (sourced
   by `backup.sh` and `pitr.sh`, plain POSIX sh: the `backup` image is Alpine). It wins over `BACKUP_INTERVAL_HOURS`
   when both are set, and says so. One item that isn't a time makes the whole list invalid: the log says which and the
   schedule is the one `BACKUP_INTERVAL_HOURS` and its default (a dump a day at 03:00 UTC) already gave. The dump at
   start is skipped when the last one is younger than the widest wait between two times plus 2 hours, the rule the
   interval already had. Without `BACKUP_HOURS` the code path of `backup.sh` is the one it was.
2. **BACKUP_MODE=pitr.** `dump` (the default, and any other value) is today's behavior. `pitr` adds, beside the dumps:
   - the database ships each WAL segment to the bucket with WAL-G's `archive_command` (`archive_timeout` 300 s by
     default, `BACKUP_PITR_ARCHIVE_TIMEOUT`), under the bucket's `wal-g/` folder (`BACKUP_PITR_PREFIX`). The dumps'
     retention lists the bucket's top level only (`--max-depth 1`), so it never touches that folder;
   - `deploy/backup/pitr.sh`, run by a `backup-pitr` service, takes a base backup (`wal-g backup-push`) at the times of
     `BACKUP_BASE_HOURS` or else `BACKUP_HOURS` (03:00 UTC by default), and keeps `BACKUP_RETENTION_DAYS` of them at
     the schedule's pace plus one (`wal-g delete retain FULL N`, never fewer than two, so a retention can't leave a
     restore without a base);
   - `backup.sh` says, after each dump, whether the database is shipping its WAL, when the last segment left and
     whether the last one failed, and says how to turn it on when it isn't. It never fails the dump for it.
3. **How it is switched on.** WAL-G has no Alpine build and needs the data directory, so it lives in its own image,
   `deploy/backup/Dockerfile.pitr`: the compose file's Postgres (the same pinned digest, held equal by a test, so the
   data directory is the same one) with a pinned, checksummed WAL-G. The services are in the optional compose file
   `deploy/backup/pitr.compose.yml`, named in `COMPOSE_FILE` in `.env` beside `BACKUP_MODE=pitr`. It changes
   `postgres` (image and the Postgres flags, which it repeats because an override replaces `command`), and adds
   `backup-pitr` (the database's user, the data directory read only) and `postgres-restored` (profile `restore`).
   `docker-compose.yml` itself only passes two more values to the `backup` service, empty or `dump` unless set: an
   installation that sets neither gets the containers, images and flags it had.
4. **The lock.** Two base backups never run at once: `pitr.sh base` takes `flock` on a file of a volume that the service
   and every one-off `docker compose run` of it share, writes who holds it into the file, and a second one that finds
   it held says so, runs nothing and exits 75. The kernel drops the lock with the process, so none is ever left behind.
   `pitr.sh status` shows the holder.
5. **The restore never replaces anything.** `pitr.sh restore --to '<time>' | --latest` picks the newest base backup
   that had finished by the time (a fraction of a second counts as the next second, since the database refuses a
   target before the end of its base), fetches it and writes the recovery settings into a **new, empty** folder
   (a new volume) and refuses a folder that has files or is the live data directory. A server that doesn't archive
   (`postgres-restored`) is opened on it to look; replacing the live database is a documented, separate step that
   moves the old data directory aside instead of deleting it.
6. **Encryption.** With `BACKUP_AGE_RECIPIENT` set the dumps leave encrypted, so a bucket with the WAL in clear beside
   them would make the key worth nothing. The WAL and the base backups are encrypted with WAL-G's libsodium, with
   `BACKUP_PITR_KEY` (32 bytes in hex); compose refuses to start without it when `BACKUP_AGE_RECIPIENT` is set, and
   `pitr.sh` refuses a base backup. Without an age key they are compressed, not encrypted, and the bucket is private.

## Consequences

- Turning it on restarts Postgres once (archiving needs it), builds one image from the checkout, and adds the WAL and
  base backups to the bucket's size. The image is not rebuilt by a `git pull`; the documentation says when to rebuild it.
- The base backup reads the data directory through a volume, so `backup-pitr` and Postgres run on one machine. A
  Postgres outside the compose file isn't covered, as it wasn't by the dumps' volume.
- A restore to a moment covers the whole Postgres of the compose file (the WhatsApp gateway's databases too), not the
  files volume or `DOUGBOT_SECRET`, which stay with the dumps' backup.
- The restore's first start prints `Archive '….history' does not exist` lines, WAL-G's normal probe.
- `deploy/backup/pitr.test.ts` holds the schedule, the lock, the mode, the retention and the restore's choices and
  refusals with stand-ins, the compose files and the image's pin; with `BACKUP_PITR_E2E=1` it also runs the whole
  path on a real Postgres, WAL-G and an S3-compatible store (WAL shipped, base backup, a dropped table, restore to the
  moment before, replacing the live database).
