# ADR doug-0137: Coding Agents as Engineering Orchestrators over Headless T3 Code

- Status: Accepted
- Date: 2026-12-05

## Context

DougBot's coding agents (`@junin` and role-based programmers matching `isCoderRole`) previously ran software tasks directly through single-shot commands or individual CLI turns. Meanwhile, open-source T3 Code (`pingdotgg/t3code`) provides structured multi-session orchestration over MCP: isolated git worktrees, project registration/cloning, parallel multi-model sub-threads (`delegate_task` inside T3 Code), pending user-question handling, and PR/CI inspection.

Two constraints shaped the design:
1. **Zero desktop or mobile binary rebuilds**: Desktop (`apps/desktop/`) and mobile (`apps/mobile/`) apps must not be modified or rebuilt. Everything ships through `apps/server`, `@dougbot/adapters`, `@dougbot/engine`, and the runner bundle (`dougbot-runner.mjs`).
2. **Automatic reuse of DougBot AI accounts**: Users already authenticate Claude Code (subscriptions, setup-tokens, Coding Plans), Codex, Antigravity/Gemini, OpenCode, and Cursor inside DougBot (`machine_accounts`), with strict workspace/owner privacy (`ADR 0059 §3`). Users must never re-authenticate inside T3 Code.

## Decision

1. **Runner protocol 78 (`T3_CODE_PROTOCOL = 78`)**:
   - Add `t3.status`, `t3.call`, and `t3.stop` ops to `packages/adapters/src/machine-protocol.ts`, alongside `T3_CODE_ALLOWED_TOOLS` (23 curated orchestration, thread, project, worktree, PR read/create, and CI log/rerun tools — excluding destructive or host-wide admin tools such as `t3_project_delete`, `t3_environment_preferences_update`, `t3_theme_set`, `request_secret`, and `pull_request_merge`).
   - Bump `MACHINE_PROTOCOL_VERSION` to `78`. Older runners (`protocol < 78`) omit `t3_*` tools in `createT3CodeToolSource`, so coding agents fall back gracefully to `run_code`, `start_task`, and browser tools.

2. **Runner-managed headless T3 Code (`apps/server/runner/t3-code.ts`)**:
   - Locate `t3` on `PATH` / `T3_CODE_BIN` / local bins or install non-root on demand into the runner's tools cache (`npm install --prefix <toolsDir> t3@latest` or `bun add`).
   - Mirror authorized DougBot accounts into `<agentWorkspace>/.t3-code/userdata/settings.json` (`0600`) under `dougbot-*` `providerInstances` entries (`claudeAgent`, `codex`, `antigravity`, `opencode`, `cursor`), skipping `grok` (no T3 Code driver) and system-mode shared host Claude logins (`hosted`). Strip ambient host keys (`withoutSignIns`) from spawned `t3 serve` environments so mirrored instances stay authoritative.
   - Start one isolated loopback `t3 serve --base-dir <dir> --host 127.0.0.1 --port <ephemeral>` per active agent, authenticate via pairing code + PKCE `S256` OAuth (`/oauth/mcp/register`, `/oauth/mcp/decision`, `/oauth/mcp/token`), and speak Streamable HTTP JSON/SSE MCP with single-retry `401`/`404` recovery.
   - Hold the per-agent mutex only around server lifecycle/auth (not across long `tools/call` waits) so mid-run `steer` and `read` calls never deadlock behind `t3_thread_wait`.
   - Enforce `t3Grants` stripping + resolution inside `Supervisor.run` for system-mode multi-UID isolation.

