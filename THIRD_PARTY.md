# Code adapted from other projects

ContoBot is a fork of DougBot, itself a fork of agentes.chat (AGPL-3.0-only, `NOTICE`). The code it inherited through
those forks is covered by `NOTICE`. This file lists the code brought in afterwards from agentes.chat, file by file,
with the commit it came from and what changed. Each such file says so at its top. Marks, logos, product names and
interface text of agentes.chat are never copied: the interface is ContoBot's.

Source: https://github.com/agentes-chat/agentes-chat

## AI accounts without API keys (docs/adr/doug-0175-ai-accounts-without-api-keys.md)

Reference commit: `5ee4b6ca90b7a1790af1150f9c1992ea9b13cd1f` (`5ee4b6c`).

The modules of this feature are already in ContoBot through the fork, under `NOTICE`: `apps/server/runner/accounts.ts`,
`account-brains.ts`, `plan-usage.ts`, `cli-install.ts`, `install-script.ts`, `packages/adapters/src/machine-protocol.ts`,
`packages/engine/src/machine-accounts.ts`, `claude-auth-policy.ts`, `vault/seal.ts`,
`apps/server/src/routes/machines.ts`, `apps/server/src/routes/app/machine-accounts.ts`,
`apps/web/src/components/ai/AddAccountFlow.tsx`, `ConnectAiSteps.tsx`, `CliMissing.tsx`, `AiAccounts.tsx` and
`packages/client/src/lib/ai-accounts.ts`.

| Stage | File in ContoBot | From agentes.chat at `5ee4b6c` | What changed |
|---|---|---|---|
| 1. Runner: missing CLI | — | — | Nothing copied: `not_installed` from the runner to the screen is ContoBot's own code. |
| 2. Claude sign-in refused, with why | `apps/server/runner/accounts.ts`, `plan-usage.ts`, `exec.ts`, `handlers.ts`, `brain.ts` | same paths | From agentes.chat's commit `fa5d135` (in `5ee4b6c`): a refused Claude login is tried once more (`checkClaudeSignIn`) and its `.invalid` marker keeps why; probes end with `endTree`. `AUTH_TEXT` moved from `brain.ts` to `accounts.ts`. Imports from `@dougbot/*`. |
| 2. | `packages/adapters/src/machine-protocol.ts`, `packages/db/src/schema/machines.ts` | same paths | `AccountSignOut`, `parseAccountSignOut`, `RunnerAccountInfo.signedOut`; the column `machine_accounts.signed_out`, made by `EXTRA_COLUMNS` in `packages/db/src/client.ts` instead of a numbered migration. |
| 2. | `packages/engine/src/machine-accounts.ts`, `apps/server/src/routes/app/schemas.ts`, `packages/client/src/api/types.ts`, `packages/client/src/lib/ai-accounts.ts` | same paths | The view's `signedOut` (the CLI's words to the owner only) and `signedOutWhy`. ContoBot has no `signInNote`: the web's account row (`AiAccounts.tsx`) and the phone's agent screen (`AgentAiScreen.tsx`) call `signedOutWhy` themselves. Words are ContoBot's ("Recusada…", "o provedor recusou o login"). `plainSaid` (the CLI's words without the provider's JSON) and the usage list's "Não verificado" chip (`PlanAccountInfo.unverified`) are ContoBot's own code. |
| 2. | `apps/server/test/runner/accounts.test.ts`, `fake-account-cli.mjs`, `apps/server/test/machine-accounts.test.ts`, `packages/engine/test/machine-accounts.test.ts`, `packages/adapters/test/account-sign-out-protocol.test.ts` | same paths | The commit's tests; the fake CLI gains the usage probe ContoBot's fake lacked. |
| 3. One sign-in, then the agents | `packages/engine/src/ai-account-agents.ts` | `packages/engine/src/ai-accounts/agents.ts` | Moved out of the `ai-accounts/` module, which ContoBot doesn't have. Who may take an agent off: the account's owner or an administrator (agentes.chat reads its "Gerenciar" permission). The agent goes to the computer's own sign-in or the API, never to its owner's next account (`releaseAgents` without `next`), so the result names no account. Imports from `@dougbot/*`. |
| 4. Installer: both CLIs with the link | — | — | Nothing copied: installing Claude Code and Codex in the same run as the pairing (`LINK_REQUIREMENTS`, `read_requirements`, `get_requirements` in `install-script.ts`) is ContoBot's own code. It reuses the fork's `install_claude` and `install_codex`. |

The rest of stage 3 is ContoBot's own code: `AccountAgentsDialog` (`apps/web/src/components/ai/AccountAgents.tsx`), `accountAgentRows` (`packages/client/src/lib/ai-accounts.ts`), the route `POST …/ai-accounts/{accountId}/release` and the client's `releaseAccountAgents`. They follow the flow of agentes.chat's account "Agentes" page without copying its code or its words.

## The browser extension's risk check (docs/adr/doug-0228-extension-for-accounting-and-the-store.md)

Reference commit: `8cb9f8d556` (`8cb9f8d`).

| File in ContoBot | From agentes.chat at `8cb9f8d` | What changed |
|---|---|---|
| `apps/extension/src/risk.ts` | `apps/browser-extension/src/risk.ts` | Kept: how a name is normalized (`words`), and the words for paying, giving access, disclosing, destroying, a general yes and a way out. ContoBot's own: the accounting words, the levels by mode, keys, unnamed and framed targets, the key a yes is good for. |
