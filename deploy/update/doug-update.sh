#!/bin/sh
# ContBot's updater for a docker-compose install built from its own Git checkout
# (docs/adr/doug-0063-update-from-the-app.md, and docs/adr/doug-0174-contbot-daily-update.md for this fork).
#
# ContBot publishes no image: the server runs an image built on this machine from the checkout this script lives in.
# The server can't replace its own container, so it leaves a request in its files volume (the owner's button, or the
# daily update at the hour set in the app) and this script, run every minute by a systemd timer, picks it up. Once
# an hour it also looks at the branch on GitHub and tells the app what is new there. One update: the new commit
# built into a new image, a database backup, the server told to stop at a stopping point (ADR doug-0005: no agent's
# turn cut in half), the container swapped, and the old image back if the new one doesn't come up healthy in 3 minutes.
#
#   sudo sh deploy/update/doug-update.sh install   # in the checkout, with .env: build, start, and the timer
#   sudo sh deploy/update/doug-update.sh now       # update right away, whatever the app says
#   sh deploy/update/doug-update.sh run            # one pass (what the timer runs)
#   sudo sh deploy/update/doug-update.sh uninstall
#
# It writes nothing but its own folder in the files volume, `backups/`, `update.log` and two dot files here; the
# checkout's own files and branch are never changed (each build is made from a `git archive` of the commit).
set -u

DIR=${DOUG_DIR:-$(cd "$(dirname "$0")/../.." && pwd)}
BRANCH=${CONTBOT_BRANCH:-main}
DEFAULT_IMAGE=contbot:local
SERVICE= # the app's service in docker-compose.yml (`app_service`)
LOG="$DIR/update.log"
HEALTH_WAIT=180        # seconds for the new container to become healthy
STOP_WAIT=$((15 * 60)) # seconds for the agents to reach a stopping point
LOOK_EVERY=3600        # seconds between looks at the branch on GitHub
KEEP_BACKUPS=7
UNIT=doug-update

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

status() { # status <state> [from] [to]
  put status "{\"state\":\"$1\",\"at\":\"$(now_iso)\",\"from\":\"${2:-}\",\"to\":\"${3:-}\"}"
}

container() { compose ps -q "$SERVICE" 2>/dev/null | head -n1; }
commit_of() { # the DOUG_COMMIT an image carries
  docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null |
    sed -n 's/^DOUG_COMMIT=//p' | head -n1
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
  IMAGE=$(docker inspect --format '{{.Config.Image}}' "$C")
  OLD_ID=$(docker inspect --format '{{.Image}}' "$C")
  FROM=$(commit_of "$OLD_ID")
  say "update asked: $BRANCH into $IMAGE (now ${FROM:-unknown})"

  if ! TO=$(latest); then
    say "couldn't read $BRANCH from GitHub: nothing changed"; status failed "$FROM"; return 1
  fi
  if [ "$TO" = "$FROM" ]; then
    say "already at $TO"; status done "$FROM" "$TO"; look; return 0
  fi
  status updating "$FROM" "$TO"

  docker tag "$OLD_ID" contbot-previous:latest
  if ! build "$TO" "$IMAGE"; then
    say "build of $TO failed: nothing changed"; docker tag contbot-previous:latest "$IMAGE"
    status failed "$FROM" "$TO"; return 1
  fi

  mkdir -p "$DIR/backups"
  DUMP="$DIR/backups/contbot-$(date -u +%Y%m%d-%H%M)-before-$(printf %.12s "$TO").dump"
  # The database's own names (POSTGRES_USER, POSTGRES_DB), which an older install chose differently.
  if ! compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$DUMP" 2>>"$LOG"; then
    rm -f "$DUMP"; say "backup failed: not updating"; docker tag contbot-previous:latest "$IMAGE"
    status failed "$FROM" "$TO"; return 1
  fi
  ls -1t "$DIR"/backups/contbot-*.dump 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm -f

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
    F=$(folder) && status done "$FROM" "$TO" && look
    docker image prune -f >/dev/null 2>&1
    return 0
  fi

  # Back to the image that worked: the tag points at it again, so `up` takes it without building.
  say "the new image didn't come up healthy in ${HEALTH_WAIT}s: back to ${FROM:-the previous one}"
  docker tag contbot-previous:latest "$IMAGE"
  compose up -d "$SERVICE" >>"$LOG" 2>&1
  sleep 20
  F=$(folder) && status failed "$FROM" "$TO"
  return 1
}

run() {
  F=$(folder) || exit 0 # the server isn't up: nothing to answer yet
  put agent "{\"at\":\"$(now_iso)\",\"source\":\"git\",\"branch\":\"$BRANCH\"}"
  request=$(in_app "cat '$F/request' 2>/dev/null; rm -f '$F/request'" 2>/dev/null)
  if [ -n "$request" ]; then update; elif look_due; then look; fi
  return 0
}

install_units() {
  [ "$(id -u)" = 0 ] || { echo "Run it with sudo: it installs a systemd timer." >&2; exit 1; }
  [ -f "$DIR/docker-compose.yml" ] && git_here rev-parse --git-dir >/dev/null 2>&1 ||
    { echo "No ContoBot checkout in $DIR: run it from the folder you cloned." >&2; exit 1; }
  [ -f "$DIR/.env" ] || { echo "No .env in $DIR: make it first (SELF_HOSTING.md, Installing)." >&2; exit 1; }
  image=$(sed -n 's/^DOUGBOT_IMAGE=//p' "$DIR/.env" | tail -n1)
  image=${image:-$DEFAULT_IMAGE}
  if ! docker image inspect "$image" >/dev/null 2>&1; then
    head=$(git_here rev-parse HEAD)
    echo "Building ContoBot ($head) into $image: this takes several minutes."
    build "$head" "$image" || { echo "The build failed: see $LOG." >&2; exit 1; }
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
  install) install_units ;;
  uninstall)
    systemctl disable --now $UNIT.timer 2>/dev/null
    rm -f /etc/systemd/system/$UNIT.service /etc/systemd/system/$UNIT.timer
    systemctl daemon-reload
    echo "Updater off." ;;
  *) echo "usage: $0 [run|now|install|uninstall]" >&2; exit 2 ;;
esac
