import { expect, test } from "bun:test";
import { createOpenRouterProvider, OPENROUTER_REGIONS, openRouterApiFor, ProviderError } from "../src";

/** A workspace's AI route (docs/adr/doug-0198-ai-route-privacy.md): OpenRouter's in-region addresses. */

const sse = `data: ${JSON.stringify({ id: "g", object: "chat.completion.chunk", created: 1, choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`;

function recorder() {
  const urls: string[] = [];
  const fetcher = (async (url: string | URL | Request) => {
    urls.push(String(url));
    return new Response(sse, { headers: { "content-type": "text/event-stream" } });
  }) as unknown as typeof fetch;
  return { urls, fetcher };
}

const ask = (fetcher: typeof fetch, options: { region?: "eu" | "us"; relay?: string } = {}) =>
  createOpenRouterProvider({ fetch: fetcher, maxRetries: 0 }).stream(
    { model: "~z-ai/glm-latest", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 50 },
    {
      apiKey: "or-test-key",
      onDelta: () => {},
      ...(options.region ? { region: options.region } : {}),
      ...(options.relay ? { endpoint: { style: "openai" as const, baseURL: options.relay } } : {}),
    },
  );

test("with no region the call goes to the global address, as before", async () => {
  const r = recorder();
  await ask(r.fetcher);
  expect(r.urls).toEqual(["https://openrouter.ai/api/v1/chat/completions"]);
  expect(openRouterApiFor()).toBe("https://openrouter.ai/api/v1");
});

test("Europe and the USA go to OpenRouter's regional addresses", async () => {
  for (const region of ["eu", "us"] as const) {
    const r = recorder();
    await ask(r.fetcher, { region });
    expect(r.urls).toEqual([`${OPENROUTER_REGIONS[region]}/chat/completions`]);
  }
  expect(OPENROUTER_REGIONS).toEqual({ eu: "https://eu.openrouter.ai/api/v1", us: "https://us.openrouter.ai/api/v1" });
});

test("a routed call through a relay is never made", async () => {
  const r = recorder();
  const error = await ask(r.fetcher, { region: "eu", relay: "https://relay.example/v1" }).catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ProviderError);
  expect(r.urls).toEqual([]);
  // Without a route the relay is used as before.
  await ask(r.fetcher, { relay: "https://relay.example/v1" });
  expect(r.urls).toEqual(["https://relay.example/v1/chat/completions"]);
});
