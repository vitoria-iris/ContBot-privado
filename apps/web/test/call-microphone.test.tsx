import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import type { ApiClient, PhoneCall } from "@contobot/client";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { PhoneCallCardView } from "@/components/PhoneCallCard";
import { useDictation } from "@/hooks/useDictation";
import { AgentCall } from "@/live-voice/agent-call";
import { ListenCall } from "@/live-voice/listen";
import { RoomCall } from "@/live-voice/room";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderPage, screen, settle } from "./render";

/** The microphone while a call is still opening: what the person pressed holds once the browser gives it. */

class Track {
  kind = "audio";
  enabled = true;
  readyState: "live" | "ended" = "live";
  stop() {
    this.readyState = "ended";
  }
}
class Stream {
  constructor(readonly tracks: Track[] = [new Track()]) {}
  getTracks = () => this.tracks;
  getAudioTracks = () => this.tracks;
}
const node = () => ({ connect() {}, disconnect() {}, port: {}, fftSize: 0, frequencyBinCount: 4, gain: { value: 0 } });
class Context {
  state = "running";
  sampleRate = 48_000;
  currentTime = 0;
  audioWorklet = { addModule: async () => {} };
  createAnalyser = () => ({ ...node(), getByteFrequencyData() {}, getFloatTimeDomainData() {} });
  createMediaStreamSource = node;
  createGain = node;
  createMediaStreamDestination = () => ({ ...node(), stream: new Stream() });
  resume = async () => {};
  close = async () => {};
}
class Peer extends EventTarget {
  addTrack = () => ({});
  createDataChannel = () => new EventTarget();
  createOffer = async () => {
    throw new Error("no network here");
  };
  close() {}
}
class Recorder {
  static made: Recorder[] = [];
  state = "inactive";
  constructor() {
    Recorder.made.push(this);
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
  }
}
class Socket {
  static OPEN = 1;
  static made: Socket[] = [];
  readyState = 0;
  sent: unknown[] = [];
  private heard = new Map<string, Set<(event: Event) => void>>();
  constructor() {
    Socket.made.push(this);
  }
  addEventListener(type: string, listener: (event: Event) => void) {
    this.heard.set(type, (this.heard.get(type) ?? new Set()).add(listener));
  }
  removeEventListener(type: string, listener: (event: Event) => void) {
    this.heard.get(type)?.delete(listener);
  }
  private tell(type: string) {
    for (const listener of this.heard.get(type) ?? []) listener(new Event(type));
  }
  send(data: unknown) {
    this.sent.push(data);
  }
  open() {
    this.readyState = 1;
    this.tell("open");
  }
  close() {
    this.readyState = 3;
    this.tell("close");
  }
}

/** The person answers the browser's question when the test says so. */
let give: ((stream: Stream) => void)[] = [];
const kept: [object, string, PropertyDescriptor | undefined][] = [];
const put = (on: object, name: string, value: unknown) => {
  kept.push([on, name, Object.getOwnPropertyDescriptor(on, name)]);
  Object.defineProperty(on, name, { configurable: true, writable: true, value });
};
beforeEach(() => {
  give = [];
  Socket.made = [];
  Recorder.made = [];
  put(navigator, "mediaDevices", { getUserMedia: () => new Promise((done) => give.push(done as never)) });
  put(globalThis, "AudioContext", Context);
  put(
    globalThis,
    "AudioWorkletNode",
    class {
      port = {};
      connect() {}
    },
  );
  put(globalThis, "MediaStream", Stream);
  put(
    globalThis,
    "Audio",
    class {
      srcObject: unknown = null;
      play = async () => {};
      pause() {}
    },
  );
  put(globalThis, "RTCPeerConnection", Peer);
  put(globalThis, "MediaRecorder", Recorder);
});
afterEach(() => {
  cleanup();
  for (const [on, name, was] of kept.splice(0).reverse())
    if (was) Object.defineProperty(on, name, was);
    else Reflect.deleteProperty(on, name);
});
const allow = async (stream = new Stream()) => {
  await act(async () => give.shift()?.(stream));
  await settle(3);
  return stream.tracks[0] as Track;
};
const never = () => new Promise<never>(() => {});
const phrases = { greeting: "", inChat: "", busy: "", failed: "" } as never;

describe("a call with an agent", () => {
  const call = () =>
    new AgentCall({
      api: { liveVoice: { startVoice: never } } as unknown as ApiClient,
      orgId: "o",
      agentId: "a",
      channelId: "c",
      language: "pt-BR",
      connection: null,
      phrases,
    });

  test("muted while it connects, the microphone comes in muted, and turning it on works", async () => {
    const c = call();
    void c.start();
    c.toggleMic();
    const track = await allow();
    expect(c.getState().micOn).toBe(false);
    expect(track.enabled).toBe(false);
    c.toggleMic();
    expect(track.enabled).toBe(true);
    await c.stop();
    expect(track.readyState).toBe("ended");
  });

  test("with nothing pressed it comes in on", async () => {
    const c = call();
    void c.start();
    expect((await allow()).enabled).toBe(true);
    await c.stop();
  });
});

