# doug-0228: The browser extension, safe for accounting and ready for the store

Status: accepted (2026-12-26). This instance's own. Amends [doug-0079](doug-0079-person-browser.md) (the approval modes,
its addendum of 2026-12-09 that made "Automático" the default, and its addendum of 2026-12-13).

## Context

ContoBot's people do accounting: a click in a tax or accounting system can file a return, close a period, issue or void
an invoice. In the extension inherited from DougBot "Automático" was the default and asked nothing. "Aprovar envios"
asked only on a short list of words, on clicks alone: "Transmitir", "Encerrar período", "OK" in a dialog, a key pressed
on a focused button, a button with no name and a click inside another page all went through, and an error in the check
let the step go.

## Decision

### 1. Every step is checked before it is done

- **What is read** (`factsOf` in `page-scripts.ts`): what is really under the click or behind the key, its name, what the
  page calls it, whether it sends a form, and the words of the dialog or form around it (field captions left out).
  **What it means** (`src/risk.ts`, plain functions): `none`, `ask`, `critical` or `unknown`. Adapted from agentes.chat's
  extension (`THIRD_PARTY.md`).
- **"Aprovar envios" is the default**, also before the settings are read. Whoever chose "Automático" keeps it: only that
  choice was ever stored as `auto`. It asks about what sends, saves, records, imports, reopens, reverses, declares,
  publishes, approves, posts, writes off, processes, consolidates, releases, adds, changes, activates, blocks, undoes or
  clears entries, and about all that is critical. "Efetivar", "Conciliar", "Integrar" and "Sincronizar" ask too: they
  usually write. "Apurar" and "Calcular" don't: they mostly show a result, and a question each time tires people into
  saying yes. "Baixar" asks unless it names a file ("Baixar PDF").
- **Critical asks in "Automático" too**: paying, filing (a return or the books), amending, closing, issuing, replacing or
  voiding an invoice, accepting or refusing one or a service, joining or leaving an installment plan, offsetting,
  confirming with the authorities (homologar, protocolar), hiring and dismissing, choosing the Simples, deleting, giving
  or changing access.
- **What nobody can name asks in both**: a button with no name, a click or a key inside another page (an iframe), and
  any failure of the check itself. An error never lets a step through.
- **A general yes** ("OK", "Sim", "Continuar") is as risky as the words around it, and under any question ("Tem
  certeza?", "Deseja…?", "Confirma…?") it asks in "Aprovar envios" even when no word is known. A notice that only says
  something is done asks nothing. "Cancelar", "Voltar" and "Fechar" ask
  nothing, except a "Cancelar" under a question about cancelling an invoice.
- **Never asked**: reading, scrolling, pointing, filling a field, ticking a box, picking from a list (but a choice that
  gives administrator access or shows to everyone), looking something up.
- **The yes is for what was shown.** The target is read again with the pointer already on it. Another element, other
  words or another dialog, and it is asked again; Parar meanwhile ends it. One deadline holds for every question of a
  step, and no answer is a no.
- Every way in goes through the same function (`step` in `agents.ts`): `person_browser_do`, `person_browser_task`, keys,
  and the click that plays a sound. The server's purchase rule (doug-0080) now reads `person_browser_do` too.

A menu's link to a screen ("Transmissões", "Período de emissão") goes on without asking only when all of this holds: it
is a link to another address, with no command of its own that can be seen (`opens`); its name is a noun that names no
act by itself; and neither its address nor its id orders anything. A button of the same name still asks.

The rule reads words, so it can be wrong both ways: a menu entry called "Emissão" asks; a button whose words, name in the
page and dialog all hide what it does does not. The person's eyes on the tab and Parar stay.

### 2. The page's text is not sent with every request

doug-0079's addendum of 2026-12-13 has each request from the panel carry the page's text (DougBot's extension 0.3.14).
ContoBot's extension does not do it, on purpose: the page beside the panel may be a client's bank or tax records. A
request carries the page's address and title; the text goes only when an agent reads the page for the work asked, or the
person sends it. Don't bring it in from the original project.

### 3. Its own identity

- The manifest's `key` is ContoBot's, so the copy loaded by hand has an id of its own (`CONTOBOT_EXTENSION_ID`). The
  private half was thrown away: it signs nothing, since the store makes its own key and the store package carries none.
- The server no longer accepts the original project's two ids by default.
- The store's id is written in one place, `EXTENSION_STORE_ID` (`packages/i18n/src/brand.ts`), empty until the first
  upload. While it is empty a button to the store says "Em breve".
- Names kept inside the browser (storage keys, ports) stay as they are: nobody sees them.

### 4. Replies on X are hidden

ContoBot has no account on X to call. The catalog, the connected list and the panel show nothing of
[doug-0148](doug-0148-x-replies.md) (`xRepliesFeature`, `X_REPLIES_ON`), and no script goes to x.com, although the
extension may reach every site. Code, routes and what a workspace set up are kept; both switches bring it back.

### 5. What came from DougBot's extension 0.3.11 to 0.3.16, and what didn't

Brought, in ContoBot's own look:

- **One session per tab.** "Nova sessão", another agent or an earlier session never takes over a tab that holds one:
  the request is written over the conversation as a draft and opens in a tab of the same page beside it.
- **Files** picked, pasted or dropped go with a message (up to 10), and a message's files can be downloaded.
- **A message that failed stays**, says so and goes again with one click, once (`clientId`).
- **The conversation follows its end only while the person is there** (`panel-chat.ts`).
- **An address is saved only once it answers as ContoBot**, and a ContoBot open in a tab is offered. Finding it reads only
  each tab's application name, on this computer. No server is suggested by name.
- In the engine: a request whose tab can't be told acts in no tab (`runTabLink`), and `person_browser_read` with `full`
  gives the whole page even beside a `find`.

Left out: the page's text in every request (section 2), a conversation apart from the app's for the extension
(`surface: "chrome"`: ContoBot keeps one history with each agent), DougBot's look and tab icon, meeting blocks and
control of Windows.

The panel, the approval card and the notice on the page are drawn in ContoBot's teal, light and dark
(`contobot-tokens.css`; the page's card keeps a copy, held to it by `test/page-colors.test.ts`).

### 6. What the store and the person are told

The privacy policy said `debugger` was asked for later and that a page was read only on an explicit request; Chrome only
grants `debugger` at installation, and every request carries the tab's address and title. The policy, the connect screen
and `docs/extensao-chrome-publicacao.md` now say what the code does. A change to what the extension reads or sends
changes the three.

## Checks

`apps/extension/test/risk.test.ts` and `agents-approval.test.ts`; in a real Chrome, `bun
apps/server/scripts/extension-chrome.ts` (a server in memory and a made-up page, nothing outside the computer): approvals, connecting, files, a
failed send, reading above and the new session in its own tab.
