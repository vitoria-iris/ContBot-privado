import { describe, expect, test } from "bun:test";
import {
  createModelProviders,
  FIRST_BYTE_MS,
  type ModelProvider,
  type ModelRequest,
  ProviderError,
  tolerantFetch,
  withFirstByteDeadline,
} from "../src";
import { createGeminiProvider } from "../src/gemini";

const DEADLINE = 60;

const request = (over: Partial<ModelRequest> = {}): ModelRequest => ({
  model: "gemini-3.8-flash",
  system: "s",
  messages: [{ role: "user", content: "hi" }],
  maxTokens: 100,
  ...over,
});
const options = () => ({ apiKey: "k", onDelta: () => {} });

const line = (e: Record<string, unknown>) => `data: ${JSON.stringify(e)}\n\n`;
const CREATED = line({ event_type: "interaction.created", interaction: { model: "gemini-3.8-flash" } });
const DONE =
  line({
    event_type: "step.start",
    index: 0,
    step: { type: "model_output", content: [{ type: "text", text: "ok" }] },
  }) + line({ event_type: "interaction.completed", interaction: { status: "completed" } });

/** Each call answers by its turn: "silent" never answers, "slow" starts at once and finishes past the deadline. */
function transport(...turns: ("silent" | "ok" | "slow" | 500)[]) {
  const calls: RequestInit[] = [];
  const fetcher = (async (_url: string, init: RequestInit) => {
    const turn = turns[calls.length] ?? "ok";
    calls.push(init);
    const signal = init.signal as AbortSignal;
    if (turn === "silent")
      return new Promise<Response>((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    if (turn === 500) return new Response("{}", { status: 500 });
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        controller.enqueue(new TextEncoder().encode(CREATED));
        if (turn === "slow") await Bun.sleep(DEADLINE * 3);
        controller.enqueue(new TextEncoder().encode(DONE));
        controller.close();
      },
    });
    return new Response(body);
  }) as unknown as typeof fetch;
  const provider = withFirstByteDeadline(createGeminiProvider({ fetch: tolerantFetch(fetcher) }), DEADLINE);
  return { provider, calls };
}

describe("first-byte deadline", () => {
  test("a call with no reply by its deadline is sent once more, on a new connection", async () => {
    const { provider, calls } = transport("silent", "ok");
    const result = await provider.stream(request(), options());
    expect(result.text).toBe("ok");
    expect(calls).toHaveLength(2);
    expect(calls[0]?.keepalive).toBeUndefined();
    expect(calls[1]?.keepalive).toBe(false);
    expect(calls[1]?.body).toBe(calls[0]?.body as string);
  });

  test("silent twice: a retryable timeout, and no third send", async () => {
    const { provider, calls } = transport("silent", "silent", "ok");
    const error = await provider.stream(request(), options()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ retryable: true, status: 408 });
    expect(calls).toHaveLength(2);
  });

  test("a reply that started is neither cut nor sent again", async () => {
    const { provider, calls } = transport("slow");
    expect((await provider.stream(request(), options())).text).toBe("ok");
    expect(calls).toHaveLength(1);
  });

  test("a refused call is not sent again", async () => {
    const { provider, calls } = transport(500);
    await expect(provider.stream(request(), options())).rejects.toBeInstanceOf(ProviderError);
    await Bun.sleep(DEADLINE * 2);
    expect(calls).toHaveLength(1);
  });

  test("a call the run stops is not sent again", async () => {
    const { provider, calls } = transport("silent");
    const stop = new AbortController();
    setTimeout(() => stop.abort(), DEADLINE / 3);
    await expect(provider.stream(request({ signal: stop.signal }), options())).rejects.toThrow("request aborted");
    expect(calls).toHaveLength(1);
  });

  test("the deadline grows with the request: one second per 32 KB", async () => {
    const { provider, calls } = transport("silent", "ok");
    const started = Date.now();
    await provider.stream(request({ system: "x".repeat(33 * 1024) }), options());
    expect(Date.now() - started).toBeGreaterThanOrEqual(1000 + DEADLINE - 5);
    expect(calls).toHaveLength(2);
  });

  test("30 s for OpenAI's Responses and Gemini, 180 s for the rest", () => {
    expect(FIRST_BYTE_MS).toEqual({ quick: 30_000, slow: 180_000 });
  });

  // The server's own adapters, so one added to the registry without the deadline, or without `onStart`, is seen.
  const sse = (event: Record<string, unknown>) => `event: ${String(event.type)}\ndata: ${JSON.stringify(event)}\n\n`;
  const chunk = line({ id: "c", choices: [{ index: 0, delta: { role: "assistant" } }] });
  const adapters = [
    ["openai", "gpt-5.5", 30_000, sse({ type: "response.created", response: { id: "r", output: [] } })],
    ["gemini", "gemini-3.8-flash", 30_000, CREATED],
    [
      "anthropic",
      "claude-sonnet-5-5",
      180_000,
      sse({
        type: "message_start",
        message: { id: "m", type: "message", role: "assistant", content: [], usage: { input_tokens: 1 } },
      }),
    ],
    ["openrouter", "openrouter:x/y", 180_000, chunk],
    ["custom", "custom:00000000-0000-0000-0000-000000000000:m", 180_000, chunk],
  ] as const;

  /** The registry's adapter over a transport that sends `first` (nothing when absent) and then stays quiet. */
  async function quietCall(id: string, model: string, first: string | undefined, stopAfter?: number) {
    const deadlines: number[] = [];
    let sent = 0;
    const fetcher = (async (_url: string | URL | Request, init: RequestInit) => {
      sent++;
      const signal = init.signal as AbortSignal;
      const stopped = (fail: (reason: unknown) => void) => signal.addEventListener("abort", () => fail(signal.reason));
      if (first === undefined) return new Promise<Response>((_, reject) => stopped(reject));
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new TextEncoder().encode(first));
          stopped((reason) => controller.error(reason));
        },
      });
      return new Response(body, { headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const provider = createModelProviders({ fetch: fetcher, endpointFetch: fetcher })[id] as ModelProvider;
    const real = globalThis.setTimeout;
    // The adapters' real deadlines, run in milliseconds.
    globalThis.setTimeout = ((fn: () => void, delay?: number) => {
      if (delay !== 30_000 && delay !== 180_000) return real(fn, delay);
      deadlines.push(delay);
      return real(fn, 20);
    }) as typeof setTimeout;
    const stop = new AbortController();
    if (stopAfter) real(() => stop.abort(), stopAfter);
    try {
      const error = await provider
        .stream(request({ model, signal: stop.signal }), {
          ...options(),
          ...(id === "custom" ? { endpoint: { style: "openai", baseURL: "https://models.example/v1" } } : {}),
        })
        .then(
          () => null,
          (e: unknown) => e,
        );
      return { error, sent, deadlines };
    } finally {
      globalThis.setTimeout = real;
    }
  }

  test.each(adapters)("%s sends a silent call again", async (id, model, ms) => {
    const { error, sent, deadlines } = await quietCall(id, model, undefined);
    expect(error).toMatchObject({ status: 408 });
    expect(sent).toBe(2);
    expect(deadlines).toEqual([ms, ms]);
  });

  test.each(adapters)("%s doesn't send again a reply whose first event arrived", async (id, model, _ms, first) => {
    const { error, sent } = await quietCall(id, model, first, 80);
    expect(error).toBeInstanceOf(ProviderError);
    expect(sent).toBe(1);
  });
});
