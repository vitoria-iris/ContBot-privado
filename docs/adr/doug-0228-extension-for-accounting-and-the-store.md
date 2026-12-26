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
  choice was ever stored as `auto`. It asks about what sends, saves, records, imports, reopens, reverses, declares or
  publishes, and about all that is critical.
- **Critical asks in "Automático" too**: paying, filing, amending, closing, issuing, voiding an invoice, deleting, giving
  or changing access.
- **What nobody can name asks in both**: a button with no name, a click or a key inside another page (an iframe), and
  any failure of the check itself. An error never lets a step through.
- **A general yes** ("OK", "Sim", "Continuar") is as risky as the words around it. "Cancelar", "Voltar" and "Fechar" ask
  nothing, except a "Cancelar" under a question about cancelling an invoice.
- **Never asked**: reading, scrolling, pointing, filling a field, ticking a box, picking from a list (but a choice that
  gives administrator access or shows to everyone), looking something up.
- **The yes is for what was shown.** The target is read again with the pointer already on it. Another element, other
  words or another dialog, and it is asked again; Parar meanwhile ends it. One deadline holds for every question of a
  step, and no answer is a no.
- Every way in goes through the same function (`step` in `agents.ts`): `person_browser_do`, `person_browser_task`, keys,
  and the click that plays a sound. The server's purchase rule (doug-0080) now reads `person_browser_do` too.

The rule reads words, so it can be wrong both ways: a menu entry called "Emissão" asks; a button whose words, name in the
page and dialog all hide what it does does not. The person's eyes on the tab and Parar stay.

### 2. The page's text is not sent with every request

doug-0079's addendum of 2026-12-13 has each request from the panel carry the page's text (DougBot's extension 0.3.14).
ContoBot's extension does not do it, on purpose: the page beside the panel may be a client's bank or tax records. A
request carries the page's address and title; the text goes only when an agent reads the page for the work asked, or the
person sends it. Don't bring it in from the original project.

## Checks

`apps/extension/test/risk.test.ts` and `agents-approval.test.ts`; in a real Chrome, `bun
apps/server/scripts/extension-chrome.ts` (a server in memory and a made-up page, nothing outside the computer).
