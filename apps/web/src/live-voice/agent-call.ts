import type { ApiClient, RealtimeConnection } from "@contobot/client";
import { openVoiceLeg, type VoiceLeg } from "./leg";
import { hearWith } from "./leg-ear";
import type { SoloPhrases } from "./room";
import { foldBands } from "./voice-wave";

/**
 * A call with one agent (ADR doug-0006): the microphone and the agent's voice go between this
 * browser and OpenAI; the server hands what is asked to the agent in its conversation and gives its answer back to the
 * voice, so the chat shows the work while the person talks. This side only carries the audio and the captions.
 */

export interface AgentCallState {
  phase: "connecting" | "live" | "ended" | "failed";
  error: unknown;
  micOn: boolean;
  /** What the agent is saying now, or what the person just said. */
  caption: { who: "agent" | "me"; text: string } | null;
  startedAt: number;
}

const CAPTION_IDLE_MS = 1400;

export class AgentCall {
  private state: AgentCallState = {
    phase: "connecting",
    error: null,
    micOn: true,
    caption: null,
    startedAt: Date.now(),
  };
  private listeners = new Set<() => void>();
  private ctx: AudioContext | null = null;
  private mic: MediaStream | null = null;
  private leg: VoiceLeg | null = null;
  private audio: HTMLAudioElement | null = null;
  private analyser: AnalyserNode | null = null;
  private level = 0;
  private frame = 0;
  private done = false;
  private captionIdle: ReturnType<typeof setTimeout> | null = null;
  private off: (() => void) | null = null;

  constructor(
    private readonly o: {
      api: ApiClient;
      orgId: string;
      agentId: string;
      channelId: string;
      language: string;
      connection: RealtimeConnection | null;
      phrases: SoloPhrases;
    },
  ) {}

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  getState = () => this.state;
  loudness = () => this.level;
  private micAnalyser: AnalyserNode | null = null;
  private bins: Uint8Array<ArrayBuffer> | null = null;
  /** The call's two voices now, for the bar's wave (`VoiceWave`): the person's microphone in `me`, the agent in `them`. */
  spectrum = (me: Float32Array, them: Float32Array) => {
    if (!this.ctx || this.done) return;
    for (const [analyser, out] of [
      [this.state.micOn ? this.micAnalyser : null, me],
      [this.analyser, them],
    ] as const) {
      if (!analyser) continue;
      if (this.bins?.length !== analyser.frequencyBinCount) this.bins = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteFrequencyData(this.bins);
      foldBands(this.bins, this.ctx.sampleRate, out);
    }
  };
  private set(patch: Partial<AgentCallState>) {
    this.state = { ...this.state, ...patch };
    for (const fn of this.listeners) fn();
  }

