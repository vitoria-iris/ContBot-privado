# doug-0175: AI accounts without API keys, from the CLI on a connected computer

Status: accepted, 14 December 2026. This instance's own. Builds on docs/adr/0041-claude-accounts-per-agent.md,
docs/adr/0059-ai-accounts-belong-to-people.md and docs/adr/0150-claude-sign-in-method-per-connection.md.

## Context

ContBot inherits the AI accounts of ADR 0041, 0059 and 0150. A person connects their own Claude (Pro/Max) or ChatGPT
(Plus/Pro) plan with no API key. The coding CLI signs in on a connected computer: `claude auth login` (or
`claude setup-token` when each agent is an OS user) and `codex login --device-auth`. Each account has its own folder.
The server keeps only facts about the account: email, plan and status.

Two gaps showed up when ContBot's clients connected their plans:

1. When the CLI wasn't on the computer, the runner failed the sign-in's `begin` with `internal`. The server answered
   `machine.internal` (503), and the apps showed a generic "the computer couldn't start the sign-in". The person
   didn't learn that the program was missing, or that the app installs it.
2. The installer installs Claude Code and Codex only with `--requirements`, which goes alone. The first install
   therefore takes two commands. This part is decided in an addendum when it ships.

## Decision

1. **A missing CLI has its own code all the way to the screen.** The runner fails `account` `begin` with the
   `MachineErrorCode` `not_installed` when the CLI's process found no program. A CLI that is there but shows no
   sign-in link stays `internal`. `beginAccountLogin` (`packages/engine/src/machine-accounts.ts`) turns it into
   `ConflictError` `account.not_installed` (`cliMissing`). That function also reads an older runner's fixed sentence
   ("… is not installed on this computer."). The half-started sign-in is canceled and its row removed, as with every
   failed begin.
2. **The way on is installing it.** The web's add-account flow (`AddAccountFlow.tsx`) shows `CliMissing` in place of
   the failure line, for a begin refused with `account.not_installed` and for a sign-in that ended `not_installed`.
   `CliMissing` already offers one-click installation through `cli.install` to whoever connected the computer. It
   shows the plain line where nobody installs from the app (the workspace's own managed computer, a CLI with no
   installer).

## Consequences

- An older server reads `not_installed` like `internal`, as before.
- Code adapted from agentes.chat for this work is listed in `THIRD_PARTY.md` at the repository's root.
