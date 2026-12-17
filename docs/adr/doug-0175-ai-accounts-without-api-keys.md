# doug-0175: AI accounts without API keys, from the CLI on a connected computer

Status: accepted, 14 December 2026; decisions 3 to 5 added the same day. This instance's own. Builds on
docs/adr/0041-claude-accounts-per-agent.md, docs/adr/0059-ai-accounts-belong-to-people.md and
docs/adr/0150-claude-sign-in-method-per-connection.md.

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
3. **One sign-in, then the agents.** *Added 14 December 2026.* In a shared workspace, connecting a plan went through
   Connect an AI, which is organized by agent: whose AI is it for, and one login per agent wherever one sign-in can't
   think for several. agentes.chat signs in once and picks the agents afterwards (its ADR 0059, addendum of
   2026-12-08). ContBot keeps its own account model, the AI Cockpit (docs/adr/doug-0171-surgical-plan-control.md:
   roles, order, allowed agents), and takes only that flow:
   - The Cockpit's "Entrar na VPS" (`ComputerLoginDialog`) signs in on a computer without choosing an agent, then
     opens the account's **Agentes** (`AccountAgentsDialog`). Every account the viewer owns has the same list among its
     actions in Settings, in place of "Usar para…", which gave the account to one agent at a time.
   - The list (`accountAgentRows` in `packages/client/src/lib/ai-accounts.ts`) holds the agents on the account's
     computer: the ones on it, checked, then the ones it may think for. That needs a sign-in made for all agents
     (`shared`) and signed in, and it serves the agent's owner (its own, or everyone's while "Quem usa" is everyone).
     The viewer must own or manage the agent. The Cockpit's allowed agents and an agent on the workspace's API key
     show locked, with the reason. The team's right hand keeps its own way to a plan.
   - Checking an agent is the agent's own brain setting (`setAgentBrain`), by its rules. Unchecking one is
     `POST …/ai-accounts/{accountId}/release` (`releaseAccountAgents` in `packages/engine/src/ai-account-agents.ts`,
     adapted from agentes.chat). It first answers a preview that changes nothing, which the screen shows before
     Confirmar. Then each agent goes where it would if the account were removed: the computer's own sign-in when that
     is its owner's, else the API. The account's owner or an administrator takes any agent off it, anyone else only
     agents they own or manage. Audited as `agent.brain` with `via: account`.
   - Not taken from agentes.chat: its three permissions per account and its order of use (they would replace the
     Cockpit's rules), and moving an unchecked agent to its owner's next account first. A later sync may bring them
     in with their own decision.
   - *Added 17 December 2026 (from DougBot's #665).* "Conectar conta" signs in on the computer the person chose, and
     never on another one or with another one's account: with several computers and none filtered, it asks which. It
     then offers the agents (`AccountAssignmentDialog`, none picked, "Agora não" leaves it for later). On the Cockpit
     each account has "Atribuir", which opens that same step again. In Settings, **Agentes** stays the one list, as it
     also takes agents off. Only an account for a single agent that nobody uses yet shows "Atribuir conta" there.
4. **A Claude sign-in says when it was refused, and why.** *Added 14 December 2026.* The Claude sign-in itself was
   already in place: `claude auth login` (or `claude setup-token` where each agent is an OS user) in the account's own
   folder (700, files 600), and the code the person pastes sealed in their browser to the runner's one-use key
   (`publicKey` from `begin`, `vault/seal.ts`), relayed and never kept. Two of its states needed more:
   - **Recusada.** A turn or task that the provider refused (`not_logged_in`) marked the login signed out at once,
     with no reason kept. Now a Claude login is tried once more first (`checkClaudeSignIn`: a `get_usage` that reads
     the folder's sign-in as it is now, refreshing it when due, in the account's one-at-a-time CLI chain). It answers:
     kept. Refused again, or the turn's own words say the sign-in ended: refused, and the folder's `.invalid` marker
     holds why (when, turn or task, HTTP status, cause, the CLI's words with tokens masked, whether it was tried
     again). The runner reports it (`RunnerAccountInfo.signedOut`, checked by `parseAccountSignOut`), the server keeps
     it in `machine_accounts.signed_out` (added by `EXTRA_COLUMNS`), and the account reads "Recusada hoje 10:44:
     <reason>. Entre de novo…" in Settings and on the phone's agent screen (`signedOutWhy`). The CLI's words go to the
     account's owner only, without the provider's JSON (`plainSaid` keeps
     its `message`, or leaves the HTTP status to speak); others see the HTTP status. Tokens and keys never refresh: still refused at once.
   - **Não verificado.** A look at the sign-in that says nothing for sure (`statusUnknown`, protocol 50) already left
     the account as it was; its note now opens with "Não verificado", and the usage list's chip says "Não
     verificado" in place of the "Saiu da conta" it kept from before (`PlanAccountInfo.unverified`, web and phone).
   - Usage and status probes end Claude Code with SIGTERM and kill it only 10 s later (`endTree`), so a refresh it
     started is saved; killed outright mid-refresh, the folder kept a refresh token the provider had already retired.
   Adapted from agentes.chat (its commit `fa5d135`, in `5ee4b6c`); the interface words are ContBot's.
5. **One line connects the computer and installs both CLIs.** *Added 14 December 2026.* This settles the second gap
   of the context. A connect link's line (`curl -fsSL <server>/i/<code> | sh`, Settings › Devices) installs Claude
   Code and Codex before the computer asks to join (`LINK_REQUIREMENTS` in `apps/server/runner/install-script.ts`).
   The pairing waits on a person; the CLIs don't, so they come first. Then the person's first sign-in finds the program
   there and never meets `not_installed`.
   - As root on Linux (`sudo`), they go to /usr/local/bin, on every agent's PATH in either mode, as `--requirements`
     already installed them. On a Mac, or as another user on Linux, they go to the person's `~/.local/bin`, which the
     runner looks in (`usualDirs`), and a CLI already on the PATH is kept. One that fails to install is a warning: the
     computer still connects, and the app's Instalar is still there.
   - `--requirements` no longer goes alone. Beside `--link`, `--enroll-file` or `--system` it installs what it names
     in the same run, before the computer connects. Alone it still stops after installing, which is what the self-host
     setup runs. `--requirements none` leaves the CLIs out of a link's line. It doesn't go with `--host-token-file`:
     the setup asks about the requirements in a step of its own.
   - The Windows line (`irm …/ps | iex`) installs neither: the app's Instalar does that there.

## Consequences

- An older server reads `not_installed` like `internal`, as before. An older runner reports no reason: the account reads
  as signed out, as before.
- A link's line downloads more on a computer without the CLIs: Anthropic's installer and Codex's release package, each
  checked as `--requirements` checks it.
- Code adapted from agentes.chat for this work is listed in `THIRD_PARTY.md` at the repository's root.
