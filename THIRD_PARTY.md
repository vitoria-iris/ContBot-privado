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
