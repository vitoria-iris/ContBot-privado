#!/usr/bin/env bash
# The screen harness (harness/README.md): the fixture server on $HARNESS_API (8098) and the app on the web on
# $HARNESS_WEB (8099). `harness/up.sh` starts both (stopping what runs there); `harness/up.sh server` restarts only
# the fixture server. Logs in $HARNESS_LOGS (default: a folder under the system's temp).
# It returns once a photo can be taken: the fixtures answer and the app's bundle is built (the first one takes the
# longest), so nothing after it needs a `sleep`. $HARNESS_WAIT is the most it waits, in seconds (600; 0 doesn't wait).
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
api="${HARNESS_API:-8098}"
web="${HARNESS_WEB:-8099}"
logs="${HARNESS_LOGS:-${TMPDIR:-/tmp}/dougbot-harness-$web}"
# Metro's transform cache lives under the temp folder and keeps EXPO_PUBLIC_API_URL baked in: a second harness on
# other ports sharing it would talk to the first one's fixtures. Each harness gets its own, by its app's port.
cache="${HARNESS_CACHE:-${TMPDIR:-/tmp}/dougbot-harness-cache-$web}"
mkdir -p "$logs" "$cache" "$here/public"
cd "$here"
# Skia's web build loads CanvasKit from the page's root; the file comes from the installed package, never from git.
# Its two places are named (an isolated install, a hoisted one): a search of node_modules walks every package in it.
for wasm in "$here"/../../node_modules/{.bun/canvaskit-wasm@*/node_modules/,}canvaskit-wasm/bin/full/canvaskit.wasm; do
  [ -f "$wasm" ] && cp -f "$wasm" "$here/public/canvaskit.wasm" && break
done
[ -f "$here/public/canvaskit.wasm" ] || echo "harness: no canvaskit.wasm in node_modules (bun install?)" >&2
fuser -k "$api/tcp" >/dev/null 2>&1 || true
nohup bun harness/server.ts "$api" </dev/null >"$logs/server.log" 2>&1 &
server=$!
app=""
if [ "${1:-}" != "server" ]; then
  fuser -k "$web/tcp" >/dev/null 2>&1 || true
  # CI mode: no file watching (a busy machine runs out of inotify instances); run this again after editing.
  TMPDIR="$cache" DOUGBOT_HARNESS=1 EXPO_PUBLIC_API_URL="http://localhost:$api" EXPO_NO_TYPESCRIPT_SETUP=1 CI=1 \
    EXPO_NO_TELEMETRY=1 BROWSER=none nohup bun x expo start --web --port "$web" </dev/null >"$logs/web.log" 2>&1 &
  app=$!
fi

limit="${HARNESS_WAIT:-600}"
# up <pid> <log> <url>: waits until the address answers, whatever it says (the fixtures have no page at /).
# Fails at once, with the log's end, when the process is gone.
up() {
  until curl -s -o /dev/null --max-time 5 "$3"; do
    if ! kill -0 "$1" 2>/dev/null; then
      echo "harness: stopped before it answered on $3. The end of $2:" >&2
      tail -n 20 "$2" >&2
      exit 1
    fi
    if [ "$SECONDS" -ge "$limit" ]; then
      echo "harness: no answer on $3 after ${SECONDS}s (log: $2)" >&2
      exit 1
    fi
    sleep 0.2
  done
}
if [ "$limit" -gt 0 ]; then
  up "$server" "$logs/server.log" "http://localhost:$api/"
  if [ -n "$app" ]; then
    up "$app" "$logs/web.log" "http://localhost:$web/"
    # Asking for the page's own script is what makes Metro build it, and it answers when it is built.
    bundle="$(curl -s "http://localhost:$web/" | grep -o 'src="[^"]*\.bundle[^"]*"' | head -n 1 | sed 's/^src="//; s/"$//; s/&amp;/\&/g' || true)"
    if [ -z "$bundle" ] ||
      ! curl -sf -o /dev/null --max-time "$((limit > SECONDS ? limit - SECONDS : 1))" "http://localhost:$web$bundle"; then
      echo "harness: the app's bundle wasn't built in ${SECONDS}s. The end of $logs/web.log:" >&2
      tail -n 20 "$logs/web.log" >&2
      exit 1
    fi
  fi
fi
echo "harness: ready in ${SECONDS}s, fixtures on http://localhost:$api, app on http://localhost:$web (logs in $logs)"
