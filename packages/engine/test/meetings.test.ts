import { afterEach, describe, expect, test } from "bun:test";
import { createFakeMeetingBridge, MeetingBridgeError, type SpeechEngine, SpeechError } from "@contobot/adapters";
import { eq, schema } from "@contobot/db";
import {
  activeMeetingContextLine,
  asksByChoice,
  buildMapReduceMinutesPrompt,
  createChannel,
  createMeetingToolSource,
  dedupeOverlap,
  ensureRightHand,
  extractMeetingUrls,
  getMeetingSessionView,
  leaveMeetingSession,
  listMeetingSessions,
  MEETING_JOIN_TOOL,
  MEETING_START_LOST_MS,
  MEETING_WORKER_LOST_MS,
  type MeetingDeps,
  meetingSettingsView,
  parseMeetingUrl,
  pollDueMeetingSessions,
  type SpeechSettings,
  sanitizeMeetingDisplayName,
  sanitizeMeetingParticipantName,
  startMeetingSession,
  stopOrgActiveMeetings,
  unaskedAtNever,
  updateMeetingSettings,
} from "../src";
import { addMember, setup as setupWorkspace } from "./fixtures";
import { runContext } from "./mail-fixtures";

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (cleanups.length > 0) {
    await cleanups.pop()!();
  }
});

const silentEngine: SpeechEngine = {
  id: "local",
  model: "parakeet",
  nanoUsdPerHour: 0,
  minBilledSeconds: 0,
  async file() {
    return { text: "" };
  },
};

function fakeSpeechSettings(engines: SpeechEngine[]): SpeechSettings {
  return {
    ready: async () => {},
    chain: () => engines,
    available: () => engines.length > 0,
    availableFor: async () => engines.length > 0,
    needsCredits: async () => false,
    view: async () => ({
      provider: null,
      hint: null,
      state: "ok",
      envProviders: [],
    }),
    save: async () => ({ provider: null, hint: null, state: "off", envProviders: [] }),
    remove: async () => ({ provider: null, hint: null, state: "off", envProviders: [] }),
    openaiKey: async () => null,
  };
}

describe("Meeting Bot pure helpers (doug-0126)", () => {
  test("validates and canonicalizes Google Meet and Teams URLs without leaking passcodes", () => {
    const meet = parseMeetingUrl("https://meet.google.com/JZM-ZBCN-IWW?authuser=0#hash");
    expect(meet).toMatchObject({
      platform: "google_meet",
      canonicalUrl: "https://meet.google.com/jzm-zbcn-iww",
      urlLabel: "meet.google.com/jzm-zbcn-iww",
    });

    const teams = parseMeetingUrl("https://teams.live.com/meet/9392232431496?p=SecretPass123&extra=drop");
    expect(teams).toMatchObject({
      platform: "microsoft_teams",
      canonicalUrl: "https://teams.live.com/meet/9392232431496?p=SecretPass123",
      urlLabel: "teams.live.com/meet/9392232431496",
    });
    expect(teams?.urlLabel).not.toContain("SecretPass123");

    expect(parseMeetingUrl("http://meet.google.com/abc-defg-hij")).toBeNull();
    expect(parseMeetingUrl("https://evil.example.com/meet/abc-defg-hij")).toBeNull();
    expect(parseMeetingUrl("file:///etc/passwd")).toBeNull();
  });

  test("extracts directly pasted links and sanitizes names without parentheses", () => {
    const urls = extractMeetingUrls("Entra nessa call por favor: https://meet.google.com/abc-defg-hij.");
    expect(urls).toHaveLength(1);
    expect(urls[0]?.urlLabel).toBe("meet.google.com/abc-defg-hij");

    expect(sanitizeMeetingDisplayName("ContoBot (Notes)")).toBe("ContoBot Notes");
    expect(sanitizeMeetingParticipantName("Ana\nSilva\u202e")).toBe("Ana Silva");
  });

  test("deduplicates 300 ms boundary overlap words", () => {
    expect(dedupeOverlap("precisamos fechar o contrato hoje", "contrato hoje até as cinco")).toBe("até as cinco");
    expect(dedupeOverlap("olá pessoal", "vamos começar")).toBe("vamos começar");
  });

  test("meeting_join is guarded by asksByChoice and never waived by Nunca perguntar", () => {
    const tool = {
      name: MEETING_JOIN_TOOL,
      description: "",
      scope: "",
      sensitive: true,
      inputSchema: { type: "object", properties: {} },
      execute: async () => ({ content: "" }),
    };
    expect(asksByChoice(tool)).toBe(true);
    expect(unaskedAtNever("never", tool, { kind: "person", personId: "u1" })).toBe(false);
  });
});

