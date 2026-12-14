# Code adapted from other projects

ContBot is a fork of DougBot, itself a fork of agentes.chat (AGPL-3.0-only, `NOTICE`). The code it inherited through
those forks is covered by `NOTICE`. This file lists the code brought in afterwards from agentes.chat, file by file,
with the commit it came from and what changed. Each such file says so at its top. Marks, logos, product names and
interface text of agentes.chat are never copied: the interface is ContBot's.

Source: https://github.com/agentes-chat/agentes-chat

## AI accounts without API keys (docs/adr/doug-0175-ai-accounts-without-api-keys.md)

Reference commit: `5ee4b6ca90b7a1790af1150f9c1992ea9b13cd1f` (`5ee4b6c`).

The modules of this feature are already in ContBot through the fork, under `NOTICE`: `apps/server/runner/accounts.ts`,
`account-brains.ts`, `plan-usage.ts`, `cli-install.ts`, `install-script.ts`, `packages/adapters/src/machine-protocol.ts`,
`packages/engine/src/machine-accounts.ts`, `claude-auth-policy.ts`, `vault/seal.ts`,
`apps/server/src/routes/machines.ts`, `apps/server/src/routes/app/machine-accounts.ts`,
`apps/web/src/components/ai/AddAccountFlow.tsx`, `ConnectAiSteps.tsx`, `CliMissing.tsx`, `AiAccounts.tsx` and
`packages/client/src/lib/ai-accounts.ts`.

| Stage | File in ContBot | From agentes.chat at `5ee4b6c` | What changed |
|---|---|---|---|
| 1. Runner: missing CLI | — | — | Nothing copied: `not_installed` from the runner to the screen is ContBot's own code. |
| 4. Installer: both CLIs with the link | — | — | Nothing copied: installing Claude Code and Codex in the same run as the pairing (`LINK_REQUIREMENTS`, `read_requirements`, `get_requirements` in `install-script.ts`) is ContBot's own code. It reuses the fork's `install_claude` and `install_codex`. |
| 3. One sign-in, then the agents | `packages/engine/src/ai-account-agents.ts` | `packages/engine/src/ai-accounts/agents.ts` | Moved out of the `ai-accounts/` module, which ContBot doesn't have. Who may take an agent off: the account's owner or an administrator (agentes.chat reads its "Gerenciar" permission). The agent goes to the computer's own sign-in or the API, never to its owner's next account (`releaseAgents` without `next`), so the result names no account. Imports from `@dougbot/*`. |

The rest of stage 3 is ContBot's own code: `AccountAgentsDialog` (`apps/web/src/components/ai/AccountAgents.tsx`), `accountAgentRows` (`packages/client/src/lib/ai-accounts.ts`), the route `POST …/ai-accounts/{accountId}/release` and the client's `releaseAccountAgents`. They follow the flow of agentes.chat's account "Agentes" page without copying its code or its words.
