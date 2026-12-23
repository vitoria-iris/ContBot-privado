import type { LiveSession, TurnsLiveSession } from "@contobot/client";
import { type LegHandlers, type LiveEvent, LiveLeg } from "./leg";
import { EarLeg } from "./leg-ear";
import { echoSafe } from "./leg-house";
import { cutPiece, spokenSteps } from "./speech-pieces";

/**
 * A GPT-Live session that ElevenLabs speaks (docs/adr/doug-0221-elevenlabs-voice.md): GPT-Live hears and writes as on
 * any call, its own audio is left unplayed, and its transcript is asked of the server a sentence at a time and played
 * here. The words reach the app as they are heard, not as they are written, so captions, turns and the quiet that ends
 * a session follow the voice the person hears. A failure is said once (`failed`) and nothing more is asked: no retry,
 * and never the model's own voice in its place.
 */

/** A pause in the writing this long ends a piece that has no full stop. */
const FLUSH_MS = 450;
/** Words the person says before the voice stops for them: less is an "uhum". */
const INTERRUPT_CHARS = 12;
/** Pieces being made at once: the one playing and the next. */
const MAKING = 2;

interface Piece {
  text: string;
  audio: Promise<AudioBuffer> | null;
}

export class ElevenLabsLeg {
  private inner: LiveLeg | EarLeg | null = null;
  /** ElevenLabs alone: no model in the call, so only words to read aloud may be handed to it. */
  plain = false;
  private sessionId: string | null = null;
  private readonly ctx = new AudioContext();
  private readonly out = this.ctx.createMediaStreamDestination();
  private loop: { close(): void } | null = null;
  private written = "";
  private flush: ReturnType<typeof setTimeout> | null = null;
  private queue: Piece[] = [];
  private playing: AudioBufferSourceNode | null = null;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private stop = new AbortController();
  /** Counts hushes: a piece made before one is never played. */
  private turn = 0;
  private pumping = false;
  private heard = "";
  private over = false;

  private constructor(private readonly handlers: LegHandlers) {}

  static async open(
    input: MediaStreamTrack,
    start: (sdp: string) => Promise<LiveSession>,
    handlers: LegHandlers,
  ): Promise<ElevenLabsLeg> {
    const leg = new ElevenLabsLeg(handlers);
    try {
      const played = await echoSafe(leg.out.stream);
      leg.loop = played;
      if (leg.ctx.state === "suspended") await leg.ctx.resume().catch(() => {});
      const { delegation } = handlers;
      leg.inner = await LiveLeg.open(
        input,
        async (sdp) => {
          const session = await start(sdp);
          leg.sessionId = session.id;
          return session;
        },
        {
          event: (e) => leg.fromModel(e),
          // The model's own voice is never played.
          voice: () => {},
          closed: (reason) => handlers.closed?.(reason),
          ...(delegation ? { delegation: (id: string) => delegation(id) } : {}),
        },
      );
      handlers.voice?.(played.stream);
      return leg;
    } catch (error) {
      leg.dispose();
      throw error;
    }
  }

  /** ElevenLabs alone: its own ears in the GPT-Live session's place. */
  static async openAlone(input: MediaStreamTrack, session: TurnsLiveSession, handlers: LegHandlers) {
    const leg = new ElevenLabsLeg(handlers);
    try {
      const played = await echoSafe(leg.out.stream);
      leg.loop = played;
      if (leg.ctx.state === "suspended") await leg.ctx.resume().catch(() => {});
      leg.plain = true;
      leg.sessionId = session.id;
      leg.inner = new EarLeg(
        input,
        session,
        {
          event: (e) => leg.fromModel(e),
          closed: (reason) => handlers.closed?.(reason),
          failed: (error) => leg.fail(error),
          ...(handlers.hear ? { hear: handlers.hear } : {}),
        },
        { onSpeech: () => leg.hush(), idles: session.maxSeconds > 600 },
      );
      handlers.voice?.(played.stream);
      handlers.event?.({ type: "session.started" });
      if (session.say) leg.write(`${session.say} `);
      return leg;
    } catch (error) {
      leg.dispose();
      throw error;
    }
  }

  get session() {
    return this.inner?.session ?? null;
  }

  /** Still writing, making or playing what it has to say. */
  busy() {
    return Boolean(this.written.trim() || this.queue.length || this.playing);
  }

