import { afterEach, beforeEach, expect, test } from "bun:test";
import { browser, createTestServer, joinByInvitation, seedOrg, signUp, type TestServer } from "./harness";

/** The ElevenLabs routes of live voice (docs/adr/doug-0221-elevenlabs-voice.md): no response ever holds the key. */

const KEY = "sk_eleven_route_key_0000000000a1b2";
const original = globalThis.fetch;
let t: TestServer;
let refuse = false;

beforeEach(() => {
  refuse = false;
  globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = new URL(url instanceof Request ? url.url : String(url));
    if (u.host === "api.openai.com")
      return u.pathname.endsWith("/live/sessions")
        ? Response.json({ session: { id: "sess_1" }, transport: { sdp: "v=0 answer" } }, { status: 201 })
        : Response.json({ id: "gpt-live-1" });
    if (u.host !== "api.elevenlabs.io") return original(url, init);
    if (refuse) return new Response("invalid_api_key", { status: 401 });
    if (u.pathname === "/v1/speech-to-text") return Response.json({ text: "Bom dia." });
    if (u.pathname === "/v1/voices")
      return Response.json({ voices: [{ voice_id: "voiceAlicia000000001", name: "Alicia", labels: {} }] });
    return new Response(new Uint8Array([73, 68, 51]));
  }) as typeof globalThis.fetch;
});
afterEach(async () => {
  globalThis.fetch = original;
  await t.close();
});

test("connect, list, call and speak through the app; only who configures connects", async () => {
  t = await createTestServer();
  const ana = browser(t);
  await signUp(ana, "ana@acme.test");
  const { orgId } = await seedOrg(ana);
  const api = (path: string, init?: Parameters<typeof ana>[1]) => ana(`/api/app/organizations/${orgId}${path}`, init);
  const said = async (res: Response) => {
    const text = await res.text();
    expect(text).not.toContain(KEY);
    return text ? JSON.parse(text) : null;
  };

  refuse = true;
  const bad = await api("/live-voice/elevenlabs", { method: "PUT", json: { apiKey: KEY } });
  expect(bad.status).toBeGreaterThanOrEqual(400);
  expect((await said(bad)).error.code).toBe("live_voice.elevenlabs_key_invalid");
  refuse = false;

  expect((await api("/live-voice", { method: "PUT", json: { apiKey: "sk-proj-route-test-key-000001" } })).status).toBe(
    200,
  );
  const saved = await api("/live-voice/elevenlabs", { method: "PUT", json: { apiKey: KEY } });
  expect(saved.status).toBe(200);
  expect((await said(saved)).elevenlabs).toEqual({
    state: "ok",
    hint: "a1b2",
    model: "eleven_flash_v2_5",
    ear: "gpt-live",
  });
  await said(await api("/live-voice"));

  const bia = await joinByInvitation(t, ana, orgId, "bia@acme.test");
  const asBia = await bia(`/api/app/organizations/${orgId}/live-voice/elevenlabs`, {
    method: "PUT",
    json: { apiKey: KEY },
  });
  expect(asBia.status).toBe(403);

  expect((await api("/live-voice/engine", { method: "PUT", json: { engine: "elevenlabs" } })).status).toBe(200);
  const voices = await said(await api("/live-voice/elevenlabs/voices"));
  expect(voices.voices).toEqual([{ id: "voiceAlicia000000001", name: "Alicia", labels: [] }]);

  const session = await said(
    await api("/live-voice/sessions", { json: { kind: "sample", sdp: "v=0 offer sdp", tts: ["elevenlabs"] } }),
  );
  expect(session.tts).toBe("elevenlabs");
  const speech = await api(`/live-voice/sessions/${session.id}/speech`, { json: { text: "Bom dia." } });
  expect(speech.status).toBe(200);
  expect(speech.headers.get("content-type")).toBe("audio/mpeg");
  expect([...new Uint8Array(await speech.arrayBuffer())]).toEqual([73, 68, 51]);

  const alone = await api("/live-voice/elevenlabs", { method: "PUT", json: { ear: "elevenlabs" } });
  expect((await said(alone)).elevenlabs.ear).toBe("elevenlabs");
  const turns = await said(
    await api("/live-voice/sessions", {
      json: { kind: "sample", sdp: "v=0 offer sdp", tts: ["elevenlabs"], stt: ["elevenlabs"] },
    }),
  );
  expect(turns.transport).toBe("turns");
  const audio = Buffer.from([1, 2, 3]).toString("base64");
  const heard = await api(`/live-voice/sessions/${turns.id}/heard`, { json: { audio, contentType: "audio/webm" } });
  expect(await said(heard)).toEqual({ text: "Bom dia." });
  const stranger = await bia(`/api/app/organizations/${orgId}/live-voice/sessions/${turns.id}/heard`, {
    json: { audio, contentType: "audio/webm" },
  });
  expect(stranger.status).toBe(404);

  const removed = await api("/live-voice/elevenlabs", { method: "DELETE" });
  expect((await said(removed)).elevenlabs.state).toBe("none");
});
