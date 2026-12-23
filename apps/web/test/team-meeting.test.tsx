import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, waitFor } from "@testing-library/react";
import { ADA_ID, ATLAS_ID, createFakeApi, ORG_ID, seedState, withRightHand } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/**
 * Reuniões: the agents picked and "Entrar agora" open the voice room of the person's DM with the right hand, with
 * exactly those agents; a workspace with no voice key is told so and no call is opened.
 */
const media = navigator.mediaDevices;
const audio = globalThis.AudioContext;
afterEach(() => {
  cleanup();
  sessionStorage.clear();
  Object.defineProperty(navigator, "mediaDevices", { value: media, configurable: true });
  globalThis.AudioContext = audio;
});

/** A microphone and audio graph that do nothing: enough for the room to ask the server to join. */
function fakeAudio() {
  Object.defineProperty(navigator, "mediaDevices", {
    value: { getUserMedia: async () => ({ getTracks: () => [], getAudioTracks: () => [] }) },
    configurable: true,
  });
  const node = () => ({ connect: () => {}, disconnect: () => {}, getByteTimeDomainData: () => {}, fftSize: 0 });
  globalThis.AudioContext = class {
    state = "running";
    createMediaStreamSource = node;
    createAnalyser = node;
    createGain = node;
    close = async () => {};
  } as unknown as typeof AudioContext;
}

async function open(voice: "ok" | "off") {
  const state = withRightHand(seedState());
  const api = createFakeApi(state);
  const joined: { channelId: string; agentIds: string[] }[] = [];
  const get = api.liveVoice.get;
  api.liveVoice.get = async (org) => ({ ...(await get(org)), state: voice });
  api.liveVoice.joinRoom = async (_org, channelId, agentIds) => {
    joined.push({ channelId, agentIds });
    throw new Error("enough");
  };
  await renderApp(`/org/${ORG_ID}/meetings`, { api });
  await settle(5);
  return { state, joined };
}

const agentBox = (name: string) => screen().getByRole("checkbox", { name: new RegExp(name) }) as HTMLButtonElement;
const press = async (el: HTMLElement) => {
  await act(async () => fireEvent.click(el));
  await settle(8);
};

describe("a voice meeting from Reuniões", () => {
  test("joins with the agents picked, the right hand always among them", async () => {
    fakeAudio();
    const { state, joined } = await open("ok");
    const doug = state.agents.find((a) => a.builtin === "right_hand");
    expect(agentBox("Doug").getAttribute("aria-checked")).toBe("true");
    expect(agentBox("Doug").disabled).toBe(true);
    await press(agentBox("Ada"));
    await press(screen().getByRole("button", { name: "Entrar agora" }));
    await waitFor(() => expect(joined).toHaveLength(1));
    expect(joined[0]?.agentIds).toEqual([doug?.id as string, ADA_ID]);
    expect(joined[0]?.agentIds).not.toContain(ATLAS_ID);
    expect(state.calls.find((c) => c.method === "dms.open")?.args[1]).toEqual({ agentId: doug?.id });
  });

  test("with no voice key, says where to put one and opens no call", async () => {
    const { joined } = await open("off");
    await press(screen().getByRole("button", { name: "Entrar agora" }));
    expect(screen().getByRole("alert").textContent).toContain("Colocar a chave");
    expect(joined).toEqual([]);
  });
});
