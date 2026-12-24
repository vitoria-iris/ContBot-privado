# ContoBot's own addresses, and installing from the repository

Status: accepted (2026-12-24). Amends doug-0222 (help pages and downloads at the old addresses) and doug-0055 (the
usage report's default address).

## Context

The product is ContoBot, but its help pages, downloads and usage report still pointed at the original project's site,
and the documents told people to install with its installer, which installs DougBot.

## Decision

- Help pages, the download page and the desktop app's updates are at `https://app.contobot.com.br` (`BRAND_SITE`).
- The usage report's default address is `https://painel.contobot.com.br/v1/report` (`TELEMETRY_URL`). The report stays
  off by default.
- A server is installed by cloning the repository and running `deploy/update/doug-update.sh install`, as the README
  says. The documents no longer give the original installer's command.
- The ContoBot Cloud is said to be coming, not open by invitation: there is none yet.
- The relays (sign-in, wallet, connectors, Jev, Marketplace, push, server version, feedback), the optional services'
  images, and `install.sh` with `packages/setup` stay as they were until ContoBot has its own.

## Consequences

- These addresses are used before they exist. Until `app.contobot.com.br` and `painel.contobot.com.br` are published,
  the apps' help and download links don't open, the desktop app finds no update, and a usage report that was turned on
  is not received.
- The mobile app's default server is unchanged.
