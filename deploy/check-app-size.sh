#!/usr/bin/env bash
# Fails when an image's /app is 1.5 GB or more. Installing the phone and desktop packages with the server
# pushed /app past 2 GB. The second bun install keeps only the server's production packages, so /app stays
# around 1.3 GB; 1536 MB is the ceiling that notices those packages coming back.
#   deploy/check-app-size.sh <image>
set -euo pipefail

image=${1:-}
if [[ -z $image || $image == -* ]]; then
  echo "usage: deploy/check-app-size.sh <image>" >&2
  exit 2
fi

app_mb=$(docker run --rm --user 0 --entrypoint du "$image" -sm /app | awk '{print $1}')
if [[ ! $app_mb =~ ^[0-9]+$ ]]; then
  echo "could not read /app size of $image" >&2
  exit 1
fi
echo "/app ${app_mb} MB"
if (( app_mb >= 1536 )); then
  echo "/app is ${app_mb} MB, at or over 1.5 GB (1536 MB)." >&2
  exit 1
fi