  async start() {
    try {
      this.ctx = new AudioContext();
      // With ElevenLabs alone the agent's answer comes from the chat, told to this person as an event.
      this.off =
        this.o.connection?.onUserEvent((e) => {
          const event = e as { type: string; sessionId?: string; text?: string | null; inChat?: boolean };
          if (event.type !== "live.answer" || !event.sessionId || event.sessionId !== this.leg?.session?.id) return;
          this.leg.answer("", event.text ?? (event.inChat ? this.o.phrases.inChat : this.o.phrases.busy));
        }) ?? null;
      // The microphone and the session at once: neither waits for the other.
      this.leg = await openVoiceLeg(
        this.openMic(),
        (extra) =>
          this.o.api.liveVoice.startVoice(this.o.orgId, {
            ...extra,
            kind: "agent",
            agentId: this.o.agentId,
            channelId: this.o.channelId,
            language: this.o.language,
          }),
        {
          event: (e) => {
            if (e.type === "session.started") this.set({ phase: "live", startedAt: Date.now() });
            if (e.type === "session.output_transcript.delta" && e.delta) this.caption("agent", e.delta);
            if (e.type === "session.input_transcript.delta" && e.delta) this.caption("me", e.delta);
            const id = this.leg?.session?.id;
            if (e.type === "session.utterance.done" && id)
              this.o.api.liveVoice
                .askAgent(this.o.orgId, id, String(e.text))
                .catch(() => this.leg?.answer("", this.o.phrases.failed));
          },
          voice: (stream) => {
            this.audio = new Audio();
            this.audio.autoplay = true;
            this.audio.srcObject = stream;
            void this.audio.play().catch(() => {});
            if (!this.ctx) return;
            this.analyser = this.ctx.createAnalyser();
            this.analyser.fftSize = 1024;
            this.ctx.createMediaStreamSource(stream).connect(this.analyser);
            this.loop();
          },
          closed: () => void this.stop(),
          speak: (id, text, signal) => this.o.api.liveVoice.speak(this.o.orgId, id, text, signal),
          hear: hearWith(this.o.api, this.o.orgId),
          failed: (error) => this.fail(error),
          // The server takes what it delegates, on its sideband (`agentCall`).
          delegation: () => {},
        },
      );
      if (this.done) void this.leg.close((id) => this.o.api.liveVoice.endSession(this.o.orgId, id));
      else if ("plain" in this.leg && this.leg.plain) this.leg.answer("", this.o.phrases.greeting);
    } catch (error) {
      this.set({ phase: "failed", error });
      this.cleanup();
    }
  }

  private fail(error: unknown) {
    if (this.done) return;
    const leg = this.leg;
    this.cleanup();
    this.set({ phase: "failed", error });
    void leg?.close((id) => this.o.api.liveVoice.endSession(this.o.orgId, id));
  }

  private async openMic(): Promise<MediaStreamTrack> {
    const mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    const track = mic.getAudioTracks()[0];
    // Hung up while the browser asked: the microphone goes off again.
    if (this.done) for (const t of mic.getTracks()) t.stop();
    if (!track) throw new Error("no microphone");
    // Muted while the browser asked: it comes in muted.
    for (const t of mic.getAudioTracks()) t.enabled = this.state.micOn;
    this.mic = mic;
    if (this.ctx && !this.done) {
      this.micAnalyser = this.ctx.createAnalyser();
      this.micAnalyser.fftSize = 1024;
      this.ctx.createMediaStreamSource(mic).connect(this.micAnalyser);
    }
    return track;
  }

  private caption(who: "agent" | "me", delta: string) {
    const was = this.state.caption;
    const text = was && was.who === who ? `${was.text}${delta}` : delta.trimStart();
    // The latest words only: a caption line, not a transcript (the chat has the work).
    this.set({ caption: { who, text: text.length > 220 ? `…${text.slice(-220)}` : text } });
    if (this.captionIdle) clearTimeout(this.captionIdle);
    this.captionIdle = setTimeout(() => this.set({ caption: null }), CAPTION_IDLE_MS * 3);
  }

  toggleMic() {
    const on = !this.state.micOn;
    for (const t of this.mic?.getAudioTracks() ?? []) t.enabled = on;
    this.set({ micOn: on });
  }

  private loop() {
    const buf = new Float32Array(512);
    const tick = () => {
      if (this.done || !this.analyser) return;
      this.analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const level = Math.min(1, Math.sqrt(sum / buf.length) * 9);
      this.level = level > this.level ? level : this.level * 0.88;
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  async stop() {
    if (this.done) return;
    const leg = this.leg;
    this.cleanup();
    this.set({ phase: this.state.phase === "failed" ? "failed" : "ended" });
    await leg?.close((id) => this.o.api.liveVoice.endSession(this.o.orgId, id));
  }

  private cleanup() {
    this.done = true;
    this.off?.();
    cancelAnimationFrame(this.frame);
    if (this.captionIdle) clearTimeout(this.captionIdle);
    for (const t of this.mic?.getTracks() ?? []) t.stop();
    this.audio?.pause();
    void this.ctx?.close().catch(() => {});
  }
}