  private fromModel(e: LiveEvent) {
    if (e.type === "session.output_transcript.delta") {
      if (e.delta) this.write(e.delta);
      return;
    }
    if (e.type === "session.input_transcript.delta" && e.delta && (this.playing || this.queue.length)) {
      this.heard += e.delta;
      if (this.heard.trim().length >= INTERRUPT_CHARS) this.hush();
    }
    this.handlers.event?.(e);
  }

  private write(delta: string) {
    if (this.over) return;
    this.written += delta;
    if (this.flush) clearTimeout(this.flush);
    for (let cut = cutPiece(this.written); cut; cut = cutPiece(this.written)) {
      this.written = cut.rest;
      this.add(cut.piece);
    }
    if (this.written.trim())
      this.flush = setTimeout(() => {
        const rest = this.written;
        this.written = "";
        if (rest.trim()) this.add(rest);
      }, FLUSH_MS);
  }

  private add(text: string) {
    this.queue.push({ text, audio: null });
    this.make();
    void this.pump();
  }

  private make() {
    for (const piece of this.queue.slice(0, MAKING)) {
      if (piece.audio || this.over) continue;
      const speak = this.handlers.speak;
      const id = this.sessionId;
      if (!speak || !id) continue;
      piece.audio = speak(id, piece.text, this.stop.signal)
        .then((blob) => blob.arrayBuffer())
        .then((bytes) => this.ctx.decodeAudioData(bytes));
      // Told where it is played; a piece dropped before that says nothing.
      piece.audio.catch(() => {});
    }
  }

  private async pump() {
    if (this.pumping) return;
    this.pumping = true;
    while (!this.over) {
      const piece = this.queue[0];
      if (!piece?.audio) break;
      const turn = this.turn;
      let audio: AudioBuffer;
      try {
        audio = await piece.audio;
      } catch (error) {
        if (turn !== this.turn) continue;
        this.fail(error);
        break;
      }
      if (turn !== this.turn) continue;
      await this.play(piece.text, audio);
      if (turn !== this.turn) continue;
      this.queue.shift();
      this.make();
    }
    this.pumping = false;
  }

  private play(text: string, audio: AudioBuffer) {
    return new Promise<void>((done) => {
      const node = this.ctx.createBufferSource();
      node.buffer = audio;
      node.connect(this.out);
      this.playing = node;
      this.heard = "";
      const steps = spokenSteps(text, audio.duration * 1000);
      let said = 0;
      const sayTo = (n: number) => {
        for (; said < n; said++) {
          const step = steps[said];
          if (step) this.handlers.event?.({ type: "session.output_transcript.delta", delta: step.text });
        }
      };
      steps.forEach((step, i) => {
        this.timers.push(setTimeout(() => sayTo(i + 1), step.atMs));
      });
      const turn = this.turn;
      node.onended = () => {
        if (turn === this.turn) sayTo(steps.length);
        this.playing = null;
        done();
      };
      node.start();
    });
  }

  private fail(error: unknown) {
    if (this.over) return;
    this.over = true;
    this.hush();
    this.handlers.failed?.(error);
  }

  /** Stops what it is saying and drops what it had yet to say. */
  hush() {
    this.turn++;
    this.written = "";
    this.queue = [];
    this.heard = "";
    if (this.flush) clearTimeout(this.flush);
    for (const t of this.timers.splice(0)) clearTimeout(t);
    this.stop.abort();
    this.stop = new AbortController();
    try {
      this.playing?.stop();
    } catch {}
  }

  hear(on: boolean) {
    this.inner?.hear(on);
  }
  instruct(content: string) {
    this.inner?.instruct(content);
  }
  note(content: string) {
    this.inner?.note(content);
  }
  answer(delegationId: string, content: string) {
    this.inner?.answer(delegationId, content);
  }
  say(content: string) {
    this.inner?.say(content);
  }
  replaceInput(track: MediaStreamTrack) {
    this.inner?.replaceInput(track);
  }

  private dispose() {
    this.over = true;
    this.hush();
    this.loop?.close();
    void this.ctx.close().catch(() => {});
  }

  async close(end: (sessionId: string) => Promise<void>) {
    this.dispose();
    await this.inner?.close(end);
  }
}
