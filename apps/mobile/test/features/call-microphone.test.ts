import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { ApiClient } from "@contobot/client";

/** The phone's microphone while a call is still opening: what the person pressed holds once the system gives it. */

class Track {
  enabled = true;
  stopped = false;
  stop() {
    this.stopped = true;
  }
}
let give: ((stream: unknown) => void)[] = [];
mock.module("react-native-webrtc", () => ({
  mediaDevices: { getUserMedia: () => new Promise((done) => give.push(done)) },
  MediaStream: class {},
  RTCPeerConnection: class {
    addEventListener() {}
    addTrack = () => ({});
    createDataChannel = () => ({ addEventListener() {} });
    createOffer = () => new Promise(() => {});
    close() {}
  },
}));
const audio = { start() {}, stop() {}, setForceSpeakerphoneOn() {}, setSpeakerphoneOn() {} };
mock.module("react-native-incall-manager", () => ({ default: audio }));

const { PhoneAgentCall } = await import("../../src/features/call/phone-agent-call");
const { PhoneRoom } = await import("../../src/features/call/phone-room");
const { callActive } = await import("../../src/features/call/active");

beforeEach(() => {
  give = [];
});
const allow = async () => {
  const track = new Track();
  give.shift()?.({ getTracks: () => [track], getAudioTracks: () => [track], release() {} });
  await new Promise((done) => setTimeout(done, 0));
  return track;
};
const never = () => new Promise<never>(() => {});

describe("the microphone of a call that is opening", () => {
  test("an agent's call muted while it connects comes in muted; with nothing pressed, on", async () => {
    for (const mute of [true, false]) {
      const call = new PhoneAgentCall({
        api: { liveVoice: { startSession: never } } as unknown as ApiClient,
        orgId: "o",
        agentId: "a",
        channelId: "c",
        language: "pt-BR",
      });
      void call.start();
      if (mute) call.toggleMic();
      const track = await allow();
      expect(track.enabled).toBe(!mute);
      await call.stop();
      expect(track.stopped).toBe(true);
    }
  });

  const room = (joinRoom: () => Promise<unknown>, left: string[] = []) =>
    new PhoneRoom({
      api: {
        liveVoice: { joinRoom, leave: async (_org: string, id: string) => void left.push(id) },
      } as unknown as ApiClient,
      orgId: "o",
      channelId: "c",
      me: "u",
      agents: [],
      connection: null,
      language: "pt-BR",
    } as never);

  test("a room muted while it joins comes in muted", async () => {
    const r = room(never);
    void r.start([]);
    r.toggleMic();
    expect((await allow()).enabled).toBe(false);
    await r.leave();
  });

  test("a room left while the phone asked turns the microphone off and joins nobody", async () => {
    let joined = 0;
    const r = room(async () => ++joined);
    void r.start([]);
    await r.leave();
    expect((await allow()).stopped).toBe(true);
    expect(joined).toBe(0);
    expect(callActive.get()).toBe(false);
  });

  test("a room left while it joined is told so", async () => {
    const left: string[] = [];
    let join: (room: unknown) => void = () => {};
    const r = room(() => new Promise((done) => (join = done)), left);
    void r.start([]);
    const track = await allow();
    await r.leave();
    join({ id: "r1", lines: [], people: [], agentIds: [], status: "live", startedAt: "" });
    await new Promise((done) => setTimeout(done, 0));
    expect(left).toEqual(["r1"]);
    expect(track.stopped).toBe(true);
    expect(r.getState().phase).toBe("ended");
  });
});
