# ContoBot

A Slack/Teams-style workspace where people and AI agents work together. This file is for contributors and their coding agents: the engineering rules and where things live. Start with `README.md`, `CONTRIBUTING.md` and `SELF_HOSTING.md`; architecture decisions are in `docs/adr/`.

Product name in code and docs: **ContoBot** (the fork of DougBot, which is a fork of agentes.chat: `NOTICE`). Package scope `@contobot/*`. The `Doug*` names in code, the `DOUG_*`/`DOUGBOT_*` variables, the `.doug-update` folder, `dougbot.app` and the older ADRs keep the original project's name on purpose, because installations, updates and stored data depend on them. Anything a person reads says ContoBot. The product has its own design system (`docs/design`): buttons, inputs and icons are all original, so reuse its components instead of generic ones.

## Start on the current version (every session, every model)

There is one version of the app: `origin/main`, what production runs. A session that edits an older checkout rebuilds an old UI and breaks the app.

1. Before the first edit or screenshot: `git fetch origin && git rev-list --count HEAD..origin/main`. It must print 0 for new work.
2. Never work in the main checkout of the repository: it only follows `main`. Each task has its own worktree and branch: `git fetch origin && git worktree add <folder> -b <branch> origin/main`. Two sessions never share one.
3. Work already under way is brought up to date (`git merge origin/main`) before its next change, its screenshots and its push. In a UI conflict, `main` wins.
4. Screenshots and previews come from that worktree, never from a server another checkout started.
5. The same holds for the subagents and delegates a session starts: give them its worktree.

## Before the first edit

1. Be on today's `main` (above), even for a one-line change.
2. The change touches anything a person sees in `apps/web`, `apps/mobile`, `apps/desktop` or `packages/ui`, even as one item of a larger feature: load the `ui-polish` skill (`.claude/skills/ui-polish/SKILL.md`) before you write the first of it.
3. Find the area in the Map, `docs/agents/map.md`: one line per area with its files, its ADR and the rules only that area has. Search it for the words of the request in English and Portuguese (`grep -n -i "drive\|pasta" docs/agents/map.md`), never read it whole.
4. A bug is seldom in one place. Before you fix it, search for the same rule in the siblings (the other providers, cards, tools) and in each app's own copy (web, phone, desktop, extension), fix every one that is wrong the same way, and say in your answer which ones you changed.

## What goes along with a change

- **A text a person reads**: a string of its surface (`packages/i18n`, or `src/i18n` of the phone and the desktop), in English, pt-BR and the 12 other languages, in the same change (`bun run i18n:missing <code>`, then `i18n:apply`).
- **A refusal with a new code**: its words too, in the same change: the code in `KNOWN` (`packages/client/src/lib/errors.ts`) pointing at a string in every language. Without it people read "something went wrong".
- **Text brought from DougBot or agentes.chat**: says ContoBot wherever a person reads it (screens, emails, help, docs); variables, commands, headers and addresses keep their names.
- **A new table of a workspace**: `org_id`, how a server that already exists gets it (a migration, or `EXTRA_COLUMNS` in `packages/db/src/client.ts`), and its place in one list of `packages/engine/src/workspace-reset.ts`.
- **A new environment variable**: `packages/config/src/schema.ts`, then `bun run docs:env`.
- **A new area, or one that moved**: its line in `docs/agents/map.md`, not here, and so does a Map line that comes with work from the original project. This file is read whole on every turn of every session: it holds only what every change needs.
- **A database query**: Drizzle's operators come from `@contobot/db`, never `drizzle-orm`.
- **Text from outside** (a page, a message, a file) reaches a model only through `untrustedBlock` (`packages/engine/src/untrusted.ts`).
- **A check on what a person may do**: `can(membership, key)`; on one agent, `packages/engine/src/audience.ts`, never the workspace's key alone. "Who can see or edit this" on a screen is `AccessDialog` (web) or `AccessList` (phone), not a new list.
- **A new top-level file or folder**: `INCLUDED` or `LEFT_OUT` in `scripts/source-offer.ts`.
- **Values the compiler can't prove**: narrow them or give a fallback. The lint refuses `value!`, in tests too.

## No GitHub CI in this fork: the local gate

GitHub Actions is off in this fork to save cost: no workflow runs on a pull request, and none is to be turned back on or edited (`.github/workflows` stays as the upstream has it). Where this file or `CONTRIBUTING.md` says "CI runs" or "CI type-checks", read the local gate:

- Run `bun run verificar` (`scripts/verificar-pr.ts`) in the branch's worktree before opening or updating a pull request, and again on an up-to-date `main` right after its merge: there the commit already is `origin/main`, so the gate compares it with the commit before (its first parent) and tests what the merge brought on top of what `main` already had. `--base <commit>` picks another starting point, such as the `main` from before several merges. `bun scripts/verificar-pr.ts --repo <worktree>` checks another worktree.
- It compares the branch with `origin/main` (merge-base) and runs only what the branch touched: typecheck of the changed packages and their dependents, one at a time; Biome on the changed files; `check:boundaries`; `i18n:missing` per language when the branch touches strings; the changed test files and the ones that import a changed file, one file at a time. Never the whole suite.
- Each failure runs again on `origin/main` in a clean temporary worktree and reads as a regression (the branch only, or more errors than `main`) or as already failing on `main`. Failures that `main` already has are not fixed in the branch. A check that dies on both sides (memory, the 5-minute limit) reads as inconclusive.
- It exits 1 only on a regression. `--markdown` prints the result for the pull request: it goes in the pull request's body.

