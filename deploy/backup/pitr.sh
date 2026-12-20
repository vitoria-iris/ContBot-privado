#!/bin/sh
# The `backup-pitr` service of deploy/backup/pitr.compose.yml (BACKUP_MODE=pitr): continuous backup of the database
# with WAL-G and a restore to any moment (docs/adr/doug-0217-continuous-backup-pitr.md). The database ships each WAL
# segment to the bucket by itself (its archive_command); this service takes the base backups the segments are replayed
# on, keeps as many as BACKUP_RETENTION_DAYS asks for, and restores. The daily dump of backup.sh goes on beside it.
#   pitr.sh                  the schedule (what the service runs): a base backup at the times of BACKUP_HOURS
#   pitr.sh base             one base backup, right away; says so and leaves it alone if another one is running
#   pitr.sh list             the base backups and the WAL segments in the bucket
#   pitr.sh status           what runs now, the span of moments a restore can reach, and the last segment shipped
#   pitr.sh restore --to 'YYYY-MM-DD HH:MM:SS' | --latest [--base NAME] [--dir DIR]
#                            a base backup and the WAL up to that moment (UTC unless the time says a zone) into a
#                            new, empty folder: nothing that exists is deleted or changed, the live database least
#                            of all
#
# Where the bucket is and how to reach the database come from the environment the compose file gives it: WALG_S3_PREFIX
# (or WALG_FILE_PREFIX, a folder), AWS_*, and PGHOST, PGUSER, PGPASSWORD, PGDATABASE, PGDATA.
set -eu
. "$(dirname "$0")/schedule.sh"

say() { echo "pitr: $*"; }
warn() { echo "pitr: $*" >&2; }
fail() {
  warn "$*"
  exit 1
}
usage() {
  echo "usage: pitr.sh [base | list | status | restore (--to 'YYYY-MM-DD HH:MM:SS' | --latest) [--base NAME] [--dir DIR]]" >&2
  exit 2
}

if [ "${BACKUP_MODE:-dump}" != pitr ]; then
  warn "off, BACKUP_MODE is not pitr (SELF_HOSTING.md, Backups and restore)"
  # The service idles instead of exiting, which restart: unless-stopped would turn into a loop.
  [ "$#" -gt 0 ] || exec sleep infinity
  exit 1
fi
if [ -z "${WALG_S3_PREFIX:-}${WALG_FILE_PREFIX:-}" ]; then
  fail "no storage: set S3_BACKUP_BUCKET and its S3_* credentials in .env"
fi
pgdata=${PGDATA:-/var/lib/postgresql/18/docker}
lock_dir=${BACKUP_LOCK_DIR:-/var/lib/backup-state}
lock_file=$lock_dir/base.lock

# What a base backup may do only when its WAL is as private as its dump: with an age key set, the dumps leave the server
# encrypted, so a bucket that holds readable WAL beside them would make the key worth nothing.
refuse_in_clear() {
  if [ -n "${BACKUP_AGE_RECIPIENT:-}" ] && [ -z "${WALG_LIBSODIUM_KEY:-}" ]; then
    fail "BACKUP_AGE_RECIPIENT is set, so nothing may leave readable: set BACKUP_PITR_KEY to a key of 32 bytes in hex (openssl rand -hex 32), kept apart from the server like the age private key"
  fi
}

# The times of the base backups: BACKUP_BASE_HOURS, else BACKUP_HOURS, else 03:00 UTC.
slots() {
  hours=${BACKUP_BASE_HOURS:-${BACKUP_HOURS:-}}
  if [ -n "$hours" ]; then
    if slots_of "$hours"; then return 0; fi
    warn "\"$hours\" is not a list of times, so one base backup a day at 03:00 UTC"
  fi
  slots_of 3
}

# The base backups in the bucket, as JSON, oldest first. Empty when there are none or the bucket can't be read.
backups_json() {
  wal-g backup-list --detail --json 2>/dev/null | jq -c 'sort_by(.finish_time)' 2>/dev/null || true
}

# fresh_base HOURS: whether the newest base backup finished less than HOURS ago.
fresh_base() {
  latest=$(backups_json | jq -r 'map(.finish_time) | max // empty' 2>/dev/null) || latest=
  [ -n "$latest" ] || return 1
  at=$(date -u -d "$latest" +%s 2>/dev/null) || return 1
  [ $(($(date -u +%s) - at)) -lt $(($1 * 3600)) ]
}

