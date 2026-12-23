import type { ApiClient, TurnsLiveSession } from "@contobot/client";
import type { LegHandlers } from "./leg";

/**
 * The ears of a call with ElevenLabs alone (docs/adr/doug-0221-elevenlabs-voice.md): no model in the call. The
 * microphone is watched for speech, each thing said is recorded and written down by ElevenLabs, and the call hands it to
 * the agent in the chat. It takes the place of the GPT-Live session under `ElevenLabsLeg`, with the same events.
 */

/** How often the loudness is looked at. */
const TICK_MS = 50;
/** Silence this long after words ends what was said. */
const PAUSE_MS = 900;
/** Speech this long interrupts the voice: less is a cough or an "uhum". */
const INTERRUPT_MS = 500;
/** Less speech than this is noise, never sent. */
const MIN_SPEECH_MS = 250;
/** The quiet kept before the first word, and the longest one piece. */
const LEAD_MS = 2500;
const MAX_PIECE_MS = 45_000;
/** The least loudness taken for speech, and how far above the room's own noise it must be. */
const MIN_RMS = 0.015;
const OVER_NOISE = 3;
/** A call with one agent nobody speaks on for this long is over, as with GPT-Live. */
const IDLE_MS = 5 * 60_000;

/** What the server takes: the recording as base64 with its type. */
export async function heardInput(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { audio: btoa(binary), contentType: blob.type || "audio/webm" };
}

export const hearWith =
  (api: ApiClient, orgId: string): NonNullable<LegHandlers["hear"]> =>
  async (sessionId, audio) =>
    api.liveVoice.heard(orgId, sessionId, await heardInput(audio));

export class EarLeg {
  readonly session: TurnsLiveSession;
  private readonly ctx = new AudioContext();
  private source: MediaStreamAudioSourceNode | null = null;
  private analyser: AnalyserNode;
  private readonly samples = new Float32Array(1024);
  private input: MediaStreamTrack;
  private recorder: MediaRecorder | null = null;
  /** The recordings to be written down once they stop. */
  private readonly kept = new WeakSet<MediaRecorder>();
  private since = 0;
  private spoken = 0;
  private quietAt = 0;
  private noise = 0.005;
  private listening = true;
  private over = false;
  private timer: ReturnType<typeof setInterval>;
  private activeAt = Date.now();
  private readonly startedAt = Date.now();
  /** Pieces are written down one after the other, so they reach the call in the order they were said. */
  private chain: Promise<void> = Promise.resolve();

  constructor(
    input: MediaStreamTrack,
    session: TurnsLiveSession,
    private readonly handlers: LegHandlers,
    private readonly o: { onSpeech(): void; idles: boolean },
  ) {
    this.session = session;
    this.input = input;
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 1024;
    this.connect(input);
    if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  private connect(track: MediaStreamTrack) {
    this.source?.disconnect();
    this.source = this.ctx.createMediaStreamSource(new MediaStream([track]));
    this.source.connect(this.analyser);
  }

  private record() {
    const chunks: Blob[] = [];
    const recorder = new MediaRecorder(new MediaStream([this.input]));
    recorder.ondataavailable = (e) => chunks.push(e.data);
    recorder.onstop = () => {
      if (this.kept.has(recorder)) this.send(new Blob(chunks, { type: recorder.mimeType }));
    };
    this.recorder = recorder;
    this.since = Date.now();
    recorder.start();
  }

  /** Ends the recording: sent to be written down, or dropped. */
  private cut(keep: boolean) {
    const recorder = this.recorder;
    this.recorder = null;
    this.spoken = 0;
    this.quietAt = 0;
    if (!recorder || recorder.state === "inactive") return;
    if (keep) this.kept.add(recorder);
    recorder.stop();
  }

  private tick() {
    if (this.over) return;
    const now = Date.now();
    if (now - this.startedAt > this.session.maxSeconds * 1000) return this.handlers.closed?.("limit");
    if (this.o.idles && now - this.activeAt > IDLE_MS) return this.handlers.closed?.("idle");
    if (!this.listening) return;
    if (!this.recorder) this.record();
    this.analyser.getFloatTimeDomainData(this.samples);
    let sum = 0;
    for (const v of this.samples) sum += v * v;
    const rms = Math.sqrt(sum / this.samples.length);
    if (rms > Math.max(MIN_RMS, this.noise * OVER_NOISE)) {
      const before = this.spoken;
      this.spoken += TICK_MS;
      this.quietAt = 0;
      this.activeAt = now;
      if (before < INTERRUPT_MS && this.spoken >= INTERRUPT_MS) this.o.onSpeech();
    } else {
      this.noise = this.noise * 0.95 + rms * 0.05;
      this.quietAt ||= now;
    }
    const paused = this.spoken && this.quietAt && now - this.quietAt >= PAUSE_MS;
    if (paused || now - this.since >= MAX_PIECE_MS) this.cut(this.spoken >= MIN_SPEECH_MS);
    else if (!this.spoken && now - this.since >= LEAD_MS) this.cut(false);
  }

  private send(audio: Blob) {
    const hear = this.handlers.hear;
    if (!hear) return;
    this.chain = this.chain.then(async () => {
      if (this.over) return;
      try {
        const { text } = await hear(this.session.id, audio);
        if (!text || this.over) return;
        this.handlers.event?.({ type: "session.input_transcript.delta", delta: text });
        this.handlers.event?.({ type: "session.utterance.done", text });
      } catch (error) {
        if (this.over) return;
        this.over = true;
        this.handlers.failed?.(error);
      }
    });
  }

  /** Whether it listens: in a room, only the agent with the word does. */
  hear(on: boolean) {
    this.listening = on;
    if (!on) this.cut(false);
  }
  /** Words for the voice to say: told as the transcript a model would write. */
  answer(_delegationId: string, content: string) {
    this.activeAt = Date.now();
    if (!this.over) this.handlers.event?.({ type: "session.output_transcript.delta", delta: `${content} ` });
  }
  // Instructions are for a model; there is none here.
  instruct(_content: string) {}
  note(_content: string) {}
  say(_content: string) {}
  replaceInput(track: MediaStreamTrack) {
    this.cut(false);
    this.input = track;
    this.connect(track);
  }

  async close(end: (sessionId: string) => Promise<void>) {
    if (this.timer === undefined) return;
    this.over = true;
    clearInterval(this.timer);
    this.timer = undefined as unknown as ReturnType<typeof setInterval>;
    this.cut(false);
    void this.ctx.close().catch(() => {});
    await end(this.session.id).catch(() => {});
  }
}
