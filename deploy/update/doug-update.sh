#!/bin/sh
# ContoBot's updater for a docker-compose install
# (docs/adr/doug-0063-update-from-the-app.md, and docs/adr/doug-0174-contobot-daily-update.md for this fork).
#
# The server runs the published image (`ghcr.io/vitoria-iris/contobot:latest`, built once a day on GitHub). It can't
# replace its own container, so it leaves a request in its files volume (the owner's button, or the daily update at
# the hour set in the app) and this script, run every minute by a systemd timer, picks it up. One update: the image
# pulled, a database backup, the server told to stop at a stopping point (ADR doug-0005: no agent's turn cut in half),
# the container swapped, and the old image back if the new one doesn't come up healthy in 3 minutes, with the backup
# restored first when the new one had migrated the database (a version refuses a database a newer one migrated;
# docs/adr/doug-0077-self-host-updates.md).
#
# An image of this machine (`contobot:local`, no registry) is still built from the Git checkout, as before.
#
# A private GHCR package needs GHCR_TOKEN in .env (a GitHub token with read:packages). A public package pulls
# without signing in.
#
#   sudo sh deploy/update/doug-update.sh install   # with .env: pull (or build a local image), start, and the timer
#   sudo sh deploy/update/doug-update.sh now       # update right away, whatever the app says
#   sudo sh deploy/update/doug-update.sh repair    # rebuild a database that fails its check, from a backup file
#   sh deploy/update/doug-update.sh run            # one pass (what the timer runs)
#   sudo sh deploy/update/doug-update.sh uninstall
#
# Before it pulls or builds anything an update reads every critical table (`integrity_sql`, the same read the server
# makes as it boots); a database that fails is never updated over: the update is held and the app offers "Reparar banco"
# (docs/adr/doug-0216-database-integrity-and-repair.md). The repair backs the database up to a file, rebuilds it from
# that file into a new database, checks the copy, and only then swaps the names; the old database stays beside it,
# renamed. Nothing is dropped.
#
# It writes nothing but its own folder in the files volume, `backups/`, `update.log` and two dot files here. A local
# image is built from a `git archive` of the commit: the checkout's own files and branch are never changed.
set -u

DIR=${DOUG_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}
BRANCH=${CONTOBOT_BRANCH:-${CONTBOT_BRANCH:-main}}
DEFAULT_IMAGE=ghcr.io/vitoria-iris/contobot:latest
SERVICE= # the app's service in docker-compose.yml (`app_service`)
LOG="$DIR/update.log"
HEALTH_WAIT=180        # seconds for the new container to become healthy
STOP_WAIT=$((15 * 60)) # seconds for the agents to reach a stopping point
LOOK_EVERY=3600        # seconds between looks at the branch on GitHub
UNIT=doug-update

# A setting of this folder's .env, without its quotes; empty when it isn't there.
setting() { sed -n "s/^$1=//p" "$DIR/.env" 2>/dev/null | tail -n1 | tr -d "\"'\r"; }

# The image compose runs: CONTOBOT_IMAGE, else DOUGBOT_IMAGE, else the published one.
app_image() {
  image=$(setting CONTOBOT_IMAGE)
  [ -n "$image" ] || image=$(setting DOUGBOT_IMAGE)
  printf '%s' "${image:-$DEFAULT_IMAGE}"
}

