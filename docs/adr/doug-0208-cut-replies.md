# doug-0208 — A reply the output limit cut is taken up again

Accepted 2026-12-18. Extends [0032](0032-agent-engine-brains.md) for the model brain.

A model call stops at its output limit (`AGENT_MAX_OUTPUT_TOKENS`, within what the model allows) with
`stopReason: "max_tokens"`. Before, the engine posted what had been written and marked the message step
`truncated`. A long report ended mid-sentence. A tool call the cut reached stayed in the transcript with an input
that may be half written and no result, which the next call to the provider could refuse.

The model brain (`packages/engine/src/brains/model.ts`) now asks again when a call is cut, up to three times per
reply (`MAX_CONTINUATIONS` in `brains/cut-reply.ts`):

- Each continuation gets twice the previous call's room (`continuationRoom`). The gateway still caps it to the
  model's own maximum and to what the budget allows, checks the budget before each call and records each call's usage
  and cost as usual.
- The continuation sends the same conversation, then the words written so far as the model's own message, then a short
  note asking it to go on from the next character without repeating or announcing itself (`CONTINUE_NOTE`). If nothing
  was written yet, because the call was cut while thinking or inside its first tool call, the same request is sent with
  more room. The note and the partial message are never kept in the transcript. The run keeps one assistant message
  holding all the words and the last call's other blocks (`joinedContent`).
- A model often goes back a few words before going on. The longest run of at least 12 characters at the start of the
  continuation that repeats the end of the words before it is left out (`seamOf`), both in the joined text and in the
  live deltas. The deltas hold back the first characters of a continuation until the overlap is known
  (`seamedDeltas`).
- Tool calls in a cut call are dropped, never run. The last one's input may be half written, and the model writes
  them again, whole, on the continuation. Since none of them ran, nothing is run twice, and the order of the calls that
  do run is the order of the call that finished.

A reply still cut after the third continuation ends as before: its words are posted, the message step says
`truncated: true`, and the `model_call` step carries `cut: { continuations, incomplete: true }`. Any tool call in it
is dropped. If no words were written, and the cut reached a tool call, the run fails with `reply_truncated` and the
apps word it. A continuation that fails (the provider, the budget) leaves the reply where the last cut left it,
marked incomplete. The first call's failure and a stop are handled as before.

A reply the limit didn't cut makes one call and returns the gateway's result unchanged. Computer brains are not
affected: their CLIs manage their own output limits.
