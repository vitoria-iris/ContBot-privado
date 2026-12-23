import { createSpeechEngine, SpeechError } from "@contobot/adapters";
import { and, eq, isNull, schema, sql } from "@contobot/db";
import { getAgent } from "./agents";
import { requireChannelAccess } from "./channels";
import { ForbiddenError, NotFoundError, TooManyError, ValidationError } from "./errors";
import { publishUserEvent } from "./events";
import { assertLiveVoiceAllowed } from "./gateway";
import {
  agentAnswer,
  LIVE_VOICE_MAX_SECONDS,
  type LiveVoiceDeps,
  type StartLiveSession,
  talkableAgents,
} from "./live-voice";
import { elevenLabsKey, elevenLabsSessionVoice, rememberRefusal, requireMember } from "./live-voice-elevenlabs";
import { readAloudReply, speakable } from "./live-voice-reply";
import { readableWords } from "./message-preview";
import { MAX_MESSAGE_LENGTH } from "./messages";

/**
 * A call with ElevenLabs alone (docs/adr/doug-0221-elevenlabs-voice.md, addendum 2026-12-23): no speech-to-speech
 * model. The app records each thing a person says and has it written down here; what was said goes to the agent's
 * conversation as their message; the agent answers with its own AI, and ElevenLabs speaks the answer.
 */

const { liveVoiceSessions, liveVoiceRooms, messages, agents } = schema;

/** One thing said: about a minute of compressed speech is far under this. */
export const HEARD_PIECE_BYTES = 2 * 1024 * 1024;
/** The most speech one session has written down: several hours of compressed talk. */
export const HEARD_SESSION_BYTES = 120 * 1024 * 1024;
const MAX_OPEN = 6;

export async function startElevenLabsSession(
  deps: LiveVoiceDeps,
  userId: string,
  orgId: string,
  input: StartLiveSession,
) {
  const [{ open } = { open: 0 }] = await deps.db
    .select({ open: sql<number>`count(*)::int` })
    .from(liveVoiceSessions)
    .where(and(eq(liveVoiceSessions.userId, userId), isNull(liveVoiceSessions.endedAt)));
  if (Number(open) >= MAX_OPEN) throw new TooManyError("Too many voice sessions open", "live_voice.too_many");

  let agentId = input.agentId ?? null;
  let channelId: string | null = null;
  let messageId: string | null = null;
  /** Words to say as soon as it opens: a message being listened to. */
  let say: string | null = null;
  if (input.kind === "agent") {
    channelId = input.channelId as string;
  } else if (input.kind === "call") {
    const [room] = await deps.db
      .select()
      .from(liveVoiceRooms)
      .where(and(eq(liveVoiceRooms.id, input.roomId ?? sql`null`), eq(liveVoiceRooms.orgId, orgId)));
    if (!room || room.status !== "live") throw new NotFoundError("Call not found");
    await requireChannelAccess(deps.db, userId, orgId, room.channelId);
    if (room.hostUserId !== userId)
      throw new ForbiddenError("Only the room's host runs its agents", "live_voice.not_host");
    if (!agentId || !room.agentIds.includes(agentId)) throw new NotFoundError("Agent not in this room");
    channelId = room.channelId;
  } else if (input.kind === "listen") {
    const [message] = await deps.db
      .select()
      .from(messages)
      .where(and(eq(messages.id, input.messageId ?? sql`null`), eq(messages.orgId, orgId), isNull(messages.deletedAt)));
    if (!message) throw new NotFoundError("Message not found");
    await requireChannelAccess(deps.db, userId, orgId, message.channelId);
    say = speakable(readableWords(message.body, message.meta));
    if (!say) throw new ValidationError("This message has no words to tell", "live_voice.no_words");
    channelId = message.channelId;
    messageId = message.id;
    agentId = message.authorAgentId;
  }

  let agent = agentId ? await getAgent(deps.db, orgId, agentId) : null;
  if ((input.kind === "agent" || input.kind === "call") && channelId) {
    [agent = null] = await talkableAgents(deps, userId, orgId, channelId, [agentId as string]);
    if (!agent) throw new NotFoundError("Agent not found");
  }
  await assertLiveVoiceAllowed(deps.db, orgId, agent, userId);
  const ttsVoice = await elevenLabsSessionVoice(deps, orgId, agent);
  const [row] = await deps.db
    .insert(liveVoiceSessions)
    .values({
      id: Bun.randomUUIDv7(),
      orgId,
      userId,
      kind: input.kind,
      agentId: agent?.id ?? null,
      channelId,
      messageId,
      callId: input.kind === "call" ? (input.roomId ?? null) : null,
      voice: ttsVoice,
      ttsVoice,
      engine: "elevenlabs",
      paidBy: "own",
      startedAt: deps.now?.() ?? new Date(),
    })
    .returning();
  if (!row) throw new Error("live voice session not stored");
  return {
    transport: "turns" as const,
    id: row.id,
    voice: ttsVoice,
    say,
    maxSeconds: LIVE_VOICE_MAX_SECONDS[input.kind],
    minSeconds: 0,
  };
}

