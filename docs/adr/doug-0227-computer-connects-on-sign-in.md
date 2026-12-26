# doug-0227: This computer connects by itself when a person signs in

Status: accepted (2026-12-25). This instance's own. Replaces the card after sign-in of ADR 0165 §2; the rest of
ADR 0165 (the defaults, pair links, Prepare this Mac) stays.

## Context

A person who made an account on a server from the desktop app found no computer among their devices. The app asked
once, with a card ("Let {{org}}'s agents use this {{device}}?"), and nothing connected without its Allow. The card also
got lost: when the app restarted between opening the server and signing in, when a runner was still starting, and
after a pairing that failed, it never came back.

The server the app runs on this computer already connects it with no question (`host-sync.ts`).

## Decision

1. **No card.** Signed in to a workspace, or having made one, on any server elsewhere, the app connects this computer to
   it (`startAutoPair` in `apps/desktop/src/control/auto-pair.ts`, run by the popover's window, which starts with the
   app). A workspace counts once its onboarding is over, and only where the person may connect computers.
2. **What it gives** is what Allow gave: the tools of ADR 0165 §7 (commands, the browser, Claude Code, Codex; no
   folder), for that person's own agents only (the server's default audience), and Open at login.
3. **The person is told.** On a Mac with permissions left to give, Prepare this Mac opens, saying which workspace it
   connected to, with the computer's internet switch (ADR 0237). Elsewhere, and on a Mac with everything on, a system
   notification says it and where to change it.
4. **Once per workspace.** What was connected, by the app or by hand, is kept (`autoPair`), so a computer the person
   disconnects stays disconnected; so does one that got Not now on the old card. Preferences › This computer still
   connects it with a click.
5. **An app updated to this version changes nothing by itself**: the workspaces already signed in to are left as they
   were. New sign-ins and new workspaces connect.
6. **Nothing is lost**: what was seen is kept across starts, a starting runner is waited for, and a try that failed goes
   again after 5 s, 30 s, 2 min and 10 min, then at the next start.
7. **One pairing at a time.** Two at once would share the one home left unpaired, so the site's This computer waits for
   the app's own, and the reverse (`hold`).
8. **The popover's reach stays narrow**: it gets `pair_confirm`, which only confirms a pairing code of this computer's,
   never `site_fetch`.

## Consequences

- Signing in to a server now lets that server's agents, the person's own, run commands on this computer without a
  question first. Someone who signs in to a server they don't trust is exposed to it; the notice and Preferences are
  the way back. This was the owner's choice, for a team that installs its own servers.
- A browser can't connect the computer it runs on: with no app there, the connect dialog's ways stay.
- A server on this computer that the app doesn't run (Docker, say) is still connected by its own setup
  (`--computer yes`), not by the app.
