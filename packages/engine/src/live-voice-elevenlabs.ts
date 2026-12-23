import {
  createElevenLabsVoiceOut,
  DEFAULT_VOICE_OUT,
  isVoiceOutId,
  VoiceOutError,
  type VoiceOutOption,
} from "@contobot/adapters";
import { and, eq, isNull, schema, sql } from "@contobot/db";
import {
  ELEVENLABS_CALL_MODELS,
  ELEVENLABS_PIECE_CHARS,
  type ElevenLabsCallModel,
  isElevenLabsCallModel,
  liveVoiceFor,
  liveVoiceInfo,
} from "@contobot/providers/live-voice";
import type { Agent } from "./agents";
import { recordAudit } from "./audit";
import { actingFor } from "./audit-chain";
import { openSecret, sealSecret } from "./crypto";
import { ForbiddenError, NotFoundError, TooManyError, ValidationError } from "./errors";
import { gptLiveOwnKey, type LiveVoiceDeps } from "./live-voice";
import { getMembership, requirePermission } from "./organizations";

/**
 * ElevenLabs as the voice of calls (docs/adr/doug-0221-elevenlabs-voice.md): the workspace's key, its voices, and the
 * speech of a session GPT-Live listens in. The key never leaves the server, and no failure is answered with another
 * provider's voice: it is said, and the person picks.
 */

const { liveVoiceElevenLabsKeys: keys, liveVoiceSessions, organizationSettings } = schema;

const AAD = (orgId: string) => `live-voice-elevenlabs-key|${orgId}`;
/** The most characters one session may ask ElevenLabs for: an hour of talk without a pause is about half of it. */
export const ELEVENLABS_SESSION_CHARS = 120_000;
/** How long the account's voices are kept before they are asked for again. */
const VOICES_KEPT_MS = 10 * 60_000;

export interface ElevenLabsView {
  /** `none`: no key; `invalid`: ElevenLabs refused it; `no_access`: it lacks a permission the calls need. */
  state: "none" | "ok" | "invalid" | "no_access";
  /** The key's last 4 characters, for who configures the workspace. */
  hint: string | null;
  model: ElevenLabsCallModel;
  /** Who listens and answers: GPT-Live, or ElevenLabs alone with each agent's own AI. */
  ear: "gpt-live" | "elevenlabs";
}

const client = (deps: LiveVoiceDeps, apiKey: string) =>
  createElevenLabsVoiceOut(apiKey, deps.fetch ? { fetch: deps.fetch } : {});

/** What ElevenLabs said, as the app words it. Its own text stays here: nothing of it reaches a person or a log. */
export function elevenLabsError(error: unknown): ValidationError | TooManyError {
  const status = error instanceof VoiceOutError ? error.status : 0;
  const said = error instanceof VoiceOutError ? error.message : "";
  if (/quota_exceeded/.test(said))
    return new ValidationError("The ElevenLabs account is out of characters", "live_voice.elevenlabs_quota");
  if (/missing_permissions/.test(said) || status === 403)
    return new ValidationError("This ElevenLabs key lacks a permission calls need", "live_voice.elevenlabs_no_access");
  if (status === 401) return new ValidationError("ElevenLabs refused this key", "live_voice.elevenlabs_key_invalid");
  if (/voice_not_found|voice_does_not_exist/.test(said) || status === 404)
    return new ValidationError("That voice isn't in this ElevenLabs account", "live_voice.elevenlabs_no_voice");
  if (status === 429) return new TooManyError("ElevenLabs is busy", "live_voice.elevenlabs_busy");
  return new ValidationError("Couldn't reach ElevenLabs", "live_voice.elevenlabs_unreachable");
}

async function keyRow(deps: LiveVoiceDeps, orgId: string) {
  const [row] = await deps.db.select().from(keys).where(eq(keys.orgId, orgId));
  return row ?? null;
}

async function modelOf(deps: LiveVoiceDeps, orgId: string): Promise<ElevenLabsCallModel> {
  const [s] = await deps.db
    .select({ model: organizationSettings.liveVoiceElevenlabsModel })
    .from(organizationSettings)
    .where(eq(organizationSettings.orgId, orgId));
  return isElevenLabsCallModel(s?.model) ? s.model : ELEVENLABS_CALL_MODELS[0];
}

export async function elevenLabsView(deps: LiveVoiceDeps, orgId: string, editable: boolean): Promise<ElevenLabsView> {
  const row = await keyRow(deps, orgId);
  return {
    state: row ? row.status : "none",
    hint: editable ? (row?.keyHint ?? null) : null,
    model: await modelOf(deps, orgId),
    ear: await elevenLabsEarOf(deps, orgId),
  };
}

/**
 * Who listens in a call ElevenLabs speaks. Picked stays picked. With none picked: GPT-Live where something pays for it
 * (as before there was a choice), else ElevenLabs alone, so a workspace with only that key can call.
 */
