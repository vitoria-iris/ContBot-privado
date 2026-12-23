import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import {
  ELEVENLABS_SESSION_CHARS,
  type LiveVoiceDeps,
  listElevenLabsVoices,
  liveVoiceView,
  openDm,
  removeElevenLabsKey,
  saveElevenLabsKey,
  saveLiveVoiceKey,
  setAgentVoice,
  setElevenLabsModel,
  setLiveVoiceEngine,
  speakElevenLabs,
  startLiveSession,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/** ElevenLabs as the voice of calls (docs/adr/doug-0221-elevenlabs-voice.md), with both providers faked. */

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

const OPENAI = "sk-proj-live-voice-test-key-9f3c";
const ELEVEN = "sk_eleven_test_key_00000000004b2a";
const VOICES = [
  { voice_id: "voiceAlicia000000001", name: "Alicia", labels: { gender: "female" } },
  { voice_id: "voiceBruno0000000002", name: "Bruno", labels: { gender: "male" } },
];

/** A fake OpenAI and ElevenLabs behind one `fetch`: what was asked of each, and what ElevenLabs answers with. */
function providers() {
  const eleven: { path: string; key: string | null; body?: { text: string; model_id: string } }[] = [];
  const openai: string[] = [];
  const state: { fail?: { status: number; detail: string } | "network" } = {};
  const fetch = (async (url: string | URL, init?: RequestInit) => {
    const u = new URL(String(url));
    if (u.host === "api.elevenlabs.io") {
      eleven.push({
        path: u.pathname,
        key: new Headers(init?.headers).get("xi-api-key"),
        ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}),
      });
      if (state.fail === "network") throw new TypeError("fetch failed");
      if (state.fail) return new Response(state.fail.detail, { status: state.fail.status });
      if (u.pathname === "/v1/voices") return Response.json({ voices: VOICES });
      return new Response(new Uint8Array([73, 68, 51]), { headers: { "Content-Type": "audio/mpeg" } });
    }
    openai.push(u.pathname);
    if (u.pathname.endsWith("/models/gpt-live-1")) return Response.json({ id: "gpt-live-1" });
    return Response.json(
      { session: { id: `sess_${openai.length}` }, transport: { sdp: "v=0 answer" } },
      { status: 201 },
    );
  }) as typeof globalThis.fetch;
  return { fetch, eleven, openai, state };
}

function deps(fetch: typeof globalThis.fetch): LiveVoiceDeps {
  return { db: f.db, pubsub: f.pubsub, keyWrapper: f.keyWrapper, keyWrappers: [f.keyWrapper], fetch };
}

/** A workspace with both keys and ElevenLabs picked, and the agent's DM to call in. */
async function connected() {
  f = await setup();
  const fake = providers();
  const d = deps(fake.fetch);
  await saveLiveVoiceKey(d, f.owner.id, f.org.id, OPENAI);
  await saveElevenLabsKey(d, f.owner.id, f.org.id, ELEVEN);
  await setLiveVoiceEngine(d, f.owner.id, f.org.id, "elevenlabs");
  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  const call = () =>
    startLiveSession(d, f.owner.id, f.org.id, {
      kind: "agent",
      sdp: "v=0 offer",
      agentId: f.agent.id,
      channelId: dm.id,
      tts: ["elevenlabs"],
    });
  return { d, fake, call };
}

async function opened(call: () => ReturnType<typeof startLiveSession>) {
  const s = await call();
  if (s.transport !== "webrtc") throw new Error(`opened on ${s.transport}`);
  return s;
}

