#!/bin/sh
# The `backup` service of docker-compose.yml: every day at 03:00 UTC (or every BACKUP_INTERVAL_HOURS
# hours from then, or at the times of BACKUP_HOURS), a backup of the instance to an S3-compatible bucket, deleting
# backups older than BACKUP_RETENTION_DAYS (14 by default). With BACKUP_MODE=pitr the daily dump goes on as it is and
# the database also ships its WAL to the bucket, for a restore to a moment (deploy/backup/pitr.sh,
# docs/adr/doug-0217-continuous-backup-pitr.md). With BACKUP_AGE_RECIPIENT set, an age public key, every part
# is encrypted to it before it leaves the server, and the bucket alone is not enough to read it. Settings
# and the restore (deploy/backup/restore.sh): https://app.contobot.com.br/docs/install-on-a-server#backups
#   backup.sh             the schedule (what the service runs)
#   backup.sh now         one backup, right away
#   backup.sh list        the backups in the bucket
#   backup.sh fetch NAME  one part of one, to stdout
#
# One backup is the parts of one stamp, each named agentes-<stamp>…: the app's database
# (agentes-<stamp>.dump), the WhatsApp gateway's databases on the same Postgres
# (agentes-<stamp>.evogo_auth.dump, …), the files volume at BACKUP_FILES_DIR (agentes-<stamp>.files.tar.gz)
# and, with BACKUP_SECRET=on and an age key only, the master secret (agentes-<stamp>.secret.age).
set -eu
# The times of day of BACKUP_HOURS, beside this script.
. "$(dirname "$0")/schedule.sh"

if [ -z "${S3_BACKUP_BUCKET:-}" ]; then
  echo "backup: off, S3_BACKUP_BUCKET is not set (https://app.contobot.com.br/docs/install-on-a-server#backups)" >&2
  # The service idles instead of exiting, which restart: unless-stopped would turn into a loop.
  [ "$#" -gt 0 ] || exec sleep infinity
  exit 1
fi

# rclone set up from the environment alone: no config file, and no secret on a command line.
export RCLONE_CONFIG=/dev/null
export RCLONE_S3_PROVIDER="${S3_PROVIDER:-Cloudflare}"
export RCLONE_S3_ENDPOINT="${S3_ENDPOINT:-}"
export RCLONE_S3_REGION="${S3_REGION:-auto}"
export RCLONE_S3_ACCESS_KEY_ID="${S3_ACCESS_KEY_ID:-}"
export RCLONE_S3_SECRET_ACCESS_KEY="${S3_SECRET_ACCESS_KEY:-}"
# A key limited to one bucket can't list or create buckets.
export RCLONE_S3_NO_CHECK_BUCKET=true
bucket=":s3:${S3_BACKUP_BUCKET}"
tmp=${TMPDIR:-/tmp}
mode=${BACKUP_MODE:-dump}
case $mode in
  dump | pitr) ;;
  *)
    echo "backup: BACKUP_MODE=${mode} is neither dump nor pitr, so dumps alone" >&2
    mode=dump
    ;;
esac

# This service's backups only, at the top of the bucket: anything else there is left alone. Every part
# counts, encrypted (.age) or not, so a bucket that switches encryption keeps its retention.
dumps() {
  rclone "$@" --max-depth 1 --include 'agentes-*.dump' --include 'agentes-*.dump.age' \
    --include 'agentes-*.tar.gz' --include 'agentes-*.tar.gz.age' --include 'agentes-*.secret.age' "$bucket"
}

# Another database of the same server: DATABASE_URL with its name changed.
db_url() {
  base=${DATABASE_URL%%\?*}
  query=
  case $DATABASE_URL in *\?*) query="?${DATABASE_URL#*\?}" ;; esac
  printf '%s/%s%s' "${base%/*}" "$1" "$query"
}

# upload FILE NAME: FILE (removed after) as NAME in the bucket, encrypted to BACKUP_AGE_RECIPIENT when set.
upload() {
  file=$1
  name=$2
  if [ -n "${BACKUP_AGE_RECIPIENT:-}" ]; then
    # Only the public key sits on this server: the part is readable where the private key is, not here.
    age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" <"$file" >"${file}.age" || return 1
    rm "$file"
    file="${file}.age"
    name="${name}.age"
  fi
  # rclone fails unless the uploaded object's size and checksum match the file.
  rclone copyto "$file" "${bucket}/${name}" || return 1
  rm "$file"
  echo "backup: ${name} uploaded"
}