describe("a room", () => {
  const room = (joinRoom: () => Promise<unknown>, left: string[] = []) =>
    new RoomCall({
      api: {
        liveVoice: { joinRoom, leave: async (_org: string, id: string) => void left.push(id) },
      } as unknown as ApiClient,
      orgId: "o",
      channelId: "c",
      me: "u",
      agents: [],
      connection: null,
      language: "pt-BR",
      phrases,
    });

  test("muted while it joins, the microphone comes in muted", async () => {
    const r = room(never);
    void r.start([]);
    r.toggleMic();
    expect((await allow()).enabled).toBe(false);
    await r.leave();
  });

  test("left while the browser asked, the microphone goes off and nobody joins", async () => {
    let joined = 0;
    const r = room(async () => ++joined);
    void r.start([]);
    await r.leave();
    expect((await allow()).readyState).toBe("ended");
    expect(joined).toBe(0);
    expect(r.getState().phase).toBe("ended");
  });

  test("left while it joined, the room is told so and the call stays ended", async () => {
    const left: string[] = [];
    let join: (room: unknown) => void = () => {};
    const r = room(() => new Promise((done) => (join = done)), left);
    void r.start([]);
    const track = await allow();
    await r.leave();
    join({ id: "r1", lines: [], people: [], agentIds: [], status: "live" });
    await settle(3);
    expect(left).toEqual(["r1"]);
    expect(track.readyState).toBe("ended");
    expect(r.getState().phase).toBe("ended");
  });
});

test("Ouvir closed while the browser asked for Perguntar: the microphone goes off", async () => {
  const c = new ListenCall({ api: {}, orgId: "o", kind: "message", messageId: "m", language: "pt-BR" } as never);
  const inputs: unknown[] = [];
  Object.assign(c, { leg: { replaceInput: (t: unknown) => inputs.push(t), close: async () => {}, busy: () => false } });
  void c.ask();
  await c.stop();
  expect((await allow()).readyState).toBe("ended");
  expect(inputs).toEqual([]);
  expect(c.getState().asking).toBe(false);
});

test("dictation dropped with its conversation while the browser asked: nothing records", async () => {
  const base = createFakeApi(seedState());
  const api = { ...base, voice: { ...base.voice, dictate: async () => ({ text: "" }) } } as unknown as ApiClient;
  function Box() {
    const d = useDictation({ orgId: ORG_ID, channelId: ENG_ID, server: true, onText() {}, onError() {} } as never);
    return (
      <button type="button" onClick={() => d?.onToggle()}>
        Ditar
      </button>
    );
  }
  await renderPage(<Box />, { api, org: true });
  await act(async () => fireEvent.click(screen().getByRole("button", { name: "Ditar" })));
  cleanup();
  expect((await allow()).readyState).toBe("ended");
  expect(Recorder.made).toEqual([]);
});

describe("taking over a phone call", () => {
  const CALL: PhoneCall = {
    id: "00000000-0000-4000-8000-000000000901",
    to: "+14155550199",
    fromNumber: "+14155550101",
    name: "Sam",
    status: "live",
    seconds: null,
    lines: [],
    createdAt: "2026-12-04T21:00:00.000Z",
    answeredAt: "2026-12-04T21:00:05.000Z",
    takenOverBy: null,
    takenOverAt: null,
    hasRecording: false,
    canEnd: true,
    canTakeOver: true,
    endedAt: null,
  };
  /** The card, "Assumir" pressed: the browser is asking for the microphone. */
  async function pressed() {
    put(globalThis, "WebSocket", Socket);
    let now = CALL;
    const api = {
      ...createFakeApi(seedState()),
      phoneCalls: {
        get: async () => now,
        end: async () => (now = { ...now, status: "wrapping_up" }),
        takeOver: async () => ({ transport: "relay", path: "/x", ticket: "t", sampleRate: 24_000, call: now }),
      },
    } as unknown as ApiClient;
    await renderPage(
      <PhoneCallCardView
        card={{ kind: "phone_call", call: { id: CALL.id, target: "other", to: CALL.to, name: "Sam" } }}
      />,
      { api, org: true },
    );
    await settle(6);
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Assumir" })));
    await settle(3);
    expect(give).toHaveLength(1);
  }

  test("the microphone opens and stays for as long as the card does", async () => {
    await pressed();
    const track = await allow();
    await act(async () => Socket.made.at(-1)?.open());
    await settle(6);
    expect(screen().getByRole("button", { name: "Silenciar" })).toBeTruthy();
    expect(track.readyState).toBe("live");
    cleanup();
    expect(track.readyState).toBe("ended");
    expect(Socket.made.at(-1)?.readyState).toBe(3);
  });

  test("the card gone while the browser asks, or while the line opens: the microphone goes off", async () => {
    await pressed();
    cleanup();
    expect((await allow()).readyState).toBe("ended");
    expect(Socket.made).toHaveLength(0);
    await pressed();
    const track = await allow();
    expect(track.readyState).toBe("live");
    cleanup();
    expect(track.readyState).toBe("ended");
    expect(Socket.made.at(-1)?.readyState).toBe(3);
  });

  test("Encerrar while the line opens: the microphone goes off", async () => {
    await pressed();
    const track = await allow();
    await act(async () => fireEvent.click(screen().getByRole("button", { name: "Encerrar" })));
    await settle(3);
    expect(track.readyState).toBe("ended");
  });

  test("a line that doesn't open says so and leaves no microphone on", async () => {
    await pressed();
    const track = await allow();
    await act(async () => Socket.made.at(-1)?.close());
    await settle(3);
    expect(track.readyState).toBe("ended");
    expect(document.querySelector(".vd-callcard")?.textContent).toMatch(/microfone/i);
  });
});