describe("the workspace's ElevenLabs key", () => {
  test("checked, sealed, shown by its last 4 only to who configures, and kept apart from OpenAI's", async () => {
    f = await setup();
    const fake = providers();
    const d = deps(fake.fetch);
    expect((await liveVoiceView(d, f.owner.id, f.org.id)).elevenlabs).toEqual({
      state: "none",
      hint: null,
      model: "eleven_flash_v2_5",
    });
    await expect(setLiveVoiceEngine(d, f.owner.id, f.org.id, "elevenlabs")).rejects.toMatchObject({
      code: "live_voice.elevenlabs_off",
    });
    await saveLiveVoiceKey(d, f.owner.id, f.org.id, OPENAI);
    await saveElevenLabsKey(d, f.owner.id, f.org.id, ELEVEN);
    expect(fake.eleven.at(-1)).toMatchObject({ path: "/v1/voices", key: ELEVEN });
    const view = await liveVoiceView(d, f.owner.id, f.org.id);
    expect(view.elevenlabs).toEqual({ state: "ok", hint: "4b2a", model: "eleven_flash_v2_5" });
    expect(JSON.stringify(view)).not.toContain(ELEVEN);
    const [row] = await f.db.select().from(schema.liveVoiceElevenLabsKeys);
    expect(JSON.stringify(row)).not.toContain(ELEVEN);
    const audit = await f.db.select().from(schema.auditLog);
    expect(audit.map((a) => a.action)).toContain("live_voice.elevenlabs_key_saved");
    expect(JSON.stringify(audit, (_, v) => (typeof v === "bigint" ? String(v) : v))).not.toContain(ELEVEN);

    const member = await addMember(f.db, f.org.id, "member", "Bia");
    expect((await liveVoiceView(d, member.id, f.org.id)).elevenlabs).toMatchObject({ state: "ok", hint: null });
    await expect(saveElevenLabsKey(d, member.id, f.org.id, ELEVEN)).rejects.toThrow();
    await expect(removeElevenLabsKey(d, member.id, f.org.id)).rejects.toThrow();
    await expect(setElevenLabsModel(d, member.id, f.org.id, "eleven_multilingual_v2")).rejects.toThrow();

    // Removing it leaves the OpenAI key, and switching back and forth leaves both.
    await setLiveVoiceEngine(d, f.owner.id, f.org.id, "elevenlabs");
    await setLiveVoiceEngine(d, f.owner.id, f.org.id, "gpt-live");
    expect((await liveVoiceView(d, f.owner.id, f.org.id)).elevenlabs?.state).toBe("ok");
    await removeElevenLabsKey(d, f.owner.id, f.org.id);
    expect(await liveVoiceView(d, f.owner.id, f.org.id)).toMatchObject({
      state: "ok",
      hint: "9f3c",
      elevenlabs: { state: "none" },
    });
  });

  test("a refused key, a missing permission, the quota and the network are each said, and nothing is kept", async () => {
    f = await setup();
    const fake = providers();
    const d = deps(fake.fetch);
    const cases = [
      [{ status: 401, detail: `{"detail":{"status":"invalid_api_key"}}` }, "live_voice.elevenlabs_key_invalid"],
      [{ status: 401, detail: `{"detail":{"status":"missing_permissions"}}` }, "live_voice.elevenlabs_no_access"],
      [{ status: 401, detail: `{"detail":{"status":"quota_exceeded"}}` }, "live_voice.elevenlabs_quota"],
      [{ status: 429, detail: "slow down" }, "live_voice.elevenlabs_busy"],
      ["network", "live_voice.elevenlabs_unreachable"],
    ] as const;
    for (const [fail, code] of cases) {
      fake.state.fail = fail;
      const before = fake.eleven.length;
      const error = await saveElevenLabsKey(d, f.owner.id, f.org.id, ELEVEN).catch((e) => e);
      expect(error.code).toBe(code);
      expect(error.message).not.toContain(ELEVEN);
      expect(fake.eleven.length).toBe(before + 1);
    }
    expect((await liveVoiceView(d, f.owner.id, f.org.id)).elevenlabs?.state).toBe("none");
  });
});

