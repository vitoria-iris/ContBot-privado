import { describe, expect, test } from "bun:test";
import { deflateSync } from "node:zlib";
import {
  createAnthropicProvider,
  createCustomProvider,
  customModelId,
  MODEL_SEND_IMAGE_BYTES,
  ProviderError,
  refusedParameter,
  shrinkToolImage,
  sizeRefusal,
  tolerantFetch,
  withTolerantProvider,
} from "../src";
import { sse } from "./scripted";

const CRED = "0b9c8a52-4c1f-4f7e-9a11-7d0f2b6c3e10";
const customId = customModelId(CRED, "meta-llama/llama-4:70b");
const endpoint = { style: "openai" as const, baseURL: "https://gw.example/v1" };

const chat = (chunks: Record<string, unknown>[]) =>
  `${chunks.map((c) => `data: ${JSON.stringify({ id: "c1", object: "chat.completion.chunk", created: 1, ...c })}\n\n`).join("")}data: [DONE]\n\n`;

const okChat = chat([
  { choices: [{ index: 0, delta: { content: "ok" }, finish_reason: "stop" }] },
  { choices: [], usage: { prompt_tokens: 4, completion_tokens: 1 } },
]);

const anthropicOk = sse([
  {
    type: "message_start",
    message: {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-sonnet-5-5",
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 8, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
    },
  },
  { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
  { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } },
  { type: "content_block_stop", index: 0 },
  { type: "message_delta", delta: { stop_reason: "end_turn", stop_sequence: null }, usage: { output_tokens: 1 } },
  { type: "message_stop" },
]);

function crc(bytes: Uint8Array) {
  let c = ~0;
  for (const b of bytes) {
    c ^= b;
    for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1;
  }
  return ~c >>> 0;
}

