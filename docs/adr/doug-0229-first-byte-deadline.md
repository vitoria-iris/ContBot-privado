# doug-0229: A model call with no first byte is sent once more

## Context

Only "Automático" had a deadline for the first output (doug-0122). A model a person chose that never started to
answer held the run until the SDK's own timeout (10 minutes) and was never sent again on another connection. Gemini
was asked for `thinking_summaries: "none"`, and with it the Interactions API says nothing while the model thinks.

## Decision

1. Every adapter of `createModelProviders` has a deadline for the first event of its reply: 30 s for OpenAI's
   Responses and for Gemini, 180 s for Anthropic Messages, Chat Completions, compatible APIs and workspaces'
   endpoints, plus 1 s per full 32 KB of request. The values and the rule come from
   [CopilotKit/OpenBot#4509](https://github.com/CopilotKit/OpenBot/pull/4509).
2. A call that passes it is dropped and sent once more on a new connection (`keepalive: false`). A second silence
   fails as a retryable timeout (408): from there the run's own rules apply, as for any provider timeout.
3. A reply that started is never cut nor sent again. "Started" is the first stream event the adapter reads
   (`StreamOptions.onStart`), bookkeeping included; an SSE keep-alive comment is not one. A refused call (an HTTP
   error) stops the clock, so the SDK's backoff is not counted.
4. Gemini is asked for `generation_config.thinking_summaries: "auto"`, the Interactions API's own field (its other
   value is `none`, the default), so a `thought` step streams as the model thinks
   ([thinking](https://ai.google.dev/gemini-api/docs/thinking),
   [Interactions API](https://ai.google.dev/api/interactions-api), read 2026-12-26). The summaries stay inside the
   thought steps, which are already replayed as received, and are shown to nobody.

The deadlines of "Automático" (`GatewayCall.firstOutputMs`) and the model fallback are unchanged.

## Consequences

- A provider may bill the dropped request; the server records nothing for it, having received no usage.
- A model that thinks for more than 180 s without sending any event, on a route with that deadline, now fails after
  two tries instead of answering late.
- A provider a module adds or replaces gets no deadline unless it wraps itself with `withFirstByteDeadline`.
- Gemini transcripts keep the summaries, and they go back to Google with the history.