# The lock of the base backup, on a volume the service and every one-off run of it share, so two never run at once:
# a scheduled one and a `docker compose run backup-pitr base` included. The kernel drops it when the process ends,
# whatever ended it, so none is ever left behind; the file says who holds it.
take_lock() {
  mkdir -p "$lock_dir"
  exec 9>>"$lock_file"
  if ! flock -n 9; then
    holder=$(tr '\n' ' ' <"$lock_file" 2>/dev/null || true)
    warn "another base backup is running (${holder:-no details}): this one doesn't start"
    return 1
  fi
  printf 'pid=%s host=%s since=%s\n' "$$" "$(hostname)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >"$lock_file"
}

# As many base backups as BACKUP_RETENTION_DAYS of them at the schedule's pace, plus the one before the window that
# a restore to its first moment starts from; WAL-G drops the segments before the oldest it keeps. Never fewer than
# two, so a retention can't take the only backup a restore has.
retention() {
  days=${BACKUP_RETENTION_DAYS:-14}
  case $days in
    '' | *[!0-9]*) days=14 ;;
  esac
  per_day=$(slots | wc -l)
  keep=$((days * per_day + 1))
  [ "$keep" -ge 2 ] || keep=2
  wal-g delete retain FULL "$keep" --confirm || warn "couldn't delete the base backups past the retention (the newest $keep stay)"
}

base() {
  refuse_in_clear
  [ -f "$pgdata/PG_VERSION" ] || fail "$pgdata isn't a Postgres data directory: is the database's volume mounted here?"
  take_lock || return 75
  say "base backup of $pgdata starting"
  if ! wal-g backup-push "$pgdata"; then
    warn "the base backup failed"
    return 1
  fi
  say "base backup done"
  retention
}

run() {
  refuse_in_clear
  all=$(slots)
  # A base backup at start, unless the last one is younger than the widest wait between two of them plus 2 hours: a
  # restart would otherwise take another, and the restore to a moment starts from one.
  if ! fresh_base "$(($(widest_gap_hours "$all") + 2))"; then
    "$0" base || warn "no base backup now, next try at the next scheduled time"
  fi
  while :; do
    now=$(date -u +%s)
    # In the background, so a stop signal ends the wait at once instead of after the sleep.
    sleep "$(seconds_until "$now" "$all")" &
    wait $!
    "$0" base || warn "no base backup this time, next try at the next scheduled time"
  done
}

list() {
  wal-g backup-list --detail
  wal-g wal-show
}

status() {
  say "mode pitr, base backups at: $(slots | while read -r s; do printf '%02d:%02d ' $((s / 3600)) $((s % 3600 / 60)); done)UTC"
  mkdir -p "$lock_dir"
  exec 9>>"$lock_file"
  if flock -n 9; then
    say "no base backup is running"
  else
    say "a base backup is running: $(tr '\n' ' ' <"$lock_file")"
  fi
  json=$(backups_json)
  count=$(printf '%s' "${json:-[]}" | jq 'length' 2>/dev/null || echo 0)
  say "base backups in the bucket: $count"
  if [ "$count" -gt 0 ]; then
    printf '%s' "$json" | jq -r '.[] | "  \(.backup_name)  finished \(.finish_time)  \((.compressed_size / 1048576 | floor)) MB"'
    first=$(printf '%s' "$json" | jq -r 'first | .finish_time')
  fi
  if shipped=$(psql -tAF '|' -c "select coalesce(last_archived_time::text, 'never'), failed_count, coalesce(last_failed_time > coalesce(last_archived_time, '-infinity'), false) from pg_stat_archiver" 2>/dev/null); then
    last=${shipped%%|*}
    say "last WAL segment shipped: $last"
    if [ "${shipped##*|}" = t ]; then warn "the last segment failed to ship: see docker compose logs postgres"; fi
    if [ "$count" -gt 0 ] && [ "$last" != never ]; then
      say "a restore can reach any moment from $first to $last (what the database wrote after the last segment shipped isn't in the bucket yet)"
    fi
  else
    warn "couldn't ask the database when its last WAL segment shipped"
  fi
}

