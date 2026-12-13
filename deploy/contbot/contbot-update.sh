#!/bin/sh
# ContBot's machine updater (docs/adr/doug-0173-contbot-update-from-main.md): builds the app on this machine from the
# ContBot repository's main and swaps it in only when the installation's owner presses the update button in the app.
#
# The app can't replace its own container and can't read a private repository, so this script does both halves the
# image registry did for the upstream (docs/adr/doug-0063-update-from-the-app.md): it reads main and leaves what it
# found in the app's files volume (`latest`), and it takes the app's `request`, builds that commit, backs the database
# up, waits for the agents' stopping point (ADR doug-0005), swaps the app and goes back to the image before when the new
# one isn't healthy. It talks to the app only through `docker compose exec`, in `FILES_DIR/.doug-update`.
#
#   sh contbot-update.sh build <branch|commit>  # build that commit and tag it as the app's image (first install)
#   sh contbot-update.sh install                # systemd user units: this updater every minute, the app at boot
#   sh contbot-update.sh check                  # read main now and tell the app
#   sh contbot-update.sh now                    # update to main right away, without the button
#   sh contbot-update.sh run                    # one pass (what the timer runs)
#   sh contbot-update.sh start                  # docker compose up -d once BIND_ADDRESS exists (what boot runs)
#   sh contbot-update.sh uninstall
#
# It writes the app's folder, `source.git` (the repository's history), `backups/` and `update.log` here.
set -u

DIR=${CONTBOT_DIR:-$(cd "$(dirname "$0")" && pwd)}
REMOTE=${CONTBOT_REMOTE:-https://github.com/vitoria-iris/ContBot-privado.git}
BRANCH=${CONTBOT_BRANCH:-main}
IMAGE=${CONTBOT_IMAGE:-contbot:local}
SRC="$DIR/source.git"
LOG="$DIR/update.log"
CHECK_EVERY=${CONTBOT_CHECK_EVERY:-30} # minutes between two reads of main
HEALTH_WAIT=300                        # seconds for the new container to become healthy (migrations run first)
STOP_WAIT=$((15 * 60))                 # seconds for the agents to reach a stopping point
KEEP_BACKUPS=7
SERVICE=dougbot
UNITS="$HOME/.config/systemd/user"
export GIT_TERMINAL_PROMPT=0

say() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >>"$LOG"; }
compose() { (cd "$DIR" && docker compose "$@"); }
git_src() { git --git-dir="$SRC" "$@"; }
now_iso() { date -u +%Y-%m-%dT%H:%M:%S.000Z; }
short() { printf '%.12s' "$1"; }
is_sha() { printf '%s' "$1" | grep -Eqx '[0-9a-f]{40}'; }

# One file of the app's update folder, from stdin, written whole then moved in place.
put() {
  compose exec -T "$SERVICE" sh -c \
    'f="$FILES_DIR/.doug-update"; mkdir -p "$f" && cat >"$f/$1.tmp" && mv "$f/$1.tmp" "$f/$1"' sh "$1" \
    >/dev/null 2>&1
}
status() { # status <state> [from] [to]
  printf '{"state":"%s","at":"%s","from":"%s","to":"%s"}' "$1" "$(now_iso)" "${2:-}" "${3:-}" | put status
}
beat() { printf '{"at":"%s"}' "$(now_iso)" | put agent; }