export async function elevenLabsEarOf(deps: LiveVoiceDeps, orgId: string): Promise<"gpt-live" | "elevenlabs"> {
  const [s] = await deps.db
    .select({ ear: organizationSettings.liveVoiceElevenlabsEar })
    .from(organizationSettings)
    .where(eq(organizationSettings.orgId, orgId));
  if (s?.ear === "gpt-live" || s?.ear === "elevenlabs") return s.ear;
  if (await gptLiveOwnKey(deps, orgId)) return "gpt-live";
  const ready = deps.gptLiveWallet ? await deps.gptLiveWallet.wallet.ready(orgId, "gpt-live").catch(() => null) : null;
  return ready === "ready" || ready === "empty" ? "gpt-live" : "elevenlabs";
}

export async function setElevenLabsEar(
  deps: LiveVoiceDeps,
  userId: string,
  orgId: string,
  ear: "gpt-live" | "elevenlabs",
) {
  await requirePermission(deps.db, userId, orgId, "configure");
  await deps.db
    .insert(organizationSettings)
    .values({ orgId, liveVoiceElevenlabsEar: ear })
    .onConflictDoUpdate({ target: organizationSettings.orgId, set: { liveVoiceElevenlabsEar: ear } });
  await recordAudit(deps.db, {
    orgId,
    ...actingFor(userId),
    action: "live_voice.elevenlabs_ear_changed",
    target: { type: "live_voice", id: orgId },
    details: { ear },
  });
}

/** The key, opened, for a call. Throws what stops one: no key, or one ElevenLabs refused. */
export async function elevenLabsKey(deps: LiveVoiceDeps, orgId: string) {
  const row = await keyRow(deps, orgId);
  if (!row) throw new ValidationError("This workspace has no ElevenLabs key", "live_voice.elevenlabs_off");
  if (row.status === "invalid")
    throw new ValidationError("ElevenLabs refused this key", "live_voice.elevenlabs_key_invalid");
  if (row.status === "no_access")
    throw new ValidationError("This ElevenLabs key lacks a permission calls need", "live_voice.elevenlabs_no_access");
  const apiKey = await openSecret(deps.keyWrappers, row, AAD(orgId)).catch(() => null);
  if (!apiKey) throw new ValidationError("ElevenLabs refused this key", "live_voice.elevenlabs_key_invalid");
  return { apiKey, stamp: `${orgId}:${row.updatedAt.getTime()}` };
}

/** A refused key stays refused until one is saved again, so calls don't keep asking with it. */
export async function rememberRefusal(deps: LiveVoiceDeps, orgId: string, error: ValidationError | TooManyError) {
  const status =
    error.code === "live_voice.elevenlabs_key_invalid"
      ? "invalid"
      : error.code === "live_voice.elevenlabs_no_access"
        ? "no_access"
        : null;
  if (status) await deps.db.update(keys).set({ status }).where(eq(keys.orgId, orgId));
}

const listed = new Map<string, { at: number; voices: VoiceOutOption[] }>();

async function accountVoices(deps: LiveVoiceDeps, orgId: string): Promise<VoiceOutOption[]> {
  const { apiKey, stamp } = await elevenLabsKey(deps, orgId);
  const kept = listed.get(stamp);
  if (kept && Date.now() - kept.at < VOICES_KEPT_MS) return kept.voices;
  try {
    const voices = await client(deps, apiKey).voices();
    if (listed.size > 200) listed.clear();
    listed.set(stamp, { at: Date.now(), voices });
    return voices;
  } catch (error) {
    const said = elevenLabsError(error);
    await rememberRefusal(deps, orgId, said);
    throw said;
  }
}

export async function requireMember(deps: LiveVoiceDeps, userId: string, orgId: string) {
  if (!(await getMembership(deps.db, userId, orgId))) throw new ForbiddenError();
}

export async function listElevenLabsVoices(deps: LiveVoiceDeps, userId: string, orgId: string) {
  await requireMember(deps, userId, orgId);
  return { voices: await accountVoices(deps, orgId) };
}

export async function previewElevenLabsVoice(deps: LiveVoiceDeps, userId: string, orgId: string, voice: string) {
  await requireMember(deps, userId, orgId);
  if (!isVoiceOutId(voice)) throw new NotFoundError("Voice not found");
  const { apiKey } = await elevenLabsKey(deps, orgId);
  const sample = await client(deps, apiKey)
    .preview(voice)
    .catch((error) => {
      throw elevenLabsError(error);
    });
  if (!sample) throw new NotFoundError("This voice has no sample", "live_voice.elevenlabs_no_sample");
  return sample;
}

/** Keeps the key once ElevenLabs lists the account's voices with it (`configure`). */
export async function saveElevenLabsKey(deps: LiveVoiceDeps, userId: string, orgId: string, rawKey: string) {
  await requirePermission(deps.db, userId, orgId, "configure");
  const apiKey = rawKey.trim();
  if (!/^[\x21-\x7e]{20,300}$/.test(apiKey))
    throw new ValidationError("That isn't an ElevenLabs key", "live_voice.elevenlabs_key_invalid");
  await client(deps, apiKey)
    .voices()
    .catch((error) => {
      throw elevenLabsError(error);
    });
  const sealed = await sealSecret(deps.keyWrapper, apiKey, AAD(orgId));
  const hint = apiKey.slice(-4);
  const values = {
    ...sealed,
    keyHint: hint,
    status: "ok" as const,
    updatedBy: userId,
    updatedAt: deps.now?.() ?? new Date(),
  };
  await deps.db
    .insert(keys)
    .values({ orgId, ...values })
    .onConflictDoUpdate({ target: keys.orgId, set: values });
  await recordAudit(deps.db, {
    orgId,
    ...actingFor(userId),
    action: "live_voice.elevenlabs_key_saved",
    target: { type: "live_voice", id: orgId },
    details: { hint },
  });
}

