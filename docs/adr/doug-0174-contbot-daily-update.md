# doug-0174: ContBot updates itself every day, from its own branch

Status: accepted, 14 December 2026. This instance's own. Amends docs/adr/doug-0063-update-from-the-app.md for this fork.

## Context

ContBot is a fork of DougBot and publishes no image. The owner's update button of doug-0063 compares the server with
DougBot's published image (`UPDATE_IMAGE`) and its machine updater pulls that image, so on a ContBot server it would
offer, and install, DougBot. The Compose file also ran DougBot's image by default. The Mac app already builds ContBot
from GitHub's `main` (`apps/desktop/electron/main/github-update.ts`), but only when someone presses its button.

The owner wants the update inside the app, working the same whatever hosts it, and on by default once a day.

## Decision

1. **The server builds from Git.** `docker-compose.yml` runs `contbot:local` (`pull_policy: never`).
   `deploy/update/doug-update.sh` lives in the checkout. `install` builds the checkout's commit, starts the services
   and turns on its timer. Each update fetches the branch (`CONTBOT_BRANCH`, `main` by default) with the checkout
   owner's own Git access, builds the new commit from a `git archive` of it (the checkout is never changed), backs the
   database up, waits for the stopping point, swaps, and goes back to the old image when the new one isn't healthy.
   A failed build changes nothing.
2. **The updater says what is new.** It still meets the server through the files of doug-0063 in
   `FILES_DIR/.doug-update`. Its heartbeat (`agent`) now says `source: "git"`, and once an hour it writes `source`:
   `{ at, commit, behind, changes }`. With a Git updater, `serverUpdateView` reads `latest` and the changes from there,
   and asks neither a registry nor GitHub. `UPDATE_IMAGE` no longer has a default and is read only when set.
3. **The daily update.** The schedule is the installation's: `instance_telemetry.auto_update` (on by default),
   `auto_update_at` (`"10:00"`) and `auto_update_day` (the last day looked at). The clock is always Brasília's
   (`America/Sao_Paulo`), whatever the machine's time zone. `runDailyUpdate` (`packages/engine/src/auto-update.ts`)
   runs every minute from `apps/server/src/daily-update.ts`. From the hour to two hours after it, it spends the day in
   one statement, so only one replica looks. It then leaves the same request as the button, and only when there is
   something new, the updater answers and nothing is already under way. A server that was down at the hour updates
   when it is back that morning, not at night.
4. **One place to set it.** `GET /api/app/auto-update` is read by everyone signed in. `PUT` is for the installation's
   pinned owner, the same one who has the button. The web shows it in Configurações › Geral ("Atualização
   automática", `AutoUpdateCard`), only to that owner.
5. **The desktop app follows the same schedule.** The page hands the server's schedule over with its `contbotUpdate`
   ask. The app keeps it (`contbot-daily-update.json`), defaulting to on at 10:00 before any page has said otherwise,
   and checks the clock every minute (`apps/desktop/electron/main/daily-update.ts`, which repeats the engine's rules
   because the app can't load the engine). At the hour it looks at `main` again, skipping the day-old cache, and runs
   `githubUpdate({ unattended: true })`. That run asks nothing, and what would be a dialog becomes a notification.
6. **Windows** gets the same button and schedule in a separate change, since its build differs from the Mac's.

## Consequences

- A ContBot server never offers or installs DougBot's image. Installing it means cloning the repository, writing
  `.env`, and running `sudo sh deploy/update/doug-update.sh install` (SELF_HOSTING.md, "Updates from the app").
- Every installation updates itself once a day unless its owner turns it off. The stopping point, the backup and the
  way back keep that safe. Agents may still wait up to 15 minutes for the swap.
- The Easypanel deploy webhook of an earlier draft is gone: the app doesn't lean on one hosting panel.

## Addendum, 20 December 2026

The Mac menu and the daily check read the installed revision directly from the app and compare it with
`vitoria-iris/ContoBot` on GitHub. Previously even reading the installed revision required a development checkout
in one of two folders. A missing folder produced the same message as a GitHub access failure.

When the revisions differ, the app keeps the full commit history in a bare Git repository (`github-update.git`
under its own data folder). A filtered fetch gets file contents on demand. This preserves the ancestry check and
build count without downloading every historical file. The build uses a temporary archive of the exact revision
offered. A developer can move or remove a working copy without affecting updates.

## Addendum, 21 December 2026

The server no longer builds from Git on the machine. GitHub Actions publishes `ghcr.io/vitoria-iris/contobot`
once a day at 08:00 Brasília (`.github/workflows/publish-image.yml`), tagged `latest` and `sha-<commit>`.
`docker-compose.yml` runs that image. `deploy/update/doug-update.sh` pulls it. `UPDATE_IMAGE` defaults to it, so
the owner's button and the 10:00 update see only what that day's image holds, not every commit on `main`.

The Mac app is not published there: it still builds on the person's Mac (`githubUpdate`). An image of this
machine (`contbot:local`) still builds from Git, for a developer who wants that. A Git updater already installed
(`agent.source: "git"`) keeps building until its compose file and `.env` name the published image.

A private repository creates a private GHCR package. After the first publish, make the package public so servers
can pull without a token, or set `GHCR_TOKEN` in `.env`.
