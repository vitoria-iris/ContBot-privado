# The product's name in the repository's documents

Done on 24 December 2026, over `main` at `e1be7ef300`. Documents and texts that called the product **DougBot** now call
it **ContoBot** (ADR doug-0222). Only words changed: no folder, package, variable, install path, identifier or behaviour.

## Changed

- `CODE_OF_CONDUCT.md`: conduct reports go to `contato@contobot.com.br`, not to the original project's maintainers.
- Terms of Use and Privacy Policy (`docs/legal/*`, shown at `/terms`, `/privacy`, `/termos`, `/privacidade`).
- Store listings and the CarPlay request (`docs/stores/*`).
- Desktop release notes (`apps/desktop/RELEASE_NOTES.md`).
- `docs/compliance/iso-42001.md`, `docs/design/design-system/README.md`, `docs/douggy-widgets/caminho-das-pedras-apps.md`,
  `docs/research/voz-openrouter.md`, `docs/plano-layout-telas.md`, `docs/social-apps-checklist.md`,
  `docs/passagem/contbot-t3-code-externo.md`, `.claude/skills/ui-polish/SKILL.md`, `packages/setup/README.md`.
- Texts in code that don't pass through the name replacement: two installer messages in each language
  (`packages/setup/src/text/{pt,en}.ts`), the installer's `package.json` description and the notes packed with the source
  offer (`scripts/source-offer.ts`).

## Left as DougBot on purpose

| What | Where | Why |
|---|---|---|
| Licence, attribution and third-party notices | `NOTICE`, `THIRD_PARTY.md`, `deploy/speech/NOTICE`, "Derivado de DougBot" in the desktop's About | Legal attribution. |
| "Fork of DougBot", problems that come from DougBot, the DougBot organization on GitHub | `README.md`, `.github/README.md`, `CONTRIBUTING.md`, `.github/CONTRIBUTING.md`, `SECURITY.md`, `SUPPORT.md`, `CLAUDE.md`, `deploy/coolify/README.md` | They name the original project. |
| The original project's services: wallet relay, notification relay, usage report, Jev's courtesy week, sign-in account | `docs/legal/*`, `SELF_HOSTING.md` | They say where data goes. Calling them ContoBot would be false. |
| The invited person's guide and the upstream sync notes | `docs/self-host-convidados.md` (now says so at the top), `SYNC-DOUG.md` | They describe the original project's installer, image and repository. |
| Decision records | `docs/adr/*` | Dated records; `CLAUDE.md` keeps the original name in them. |
| Dated hand-off and audit notes about the upstream's identity and identifiers | `docs/passagem/contbot-mascotes-onboarding.md`, `docs/reports/cb-029-brand-sweep.md` | Historical references. |
| The apps' translation files | `packages/i18n`, `apps/desktop/src/i18n`, `apps/mobile/src/features/i18n` | The name is replaced when the text is shown (`brandText`, `brandTree`); editing them would conflict with every upstream merge. |
| The other product in "import data" | `onboarding.import.agenteschatName`, `packages/client/src/lib/import` | It names where the data comes from. |
| Real folder and file names, package scope, variables, addresses, images, repository links, code names | `SELF_HOSTING.md`, the help pages, `apps/web/src/components/install/guide.tsx`, installer and Windows scripts, `@dougbot/*`, `DOUGBOT_*`, `dougbot.app` | Identifiers and paths: renaming them is separate work. |

## Found on the way, not changed here

These still carry old paths or addresses and may be wrong for a ContoBot install. They belong to the renaming of paths
and identifiers:

- `SELF_HOSTING.md` ("Starting over and uninstalling") and the help pages name `DougBot erased`, `DougBot.plist`,
  `app.dougbot.desktop`, `.dougbot-runner` and `/Applications/DougBot.app`; the desktop app now uses the ContoBot names.
  `apps/desktop/test/help-own-data.test.ts` requires some of the old ones.
- `apps/web/src/components/install/guide.tsx` shows `xattr -dr com.apple.quarantine /Applications/DougBot.app`.
- `docs/social-apps-checklist.md` and the store listings keep `dougbot.app` as the website and sign-in server.