function rawPng(rgba: Uint8Array, w: number, h: number) {
  const rows = new Uint8Array(h * (w * 4 + 1));
  for (let y = 0; y < h; y++) rows.set(rgba.subarray(y * w * 4, (y + 1) * w * 4), y * (w * 4 + 1) + 1);
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  new DataView(ihdr.buffer).setUint32(0, w);
  new DataView(ihdr.buffer).setUint32(4, h);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const parts = [
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", new Uint8Array()),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

async function noisyPng(edge: number) {
  const rgba = new Uint8Array(edge * edge * 4);
  crypto.getRandomValues(rgba);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  return rawPng(rgba, edge, edge);
}

const pictureMessage = (data: string, mediaType = "image/png") => [
  { role: "user" as const, content: "look" },
  {
    role: "assistant" as const,
    content: [{ type: "tool_use" as const, id: "t1", name: "read_file", input: { path: "a.png" } }],
  },
  {
    role: "user" as const,
    content: [
      {
        type: "tool_result" as const,
        toolUseId: "t1",
        content: "a picture",
        images: [{ mediaType, data }],
      },
    ],
  },
];

describe("refused parameters and size", () => {
  test("reads the named parameter and leaves required fields and effort mapping alone", () => {
    expect(refusedParameter(400, "Unknown parameter: 'stream_options'")).toBe("stream_options");
    expect(refusedParameter(400, "Unrecognized request argument supplied: prompt_cache_key")).toBe("prompt_cache_key");
    expect(refusedParameter(422, '"foo": Extra inputs are not permitted')).toBe("foo");
    expect(refusedParameter(400, "Unknown parameter: 'max_tokens'")).toBeNull();
    expect(
      refusedParameter(
        400,
        "reasoning_effort 'medium' is not supported for this model; supported values: ['none', 'low', 'high']",
      ),
    ).toBeNull();
    expect(refusedParameter(400, "Model not found")).toBeNull();
    expect(sizeRefusal({ status: 413, text: "Payload Too Large" })).toBe(true);
    expect(sizeRefusal({ status: 400, message: "provider rejected the request", said: "image is too large" })).toBe(
      true,
    );
    expect(sizeRefusal({ status: 400, message: "maximum context length exceeded", said: "" })).toBe(false);
    expect(sizeRefusal({ status: 400, message: "Too many tools: at most 150 per request", said: "" })).toBe(false);
  });
});

describe("pictures before the call", () => {
  test("a picture already under the target is left as it is", async () => {
    const png = await noisyPng(32);
    expect(png.byteLength).toBeLessThan(MODEL_SEND_IMAGE_BYTES);
    const image = { mediaType: "image/png", data: Buffer.from(png).toString("base64") };
    expect(await shrinkToolImage(image)).toBe(image);
  });

  test("a large picture is redrawn to about 512 KB", async () => {
    const png = await noisyPng(900);
    expect(png.byteLength).toBeGreaterThan(MODEL_SEND_IMAGE_BYTES);
    const shrunk = await shrinkToolImage({ mediaType: "image/png", data: Buffer.from(png).toString("base64") });
    const bytes = Buffer.from(shrunk.data, "base64");
    expect(bytes.byteLength).toBeLessThanOrEqual(MODEL_SEND_IMAGE_BYTES);
    expect(bytes.byteLength).toBeGreaterThan(8_000);
    expect(shrunk.mediaType).toBe("image/jpeg");
    const meta = await new Bun.Image(bytes).metadata();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBeGreaterThanOrEqual(800);
  });
});

describe("custom endpoint: parameter refused, then one resend", () => {
  test("drops the named field and sends the call once more", async () => {
    const seen: Record<string, unknown>[] = [];
    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      seen.push(body);
      if ("stream_options" in body)
        return new Response(JSON.stringify({ error: { message: "Unknown parameter: 'stream_options'" } }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      return new Response(okChat, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const result = await createCustomProvider({ fetch: fetcher, maxRetries: 0 }).stream(
      { model: customId, system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 40 },
      { apiKey: "k-123456789", endpoint, onDelta: () => {} },
    );
    expect(result.text).toBe("ok");
    expect(seen).toHaveLength(2);
    expect(seen[0]?.stream_options).toEqual({ include_usage: true });
    expect(seen[1]?.stream_options).toBeUndefined();
  });

  test("a second refusal of the same field is the call's failure, with no third send", async () => {
    let calls = 0;
    const fetcher = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ error: { message: "Unknown parameter: 'stream_options'" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    await expect(
      createCustomProvider({ fetch: fetcher, maxRetries: 0 }).stream(
        { model: customId, system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 40 },
        { apiKey: "k-123456789", endpoint, onDelta: () => {} },
      ),
    ).rejects.toThrow(/stream_options|rejected/);
    expect(calls).toBe(2);
  });
});

describe("size refusal", () => {
  test("does not repeat the same request; tries a smaller picture once, then stops", async () => {
    const png = await noisyPng(900);
    const data = Buffer.from(png).toString("base64");
    const sizes: number[] = [];
    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      sizes.push(String(init?.body ?? "").length);
      return new Response(
        JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "image is too large" } }),
        {
          status: 413,
          headers: { "content-type": "application/json" },
        },
      );
    }) as unknown as typeof fetch;
    const provider = withTolerantProvider(createAnthropicProvider({ fetch: tolerantFetch(fetcher), maxRetries: 0 }));
    await expect(
      provider.stream(
        {
          model: "claude-sonnet-5-5",
          system: "s",
          messages: pictureMessage(data),
          maxTokens: 40,
        },
        { apiKey: "sk-test", onDelta: () => {} },
      ),
    ).rejects.toMatchObject({
      message: "the provider refused the request because it was too large",
      retryable: false,
    });
    expect(sizes.length).toBe(2);
    expect(sizes[1]).toBeLessThan(sizes[0] ?? 0);
  });

  test("with nothing smaller to send, the same request is not sent again", async () => {
    let calls = 0;
    const fetcher = (async () => {
      calls += 1;
      return new Response(JSON.stringify({ type: "error", error: { message: "Payload Too Large" } }), {
        status: 413,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const provider = withTolerantProvider(createAnthropicProvider({ fetch: tolerantFetch(fetcher), maxRetries: 0 }));
    await expect(
      provider.stream(
        { model: "claude-sonnet-5-5", system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 40 },
        { apiKey: "sk-test", onDelta: () => {} },
      ),
    ).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toBe(1);
  });

  test("succeeds when the single smaller-picture retry fits the provider's cap", async () => {
    const png = await noisyPng(900);
    const data = Buffer.from(png).toString("base64");
    const sizes: number[] = [];
    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      sizes.push(String(init?.body ?? "").length);
      if (sizes.length === 1)
        return new Response(
          JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "image is too large" } }),
          {
            status: 413,
            headers: { "content-type": "application/json" },
          },
        );
      return new Response(anthropicOk, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const provider = withTolerantProvider(createAnthropicProvider({ fetch: tolerantFetch(fetcher), maxRetries: 0 }));
    const result = await provider.stream(
      {
        model: "claude-sonnet-5-5",
        system: "s",
        messages: pictureMessage(data),
        maxTokens: 40,
      },
      { apiKey: "sk-test", onDelta: () => {} },
    );
    expect(result.text).toBe("ok");
    expect(sizes).toHaveLength(2);
    expect(sizes[1]).toBeLessThan(sizes[0] ?? 0);
  });
});

describe("custom endpoint transient retries", () => {
  test("a 503 is tried again up to the configured limit, a 400 is not", async () => {
    let n503 = 0;
    const flaky = (async () => {
      n503 += 1;
      if (n503 === 1) return new Response("no", { status: 503 });
      return new Response(okChat, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const recovered = await createCustomProvider({ fetch: flaky, maxRetries: 1 }).stream(
      { model: customId, system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 40 },
      { apiKey: "k-123456789", endpoint, onDelta: () => {} },
    );
    expect(recovered.text).toBe("ok");
    expect(n503).toBe(2);

    let nOff = 0;
    const always = (async () => {
      nOff += 1;
      return new Response("no", { status: 503 });
    }) as unknown as typeof fetch;
    await expect(
      createCustomProvider({ fetch: always, maxRetries: 0 }).stream(
        { model: customId, system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 40 },
        { apiKey: "k-123456789", endpoint, onDelta: () => {} },
      ),
    ).rejects.toMatchObject({ retryable: true, status: 503 });
    expect(nOff).toBe(1);

    let n400 = 0;
    const refused = (async () => {
      n400 += 1;
      return new Response(JSON.stringify({ error: { message: "Model not found" } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    await expect(
      createCustomProvider({ fetch: refused, maxRetries: 2 }).stream(
        { model: customId, system: "s", messages: [{ role: "user", content: "hi" }], maxTokens: 40 },
        { apiKey: "k-123456789", endpoint, onDelta: () => {} },
      ),
    ).rejects.toThrow(/Model not found|rejected/);
    expect(n400).toBe(1);
  });
});

describe("a normal call", () => {
  test("still answers, with the picture under the target left intact", async () => {
    const png = await noisyPng(24);
    const data = Buffer.from(png).toString("base64");
    let sent = "";
    const fetcher = (async (_url: string | URL | Request, init?: RequestInit) => {
      sent = String(init?.body ?? "");
      return new Response(anthropicOk, { status: 200, headers: { "content-type": "text/event-stream" } });
    }) as unknown as typeof fetch;
    const provider = withTolerantProvider(createAnthropicProvider({ fetch: tolerantFetch(fetcher), maxRetries: 0 }));
    const result = await provider.stream(
      {
        model: "claude-sonnet-5-5",
        system: "s",
        messages: pictureMessage(data),
        maxTokens: 40,
      },
      { apiKey: "sk-test", onDelta: () => {} },
    );
    expect(result.text).toBe("ok");
    expect(sent).toContain(data);
  });
});
