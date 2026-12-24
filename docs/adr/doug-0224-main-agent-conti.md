# The main agent is called Conti

Date: 2026-12-24. Status: accepted.

## Context

The team's right hand (ADR 0137) was made with the handle `doug`, and older text (memories, the organization's
context, the house's material) calls it Doug. Every agent read that name. The product stays ContoBot (doug-0222).

## Decision

- A new right hand is **Conti**, `@conti`, with `doug` among its previous handles, so `@doug` still reaches it.
- At boot, a right hand on a default name takes `Conti`, and one on `@doug` moves to `@conti` (or `@conti-2`),
  keeping the old handle. A name an admin chose stays.
- What agents read is renamed when it is put together (`principalText`), and nothing stored is rewritten. Where a
  person or another agent is called Doug or holds `@doug`, nothing is renamed.
- Template ids, folders, packages and identifiers that say `doug` stay.
