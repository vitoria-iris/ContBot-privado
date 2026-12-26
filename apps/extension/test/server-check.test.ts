import { afterEach, describe, expect, test } from "bun:test";
import { accessFor, checkServer, findServer, type ServerCheck } from "../src/server-check";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

function answer(status: number, body: unknown) {
  globalThis.fetch = (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

describe("is it a ContoBot server", () => {
  test("a ContoBot server answers with its name, today's or its first one", async () => {
    answer(200, { name: "contobot", version: "x" });
    expect(await checkServer("http://192.168.0.10:3000")).toEqual({ origin: "http://192.168.0.10:3000" });
    answer(200, { name: "contbot" });
    expect(await checkServer("http://192.168.0.10:3000")).toEqual({ origin: "http://192.168.0.10:3000" });
  });
  test("a redirect is saved where it ended, and https never falls to http on a public host", async () => {
    const endsAt = (url: string) => {
      globalThis.fetch = (async () => {
        const res = new Response(JSON.stringify({ name: "contobot" }));
        Object.defineProperty(res, "url", { value: url });
        return res;
      }) as unknown as typeof fetch;
    };
    endsAt("https://contobot.empresa.com/api/instance");
    expect(await checkServer("http://contobot.empresa.com")).toEqual({ origin: "https://contobot.empresa.com" });
    endsAt("http://contobot.empresa.com/api/instance");
    expect(await checkServer("https://contobot.empresa.com")).toBe("unreachable");
    endsAt("http://192.168.0.10:3000/api/instance");
    expect(await checkServer("https://192.168.0.10")).toEqual({ origin: "http://192.168.0.10:3000" });
  });
  test("access is asked for the https an http address may send to", () => {
    expect(accessFor(["http://contobot.empresa.com"])).toEqual([
      "http://contobot.empresa.com/*",
      "https://contobot.empresa.com/*",
    ]);
  });
  test("another site, a page or an error is not ContoBot", async () => {
    answer(200, { name: "dougbot" });
    expect(await checkServer("https://example.com")).toBe("not-contobot");
    answer(200, { name: "something" });
    expect(await checkServer("https://example.com")).toBe("not-contobot");
    globalThis.fetch = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
    expect(await checkServer("https://example.com")).toBe("not-contobot");
    answer(404, { name: "contobot" });
    expect(await checkServer("https://example.com")).toBe("not-contobot");
  });
  test("nobody answering is unreachable", async () => {
    globalThis.fetch = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    expect(await checkServer("http://192.168.0.99:3000")).toBe("unreachable");
  });
});

describe("the typed address's candidates", () => {
  const checks = (map: Record<string, ServerCheck>) => async (origin: string) => map[origin] ?? "unreachable";
  test("the first that answers as ContoBot wins: http on the network, https when that is how it runs", async () => {
    const found = await findServer(
      ["http://192.168.0.10:3000", "https://192.168.0.10:3000"],
      checks({ "https://192.168.0.10:3000": { origin: "https://192.168.0.10:3000" } }),
    );
    expect(found).toEqual({ ok: true, origin: "https://192.168.0.10:3000" });
  });
  test("none: says the likeliest host, and that a site answered when one did", async () => {
    expect(await findServer(["http://10.0.0.5", "https://10.0.0.5"], checks({}))).toEqual({
      ok: false,
      why: "unreachable",
      host: "10.0.0.5",
    });
    expect(
      await findServer(["https://example.com", "http://example.com"], checks({ "http://example.com": "not-contobot" })),
    ).toEqual({ ok: false, why: "not-contobot", host: "example.com" });
  });
});
