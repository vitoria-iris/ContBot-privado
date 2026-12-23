# The product's name is ContoBot

Status: accepted (2026-12-23)

## Context

The fork was written "ContBot" in the apps, the desktop identifiers and the folders a computer keeps. The name is
ContoBot. The app is not released, so the identifiers can still change, but computers that already run it hold a
database, files, keys and backups under the old spelling.

## Decision

- Everything a person reads, the desktop's `appId` (`app.contobot.desktop`), its product name, its link scheme and the
  data folders (`~/contobot`, `~/.contobot-runner`) say ContoBot. The apps' own server is `app.contobot.com.br`.
  Help pages, downloads and the relays stay at their current addresses until ContoBot has its own.
- What the old spelling wrote is still read: the server key's `CONTBOT_SECRET`, `contbot://` links, `-contbot.`
  versions, the "ContBot Local" signing certificate, desktop launchers, clone folders, `contbot:local` and
  `CONTBOT_BRANCH`.
- At its first start the desktop app takes the old folders over (`apps/desktop/electron/main/adopt-contbot.ts`):
  renamed, never copied or deleted, with a link left at the old path. Nothing moves while the old app, its server or a
  runner runs, or where both folders hold something. The server's `.env` is not rewritten.
- The `agentes`, `dougbot` and `Doug*` names inside the code, the stored data and the protocols stay, as before. A later
  change to any of them reads the old value and writes the new one.
- Licence and attribution (`NOTICE`, "Based on agentes.chat", copyright) do not change.

## Consequences

- The updater of an installation built before this refuses the new identifiers, so the first ContoBot is built and
  installed by hand, once.
- macOS treats it as another app: it asks for its permissions and the sign-in again.
- The old app stays in Applications until the person removes it. Opened again, it finds its data through the links.
- A backup is `contobot-<date>.tar.gz`; `agentes-<date>.tar.gz` ones are still listed and restored.
- Code taken from the upstream project needs its names adapted by hand.