describe("a call spoken by ElevenLabs", () => {
  test("lists the account's voices and speaks each piece with the agent's pick and the model chosen", async () => {
    const { d, fake, call } = await connected();
    expect((await listElevenLabsVoices(d, f.owner.id, f.org.id)).voices.map((v) => v.name)).toEqual([
      "Alicia",
      "Bruno",
    ]);
    await setAgentVoice(f.db, f.owner.id, f.org.id, f.agent.id, "voiceBruno0000000002", { engine: "elevenlabs" });
    await setElevenLabsModel(d, f.owner.id, f.org.id, "eleven_multilingual_v2");
    const session = await opened(call);
    expect(session.tts).toBe("elevenlabs");
    const audio = await speakElevenLabs(d, f.owner.id, f.org.id, session.id, "Bom dia, pessoal.");
    expect(audio.mimeType).toBe("audio/mpeg");
    expect([...audio.bytes]).toEqual([73, 68, 51]);
    expect(fake.eleven.at(-1)).toMatchObject({
      path: "/v1/text-to-speech/voiceBruno0000000002",
      key: ELEVEN,
      body: { text: "Bom dia, pessoal.", model_id: "eleven_multilingual_v2" },
    });
    // Only its own person's session is spoken.
    const member = await addMember(f.db, f.org.id, "member", "Bia");
    await expect(speakElevenLabs(d, member.id, f.org.id, session.id, "oi")).rejects.toThrow("Session not found");
  });

  test("an app that can't play it is refused: no other voice takes its place", async () => {
    const { d, fake } = await connected();
    await expect(startLiveSession(d, f.owner.id, f.org.id, { kind: "sample", sdp: "v=0 offer" })).rejects.toMatchObject(
      { code: "live_voice.elevenlabs_app" },
    );
    expect(fake.openai.filter((p) => p.endsWith("/live/sessions"))).toHaveLength(0);
  });

  test("GPT-Live picked again speaks as before, with no ElevenLabs call", async () => {
    const { d, fake, call } = await connected();
    await setLiveVoiceEngine(d, f.owner.id, f.org.id, "gpt-live");
    const before = fake.eleven.length;
    const session = await opened(call);
    expect(session).not.toHaveProperty("tts");
    expect(fake.eleven.length).toBe(before);
    await expect(speakElevenLabs(d, f.owner.id, f.org.id, session.id, "oi")).rejects.toThrow("Session not found");
  });

  test("a failure is one call to ElevenLabs, keeps ElevenLabs picked, and a refused key stops the next one", async () => {
    const { d, fake, call } = await connected();
    const session = await opened(call);
    const say = () => speakElevenLabs(d, f.owner.id, f.org.id, session.id, "Bom dia, pessoal.");

    fake.state.fail = { status: 401, detail: `{"detail":{"status":"quota_exceeded"}}` };
    let before = fake.eleven.length;
    await expect(say()).rejects.toMatchObject({ code: "live_voice.elevenlabs_quota" });
    expect(fake.eleven.length).toBe(before + 1);
    expect((await liveVoiceView(d, f.owner.id, f.org.id)).engine).toBe("elevenlabs");

    // The quota comes back by itself; a refused key waits for a new one.
    fake.state.fail = { status: 401, detail: "invalid_api_key" };
    await expect(say()).rejects.toMatchObject({ code: "live_voice.elevenlabs_key_invalid" });
    fake.state.fail = undefined;
    before = fake.eleven.length;
    await expect(say()).rejects.toMatchObject({ code: "live_voice.elevenlabs_key_invalid" });
    await expect(call()).rejects.toMatchObject({ code: "live_voice.elevenlabs_key_invalid" });
    expect(fake.eleven.length).toBe(before);
    expect((await liveVoiceView(d, f.owner.id, f.org.id)).elevenlabs?.state).toBe("invalid");
    await saveElevenLabsKey(d, f.owner.id, f.org.id, ELEVEN);
    expect((await say()).bytes.length).toBe(3);
  });

  test("a session stops at its limit of characters, before ElevenLabs is asked", async () => {
    const { d, fake, call } = await connected();
    const session = await opened(call);
    await f.db
      .update(schema.liveVoiceSessions)
      .set({ ttsChars: ELEVENLABS_SESSION_CHARS - 2 })
      .where(eq(schema.liveVoiceSessions.id, session.id));
    const before = fake.eleven.length;
    await expect(speakElevenLabs(d, f.owner.id, f.org.id, session.id, "Bom dia")).rejects.toMatchObject({
      code: "live_voice.elevenlabs_limit",
    });
    expect(fake.eleven.length).toBe(before);
  });
});