3. **Engine integration & orchestrator playbook (`packages/engine/src/t3-code/`)**:
   - Eligibility (`eligible.ts`): `@junin`, `houseTemplate === "junin"`, or `isCoderRole(agent.role)`.
   - Privacy (`accounts.ts`): mirror only `status = "active"` rows in `machine_accounts` visible to the requester (`serves !== "owner"` or matching `createdBy`), ordered by `useOrder` ASC NULLS LAST.
   - Tool source (`tools.ts`): expose `t3_status`, `t3_capabilities`, `t3_ensure_project`, `t3_launch_thread`, `t3_send_thread`, `t3_wait_thread`, `t3_read_thread`, `t3_interrupt_thread`, and `t3_call` under `SANDBOX_SCOPE`, framing untrusted thread/PR/CI content with `untrustedBlock` and logging metadata-only `audit_log` rows.
   - Playbook (`playbook.ts`, injected in `context.ts` and prioritized in `cli-session/lean.ts`): hybrid clarify-then-spec refinement (including cleanup of casual/voice prompts), observability-first debugging (MCP/CLI logs, Datadog/Sentry/GitHub/CI before coding), 3-tier model routing (fast/cheap workhorse -> balanced -> frontier audit), parallel worktrees with live `say_now` checkpoints and mid-loop `steer`, real build/test + independent fresh QA thread + live DougBot browser QA on UI/web flows.

## Consequences

- Coding agents deliver higher reliability across multi-file features, bug fixes, and refactors while reusing existing DougBot accounts and runner security boundaries.
- Desktop and mobile apps remain untouched; older runners degrade smoothly without errors.

## Addendum 2026-12-13: the person's own T3 Code

People who already use T3 Code want the coding agents' threads in that app: a request made in a DougBot chat should open a thread they can follow, steer and answer in T3 Code itself, beside their own. T3 Code runs on any computer and can be reached online, so the only requirement is that it is running and reachable.

- **A required parameter, no default.** `dougbot-runner t3 use <argument>` names it, and nothing is assumed about where T3 Code is (no home folder, port, platform or computer). Two forms:
  - **A pairing link, on any computer online**: the link T3 Code prints (`t3 pair`, or its "pair a device"; `https://host/pair#token=…`, or the address with `--code`). The runner trades the one-use code at once through the same PKCE flow as the headless instance (`pairWithT3`) and stores the address with the bearer token and its expiry in its config (mode 600, like the machine token; never printed, never in `config.get`, which gives only `t3CodeUrl`). Over the internet only `https` is taken (`t3UrlRefusal`): plain `http` only on this computer, a private network or a tailnet (100.64.0.0/10), since a token on the wire would give the agents' access to whoever reads it. The token lasts what T3 Code grants an MCP client (30 days today) and can't be renewed here: when it expires or is revoked there, the tools answer `tool_missing` with "pair again", and nothing is re-paired behind the person's back.
  - **A data folder, on this computer**: the folder `t3 --base-dir` takes (holding `userdata/`), also settable through `config.set`'s `t3CodeDir`. The runner reads where T3 Code listens from `<baseDir>/userdata/server-runtime.json`, which T3 Code rewrites at each start, so a new port is followed at the next call; only a loopback address is taken. It pairs by itself (`t3 auth pairing create --base-dir <baseDir> --label "DougBot agents"`), so its sessions renew without the person.
- `t3 off` (or `t3CodeDir: null`) goes back to the headless instance; `t3 status [--json]` says which is used, whether it answers and until when a link lasts. The daemon reads the setting on every request, so a change applies without a restart.
- **The person's T3 Code is theirs.** Nothing is mirrored into its settings: threads run on the AI accounts signed in there (`capabilities`), `syncedProviders` is empty, and `t3.status` says `external: true` (and `remote: true` for a link), which the playbook reads to tell the agent its threads are visible to the person. The token T3 Code grants an MCP client covers orchestration, settings and source control; the tool allowlist (`T3_CODE_ALLOWED_TOOLS`) is unchanged. Each agent keeps one MCP session, with no idle stop; the sessions show in T3 Code as `dougbot-runner`, where the person can revoke them.
- **When it isn't reachable**, the tools answer `tool_missing` with what to do (open T3 Code, check it is online, pair again), and the agent falls back as for any missing tool.
- **Where it doesn't apply.** System mode refuses it (`t3CodeDirRefusal`): agents are their own OS users there and the worker keeps the headless instance. On Linux the runner's box (doug-0108) reaches neither a folder of the person's nor this computer's loopback or private networks: a T3 Code there is linked by its `https` address, or the box is turned off.