# BACKUP_MODE=pitr: the dumps are the same, and the database is also meant to ship its WAL (the compose file of
# deploy/backup/pitr.compose.yml). Says whether it does and when the last segment left, so a dump never reads as a
# restore to a moment that isn't there. Never fails the dump: the dump is still the backup it always was.
pitr_status() {
  [ "$mode" = pitr ] || return 0
  if ! state=$(psql "$DATABASE_URL" -tAqF '|' -c "select current_setting('archive_mode'), current_setting('archive_command'), coalesce(last_archived_time::text, 'never'), coalesce(last_failed_time > coalesce(last_archived_time, '-infinity'), false), failed_count from pg_stat_archiver"); then
    echo "backup: BACKUP_MODE=pitr, but couldn't read whether the database archives its WAL" >&2
    return 0
  fi
  archive_mode=${state%%|*}
  rest=${state#*|}
  archive_command=${rest%%|*}
  rest=${rest#*|}
  last_ok=${rest%%|*}
  rest=${rest#*|}
  failing=${rest%%|*}
  failures=${rest#*|}
  case $archive_mode:$archive_command in
    on:*wal-g*wal-push* | always:*wal-g*wal-push*) ;;
    *)
      echo "backup: BACKUP_MODE=pitr, but the database isn't shipping its WAL (archive_mode=${archive_mode}): add deploy/backup/pitr.compose.yml to COMPOSE_FILE and recreate postgres (SELF_HOSTING.md, Backups and restore)" >&2
      return 0
      ;;
  esac
  echo "backup: WAL archiving is on, last segment shipped at ${last_ok}"
  if [ "$failing" = t ]; then
    echo "backup: the last WAL segment failed to ship, ${failures} failures so far: see docker compose logs postgres" >&2
  fi
}

case "${1:-}" in
  now)
    stamp=$(date -u +%Y%m%d-%H%M%S)
    failed=0
    echo "backup: dumping the database to agentes-${stamp}.dump"
    (umask 077 && pg_dump --format=custom --file="$tmp/agentes.dump" "$DATABASE_URL")
    upload "$tmp/agentes.dump" "agentes-${stamp}.dump"

    # The WhatsApp gateway's databases (evogo_auth, evogo_users), which hold its numbers' sessions.
    if ! others=$(psql "$DATABASE_URL" -tAqc "select datname from pg_database where datname like 'evogo\_%' order by 1"); then
      echo "backup: couldn't list the WhatsApp gateway's databases" >&2
      failed=$((failed + 1))
      others=
    fi
    for db in $others; do
      if (umask 077 && pg_dump --format=custom --file="$tmp/agentes.$db.dump" "$(db_url "$db")") &&
        upload "$tmp/agentes.$db.dump" "agentes-${stamp}.$db.dump"; then :; else
        rm -f "$tmp/agentes.$db.dump" "$tmp/agentes.$db.dump.age"
        echo "backup: couldn't back up the database $db" >&2
        failed=$((failed + 1))
      fi
    done

    # The files volume (uploaded files, with the app's FILES_DIR), when it is mounted and holds any. One this
    # service can't read fails aloud, never as an empty volume. Without .tmp, the app's uploads under way
    # (apps/server/src/temp-dir.ts): gigabytes that mean nothing to another server.
    files=${BACKUP_FILES_DIR:-/data/files}
    if [ "${BACKUP_FILES:-on}" != off ] && [ -d "$files" ] && { [ ! -r "$files" ] || [ ! -x "$files" ] || [ -n "$(ls -A "$files")" ]; }; then
      if [ -r "$files" ] && [ -x "$files" ] && (umask 077 && tar -czf "$tmp/agentes.files.tar.gz" --exclude=./.tmp -C "$files" .) &&
        upload "$tmp/agentes.files.tar.gz" "agentes-${stamp}.files.tar.gz"; then :; else
        rm -f "$tmp/agentes.files.tar.gz" "$tmp/agentes.files.tar.gz.age"
        echo "backup: couldn't back up the files in $files (readable by this service's user? the compose file runs it as the app's)" >&2
        failed=$((failed + 1))
      fi
    fi

    # The master secret, which every key stored in the database needs: only encrypted, never in clear.
    if [ "${BACKUP_SECRET:-off}" = on ]; then
      secret=${DOUGBOT_SECRET:-${AGENTES_SECRET:-}}
      if [ -z "${BACKUP_AGE_RECIPIENT:-}" ]; then
        echo "backup: BACKUP_SECRET=on needs BACKUP_AGE_RECIPIENT: the secret never leaves in clear, so it is not backed up" >&2
      elif [ -z "$secret" ]; then
        echo "backup: BACKUP_SECRET=on, but this service has no DOUGBOT_SECRET: the secret is not backed up" >&2
      elif (umask 077 && printf '%s\n' "$secret" | age --encrypt --recipient "$BACKUP_AGE_RECIPIENT" >"$tmp/agentes.secret.age") &&
        rclone copyto "$tmp/agentes.secret.age" "${bucket}/agentes-${stamp}.secret.age"; then
        rm -f "$tmp/agentes.secret.age"
        echo "backup: agentes-${stamp}.secret.age uploaded"
      else
        rm -f "$tmp/agentes.secret.age"
        echo "backup: couldn't back up the secret" >&2
        failed=$((failed + 1))
      fi
    fi

    dumps delete --min-age "${BACKUP_RETENTION_DAYS:-14}d"
    pitr_status
    if [ "$failed" -gt 0 ]; then
      echo "backup: agentes-${stamp} is missing $failed part(s), see above" >&2
      exit 1
    fi
    echo "backup: agentes-${stamp} complete"
    ;;
  list)
    dumps lsl
    ;;
  fetch)
    exec rclone cat "${bucket}/${2:?usage: backup.sh fetch NAME}"
    ;;
  "")
    if [ -n "${BACKUP_HOURS:-}" ] && slots=$(slots_of "$BACKUP_HOURS"); then
      # The times of BACKUP_HOURS, each day. A dump at start unless the last one is younger than the widest wait
      # between two of them plus 2 hours, for the same reason as below.
      if [ -n "${BACKUP_INTERVAL_HOURS:-}" ]; then
        echo "backup: BACKUP_HOURS and BACKUP_INTERVAL_HOURS are both set: the times of BACKUP_HOURS win" >&2
      fi
      hours=$(widest_gap_hours "$slots")
      period=
    else
      if [ -n "${BACKUP_HOURS:-}" ]; then
        echo "backup: BACKUP_HOURS=${BACKUP_HOURS} is not a list of times, so the schedule of BACKUP_INTERVAL_HOURS (a dump a day at 03:00 UTC by default)" >&2
      fi
      slots=
      hours=${BACKUP_INTERVAL_HOURS:-24}
      case $hours in
        *[!0-9]* | 0*)
          echo "backup: BACKUP_INTERVAL_HOURS=${hours} is not a whole number of hours, so one dump a day" >&2
          hours=24
          ;;
      esac
      period=$((hours * 3600))
    fi
    # A dump at start, unless the last one is younger than the interval plus 2 hours: each restart or
    # upgrade would take another, and a migration waits for a dump to finish. A listing that fails
    # counts as none.
    if [ -z "$(dumps lsf --files-only --max-age "$((hours + 2))h" || true)" ]; then
      "$0" now || echo "backup: failed, next try at the next scheduled dump" >&2
    fi
    while :; do
      now=$(date -u +%s)
      if [ -n "$slots" ]; then
        wait_for=$(seconds_until "$now" "$slots")
      else
        # At 03:00 UTC and every period from then.
        wait_for=$((period - (now - 10800) % period))
      fi
      # In the background, so a stop signal ends the wait at once instead of after the sleep.
      sleep "$wait_for" &
      wait $!
      "$0" now || echo "backup: failed, next try at the next scheduled dump" >&2
    done
    ;;
  *)
    echo "usage: backup.sh [now | list | fetch NAME]" >&2
    exit 2
    ;;
esac
