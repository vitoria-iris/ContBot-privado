import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { LiveSession } from "@contobot/client";
import { type LegHandlers, type LiveEvent, LiveLeg } from "../src/live-voice/leg";
import { ElevenLabsLeg } from "../src/live-voice/leg-elevenlabs";
import * as house from "../src/live-voice/leg-house";

/** ElevenLabs speaking a GPT-Live session (docs/adr/doug-0221-elevenlabs-voice.md), with the browser's audio faked. */

const played: number[] = [];
class FakeAudioContext {
  state = "running";
  createMediaStreamDestination = () => ({ stream: {} });
  decodeAudioData = async (bytes: ArrayBuffer) => ({ duration: bytes.byteLength / 1000 });
  createBufferSource() {
    const node = {
      buffer: null as { duration: number } | null,
      onended: null as (() => void) | null,
      connect: () => {},
      start: () => {
        played.push(node.buffer?.duration ?? 0);
        setTimeout(() => node.onended?.(), 10);
      },
      stop: () => node.onended?.(),
    };
    return node;
  }
  resume = async () => {};
  close = async () => {};
}

const original = globalThis.AudioContext;
const spies: { mockRestore(): void }[] = [];
let model: LegHandlers = {};

beforeEach(() => {
  played.length = 0;
  globalThis.AudioContext = FakeAudioContext as unknown as typeof AudioContext;
  spies.push(
    spyOn(house, "echoSafe").mockImplementation(async (stream) => ({ stream, close: () => {} })),
    spyOn(LiveLeg, "open").mockImplementation(async (_input, start, handlers) => {
      model = handlers;
      await start("v=0 offer");
      return { session: null, close: async () => {} } as unknown as LiveLeg;
    }),
  );
});
afterEach(() => {
  globalThis.AudioContext = original;
  for (const spy of spies.splice(0)) spy.mockRestore();
});

async function open(speak: NonNullable<LegHandlers["speak"]>) {
  const events: LiveEvent[] = [];
  const failures: unknown[] = [];
  const leg = await ElevenLabsLeg.open({} as MediaStreamTrack, async () => ({ id: "s1" }) as LiveSession, {
    speak,
    event: (e) => events.push(e),
    failed: (e) => failures.push(e),
  });
  const writes = (delta: string) => model.event?.({ type: "session.output_transcript.delta", delta });
  const heard = () => events.map((e) => e.delta ?? "").join("");
  return { leg, writes, heard, failures };
}

const until = async (done: () => boolean) => {
  for (let i = 0; i < 300 && !done(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(done()).toBe(true);
};

test("what the model writes is spoken in order, and its words arrive as they are heard", async () => {
  const asked: string[] = [];
  const { leg, writes, heard } = await open(async (session, text) => {
    asked.push(`${session}:${text}`);
    return new Blob([new Uint8Array(20)]);
  });
  writes("Bom dia a todos, vamos começar. ");
  writes("Primeiro, o fechamento do mês.");
  expect(heard()).toBe("");
  await until(() => !leg.busy());
  expect(asked).toEqual(["s1:Bom dia a todos, vamos começar. ", "s1:Primeiro, o fechamento do mês."]);
  expect(played).toHaveLength(2);
  expect(heard()).toBe("Bom dia a todos, vamos começar. Primeiro, o fechamento do mês.");
});

test("a failure is said once and nothing more is asked", async () => {
  let calls = 0;
  const { leg, writes, failures } = await open(async () => {
    calls++;
    throw new Error("quota");
  });
  writes("Bom dia a todos, vamos começar. ");
  await until(() => failures.length === 1);
  const after = calls;
  writes("E mais uma frase inteira aqui. ");
  await new Promise((r) => setTimeout(r, 600));
  expect(calls).toBe(after);
  expect(failures).toHaveLength(1);
  expect(leg.busy()).toBe(false);
});

test("the person talking stops the voice", async () => {
  const { leg, writes } = await open(async () => new Blob([new Uint8Array(20)]));
  writes("Bom dia a todos, vamos começar. ");
  model.event?.({ type: "session.input_transcript.delta", delta: "espera um momento" });
  await until(() => !leg.busy());
});