## Stack

Bun + Hono + Drizzle on the server, Vite + React + TanStack on the web, Bun's native WebSocket, Better Auth (ADR 0011). PostgreSQL is the only required dependency (ADR 0005).

Licensing: AGPL-3.0-only for everything public, outside contributions under the same license and the contributor license agreement (`CLA.md`, ADR 0180), no `ee/` directory (ADR 0002). `packages/setup` (`@contobot/setup`) is the one MIT package. Self-hosting is docker-compose and free (`SELF_HOSTING.md`); agentes.chat Cloud runs this same image, configured by env vars. Any external service is optional, switched on by an env var behind an interface or module (swappable adapters).

## Concepts

- Organization (multi-tenant): everything has an `org_id`. The organization's context goes into every agent's prompt.
- Agent: role, instructions, model, credential, connectors and scopes, budget, responsible person.
- Provider credentials live at the organization level, encrypted; an agent points at one (or at the platform key).
- Router: a cheap, fixed model decides who answers (0 to 2 agents). It never grants permissions.
- Connectors in two layers: the organization connects an MCP server once; each agent gets a subset of its scopes.
- Sensitive actions (merge, deploy, rollback) become a human approval request in the chat, except for an agent whose Approvals are set to "Nunca perguntar" (Never ask), which asks for nothing, and for a kind of action a person approved for good with "Aprovar sempre" (ADR 0173).
- Issues, Drive (reports, org chart, tables, diffs) and routines through scheduled jobs.

## Non-negotiables

- PostgreSQL is the only required dependency (no Redis/BullMQ in core). Jobs = Postgres outbox, in-process workers (ADR 0005).
- `apps/` and `packages/` never import `ee/` or any cloud package (`bun run check:boundaries`). Outside contributions now come in under a contributor license agreement (`CLA.md`, ADR 0180), but those merged before it are held only under the AGPL, so anything in the server process must still be AGPL: Cloud-only behavior is public code switched on by env vars (through `DougBotModule` and adapters) or a separate service over the network, never a private in-process module (ADR 0002 §5, ADR 0180).
- Every tenant-owned table has `org_id` (a test enforces it).
- Never expose keys to a client: every model and MCP call goes through the backend.
- Model calls go only through the Model Gateway (`packages/engine/src/gateway.ts`): budget checked before the call, tokens and cost recorded with `org_id` and `agent_id`. Provider keys are encrypted per org (envelope encryption) and never returned to clients (ADR 0007).
- Env vars only in `packages/config/src/schema.ts`, then `bun run docs:env` (regenerates `.env.example`).
- Committed migrations are immutable: any change goes in a new migration (`bun run db:generate <name>`).
- Every file is public, comments included: cite the ADR or state the reason itself, never an internal planning id, prototype screen or internal name (`bun run check:boundaries` fails on them).
- A new architecture decision, or a change to one, gets an ADR in `docs/adr/`.

## Tests and local development

- Unit tests are required. They run on in-memory PGlite and fakes (a fake model provider from `@contobot/providers/testing`): no Docker, no local Postgres, no `.env`, no network.
- Real credentials go only in `.env` (only `dev`/`start` read it). Local development uses its own `DATABASE_URL`, never a production one.
- To fix a failure, run one test file (`bun test path/to/file.test.ts`); CI runs the full suite.
- Memory (`packages/db/test/memory-guard.ts`, `pglite.ts`): every test database is about 450 MB while it lives, and a test that does not close it is the usual cause of a `bun test` that eats the machine (one reached 68 GB). A process past `TEST_MAX_RSS_MB` (default 8192, 0 turns it off) stops with a message that names the databases still open, and more than `TEST_MAX_OPEN_DBS` (default 12) databases open at once fail with the places that opened them. A test file that opens a workspace closes it in `afterEach`.

## Commands

`bun run ci:local` (every CI check but the image boot) · `bun test` · `bun run typecheck` · `bun run lint` · `bun run format` · `bun run check:boundaries` · `bun run check:licenses` · `bun run db:generate <name>` · `bun run docs:env` · `bun run dev`

Before declaring work done, run lint, boundaries, the tests you touched, and typecheck only in the packages you changed, one at a time (`cd <package> && timeout -k 10 300 bun run typecheck`). Do not run the root `bun run typecheck` or `bun run ci:local` on the shared server: they type-check every package at once, and two of them in parallel ran it out of memory. CI type-checks every package on each PR. Without `-k` the limit stops nothing: `tsc` ignores the first signal and keeps its memory. If a typecheck reaches the 5-minute limit, stop and report it instead of retrying.

## Map

`docs/agents/map.md` says where everything lives, one line per area. Start there to find a file (step 3 of "Before the first edit").