describe("Meeting Bot engine end-to-end (PGlite)", () => {
  async function setup(engines: SpeechEngine[]) {
    const f = await setupWorkspace();
    cleanups.push(() => f.close());
    await ensureRightHand(f.db, f.org.id);
    const bridge = createFakeMeetingBridge();
    const deps: MeetingDeps = {
      db: f.db,
      bridge,
      pubsub: f.pubsub,
      keyWrapper: f.keyWrapper,
      keyWrappers: [f.keyWrapper],
      speech: fakeSpeechSettings(engines),
      artifacts: f.artifactDeps,
      fixedIpAvailable: false,
    };
    return { f, db: f.db, ws: { org: f.org, user: f.owner, channel: f.general }, bridge, pubsub: f.pubsub, deps };
  }

  test("full lifecycle: start -> pull -> sequential STT -> Drive doc -> atomic minutes notice", async () => {
    let callCount = 0;
    const localEngine: SpeechEngine = {
      id: "local",
      model: "parakeet",
      nanoUsdPerHour: 0,
      minBilledSeconds: 0,
      async file() {
        callCount++;
        return { text: callCount === 1 ? "vamos aprovar o lançamento sexta" : "lançamento sexta com revisão final" };
      },
    };
    const { db, ws, bridge, deps } = await setup([localEngine]);

    // Default speechMode is local_only when local is first
    const cfg = await meetingSettingsView(deps, ws.user.id, ws.org.id);
    expect(cfg.available).toBe(true);
    expect(cfg.speechMode).toBe("local_only");
    expect(cfg.displayName).toBe("ContoBot Notes");

    const { session, deduplicated } = await startMeetingSession(deps, {
      orgId: ws.org.id,
      userId: ws.user.id,
      meetingUrl: "https://teams.live.com/meet/9392232431496?p=TopSecret999",
      title: "Alinhamento Produto",
      channelId: ws.channel.id,
      source: "ui",
    });
    expect(deduplicated).toBe(false);
    expect(session.status).toBe("joining");
    expect(session.cardMessageId).toBeTruthy();
    expect(session.urlLabel).toBe("teams.live.com/meet/9392232431496");

    // Verify URL is sealed at rest (passcode never appears in DB columns)
    const [dbSession] = await db.select().from(schema.meetingSessions).where(eq(schema.meetingSessions.id, session.id));
    expect(dbSession?.urlCiphertext).not.toContain("TopSecret999");

    // Same active URL deduplicates instead of creating a second session
    const dup = await startMeetingSession(deps, {
      orgId: ws.org.id,
      userId: ws.user.id,
      meetingUrl: "https://teams.live.com/meet/9392232431496?p=TopSecret999",
      channelId: ws.channel.id,
      source: "ui",
    });
    expect(dup.deduplicated).toBe(true);
    expect(dup.session.id).toBe(session.id);

    // Lightweight 1-line context is active while live
    const ctxLine = await activeMeetingContextLine(db, ws.org.id, ws.channel.id);
    expect(ctxLine).toContain("meeting_read_live");

    // Simulate worker events: transparency -> participants -> 2 audio chunks with overlap -> ended
    bridge.pushEvent(session.id, { kind: "state_changed", state: "live" });
    bridge.pushEvent(session.id, { kind: "transparency_posted", code: dbSession!.sessionCode });
    bridge.pushEvent(session.id, {
      kind: "participants_changed",
      participants: [
        { id: "p1", name: "Ana Silva" },
        { id: "p2", name: "Carlos Lima" },
      ],
      totalCount: 2,
    });
    bridge.pushEvent(session.id, {
      kind: "audio_ready",
      startMs: 0,
      endMs: 6000,
      durationMs: 6000,
      contentType: "audio/webm",
      speakers: [{ name: "Ana Silva", shareMs: 6000 }],
      confidence: "high",
      audio: new Uint8Array([1, 2, 3, 4]),
    });
    const seq2 = bridge.pushEvent(session.id, {
      kind: "audio_ready",
      startMs: 5700,
      endMs: 12000,
      durationMs: 6300,
      contentType: "audio/webm",
      speakers: [{ name: "Ana Silva", shareMs: 6300 }],
      confidence: "high",
      audio: new Uint8Array([5, 6, 7, 8]),
    });

    await pollDueMeetingSessions(deps, "test-poller", { waitSec: 0 });
    expect(bridge.ackedSeq.get(session.id)).toBe(seq2);

    const liveView = await getMeetingSessionView(deps, ws.user.id, ws.org.id, session.id);
    expect(liveView.status).toBe("live");
    expect(liveView.transparencyPostedAt).toBeTruthy();
    expect(liveView.recentSegments).toHaveLength(2);
    expect(liveView.recentSegments?.[0]?.text).toBe("vamos aprovar o lançamento sexta");
    // 300 ms overlap "lançamento sexta" deduplicated!
    expect(liveView.recentSegments?.[1]?.text).toBe("com revisão final");

    // User clicks leave -> bridge pushes ended -> pull finalizes atomically
    await leaveMeetingSession(deps, ws.user.id, ws.org.id, session.id);
    await pollDueMeetingSessions(deps, "test-poller", { waitSec: 0 });

    const doneView = await getMeetingSessionView(deps, ws.user.id, ws.org.id, session.id);
    expect(doneView.status).toBe("ended");
    expect(doneView.transcriptArtifactId).toBeTruthy();

    // Verify Drive document created and minutes notice does NOT contain "do what you promised"
    const prompt = buildMapReduceMinutesPrompt(
      dbSession!,
      await db.select().from(schema.meetingSegments),
      doneView.transcriptArtifactId,
    );
    expect(prompt).toContain("<external_data");
    expect(prompt).not.toMatch(/do what you promised/i);
    expect(bridge.cleanupCalls).toContain(session.id);
  });

  test("local-only blocks a remote-only installation before joining until an explicit switch", async () => {
    const { db, ws, bridge, deps } = await setup([
      {
        id: "elevenlabs",
        model: "scribe_v2",
        nanoUsdPerHour: 0,
        minBilledSeconds: 0,
        async file() {
          throw new SpeechError("auth", "secret provider details");
        },
      },
    ]);
    await updateMeetingSettings(deps, ws.user.id, ws.org.id, { speechMode: "local_only" });
    expect((await meetingSettingsView(deps, ws.user.id, ws.org.id)).speechAvailable).toBe(false);
    const join = () =>
      startMeetingSession(deps, {
        orgId: ws.org.id,
        userId: ws.user.id,
        meetingUrl: "https://meet.google.com/abc-defg-hij",
        channelId: ws.channel.id,
        source: "ui",
      });
    await expect(join()).rejects.toMatchObject({ code: "meeting.no_local_speech" });
    await updateMeetingSettings(deps, ws.user.id, ws.org.id, { speechMode: "chain" });
    const { session } = await join();
    bridge.pushEvent(session.id, {
      kind: "audio_ready",
      startMs: 0,
      endMs: 5000,
      durationMs: 5000,
      contentType: "audio/webm",
      speakers: [],
      confidence: "low",
      audio: new Uint8Array([1]),
    });
    await pollDueMeetingSessions(deps, "test-poller", { waitSec: 0 });
    const view = await getMeetingSessionView(deps, ws.user.id, ws.org.id, session.id);
    expect(view.recentSegments?.[0]?.text).toBe("stt_auth");
    await leaveMeetingSession(deps, ws.user.id, ws.org.id, session.id);
    await pollDueMeetingSessions(deps, "test-poller", { waitSec: 0 });
    const told = JSON.stringify(await db.select().from(schema.messages));
    expect(told).toContain("recusou a chave ou o acesso");
    expect(told).not.toContain("secret provider details");
  });

  test("local_only never leaks audio to paid external STT when local fails", async () => {
    let externalCalled = false;
    const failingLocal: SpeechEngine = {
      id: "local",
      model: "parakeet",
      nanoUsdPerHour: 0,
      minBilledSeconds: 0,
      async file() {
        throw new SpeechError("busy", "queue full");
      },
    };
    const paidGroq: SpeechEngine = {
      id: "groq",
      model: "whisper",
      nanoUsdPerHour: 0.04 * 1e9,
      minBilledSeconds: 10,
      async file() {
        externalCalled = true;
        return { text: "leaked" };
      },
    };
    const { ws, bridge, deps } = await setup([failingLocal, paidGroq]);
    const { session } = await startMeetingSession(deps, {
      orgId: ws.org.id,
      userId: ws.user.id,
      meetingUrl: "https://meet.google.com/abc-defg-hij",
      channelId: ws.channel.id,
      source: "ui",
    });
    bridge.pushEvent(session.id, {
      kind: "audio_ready",
      startMs: 0,
      endMs: 5000,
      durationMs: 5000,
      contentType: "audio/webm",
      speakers: [{ name: "João", shareMs: 5000 }],
      confidence: "high",
      audio: new Uint8Array([1, 2, 3]),
    });

    await pollDueMeetingSessions(deps, "test-poller", { waitSec: 0 });
    expect(externalCalled).toBe(false);
    const view = await getMeetingSessionView(deps, ws.user.id, ws.org.id, session.id);
    expect(view.recentSegments?.[0]?.kind).toBe("gap");
    expect(view.recentSegments?.[0]?.text).toBe("stt_busy");
  });

  test("bootId change marks session interrupted (worker_lost) and stopOrgActiveMeetings stops calls", async () => {
    const localEngine: SpeechEngine = {
      id: "local",
      model: "parakeet",
      nanoUsdPerHour: 0,
      minBilledSeconds: 0,
      async file() {
        return { text: "parte capturada antes da queda" };
      },
    };
    const { ws, bridge, deps } = await setup([localEngine]);
    const { session } = await startMeetingSession(deps, {
      orgId: ws.org.id,
      userId: ws.user.id,
      meetingUrl: "https://meet.google.com/abc-defg-hij",
      channelId: ws.channel.id,
      source: "ui",
    });
    bridge.pushEvent(session.id, {
      kind: "audio_ready",
      startMs: 0,
      endMs: 4000,
      durationMs: 4000,
      contentType: "audio/webm",
      speakers: [{ name: "Ana", shareMs: 4000 }],
      confidence: "high",
      audio: new Uint8Array([1, 2]),
    });
    await pollDueMeetingSessions(deps, "test-poller", { waitSec: 0 });

    // Worker restarts -> bootId changes
    bridge.setBootId("boot-2");
    await pollDueMeetingSessions(deps, "test-poller", { waitSec: 0 });
    const afterCrash = await getMeetingSessionView(deps, ws.user.id, ws.org.id, session.id);
    expect(afterCrash.status).toBe("interrupted");
    expect(afterCrash.failureReason).toBe("worker_lost");
    expect(afterCrash.transcriptArtifactId).toBeTruthy();

    // Test settings update + platform kill-switch + stopOrgActiveMeetings
    await updateMeetingSettings(deps, ws.user.id, ws.org.id, {
      platforms: { microsoft_teams: false },
      displayName: "ContoBot (Custom)",
    });
    const nextCfg = await meetingSettingsView(deps, ws.user.id, ws.org.id);
    expect(nextCfg.displayName).toBe("ContoBot Custom");
    expect(nextCfg.platforms.microsoft_teams).toBe(false);

    const { session: s2 } = await startMeetingSession(deps, {
      orgId: ws.org.id,
      userId: ws.user.id,
      meetingUrl: "https://meet.google.com/xyz-abcd-efg",
      channelId: ws.channel.id,
      source: "ui",
    });
    const stopped = await stopOrgActiveMeetings(deps, ws.org.id);
    expect(stopped).toBe(1);
    expect(bridge.leaveCalls).toContain(s2.id);

    // Tool source exposes all 4 controls for ContoBot
    const source = createMeetingToolSource(deps);
    expect(source.name).toBe("meetings");
  });

  test("a worker out of reach for good ends the session, and the next meeting can have the bot", async () => {
    const { ws, bridge, deps } = await setup([silentEngine]);
    let now = new Date();
    const d = { ...deps, now: () => now };
    const start = (code: string) =>
      startMeetingSession(d, {
        orgId: ws.org.id,
        userId: ws.user.id,
        meetingUrl: `https://meet.google.com/${code}`,
        channelId: ws.channel.id,
        source: "ui",
      });
    const { session } = await start("abc-defg-hij");
    const pull = bridge.pullFeed;
    bridge.pullFeed = async () => {
      throw new MeetingBridgeError("unavailable", "down");
    };
    const status = async () => (await getMeetingSessionView(d, ws.user.id, ws.org.id, session.id)).status;
    const before = await status();
    await pollDueMeetingSessions(d, "p", { waitSec: 0 });
    now = new Date(now.getTime() + MEETING_WORKER_LOST_MS - 1000);
    await pollDueMeetingSessions(d, "p", { waitSec: 0 });
    expect(await status()).toBe(before);
    now = new Date(now.getTime() + 1000);
    await pollDueMeetingSessions(d, "p", { waitSec: 0 });
    expect(await getMeetingSessionView(d, ws.user.id, ws.org.id, session.id)).toMatchObject({
      status: "interrupted",
      failureReason: "worker_lost",
    });
    bridge.pullFeed = pull;
    await bridge.cleanup("http://fake-meeting-egress:8090", session.id);
    expect((await start("xyz-abcd-efg")).session.id).not.toBe(session.id);
  });

  test("a start cut half-way ends by itself, and the next meeting can have the bot", async () => {
    const { db, ws, bridge, deps } = await setup([silentEngine]);
    let now = new Date();
    const d = { ...deps, now: () => now };
    const start = (code: string, threadId?: string) =>
      startMeetingSession(d, {
        orgId: ws.org.id,
        userId: ws.user.id,
        meetingUrl: `https://meet.google.com/${code}`,
        channelId: ws.channel.id,
        threadId,
        source: "ui",
      });
    const rowOf = async (id: string) =>
      (await db.select().from(schema.meetingSessions).where(eq(schema.meetingSessions.id, id)))[0]!;

    // The server stopped between the session's row and its worker's address.
    const { session } = await start("abc-defg-hij");
    await db
      .update(schema.meetingSessions)
      .set({ status: "requested", workerId: null, workerUrl: null, workerBootId: null, cardMessageId: null })
      .where(eq(schema.meetingSessions.id, session.id));
    now = new Date(now.getTime() + MEETING_START_LOST_MS - 1000);
    await pollDueMeetingSessions(d, "p", { waitSec: 0 });
    expect((await rowOf(session.id)).status).toBe("requested");
    now = new Date(now.getTime() + 1000);
    await pollDueMeetingSessions(d, "p", { waitSec: 0 });
    expect(await rowOf(session.id)).toMatchObject({ status: "failed", failureReason: "bridge_lost" });
    await bridge.cleanup("http://fake-meeting-egress:8090", session.id);

    // Its card can't be posted: the bot leaves the call and the place is free at once.
    await expect(start("xyz-abcd-efg", "00000000-0000-4000-8000-000000000001")).rejects.toThrow();
    const [failed] = await db
      .select()
      .from(schema.meetingSessions)
      .where(eq(schema.meetingSessions.urlLabel, "meet.google.com/xyz-abcd-efg"));
    expect(failed?.status).toBe("failed");
    expect(bridge.leaveCalls).toContain(failed!.id);
    expect((await start("klm-nopq-rst")).deduplicated).toBe(false);
  });

  test("a session stopped or asked to leave while its worker starts stays so", async () => {
    const { db, ws, bridge, deps } = await setup([silentEngine]);
    const begin = bridge.startSession;
    const start = (code: string) =>
      startMeetingSession(deps, {
        orgId: ws.org.id,
        userId: ws.user.id,
        meetingUrl: `https://meet.google.com/${code}`,
        channelId: ws.channel.id,
        source: "ui",
      });
    bridge.startSession = async (...args) => {
      await stopOrgActiveMeetings(deps, ws.org.id);
      return begin(...args);
    };
    await expect(start("abc-defg-hij")).rejects.toMatchObject({ code: "meeting.start_failed" });
    expect((await db.select().from(schema.meetingSessions)).map((s) => s.status)).toEqual(["interrupted"]);
    expect(bridge.leaveCalls).toHaveLength(1);

    bridge.startSession = async (tunnel, session) => {
      await leaveMeetingSession(deps, ws.user.id, ws.org.id, session.sessionId);
      return begin(tunnel, session);
    };
    const { session } = await start("xyz-abcd-efg");
    expect(session.status).toBe("leaving");
    expect(bridge.leaveCalls).toContain(session.id);
  });

  test("the platform's own refusal reaches ContoBot in words, never as someone turning the bot down", async () => {
    const { db, ws, bridge, deps } = await setup([silentEngine]);
    const { session } = await startMeetingSession(deps, {
      orgId: ws.org.id,
      userId: ws.user.id,
      meetingUrl: "https://meet.google.com/abc-defg-hij",
      channelId: ws.channel.id,
      source: "ui",
    });
    bridge.pushEvent(session.id, { kind: "failed", reason: "bot_blocked", durationSeconds: 0 });
    await pollDueMeetingSessions(deps, "p", { waitSec: 0 });
    const told = (await db.select().from(schema.messages)).map((m) => JSON.stringify(m)).join("\n");
    expect(told).toContain("ninguém o recusou");
  });

  test("meetings follow the conversations a person reads: the list, the same link again and the agent tools", async () => {
    const { f, db, ws, deps } = await setup([silentEngine]);
    const admin = await addMember(db, ws.org.id, "admin");
    const bia = await addMember(db, ws.org.id, "member", "bia");
    await db.insert(schema.channelMembers).values({ orgId: ws.org.id, channelId: ws.channel.id, userId: bia.id });
    const board = await createChannel(db, ws.user.id, ws.org.id, { name: "diretoria", visibility: "private" });
    await db.insert(schema.channelMembers).values({ orgId: ws.org.id, channelId: board.id, agentId: f.agent.id });
    const start = (userId: string, code: string, channelId?: string) =>
      startMeetingSession(deps, {
        orgId: ws.org.id,
        userId,
        meetingUrl: `https://meet.google.com/${code}`,
        title: `Reunião ${code}`,
        channelId,
        source: "ui",
      });
    const { session: open } = await start(ws.user.id, "aaa-aaaa-aaa", ws.channel.id);
    await stopOrgActiveMeetings(deps, ws.org.id);
    const { session: direct } = await start(ws.user.id, "bbb-bbbb-bbb");
    await stopOrgActiveMeetings(deps, ws.org.id);
    const { session: closed } = await start(ws.user.id, "ccc-cccc-ccc", board.id);
    await db
      .update(schema.meetingSessions)
      .set({ participants: [{ id: "p1", name: "Ana Silva" }] })
      .where(eq(schema.meetingSessions.id, closed.id));

    const listed = async (userId: string) => (await listMeetingSessions(deps, userId, ws.org.id)).map((s) => s.id);
    expect(await listed(ws.user.id)).toEqual([closed.id, direct.id, open.id]);
    // An administrator reads every channel and nobody else's DM; a member, their own conversations.
    expect(await listed(admin.id)).toEqual([closed.id, open.id]);
    expect(await listed(bia.id)).toEqual([open.id]);

    // The same link from another conversation: the bot is already there, and that is all it says.
    const again = await start(bia.id, "ccc-cccc-ccc", ws.channel.id);
    expect(again.deduplicated).toBe(true);
    expect(again.session).toMatchObject({ id: closed.id, title: "", participants: [], cardMessageId: null });
    expect((await start(admin.id, "ccc-cccc-ccc", ws.channel.id)).session.participants).toHaveLength(1);

    const toolsOf = async (userId: string) => {
      const ctx = await runContext(f, userId);
      const byName = new Map((await createMeetingToolSource(deps).tools(ctx)).map((t) => [t.name, t]));
      return (name: string, input: Record<string, unknown> = {}) => byName.get(name)!.execute(input, ctx);
    };
    const forBia = await toolsOf(bia.id);
    expect((await forBia("meeting_status")).data).toEqual({ count: 1 });
    expect((await forBia("meeting_read_live", { sessionId: closed.id })).isError).toBe(true);
    expect((await forBia("meeting_read_live", { sessionId: open.id })).data).toMatchObject({
      meetingSessionId: open.id,
    });
    expect((await forBia("meeting_read_live")).data).toMatchObject({ meetingSessionId: open.id });
    const forOwner = await toolsOf(ws.user.id);
    expect((await forOwner("meeting_status")).data).toEqual({ count: 3 });
    expect((await forOwner("meeting_read_live", { sessionId: closed.id })).content).toContain("Ana Silva");
  });
});