# An image of this machine (no registry), which this script still builds from Git.
local_image() {
  case $1 in */*) return 1 ;; *) return 0 ;; esac
}

# docker login for a private GHCR package. A public package needs nothing.
registry_login() {
  token=$(setting GHCR_TOKEN)
  [ -n "$token" ] || return 0
  user=$(setting GHCR_USER)
  [ -n "$user" ] || user=vitoria-iris
  printf '%s' "$token" | docker login ghcr.io -u "$user" --password-stdin >>"$LOG" 2>&1
}
# How many backups stay (at least the one just made), and whether one is restored when a version that migrated isn't
# healthy: the same settings as the compose file's updater.
KEEP_BACKUPS=$(setting AUTO_UPDATE_KEEP_DUMPS)
case $KEEP_BACKUPS in '' | *[!0-9]* | 0*) KEEP_BACKUPS=7 ;; esac
RESTORE=$(setting AUTO_UPDATE_RESTORE)

say() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$LOG"; }
compose() { (cd "$DIR" && docker compose "$@"); }
# `dougbot`; an install made before that name keeps `agentes`.
app_service() { if compose config --services 2>/dev/null | grep -qx dougbot; then echo dougbot; else echo agentes; fi; }
in_app() { compose exec -T "$SERVICE" sh -c "$1"; }
now_iso() { date -u +%Y-%m-%dT%H:%M:%S.000Z; }

# Git as the checkout's owner: the timer runs as root, and the owner's sign-in to the private repository is theirs.
git_here() {
  if [ "$(id -u)" = 0 ] && command -v runuser >/dev/null 2>&1; then
    runuser -u "$(stat -c %U "$DIR")" -- git -C "$DIR" "$@"
  else
    git -C "$DIR" "$@"
  fi
}

# The folder the server reads, inside its files volume (FILES_DIR in the container).
folder() {
  files=$(in_app 'printf %s "$FILES_DIR"' 2>/dev/null) || return 1
  [ -n "$files" ] || return 1
  printf '%s/.doug-update' "$files"
}

put() { # put <file> <json>: written whole through stdin, then moved in place, so the server never reads half a file
  printf '%s' "$2" | in_app "mkdir -p '$F' && cat > '$F/$1.tmp' && mv '$F/$1.tmp' '$F/$1'" >/dev/null 2>&1
}

status() { # status <state> [from] [to] [reason]
  reason=
  [ -z "${4:-}" ] || reason=",\"reason\":\"$4\""
  put status "{\"state\":\"$1\",\"at\":\"$(now_iso)\",\"from\":\"${2:-}\",\"to\":\"${3:-}\"$reason}"
}

container() { compose ps -q "$SERVICE" 2>/dev/null | head -n1; }
commit_of() { # the DOUG_COMMIT an image carries
  docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null |
    sed -n 's/^DOUG_COMMIT=//p' | head -n1
}
# The database's own names (POSTGRES_USER, POSTGRES_DB), which an older install chose differently.
in_db() { compose exec -T postgres sh -c "$1"; }
# How many migrations the database has applied; empty when it can't be read.
applied() {
  in_db 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAqc "select count(*) from drizzle.__drizzle_migrations"' 2>/dev/null </dev/null |
    tr -d '[:space:]'
}

# What the server reads of its database as it boots (packages/db/src/integrity.ts, which a test holds equal to this):
# the migration history and every critical table, a row at most each, no customer data returned.
integrity_sql() {
  cat <<'SQL'
DO $integrity$
BEGIN
  PERFORM hash, created_at FROM drizzle.__drizzle_migrations LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Empty migration history'; END IF;
  PERFORM id, email FROM public.users LIMIT 1;
  PERFORM id, name FROM public.organizations LIMIT 1;
  PERFORM id, org_id FROM public.agents LIMIT 1;
  PERFORM id, org_id FROM public.channels LIMIT 1;
  PERFORM id, channel_id, created_at FROM public.messages LIMIT 1;
  PERFORM id, status FROM public.outbox LIMIT 1;
END
$integrity$;
SQL
}

# Whether the app's database (or <name>, a database of the same server) answers and passes the read above. A database
# outside this compose file is read where it runs: nothing to check here.
integrity_ok() {
  services=$(compose config --services 2>/dev/null)
  if [ -n "$services" ] && ! printf '%s\n' "$services" | grep -qx postgres; then return 0; fi
  # shellcheck disable=SC2016 # expanded in the postgres container
  integrity_sql | in_db 'psql -U "$POSTGRES_USER" -d "'"${1:-\$POSTGRES_DB}"'" -v ON_ERROR_STOP=1 -q -o /dev/null -f -' >>"$LOG" 2>&1
}

# The whole database as the running version left it. Only a whole dump is kept, readable by its owner alone: it holds
# every message.
backup() {
  DUMP=
  # A database outside this compose file (DATABASE_URL in .env and no postgres service) is backed up where it runs.
  services=$(compose config --services 2>/dev/null)
  if [ -n "$services" ] && ! printf '%s\n' "$services" | grep -qx postgres; then
    say "no postgres service here: updating without a backup, back the database up where it runs"
    return 0
  fi
  mkdir -p "$DIR/backups"
  DUMP="$DIR/backups/contobot-$(date -u +%Y%m%d-%H%M%S)-before-$(printf %.12s "${TO:-new}").dump"
  if ! (umask 077 && in_db 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$DUMP.part" 2>>"$LOG" </dev/null) || [ ! -s "$DUMP.part" ]; then
    rm -f "$DUMP.part"
    return 1
  fi
  mv "$DUMP.part" "$DUMP"
  ls -1t "$DIR"/backups/contobot-*.dump 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm -f
}

# The backup restored into a database of its own, which then takes the app's database's name in one transaction: the
# one the new version migrated stays beside it, renamed, with what was written since. A restore that fails leaves the
# app's database as it was.
restore() {
  compose stop "$SERVICE" >>"$LOG" 2>&1
  stamp=$(date -u +%Y%m%d%H%M%S)
  # shellcheck disable=SC2016 # expanded in the postgres container, where the dump comes in on stdin
  aside=$(in_db 'set -e; u=$POSTGRES_USER; db=$POSTGRES_DB; aside=${db}_rolled_back_'"$stamp"'
    dropdb -U "$u" --if-exists "${db}_restoring"; createdb -U "$u" "${db}_restoring"
    pg_restore -U "$u" -d "${db}_restoring" --exit-on-error
    psql -U "$u" -d postgres -v ON_ERROR_STOP=1 -q -o /dev/null \
      -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '\''$db'\'' and pid <> pg_backend_pid()" \
      -c "alter database \"$db\" rename to \"$aside\"; alter database \"${db}_restoring\" rename to \"$db\""
    printf %s "$aside"' <"$DUMP" 2>>"$LOG") || return 1
  say "restored the database from $DUMP; the one ${TO:-the new version} migrated stays as $aside (dropdb it once nothing in it is missed)"
}

health() { docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$1" 2>/dev/null; }

# A commit's first line as a JSON string's inside: backslashes, quotes and control characters out of the way.
json_line() { tr -d '\000-\037' | sed 's/\\/\\\\/g; s/"/\\"/g'; }

# The branch's newest commit on GitHub, fetched into the checkout. Prints it; fails when GitHub can't be read.
latest() {
  git_here fetch --quiet --no-tags origin "+refs/heads/$BRANCH:refs/remotes/origin/$BRANCH" >>"$LOG" 2>&1 || return 1
  git_here rev-parse --verify --quiet "refs/remotes/origin/$BRANCH^{commit}"
}

# Tells the app what is new on the branch: `source` = { at, commit, behind, changes } against the running commit.
look() {
  LATEST=$(latest) || { say "couldn't read $BRANCH from GitHub"; return 1; }
  date +%s >"$DIR/.doug-update-look"
  FROM=$(commit_of "$(docker inspect --format '{{.Image}}' "$(container)" 2>/dev/null)")
  behind=null
  changes=""
  if [ -n "$FROM" ] && [ "$FROM" != "$LATEST" ] && git_here cat-file -e "$FROM^{commit}" 2>/dev/null; then
    behind=$(git_here rev-list --count "$FROM..$LATEST")
    changes=$(git_here log --no-merges -12 --format=%s "$FROM..$LATEST" | while IFS= read -r line; do
      printf '"%s",' "$(printf '%s' "$line" | json_line)"
    done)
  fi
  put source "{\"at\":\"$(now_iso)\",\"commit\":\"$LATEST\",\"behind\":$behind,\"changes\":[${changes%,}]}"
}

look_due() {
  last=$(cat "$DIR/.doug-update-look" 2>/dev/null || echo 0)
  [ $(($(date +%s) - last)) -ge "$LOOK_EVERY" ]
}

# Builds <commit> into <image>, from a copy of that commit alone.
build() {
  work=$(mktemp -d "$DIR/.doug-update-build.XXXXXX") || return 1
  ok=1
  if git_here archive --format=tar "$1" | tar -x -C "$work" &&
    docker build -q -t "$2" --build-arg "DOUG_COMMIT=$1" \
      --build-arg "DOUG_BUILT_AT=$(git_here log -1 --format=%cI "$1")" "$work" >>"$LOG" 2>&1; then
    ok=0
  fi
  rm -rf "$work"
  return $ok
}

update() {
  C=$(container)
  [ -n "$C" ] || { say "no $SERVICE container: run this script's install first"; return 1; }
  IMAGE=$(app_image)
  OLD_ID=$(docker inspect --format '{{.Image}}' "$C")
  FROM=$(commit_of "$OLD_ID")
  say "update asked: $IMAGE (now ${FROM:-unknown})"

  if local_image "$IMAGE"; then
    if ! TO=$(latest); then
      say "couldn't read $BRANCH from GitHub: nothing changed"; status failed "$FROM"; return 1
    fi
    if [ "$TO" = "$FROM" ]; then
      say "already at $TO"; status done "$FROM" "$TO"; look; return 0
    fi
  fi
  # A database that fails its check is never updated over: the update is held until it is repaired.
  if ! integrity_ok; then
    say "the database failed its integrity check: update held, nothing changed. The app offers Reparar banco; by hand: sudo sh $DIR/deploy/update/doug-update.sh repair"
    status held "$FROM" "${TO:-}" database
    return 1
  fi
  say "database integrity check passed"
  status updating "$FROM" "${TO:-}"

  docker tag "$OLD_ID" contobot-previous:latest
  if local_image "$IMAGE"; then
    if ! build "$TO" "$IMAGE"; then
      say "build of $TO failed: nothing changed"; docker tag contobot-previous:latest "$IMAGE"
      status failed "$FROM" "$TO"; return 1
    fi
  else
    if ! registry_login || ! docker pull "$IMAGE" >>"$LOG" 2>&1; then
      say "pull of $IMAGE failed: nothing changed"; docker tag contobot-previous:latest "$IMAGE"
      status failed "$FROM"; return 1
    fi
    TO=$(commit_of "$IMAGE")
    if [ -z "$TO" ] || [ "$TO" = "$FROM" ]; then
      say "already at ${TO:-unknown}"; status done "$FROM" "$TO"; return 0
    fi
    status updating "$FROM" "$TO"
  fi

  if ! backup; then
    say "backup failed: not updating"; docker tag contobot-previous:latest "$IMAGE"
    status failed "$FROM" "$TO"; return 1
  fi
  BEFORE=$(applied)

  # A stopping point: a server that knows it (its /api/health has `restart`) finishes each run's current step.
  if in_app "bun -e \"fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(t=>console.log(t))\"" 2>/dev/null | grep -q '"restart"'; then
    compose kill -s USR2 "$SERVICE" >/dev/null 2>&1
    waited=0
    while [ "$waited" -lt "$STOP_WAIT" ]; do
      in_app "bun -e \"fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(t=>console.log(t))\"" 2>/dev/null |
        grep -q '"restart":"ready"' && break
      sleep 3; waited=$((waited + 3))
    done
    say "stopping point after ${waited}s"
  fi

  compose up -d "$SERVICE" >>"$LOG" 2>&1
  waited=0
  while [ "$waited" -lt "$HEALTH_WAIT" ]; do
    C=$(container)
    [ "$(health "$C")" = "healthy" ] && break
    sleep 5; waited=$((waited + 5))
  done
  if [ "$(health "$(container)")" = "healthy" ]; then
    say "updated: ${FROM:-unknown} -> $TO"
    F=$(folder) && status done "$FROM" "$TO"
    local_image "$IMAGE" && look
    docker image prune -f >/dev/null 2>&1
    return 0
  fi

  # Back to the image that worked: the tag points at it again, so `up` takes it without building.
  say "the new image didn't come up healthy in ${HEALTH_WAIT}s: back to ${FROM:-the previous one}"
  # The server migrates as it boots: unless it added none, the old image would refuse this database.
  if [ -n "$DUMP" ] && { [ -z "$BEFORE" ] || [ "$BEFORE" != "$(applied)" ]; }; then
    if [ "$RESTORE" = off ] || ! restore; then
      # The new version fits the database: unhealthy serves more than stopped.
      compose start "$SERVICE" >>"$LOG" 2>&1
      say "the database was migrated and $DUMP wasn't restored: staying on ${TO:-the new version}, which the old one can't follow. By hand: docker compose stop $SERVICE, restore $DUMP (SELF_HOSTING.md, Backups and restore), docker tag contobot-previous:latest $IMAGE, docker compose up -d $SERVICE"
      sleep 20
      F=$(folder) && status failed "$FROM" "$TO"
      return 1
    fi
  fi
  docker tag contobot-previous:latest "$IMAGE"
  compose up -d "$SERVICE" >>"$LOG" 2>&1
  sleep 20
  F=$(folder) && status failed "$FROM" "$TO"
  return 1
}

# Reparar banco: a database that fails its check, rebuilt from a backup file of itself.
#  1. the backup, a whole dump in a file of its own (repair-*.dump, never one the rotation prunes), read back with
#     `pg_restore --list` so a dump nothing can restore stops here;
#  2. the app stopped, the dump restored into a new database, which has to pass the same check as any start;
#  3. only then the names swap in one transaction. The old database stays, renamed (_before_repair_<stamp>), and a
#     failure at any step leaves it where it was. A repair can't make up rows the damage took: a copy that is still
#     missing a table fails step 2 and nothing is replaced.
repair() {
  C=$(container)
  [ -n "$C" ] || { say "no $SERVICE container: run this script's install first"; return 1; }
  FROM=$(commit_of "$(docker inspect --format '{{.Image}}' "$C" 2>/dev/null)")
  say "database repair asked"
  services=$(compose config --services 2>/dev/null)
  if [ -n "$services" ] && ! printf '%s\n' "$services" | grep -qx postgres; then
    say "no postgres service here: repair the database where it runs"; status failed "$FROM" "" database; return 1
  fi
  status repairing "$FROM" "" database
  mkdir -p "$DIR/backups"
  stamp=$(date -u +%Y%m%d%H%M%S)
  REPAIR_DUMP="$DIR/backups/repair-$stamp.dump"
  if ! (umask 077 && in_db 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$REPAIR_DUMP.part" 2>>"$LOG" </dev/null) ||
    [ ! -s "$REPAIR_DUMP.part" ] || ! in_db 'pg_restore --list >/dev/null' <"$REPAIR_DUMP.part" >>"$LOG" 2>&1; then
    # Kept for whoever looks: a partial dump is no backup, but nothing about it is deleted.
    say "the repair's backup couldn't be made or read back: nothing changed ($REPAIR_DUMP.part)"
    status failed "$FROM" "" database; return 1
  fi
  mv "$REPAIR_DUMP.part" "$REPAIR_DUMP"
  say "repair backup: $REPAIR_DUMP"

  compose stop "$SERVICE" >>"$LOG" 2>&1
  new=$(in_db 'printf %s "${POSTGRES_DB}_repairing_'"$stamp"'"')
  # shellcheck disable=SC2016 # expanded in the postgres container, where the dump comes in on stdin
  if ! in_db 'set -e; u=$POSTGRES_USER; createdb -U "$u" "'"$new"'"; pg_restore -U "$u" -d "'"$new"'" --exit-on-error' <"$REPAIR_DUMP" >>"$LOG" 2>&1 ||
    ! integrity_ok "$new"; then
    say "the rebuilt copy ($new) didn't restore or didn't pass the integrity check: the original database is as it was, the copy and $REPAIR_DUMP stay for a look"
    compose up -d "$SERVICE" >>"$LOG" 2>&1
    status failed "$FROM" "" database; return 1
  fi
  aside=$(in_db 'set -e; db=$POSTGRES_DB; aside=${db}_before_repair_'"$stamp"'
    psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -q -o /dev/null \
      -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '\''$db'\'' and pid <> pg_backend_pid()" \
      -c "alter database \"$db\" rename to \"$aside\"; alter database \"'"$new"'\" rename to \"$db\""
    printf %s "$aside"' 2>>"$LOG") || {
    say "swapping the databases failed: the original is as it was ($REPAIR_DUMP and $new stay)"
    compose up -d "$SERVICE" >>"$LOG" 2>&1
    status failed "$FROM" "" database; return 1
  }
  say "repaired from $REPAIR_DUMP; the database before the repair stays as $aside (dropdb it once nothing in it is missed)"

  compose up -d "$SERVICE" >>"$LOG" 2>&1
  waited=0
  while [ "$waited" -lt "$HEALTH_WAIT" ]; do
    [ "$(health "$(container)")" = "healthy" ] && break
    sleep 5; waited=$((waited + 5))
  done
  if [ "$(health "$(container)")" = "healthy" ]; then
    F=$(folder) && status done "$FROM" "" database
    return 0
  fi
  # Not healthy on the rebuilt database: the names swap back, the rebuilt one stays beside it.
  say "the app didn't come up healthy on the rebuilt database in ${HEALTH_WAIT}s: putting $aside back"
  compose stop "$SERVICE" >>"$LOG" 2>&1
  # shellcheck disable=SC2016 # expanded in the postgres container
  in_db 'set -e; db=$POSTGRES_DB
    psql -U "$POSTGRES_USER" -d postgres -v ON_ERROR_STOP=1 -q -o /dev/null \
      -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '\''$db'\'' and pid <> pg_backend_pid()" \
      -c "alter database \"$db\" rename to \"${db}_repaired_'"$stamp"'\"; alter database \"'"$aside"'\" rename to \"$db\""' >>"$LOG" 2>&1
  compose up -d "$SERVICE" >>"$LOG" 2>&1
  sleep 20
  F=$(folder) && status failed "$FROM" "" database
  return 1
}

run() {
  F=$(folder) || exit 0 # the server isn't up: nothing to answer yet
  IMAGE=$(app_image)
  if local_image "$IMAGE"; then
    put agent "{\"at\":\"$(now_iso)\",\"source\":\"git\",\"branch\":\"$BRANCH\"}"
  else
    put agent "{\"at\":\"$(now_iso)\"}"
  fi
  request=$(in_app "cat '$F/request' 2>/dev/null; rm -f '$F/request'" 2>/dev/null)
  repairs=$(in_app "cat '$F/repair' 2>/dev/null; rm -f '$F/repair'" 2>/dev/null)
  # Reparar banco first: an update waits behind a database that needs it.
  if [ -n "$repairs" ]; then repair
  elif [ -n "$request" ]; then update
  elif local_image "$IMAGE" && look_due; then look
  fi
  return 0
}

install_units() {
  [ "$(id -u)" = 0 ] || { echo "Run it with sudo: it installs a systemd timer." >&2; exit 1; }
  [ -f "$DIR/docker-compose.yml" ] ||
    { echo "No docker-compose.yml in $DIR." >&2; exit 1; }
  [ -f "$DIR/.env" ] || { echo "No .env in $DIR: make it first (SELF_HOSTING.md, Installing)." >&2; exit 1; }
  image=$(app_image)
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    if local_image "$image"; then
      git_here rev-parse --git-dir >/dev/null 2>&1 ||
        { echo "No ContoBot checkout in $DIR: a local image is built from Git." >&2; exit 1; }
      head=$(git_here rev-parse HEAD)
      echo "Building ContoBot ($head) into $image: this takes several minutes."
      build "$head" "$image" || { echo "The build failed: see $LOG." >&2; exit 1; }
    else
      echo "Pulling ContoBot ($image)."
      registry_login || { echo "docker login failed: see $LOG." >&2; exit 1; }
      docker pull "$image" >>"$LOG" 2>&1 || {
        echo "The pull failed: see $LOG. If the package is private, set GHCR_TOKEN in .env (a GitHub token with read:packages) or make the package public in GitHub → Packages." >&2
        exit 1
      }
    fi
  fi
  compose up -d >>"$LOG" 2>&1 || { echo "docker compose up failed: see $LOG." >&2; exit 1; }
  cat >/etc/systemd/system/$UNIT.service <<EOF
[Unit]
Description=ContoBot updater (the app's update button and daily update)
After=docker.service
Requires=docker.service

[Service]
Type=oneshot
Environment=DOUG_DIR=$DIR
ExecStart=/bin/sh $DIR/deploy/update/doug-update.sh run
EOF
  cat >/etc/systemd/system/$UNIT.timer <<EOF
[Unit]
Description=ContoBot updater, every minute

[Timer]
OnBootSec=1min
OnUnitActiveSec=1min
AccuracySec=10s

[Install]
WantedBy=timers.target
EOF
  systemctl daemon-reload && systemctl enable --now $UNIT.timer
  echo "ContoBot is up, and its updater is on: the owner sees updates in the app within a minute (log: $LOG)."
}

# One run at a time: the timer's next pass waits for an update in progress.
lock() { exec 9>"$DIR/.doug-update.lock" && flock -n 9 || exit 0; }

SERVICE=$(app_service)

case "${1:-run}" in
  run) lock; run ;;
  now) lock; F=$(folder) || { echo "The server isn't running." >&2; exit 1; }; update ;;
  repair) lock; F=$(folder) || F=; repair ;;
  install) install_units ;;
  uninstall)
    systemctl disable --now $UNIT.timer 2>/dev/null
    rm -f /etc/systemd/system/$UNIT.service /etc/systemd/system/$UNIT.timer
    systemctl daemon-reload
    echo "Updater off." ;;
  *) echo "usage: $0 [run|now|repair|install|uninstall]" >&2; exit 2 ;;
esac
