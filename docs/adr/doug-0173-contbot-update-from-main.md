# doug-0173: ContBot built on its own server, updated from main by the owner's button

Status: accepted. This instance's own. 2026-12-13. Changes, for ContBot's install, docs/adr/doug-0063-update-from-the-app.md
(the update button) and docs/adr/doug-0077-self-host-updates.md (the automatic updater).

## Context

ContBot is a fork of DougBot under its own name, kept in a private repository. The upstream's install runs DougBot's
published image (`ghcr.io/dougbotapp/dougbot`): the installer, the compose file's automatic `updater` service and the
update button all fetch that image, so a server installed that way runs DougBot and, every few minutes, would be put
back on DougBot even after someone built ContBot on it. ContBot publishes no image, and its source can't be read
without an account, so neither the app nor a registry can tell a ContBot server that a newer version exists.

The desktop app already solved the same problem for the Mac (`apps/desktop/electron/main/github-update.ts`): it reads
main with the machine's own GitHub sign-in, checks that the commit is a ContBot that still carries this way of
updating and comes after the installed one, builds it from a clean export of that commit, backs the data up, and
swaps only when the person asks.

## Decision

**A compose file of its own.** `deploy/contbot/docker-compose.yml` runs Postgres and the app, whose image
(`CONTBOT_IMAGE`, `contbot:local`) is built on the machine and never pulled (`pull_policy: never`). It has no
`updater` service. The app is published on loopback unless `BIND_ADDRESS` names another address of the machine; the
database publishes no port. The usage report (`TELEMETRY`) and the upstream's outdated-server notice
(`SERVER_UPDATE_CHECK`) are off unless `.env` turns them on, and WhatsApp and the meeting bot are behind the
`whatsapp` and `meetings` profiles with their addresses empty. The upstream's `docker-compose.yml` stays as it is, so
merges from it stay clean.

**The machine reads main, the app shows it.** `UPDATE_SOURCE=host` makes the update view read the newest commit from a
`latest` file in the update folder (`FILES_DIR/.doug-update`) instead of a registry and GitHub's public compare
(`hostLatest` in `packages/engine/src/server-update.ts`). `deploy/contbot/contbot-update.sh`, run every minute by a
systemd user timer, writes it at most every 30 minutes and whenever the owner asks: main's commit with how far ahead
it is and its newest changes, or `commit: null` when main is not a descendant of what runs or doesn't carry
`deploy/contbot/` (the Mac's compatibility check). It keeps the repository's history in the install's `source.git`,
read with the machine's own GitHub sign-in.

**Only when the owner presses the button.** The app writes `request` as before; the script fetches main again, takes
only the commit the owner saw and only while main still offers it, builds it from `git archive` (with
`DOUG_COMMIT`, `DOUG_BUILT_AT` and the source offer's archive), dumps the database (the last 7 kept), asks the server
for its stopping point (ADR doug-0005), swaps the compose file and the image and waits for the app to be healthy. If
it isn't in 5 minutes, the compose file and the image before come back. The script of the new commit replaces itself
only after a healthy swap. `sh contbot-update.sh now` does the same without the button.

**Back after a restart.** A user unit (`contbot.service`, with the user's lingering) waits for Docker and for
`BIND_ADDRESS` to exist on the machine (a Tailscale address comes up after Docker) and runs `docker compose up -d`.

## Consequences

- A rollback after a migration runs the old image on the newer schema, as with the upstream's updater; the dump taken
  before the swap is the way back in full.
- The build runs on the server: minutes of CPU and a few GB of disk per version. The script keeps the running image and
  the one before, and removes older ContBot builds.
- Images ContBot doesn't build (WhatsApp, the meeting bot) still come from DougBot's registry when their profile is on.
- The upstream's install, image and updater are unchanged; this ADR applies only where `deploy/contbot/` is used.