/** The person's own open session with ElevenLabs alone, still within its time. */
async function ownSession(deps: LiveVoiceDeps, userId: string, orgId: string, sessionId: string) {
  await requireMember(deps, userId, orgId);
  const own = and(
    eq(liveVoiceSessions.id, sessionId),
    eq(liveVoiceSessions.orgId, orgId),
    eq(liveVoiceSessions.userId, userId),
    eq(liveVoiceSessions.engine, "elevenlabs"),
    isNull(liveVoiceSessions.endedAt),
  );
  const [session] = await deps.db.select().from(liveVoiceSessions).where(own);
  const at = (deps.now?.() ?? new Date()).getTime();
  if (!session || at - session.startedAt.getTime() > LIVE_VOICE_MAX_SECONDS[session.kind] * 1000)
    throw new NotFoundError("Session not found");
  return { session, own };
}

function heardError(error: unknown) {
  const said = error instanceof SpeechError ? error.message : "";
  if (/quota_exceeded/.test(said))
    return new ValidationError("The ElevenLabs account is out of characters", "live_voice.elevenlabs_quota");
  if (/missing_permissions/.test(said))
    return new ValidationError("This ElevenLabs key lacks a permission calls need", "live_voice.elevenlabs_no_access");
  if (error instanceof SpeechError && error.reason === "auth")
    return new ValidationError("ElevenLabs refused this key", "live_voice.elevenlabs_key_invalid");
  if (error instanceof SpeechError && error.reason === "busy")
    return new TooManyError("ElevenLabs is busy", "live_voice.elevenlabs_busy");
  return new ValidationError("Couldn't reach ElevenLabs", "live_voice.elevenlabs_unreachable");
}

/** What a person just said, written down by ElevenLabs. The audio is not kept. */
export async function hearElevenLabs(
  deps: LiveVoiceDeps,
  userId: string,
  orgId: string,
  sessionId: string,
  input: { audio: Uint8Array; contentType: string },
): Promise<{ text: string }> {
  const { own } = await ownSession(deps, userId, orgId, sessionId);
  const size = input.audio.byteLength;
  if (!size || size > HEARD_PIECE_BYTES) throw new ValidationError("That audio can't be heard", "live_voice.bad_audio");
  const { apiKey } = await elevenLabsKey(deps, orgId);
  // Counted before it is sent, in one statement, so pieces at once never pass the session's limit together.
  const [counted] = await deps.db
    .update(liveVoiceSessions)
    .set({ sttBytes: sql`${liveVoiceSessions.sttBytes} + ${size}` })
    .where(and(own, sql`${liveVoiceSessions.sttBytes} + ${size} <= ${HEARD_SESSION_BYTES}`))
    .returning({ id: liveVoiceSessions.id });
  if (!counted)
    throw new TooManyError("This call reached its limit of ElevenLabs speech", "live_voice.elevenlabs_limit");
  const ear = createSpeechEngine("elevenlabs", { apiKey }, deps.fetch ? { fetch: deps.fetch } : {});
  if (!ear) throw new Error("no ElevenLabs transcription");
  const names = await deps.db
    .select({ name: agents.name })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), isNull(agents.archivedAt), isNull(agents.deletedAt)))
    .limit(50);
  try {
    const { text } = await ear.file({
      audio: input.audio,
      contentType: input.contentType,
      language: null,
      terms: names.map((n) => n.name),
      orgId,
    });
    return { text: text.trim().slice(0, 4000) };
  } catch (error) {
    const said = heardError(error);
    await rememberRefusal(deps, orgId, said);
    deps.log?.warn("live voice: ElevenLabs didn't hear", { sessionId, code: said.code });
    throw said;
  }
}

/**
 * A call with one agent: what was said becomes the person's message in its conversation, and its answer comes back to
 * them as the `live.answer` event, to be read aloud (null: it is in the chat, or still being worked on).
 */
export async function askOnElevenLabsCall(
  deps: LiveVoiceDeps,
  userId: string,
  orgId: string,
  sessionId: string,
  text: string,
): Promise<void> {
  const { session } = await ownSession(deps, userId, orgId, sessionId);
  const { channelId, agentId } = session;
  if (session.kind !== "agent" || !channelId || !agentId) throw new NotFoundError("Session not found");
  const ask = text.trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!ask) throw new ValidationError("Nothing was said");
  await requireChannelAccess(deps.db, userId, orgId, channelId);
  const [agent] = await talkableAgents(deps, userId, orgId, channelId, [agentId]);
  if (!agent) throw new NotFoundError("Agent not found");
  if (!deps.postMessage) throw new Error("live voice: postMessage is not wired");
  const since = new Date(Date.now() - 1000);
  const posted = await deps.postMessage(userId, orgId, channelId, ask, { via: "call", liveSessionId: sessionId });
  void (async () => {
    const answer = await agentAnswer(deps, { orgId, userId, channelId, agentId }, posted.id, since, () => {}).catch(
      () => null,
    );
    await publishUserEvent(deps.pubsub, orgId, userId, {
      type: "live.answer",
      sessionId,
      text: answer ? readAloudReply(answer) : null,
      inChat: Boolean(answer),
    });
  })().catch(() => deps.log?.warn("live voice: an answer wasn't told", { sessionId }));
}