export async function removeElevenLabsKey(deps: LiveVoiceDeps, userId: string, orgId: string) {
  await requirePermission(deps.db, userId, orgId, "configure");
  await deps.db.delete(keys).where(eq(keys.orgId, orgId));
  await recordAudit(deps.db, {
    orgId,
    ...actingFor(userId),
    action: "live_voice.elevenlabs_key_removed",
    target: { type: "live_voice", id: orgId },
  });
}

export async function setElevenLabsModel(deps: LiveVoiceDeps, userId: string, orgId: string, model: string) {
  await requirePermission(deps.db, userId, orgId, "configure");
  if (!isElevenLabsCallModel(model)) throw new ValidationError("Not an ElevenLabs model of calls");
  await deps.db
    .insert(organizationSettings)
    .values({ orgId, liveVoiceElevenlabsModel: model })
    .onConflictDoUpdate({ target: organizationSettings.orgId, set: { liveVoiceElevenlabsModel: model } });
  await recordAudit(deps.db, {
    orgId,
    ...actingFor(userId),
    action: "live_voice.elevenlabs_model_changed",
    target: { type: "live_voice", id: orgId },
    details: { model },
  });
}

/**
 * The voice a session speaks with: the agent's own pick, which must be in the account; else one of the account's that
 * sounds like its GPT-Live voice, the same one every call. Asking for the list first also checks the key before a
 * GPT-Live session is paid for.
 */
export async function elevenLabsSessionVoice(deps: LiveVoiceDeps, orgId: string, agent: Agent | null) {
  const voices = await accountVoices(deps, orgId);
  const chosen = agent?.elevenlabsVoice;
  if (chosen) {
    if (!voices.some((v) => v.id === chosen))
      throw new ValidationError("That voice isn't in this ElevenLabs account", "live_voice.elevenlabs_no_voice");
    return chosen;
  }
  if (!agent) return voices.find((v) => v.id === DEFAULT_VOICE_OUT)?.id ?? voices[0]?.id ?? DEFAULT_VOICE_OUT;
  const sounds = liveVoiceInfo(liveVoiceFor(agent.id, agent.voice))?.presentation;
  const word = sounds === "feminine" ? "female" : "male";
  const alike = voices.filter((v) => v.labels.some((l) => l.toLowerCase() === word));
  const pool = alike.length ? alike : voices;
  if (!pool.length)
    throw new ValidationError("This ElevenLabs account has no voices", "live_voice.elevenlabs_no_voice");
  const n = [...agent.id].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) >>> 0, 0);
  return [...pool].sort((a, b) => a.id.localeCompare(b.id))[n % pool.length]?.id ?? DEFAULT_VOICE_OUT;
}

/** A piece of what GPT-Live wrote in a session of the person's, as ElevenLabs says it. */
export async function speakElevenLabs(
  deps: LiveVoiceDeps,
  userId: string,
  orgId: string,
  sessionId: string,
  rawText: string,
) {
  await requireMember(deps, userId, orgId);
  const text = rawText.trim().slice(0, ELEVENLABS_PIECE_CHARS);
  if (!text) throw new ValidationError("Nothing to say");
  const own = and(
    eq(liveVoiceSessions.id, sessionId),
    eq(liveVoiceSessions.orgId, orgId),
    eq(liveVoiceSessions.userId, userId),
    isNull(liveVoiceSessions.endedAt),
  );
  const [session] = await deps.db.select().from(liveVoiceSessions).where(own);
  if (!session?.ttsVoice) throw new NotFoundError("Session not found");
  const { apiKey } = await elevenLabsKey(deps, orgId);
  // Counted before it is asked for, in one statement, so pieces at once never pass the session's limit together.
  const [counted] = await deps.db
    .update(liveVoiceSessions)
    .set({ ttsChars: sql`${liveVoiceSessions.ttsChars} + ${text.length}` })
    .where(and(own, sql`${liveVoiceSessions.ttsChars} + ${text.length} <= ${ELEVENLABS_SESSION_CHARS}`))
    .returning({ id: liveVoiceSessions.id });
  if (!counted)
    throw new TooManyError("This call reached its limit of ElevenLabs speech", "live_voice.elevenlabs_limit");
  try {
    return await client(deps, apiKey).speak({
      voice: session.ttsVoice,
      text,
      model: await modelOf(deps, orgId),
    });
  } catch (error) {
    const said = elevenLabsError(error);
    await rememberRefusal(deps, orgId, said);
    deps.log?.warn("live voice: ElevenLabs didn't speak", { sessionId, code: said.code });
    throw said;
  }
}
