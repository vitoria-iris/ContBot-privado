# doug-0220: A model call that a provider refuses is adjusted once, never retried in a loop

Status: accepted, 2026-12-22. This instance's own.

## Context

A workspace's own endpoint, and sometimes a catalog API, refuse a request for a field they do not take
(`stream_options`, an unknown parameter) or for a payload that is too large. The adapters treated every 400 as the
turn's own failure (`openai.ts`, `anthropic.ts`), except two one-shot repairs already in place: a compatible
endpoint's refused `reasoning_effort` (`openrouter.ts`) and Anthropic thinking that cannot be sent back
(`anthropic.ts`). Pictures reached the model up to 3.5 MB (`MODEL_IMAGE_BYTES`) or were dropped past 15 MB of
base64 in one request; nothing redrew them toward a size the APIs usually take.

The run already waits out a transient outage (`OUTAGE_PARK` in `executor.ts`: four tries, 2/15/30/60 minutes, up
to a day). That ladder is unchanged. The SDKs already retry a catalog call twice on a network error, 429 or 5xx.

## Decision

**1. Pictures.** Before a call, every tool-result picture over about 512 KiB is redrawn as JPEG, keeping a long
side of 1280 px while that still fits, then smaller only if needed (`withModelImages` in `model-images.ts`). A
picture already at or under the target is left as it is. A PDF is never redrawn. The 3.5 MB read cap and the
15 MB request drop stay as they are.

**2. A refused parameter.** On a 400 or 422 that names an unknown or unsupported field, that field is dropped
from the JSON body and the same call goes out once more (`tolerantFetch`). Required fields (`model`, `messages`,
`max_tokens`, …) are never dropped. `reasoning_effort` stays with the existing mapping retry. A second refusal
is the turn's failure. The same request is never sent in a loop.

**3. A size refusal.** HTTP 413, or a 400/422 whose words say the payload or a picture is too large, is not
retried as-is. If shrinking the pictures further (half the usual target) changes the request, that smaller
version is tried once. Otherwise the caller gets `the provider refused the request because it was too large`,
not retryable, so the run's outage ladder does not send it again.

**4. A workspace endpoint.** Transient failures still use the SDK retries already on the custom adapter. The
extra tries are `MODEL_ENDPOINT_MAX_RETRIES` (default 2, 0 turns them off). A 400 is not one of those retries.

## Consequences

- Catalog adapters built by `createModelProviders`, and the custom adapter, go through this path. A test that
  builds an adapter on its own keeps the old transport unless it wraps it.
- The outage park in the executor, the effort mapping and Anthropic's thinking retry stay as they were.
