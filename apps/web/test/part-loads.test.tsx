import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import type { Message } from "@contobot/client";
import { cleanup, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, settle } from "./render";

afterEach(() => cleanup());

const issues = [
  { part: "instructions", reason: "unavailable", at: 1 },
  { part: "memory", reason: "timeout", at: 2 },
  { part: "skills", reason: "unavailable", at: 3 },
  { part: "apps", reason: "reconnect", at: 4 },
  { part: "computer", reason: "offline", at: 5 },
];

async function open(recovered: boolean) {
  const state = seedState();
  state.messages = state.messages.filter((m) => m.channelId !== ENG_ID);
  const reply = (id: string, body: string, loadIssues: typeof issues): Message => ({
    id,
    channelId: ENG_ID,
    threadId: null,
    author: { type: "agent", id: ADA_ID },
    body,
    mentionedAgentIds: [],
    agentRunId: null,
    meta: { loadIssues },
    createdAt: new Date(Date.now() - 60_000 + state.messages.length).toISOString(),
  });
  state.messages.push(reply("first", "Conferi os números que você enviou.", issues));
  state.messages.push(reply("second", "O total é R$ 125,00.", recovered ? [] : issues));
  await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
  await settle(8);
}

test("one note while the problem lasts, with a working destination for each part", async () => {
  await open(false);
  const notes = document.querySelectorAll(".part-loads");
  expect(notes).toHaveLength(1);
  const links = within(notes[0] as HTMLElement).getAllByRole("link");
  expect(links).toHaveLength(5);
});

test("a successful retry clears the note on the earlier reply", async () => {
  await open(true);
  expect(document.querySelector(".part-loads")).toBeNull();
});