container() { compose ps -q "$SERVICE" 2>/dev/null | head -n1; }
commit_of() { # the DOUG_COMMIT an image carries
  docker image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$1" 2>/dev/null |
    sed -n 's/^DOUG_COMMIT=//p' | head -n1
}
current() { c=$(container) && [ -n "$c" ] && commit_of "$(docker inspect --format '{{.Image}}' "$c")"; }
health() { docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$1" 2>/dev/null; }

fetch() { # fetch <branch|commit>: into source.git, the whole history (the build numbers count it)
  [ -d "$SRC" ] || git init --quiet --bare "$SRC" || return 1
  if is_sha "$1"; then
    git_src fetch --quiet --no-tags "$REMOTE" "$1" >>"$LOG" 2>&1
  else
    git_src fetch --quiet --no-tags "$REMOTE" "+refs/heads/$1:refs/heads/$1" >>"$LOG" 2>&1
  fi
}

# A commit this updater can take: it carries this way of updating, so the button keeps working after it.
compatible() {
  git_src cat-file -e "$1:deploy/contbot/contbot-update.sh" 2>/dev/null &&
    git_src cat-file -e "$1:deploy/contbot/docker-compose.yml" 2>/dev/null &&
    git_src cat-file -e "$1:Dockerfile" 2>/dev/null
}

build() { # build <commit>: the image contbot:<short commit>
  sha=$1
  work=$(mktemp -d "$DIR/.build-XXXXXX") || return 1
  ok=1
  say "building $(short "$sha")"
  # The commit's files alone, never a working tree, and its archive for the source offer (docs/adr/doug-0125).
  if git_src archive --format=tar "$sha" | tar -x -C "$work" &&
    mkdir -p "$work/.source-offer" &&
    git_src archive --format=tar --output="$work/.source-offer/commit.tar" "$sha" &&
    docker build --quiet \
      --build-arg DOUG_COMMIT="$sha" \
      --build-arg DOUG_BUILT_AT="$(git_src show -s --format=%cI "$sha")" \
      -t "contbot:$(short "$sha")" "$work" >>"$LOG" 2>&1; then
    ok=0
    say "built contbot:$(short "$sha")"
  else
    say "build of $(short "$sha") failed"
  fi
  rm -rf "$work"
  return $ok
}

# What main has for this server: `latest` in the app's folder, its commit null when there is nothing to take.
check() {
  fetch "$BRANCH" || { say "couldn't read $BRANCH from $REMOTE"; return 1; }
  sha=$(git_src rev-parse --verify --quiet "refs/heads/$BRANCH") || return 1
  cur=$(current)
  commit=null behind=0 changes=
  if [ -n "$cur" ] && [ "$cur" != "$sha" ] && compatible "$sha" &&
    git_src merge-base --is-ancestor "$cur" "$sha" 2>/dev/null; then
    commit=$sha
    behind=$(git_src rev-list --count "$cur..$sha")
    changes=$(git_src log --no-merges -12 --format=%s "$cur..$sha")
  fi
  printf '%s' "$changes" | python3 -c 'import json,sys
commit = None if sys.argv[1] == "null" else sys.argv[1]
lines = [l for l in sys.stdin.read().splitlines() if l.strip()]
print(json.dumps({"at": sys.argv[3], "commit": commit, "behind": int(sys.argv[2]) if commit else None, "changes": lines}))' \
    "$commit" "$behind" "$(now_iso)" | put latest
  [ "$?" -eq 0 ] || return 1
  date +%s >"$DIR/.last-check"
  LATEST=$commit
}

update() { # update <commit>
  TO=$1
  C=$(container)
  [ -n "$C" ] || { say "no $SERVICE container: run sh contbot-update.sh start first"; return 1; }
  OLD_ID=$(docker inspect --format '{{.Image}}' "$C")
  FROM=$(commit_of "$OLD_ID")
  say "update asked: ${FROM:-unknown} -> $TO"
  status updating "$FROM" "$TO"
  # The build takes minutes: the app keeps hearing from this updater meanwhile.
  (while sleep 50; do beat; done) &
  BEATING=$!
  trap 'kill $BEATING 2>/dev/null' EXIT

  fail() { say "$1"; status failed "$FROM" "$TO"; kill "$BEATING" 2>/dev/null; return 1; }
  build "$TO" || { fail "not updating: the build failed (log above)"; return 1; }

  mkdir -p "$DIR/backups"
  dump="$DIR/backups/contbot-$(date -u +%Y%m%d-%H%M)-before-$(short "$TO").dump"
  if ! compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$dump" 2>>"$LOG"; then
    rm -f "$dump"
    fail "not updating: the database backup failed"
    return 1
  fi
  chmod 600 "$dump"
  ls -1t "$DIR"/backups/contbot-*.dump 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm -f
  docker tag "$OLD_ID" contbot:previous

  # This commit's compose file and updater, kept beside the ones before until the new app is healthy.
  cp "$DIR/docker-compose.yml" "$DIR/docker-compose.yml.previous"
  git_src show "$TO:deploy/contbot/docker-compose.yml" >"$DIR/docker-compose.yml.new" || {
    fail "not updating: no compose file in $TO"
    return 1
  }

  # A stopping point: the server finishes each run's current step (ADR doug-0005).
  asked() { compose exec -T "$SERVICE" bun -e "fetch('http://127.0.0.1:3000/api/health').then(r=>r.text()).then(t=>console.log(t))" 2>/dev/null; }
  if asked | grep -q '"restart"'; then
    compose kill -s USR2 "$SERVICE" >/dev/null 2>&1
    waited=0
    while [ "$waited" -lt "$STOP_WAIT" ]; do
      asked | grep -q '"restart":"ready"' && break
      sleep 3
      waited=$((waited + 3))
    done
    say "stopping point after ${waited}s"
  fi

  mv "$DIR/docker-compose.yml.new" "$DIR/docker-compose.yml"
  docker tag "contbot:$(short "$TO")" "$IMAGE"
  compose up -d --remove-orphans >>"$LOG" 2>&1
  waited=0
  while [ "$waited" -lt "$HEALTH_WAIT" ]; do
    [ "$(health "$(container)")" = healthy ] && break
    sleep 5
    waited=$((waited + 5))
  done
  if [ "$(health "$(container)")" = healthy ] && [ "$(current)" = "$TO" ]; then
    # The updater of this commit, for the next update (moved in place: this run keeps reading its own copy).
    git_src show "$TO:deploy/contbot/contbot-update.sh" >"$DIR/contbot-update.sh.new" &&
      mv "$DIR/contbot-update.sh.new" "$DIR/contbot-update.sh"
    say "updated: ${FROM:-unknown} -> $TO"
    status done "$FROM" "$TO"
    kill "$BEATING" 2>/dev/null
    # Older builds go; the running one and the one before stay.
    docker image ls --format '{{.Repository}}:{{.Tag}}' contbot |
      grep -vxE "contbot:(local|previous|$(short "$TO"))" | xargs -r docker image rm >/dev/null 2>&1
    return 0
  fi

  say "the new app wasn't healthy in ${HEALTH_WAIT}s: back to ${FROM:-the image before}"
  mv "$DIR/docker-compose.yml.previous" "$DIR/docker-compose.yml"
  docker tag contbot:previous "$IMAGE"
  compose up -d --remove-orphans >>"$LOG" 2>&1
  sleep 20
  fail "update to $TO failed; the backup of the database is $dump"
  return 1
}

run() {
  C=$(container)
  [ -n "$C" ] || exit 0 # the app isn't up: nothing to answer yet
  beat
  last=$(cat "$DIR/.last-check" 2>/dev/null || echo 0)
  request=$(compose exec -T "$SERVICE" sh -c 'f="$FILES_DIR/.doug-update/request"; cat "$f" 2>/dev/null; rm -f "$f"' 2>/dev/null)
  if [ -n "$request" ] || [ $(($(date +%s) - last)) -ge $((CHECK_EVERY * 60)) ]; then
    LATEST=null
    check || return 0
  fi
  [ -n "$request" ] || return 0
  # Only the commit the owner saw, and only while main still has it to offer.
  to=$(printf '%s' "$request" | sed -n 's/.*"to":"\([0-9a-f]\{40\}\)".*/\1/p')
  if [ "$LATEST" = null ] || ! is_sha "$to" || [ "$cur" = "$to" ] ||
    ! git_src merge-base --is-ancestor "$cur" "$to" 2>/dev/null ||
    ! git_src merge-base --is-ancestor "$to" "$LATEST" 2>/dev/null || ! compatible "$to"; then
    say "update asked for ${to:-nothing}, but main has nothing newer to take"
    status failed "$(current)" "$to"
    return 0
  fi
  update "$to"
}

start() {
  address=$(sed -n 's/^BIND_ADDRESS=//p' "$DIR/.env" | tail -n1)
  waited=0
  until docker info >/dev/null 2>&1 && { [ -z "$address" ] || ip -4 addr | grep -qw "inet $address"; }; do
    [ "$waited" -ge 900 ] && { say "start: Docker or $address isn't up after 15 minutes"; exit 1; }
    sleep 5
    waited=$((waited + 5))
  done
  compose up -d >>"$LOG" 2>&1
}

install_units() {
  [ -f "$DIR/docker-compose.yml" ] && [ -f "$DIR/.env" ] || {
    echo "No docker-compose.yml and .env in $DIR: run it from ContBot's folder." >&2
    exit 1
  }
  mkdir -p "$UNITS"
  cat >"$UNITS/contbot-update.service" <<EOF
[Unit]
Description=ContBot updater (the app's update button)

[Service]
Type=oneshot
TimeoutStartSec=infinity
Environment=CONTBOT_DIR=$DIR
ExecStart=/bin/sh $DIR/contbot-update.sh run
EOF
  cat >"$UNITS/contbot-update.timer" <<EOF
[Unit]
Description=ContBot updater, every minute

[Timer]
OnBootSec=2min
OnUnitActiveSec=1min
AccuracySec=10s

[Install]
WantedBy=timers.target
EOF
  cat >"$UNITS/contbot.service" <<EOF
[Unit]
Description=ContBot (docker compose up once Docker and its address are up)

[Service]
Type=oneshot
RemainAfterExit=yes
TimeoutStartSec=infinity
Environment=CONTBOT_DIR=$DIR
ExecStart=/bin/sh $DIR/contbot-update.sh start

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload && systemctl --user enable contbot.service contbot-update.timer >/dev/null &&
    systemctl --user start contbot-update.timer
  echo "Updater on: the owner sees the update button within a minute (log: $LOG)."
  if [ "$(loginctl show-user "$(id -un)" -p Linger --value 2>/dev/null)" != yes ]; then
    echo "So that it runs after a restart with nobody signed in: sudo loginctl enable-linger $(id -un)" >&2
  fi
}

# One run at a time: the timer's next pass waits for an update in progress.
lock() { exec 9>"$DIR/.contbot-update.lock" && flock -n 9 || exit 0; }

case "${1:-run}" in
run)
  lock
  run
  ;;
check)
  lock
  check && echo "main: ${LATEST}"
  ;;
now)
  lock
  check || exit 1
  [ "$LATEST" != null ] || { echo "Nothing newer on $BRANCH to take." >&2; exit 0; }
  update "$LATEST"
  ;;
build)
  [ -n "${2:-}" ] || { echo "usage: $0 build <branch|commit>" >&2; exit 2; }
  lock
  fetch "$2" || { echo "Couldn't fetch $2 from $REMOTE (log: $LOG)." >&2; exit 1; }
  sha=$(git_src rev-parse --verify --quiet "$2^{commit}") || { echo "No commit $2." >&2; exit 1; }
  build "$sha" || { echo "The build failed (log: $LOG)." >&2; exit 1; }
  docker tag "contbot:$(short "$sha")" "$IMAGE" && echo "$IMAGE is $sha"
  ;;
start) start ;;
install) install_units ;;
uninstall)
  systemctl --user disable --now contbot-update.timer contbot.service 2>/dev/null
  rm -f "$UNITS/contbot-update.service" "$UNITS/contbot-update.timer" "$UNITS/contbot.service"
  systemctl --user daemon-reload
  echo "Updater off; the app keeps running."
  ;;
*)
  echo "usage: $0 [run|check|now|build <ref>|start|install|uninstall]" >&2
  exit 2
  ;;
esac
