# doug-0231: Verified delivery

Status: accepted. This instance's own. 2026-12-26. Builds on doug-0040 (proof on delivery), ADR 0097 (how a turn
ends) and doug-0165 (routine reports).

## Context

A delivery carries what it made (`meta.proof`), but not whether anyone checked it. A file and "pronto" look the same
whether the agent ran the tests or not, a failed step is easy to miss, and work left halfway reads like finished work.

## Decision

**The agent points, the server reads.** The built-in `deliver_result` takes `state` (`done` or `stopped`), `ran` (part
of the command or tool name that checked it), `not_checked`, `needs`, `link`, and `image`/`before` (files shown in the
run). `stopped` requires `needs`; `done` requires `ran` or `not_checked`; a link must be http or https with no login.
Its whole definition is sent with every call, so it stays under 1,200 characters (held by a test).

**What a delivery says is decided in code** (`packages/engine/src/run-delivery.ts`), written beside the proof as
`meta.delivery`, from the run's own steps:

- `verified`: the latest step `ran` points at exists, didn't fail, and nothing changed after it. Making or saving a
  file is not a check of it. A part left unchecked (`not_checked`) keeps the whole from reading verified.
- `error`: that step ended in an error.
- `stale`: after it, a file was written or saved over; or, read later, a checked file has a newer version
  (`staleDeliveries`, on the lists the apps read).
- `unchecked`: anything else, including a `ran` no step matches. A reply that delivers a file, a picture or a page
  without calling the tool is marked `unchecked` too: every delivery says which it is.

A computer brain's own commands and edits never reach the Tool Gateway, so the engine keeps each as a `context` step
(`ownCall`: the command or path, the end of its output, whether it failed).

**Where it shows.** On the reply, on a routine's report (`hand_off`, which now carries `proof` too) and on the answer of
work handed to another agent (the question's row and dialog). The web's `DeliveryCheck` and the phone's sit above the
proof line. Only `verified` on a finished delivery takes the success color; "stopped halfway" is its own state and says
what is left.

## Consequences

- One more tool definition on every call, about 1,000 characters (1,008 measured).
- A later write anywhere in the run marks an earlier check stale, even of an unrelated file: asking to check again is
  the cheaper mistake.
- A command that changes files through a shell (`sed -i`) after the check is not seen.
- A live file edited without a new version isn't marked stale when read later.
