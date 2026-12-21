# doug-0218: The daily scan of the makers' public model lists

Status: accepted, 2026-12-20. This instance's own.

## Context

Only OpenRouter's list was read at run time (ADR 0087). Every other provider (Claude, OpenAI, Gemini, DeepSeek, Kimi,
Z.ai, MiniMax) lived in the static catalog (`packages/providers/src/catalog.ts`): a model a maker published showed in
the pickers only after someone edited the file, and a model a maker retired stayed in them, and in agents' settings,
until a call to it failed.

The makers' own lists (`/v1/models`) answer 401 or 403 without a key. One workspace's key is never used to learn about
another's, and the server holds no key of its own for most makers. OpenRouter's list is the one public source, and it
carries each maker's models with their windows, prices, publication dates and, once a maker says so, the day a model
is retired (`expiration_date`).

## Decision

**1. Sources.** `packages/providers/src/catalog-scan.ts`: a `CatalogSource` reads one provider's models. The built-in
sources read OpenRouter's public list once per scan and take each maker's models out of it, with the ids as the
maker's own API writes them (`claude-opus-4.5` is `claude-opus-4-5`). The mapping is held to the catalog by a test:
every catalog model the list carries comes out under its catalog id. Anthropic, OpenAI, Gemini, Kimi and Z.ai have one.
DeepSeek and MiniMax have none: their API ids (`deepseek-flash`, `MiniMax-M3`) are not the list's slugs, so a new id
could not be told from a wrong one. A provider with no source keeps the static catalog.

**2. What enters.** A model the catalog doesn't have, that calls tools, answers in text only, has a sane price, a window
of at least 32K tokens, is no variant (`:batch`, an alias), no Responses-only variant (OpenAI's `-pro`) and was
published in the last 180 days. It carries the list's window, output limit and prices. Nothing else is assumed of it:
no tier, no pick for routing or the judge, no server-side fallback, so "Automático" and the router (ADR 0074) choose
exactly as before. It is "New" for 14 days from the day the scan first saw it (`isNewModel`).

**3. What is retired.** A model the list says is retired by today (`expiration_date`, a catalog model too), or that a
list stopped carrying for 3 days. If the list names a successor that is the same provider's, offered and not retired,
the agents that chose the retired model (`agents.model`) move to it in the scan's transaction; otherwise nothing moves
and nothing fails. A retired model leaves `GET /models` but stays priceable (`modelInfo`), so a call already running
settles its cost. A catalog model is only marked: its entry in `catalog.ts` is never changed or removed. OpenRouter's
list names no successor today, so a move happens only when a source supplies one (the contract is `ScannedModel.successor`).

**4. Failure.** A list that fails, answers badly or has none of its maker's models changes nothing for its provider. A
scan where every list failed is tried again in an hour, not a day. What a scan learned is kept in
`instance_model_catalog`, read at boot, so a restart with the lists down loses nothing.

**5. When.** The workers' `modelCatalog` tick (hourly) claims the scan with one `UPDATE` on `instance_model_scan`, so of
several replicas only one reads the lists, once a day; every replica then reloads the table. `MODEL_SCAN=off` turns the
scan off. `scanModelCatalog(db, { force: true })` runs it at once (tests).

**6. Windows.** Each credential in `GET …/credentials` carries `contextWindows`, the window of each model its key opens.

## Not here

No change to routing, caching, backup or tool policy. Prices of a scanned model are OpenRouter's, which can differ from
a maker's own billing: the catalog's prices win for every model the catalog has.
