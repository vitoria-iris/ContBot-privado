import { afterEach, beforeEach, expect, test } from "bun:test";
import type { TurnsLiveSession } from "@contobot/client";
import { EarLeg } from "../src/live-voice/leg-ear";

/** Listening in a call with ElevenLabs alone (docs/adr/doug-0221-elevenlabs-voice.md), with the microphone faked. */

let loudness = 0;
class FakeAudioContext {
  state = "running";
  createAnalyser = () => ({ fftSize: 0, getFloatTimeDomainData: (s: Float32Array) => void s.fill(loudness) });
  createMediaStreamSource = () => ({ connect: () => {}, disconnect: () => {} });
  resume = async () => {};
  close = async () => {};
}
class FakeRecorder {
  state = "inactive";
  mimeType = "audio/webm";
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    this.ondataavailable?.({ data: new Blob(["audio"]) });
    this.onstop?.();
  }
}

const faked = { AudioContext: FakeAudioContext, MediaRecorder: FakeRecorder, MediaStream: class {} };
const original = Object.fromEntries(Object.keys(faked).map((k) => [k, (globalThis as Record<string, unknown>)[k]]));
beforeEach(() => {
  loudness = 0;
  Object.assign(globalThis, faked);
});
afterEach(() => void Object.assign(globalThis, original));

const session: TurnsLiveSession = {
  transport: "turns",
  id: "s1",
  voice: "voiceAlicia000000001",
  say: null,
  maxSeconds: 600,
  minSeconds: 0,
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("speech is recorded to the pause, written down once and told as what the person said", async () => {
  const heard: string[] = [];
  const events: { type: string; text?: string }[] = [];
  let spoke = 0;
  const leg = new EarLeg(
    {} as MediaStreamTrack,
    session,
    {
      hear: async (sessionId) => {
        heard.push(sessionId);
        return { text: "Qual é o prazo?" };
      },
      event: (e) => events.push(e as { type: string; text?: string }),
    },
    { onSpeech: () => spoke++, idles: false },
  );
  await wait(200);
  expect(heard).toHaveLength(0);
  loudness = 0.2;
  await wait(900);
  loudness = 0;
  await wait(1400);
  expect(heard).toEqual(["s1"]);
  expect(spoke).toBe(1);
  expect(events.map((e) => e.type)).toEqual(["session.input_transcript.delta", "session.utterance.done"]);
  expect(events.at(-1)?.text).toBe("Qual é o prazo?");
  await leg.close(async () => {});
}, 15_000);

test("a failure to write it down is told once and stops the listening", async () => {
  const failures: unknown[] = [];
  let asked = 0;
  const leg = new EarLeg(
    {} as MediaStreamTrack,
    session,
    {
      hear: async () => {
        asked++;
        throw new Error("quota");
      },
      failed: (e) => failures.push(e),
    },
    { onSpeech: () => {}, idles: false },
  );
  for (let i = 0; i < 2; i++) {
    loudness = 0.2;
    await wait(500);
    loudness = 0;
    await wait(1200);
  }
  expect(asked).toBe(1);
  expect(failures).toHaveLength(1);
  await leg.close(async () => {});
}, 15_000);
