import type { ElevenLabsVoice, LiveVoiceEngine } from "@contobot/client";
import {
  GEMINI_VOICE_CATALOG,
  HOUSE_VOICE_CATALOG,
  LIVE_VOICE_CATALOG,
  liveVoiceLabel,
} from "@contobot/client/lib/live-voices";
import type { TFunction } from "i18next";
import type { PickOption } from "./PickerSheet";

/** Engines whose voices are a fixed list; ElevenLabs' are the account's. */
type ModelEngine = Exclude<LiveVoiceEngine, "elevenlabs">;

/** The pick that leaves the ElevenLabs voice to be chosen for the agent; the sheet needs a key, the agent keeps null. */
export const ELEVEN_AUTO = "auto";

export function elevenVoiceOptions(t: TFunction, voices: ElevenLabsVoice[]): PickOption[] {
  return [
    { key: ELEVEN_AUTO, label: t("liveVoice.settings.elevenAuto"), sub: t("liveVoice.settings.elevenAutoHint") },
    ...voices.map((v) => ({ key: v.id, label: v.name, sub: v.labels.join(" · ") })),
  ];
}

/** The picked ElevenLabs voice by its name in the account. */
export function elevenVoiceName(t: TFunction, id: string, voices: ElevenLabsVoice[] | undefined): string {
  return voices?.find((v) => v.id === id)?.name ?? t("liveVoice.settings.elevenAuto");
}

/**
 * An engine's voices for the picker (ADR doug-0006, docs/adr/doug-0036-house-voice.md,
 * docs/adr/doug-0157-gemini-live-voice.md): each engine has its own. GPT-Live's in the app's language first.
 */
export function voiceOptions(t: TFunction, engine: ModelEngine, language: string): PickOption[] {
  if (engine === "house")
    return HOUSE_VOICE_CATALOG.map((v) => ({
      key: v.id,
      label: v.label,
      sub: t(`liveVoice.voices.${v.presentation}`),
    }));
  if (engine === "gemini")
    return GEMINI_VOICE_CATALOG.map((v) => ({
      key: v.id,
      label: v.label,
      sub: `${t(`liveVoice.voices.trait.${v.trait}`)} · ${t(`liveVoice.voices.${v.presentation}`)}`,
    }));
  const lang = language.slice(0, 2);
  return [...LIVE_VOICE_CATALOG]
    .sort((a, b) => Number(b.lang === lang) - Number(a.lang === lang))
    .map((v) => ({
      key: v.id,
      label: liveVoiceLabel(v.id),
      sub: [t(`liveVoice.voices.${v.presentation}`), v.accent ? t(`liveVoice.voices.accent.${v.accent}`) : null]
        .filter(Boolean)
        .join(" · "),
    }));
}
