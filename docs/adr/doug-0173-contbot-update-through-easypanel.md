# doug-0173: ContBot's update button deploys through Easypanel

Status: accepted. This instance's own. 2026-12-14. Changes, for a server Easypanel builds, docs/adr/doug-0063-update-from-the-app.md
(the owner's update button).

## Context

ContBot runs in production as an Easypanel app built from the Dockerfile of its private repository's main. Easypanel
updates it with its **Deploy** button: it builds the branch again and swaps the app. The upstream's update button
can't do that: it compares the server with DougBot's published image and hands the swap to a script on the machine,
and neither exists here. The owner wants to update from inside the app, whenever the use of the day allows it,
without opening Easypanel.

Easypanel gives each app a deploy webhook (an address with a secret token that starts a deploy) and puts the commit
it built from in the app's environment as `GIT_SHA`. The app's service is on Easypanel's own Docker network, where
the panel answers.

## Decision

**What runs and what is newer.** `GIT_SHA` is read as `DOUG_COMMIT` when the image doesn't say its commit. The newest
commit of `UPDATE_BRANCH` (`main`) of `SOURCE_URL` is read from GitHub's API with `UPDATE_GITHUB_TOKEN` (a read-only
token: the repository is private), at most every 10 minutes while the owner's app asks, with the compare's commits
(merges left out) as what changed (`branchLatest` in `packages/engine/src/server-update-deploy.ts`).

**The swap is Easypanel's.** With `UPDATE_DEPLOY_HOOK` set, the owner's button (`/api/app/server-update`, still only
the installation's pinned owner) calls the webhook once when pressed, and only when the branch has a newer commit and
no deploy is under way. The state is kept in the update folder of `FILES_DIR` (`status`), which survives the restart:
`updating` until the new server answers with the commit it was asked for (`done`), `failed` when the webhook refuses
or 45 minutes pass without it. The view says `via: "easypanel"`, and the dialog says what Easypanel does instead of the
upstream's backup and rollback, which don't happen here.

**Nothing else changes.** Without `UPDATE_DEPLOY_HOOK` the button is the upstream's. The webhook and the token are
secrets of the configuration: never in an answer, a log or a client.

## Consequences

- Easypanel stops the old container itself: a run in progress gets the drain on SIGTERM, not the stopping point of
  ADR doug-0005. The dialog says agents may be cut off.
- No database backup is taken by the button; Easypanel's own backups of the database service are the way back.
- A build that fails leaves the old app running; the button then says the update failed and can be pressed again.
- The token is the only credential the app holds for GitHub, and it reads one repository.