restore() {
  to= base= latest=no
  dir=${RESTORE_PGDATA:-/restore/data}
  while [ "$#" -gt 0 ]; do
    case $1 in
      --to) to=${2:-} && shift 2 || usage ;;
      --latest) latest=yes && shift ;;
      --base) base=${2:-} && shift 2 || usage ;;
      --dir) dir=${2:-} && shift 2 || usage ;;
      *) usage ;;
    esac
  done
  if [ -z "$to" ] && [ "$latest" != yes ]; then fail "say which moment: restore --to 'YYYY-MM-DD HH:MM:SS' (UTC), or --latest for everything the bucket has"; fi
  if [ -n "$to" ] && [ "$latest" = yes ]; then fail "--to and --latest are two answers to the same question"; fi
  [ -n "$dir" ] || usage

  # Nothing that exists is deleted, overwritten or moved: the target is a folder that is empty or isn't there yet, and
  # never the live data directory.
  case $dir in
    "$pgdata" | "$pgdata"/*) fail "$dir is the live data directory: restore into a new folder (a new volume)" ;;
  esac
  if [ -e "$dir" ] && [ -n "$(ls -A "$dir" 2>/dev/null)" ]; then
    fail "$dir isn't empty: nothing is deleted or overwritten, restore into an empty folder (a new volume)"
  fi

  json=$(backups_json)
  [ "$(printf '%s' "${json:-[]}" | jq 'length' 2>/dev/null || echo 0)" -gt 0 ] || fail "no base backup in the bucket"
  target=
  if [ -n "$to" ]; then
    at=$(date -u -d "$to" +%s 2>/dev/null) || fail "\"$to\" isn't a time (use 'YYYY-MM-DD HH:MM:SS', in UTC unless it says a zone, like 2026-12-20 14:30:00-03)"
    target=$(date -u -d "@$at" '+%Y-%m-%d %H:%M:%S+00')
    if [ -z "$base" ]; then
      # A base backup counts as finished at the next whole second, so one that ended a fraction after the moment is never
      # chosen for it: the database refuses a target that is before the end of its base backup.
      base=$(printf '%s' "$json" | jq -r --argjson t "$at" '[.[] | select(((.finish_time | sub("\\.[0-9]+"; "") | fromdateiso8601) + (if (.finish_time | test("\\.[0-9]*[1-9]")) then 1 else 0 end)) <= $t)] | last | .backup_name // empty')
      if [ -z "$base" ]; then
        first=$(printf '%s' "$json" | jq -r 'first | .finish_time')
        fail "no base backup had finished by $target: the earliest moment a restore can reach is $first"
      fi
    fi
  elif [ -z "$base" ]; then
    base=$(printf '%s' "$json" | jq -r 'last | .backup_name')
  fi

  say "bringing $base down into $dir"
  mkdir -p "$dir"
  chmod 700 "$dir"
  wal-g backup-fetch "$dir" "$base" || fail "couldn't bring $base down; $dir may hold part of it, which is safe to delete: nothing else was touched"
  # The recovery's settings, in a marked block of the restored server's own file: how to ask the bucket for WAL, where
  # to stop, and to open for use there. The restored server doesn't archive; the compose file starts it that way.
  {
    echo "# Restore to a moment, by deploy/backup/pitr.sh ($(date -u +%Y-%m-%dT%H:%M:%SZ))"
    echo "restore_command = 'wal-g wal-fetch \"%f\" \"%p\"'"
    if [ -n "$target" ]; then
      echo "recovery_target_time = '$target'"
      echo "recovery_target_action = 'promote'"
    fi
  } >>"$dir/postgresql.auto.conf"
  touch "$dir/recovery.signal"
  if [ -n "$target" ]; then
    say "restored: $base, and the WAL up to $target once the server starts on $dir"
  else
    say "restored: $base, and all the WAL in the bucket once the server starts on $dir"
  fi
  say "the live database wasn't touched. Next: docker compose --profile restore up -d postgres-restored (SELF_HOSTING.md, Backups and restore)"
}

case "${1:-}" in
  "") run ;;
  base) base ;;
  list) list ;;
  status) status ;;
  restore)
    shift
    restore "$@"
    ;;
  *) usage ;;
esac
