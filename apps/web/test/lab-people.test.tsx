import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import type { Member } from "@contobot/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { loadSidebarState, toggleSidebar } from "@/components/shell-events";
import { createFakeApi, GENERAL_ID, ORG_ID, seedState, withChatPrefs } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/*
 * The workspace's people in the conversations (docs/adr/doug-0045-simple-mode.md, addendum 2026-12-16): every other
 * member, whether or not we ever talked, each once; who spoke first, then the rest by name.
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
  loadSidebarState();
});

type State = ReturnType<typeof seedState>;
const AGO = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const person = (base: Member, id: string, name: string): Member => ({
  ...base,
  userId: id,
  name,
  email: `${id}@example.com`,
  handle: id,
  image: null,
});

/** Me, Bia and Caio (who I talked to, Caio last), Zeca and Ana (never), with nothing pinned. */
function scene(extra = 0): State {
  const state = withChatPrefs(seedState(), {});
  const me = state.members[0] as Member;
  const of = (id: string, name: string) => person(state.members[1] as Member, id, name);
  state.members = [
    me,
    of("u-zeca", "Zeca"),
    of("u-bia", "Bia"),
    of("u-ana", "Ana"),
    of("u-caio", "Caio"),
    ...Array.from({ length: extra }, (_, i) => of(`u-x${i}`, `Pessoa ${String(i + 1).padStart(2, "0")}`)),
  ];
  state.dms = [];
  state.messages = [];
  talk(state, "u-bia", "Bia", 60);
  talk(state, "u-caio", "Caio", 5);
  state.sidebarView = view([]);
  return state;
}

const view = (people: string[], folders: { id: string; name: string; items: string[] }[] = []) =>
  ({
    agentSort: "recent",
    showAllAgents: false,
    pins: { agents: [], channels: [], people },
    hiddenAgents: [],
    folders,
  }) as NonNullable<State["sidebarView"]>;

function talk(state: State, id: string, name: string, minutes: number) {
  const channelId = `dm-${id}`;
  state.dms.push({ channelId, with: { type: "person", id, name, handle: null } });
  state.channelMembers[channelId] = [
    { type: "person", id: state.members[0]?.userId ?? "" },
    { type: "person", id },
  ];
  state.messages.push({
    id: `m-${id}`,
    channelId,
    threadId: null,
    author: { type: "person", id },
    body: "oi",
    mentionedAgentIds: [],
    agentRunId: null,
    createdAt: AGO(minutes),
  });
}

const go = async (state: State, api = createFakeApi(state)) => {
  const r = await renderApp(`/org/${ORG_ID}/c/${GENERAL_ID}`, { api });
  await settle(10);
  return { ...r, api };
};
const side = () => screen().getByRole("navigation", { name: "Navegação do workspace" });
/** Every way to a person's conversation in the sidebar, by who, in the order shown. */
const shown = () =>
  [...side().querySelectorAll('a[href*="/dm/person/"]')].map((a) => a.getAttribute("href")?.split("/").at(-1));
const links = (id: string) => side().querySelectorAll<HTMLElement>(`a[href$="/dm/person/${id}"]`);
const changed = { type: "event", scope: "org", event: { type: "org.members" } };
const opens = (state: State) => state.calls.filter((c) => c.method === "dms.open");

describe("the workspace's people in the conversations", () => {
  test("who spoke first by the latest message, then the others by name, never me; nothing is opened for it", async () => {
    const state = scene();
    await go(state);
    expect(shown()).toEqual(["u-caio", "u-bia", "u-ana", "u-zeca"]);
    expect(links(state.members[0]?.userId ?? "")).toHaveLength(0);
    expect(opens(state)).toEqual([]);
    expect(state.dms).toHaveLength(2);
  });

  test("who joins shows without a reload, a click opens the conversation, and reopened they are there once", async () => {
    const state = scene();
    const { sockets, api, router } = await go(state);
    await act(async () => sockets.last().open());
    state.members.push(person(state.members[1] as Member, "u-lia", "Lia"));
    expect(links("u-lia")).toHaveLength(0);
    await act(async () => sockets.last().push(changed));
    await settle(8);
    expect(shown()).toEqual(["u-caio", "u-bia", "u-ana", "u-lia", "u-zeca"]);
    await act(async () => fireEvent.click(links("u-lia")[0] as HTMLElement));
    await settle(10);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/person/u-lia`);
    // Ready to write to.
    expect(screen().getByRole("combobox", { name: /Mensagem para Lia/ })).toBeTruthy();
    expect(opens(state)).toHaveLength(1);
    // Opened with nothing said, they keep their place.
    expect(shown()).toEqual(["u-caio", "u-bia", "u-ana", "u-lia", "u-zeca"]);
    cleanup();
    await go(state, api);
    expect(links("u-lia")).toHaveLength(1);
  });

  test("who leaves is gone at once, whether we talked or not", async () => {
    const state = scene();
    const { sockets } = await go(state);
    await act(async () => sockets.last().open());
    state.members = state.members.filter((m) => m.userId !== "u-ana" && m.userId !== "u-bia");
    await act(async () => sockets.last().push(changed));
    await settle(8);
    expect(shown()).toEqual(["u-caio", "u-zeca"]);
  });

  test("pinned, they are on the strip alone, over the list and over the folders' tree", async () => {
    const state = scene();
    state.sidebarView = view(["u-ana", "u-bia"]);
    const api = createFakeApi(state);
    await go(state, api);
    const once = () => {
      for (const id of ["u-ana", "u-bia", "u-caio", "u-zeca"]) expect(links(id)).toHaveLength(1);
      for (const id of ["u-ana", "u-bia"]) expect(links(id)[0]?.closest(".lab-side__pins")).not.toBeNull();
    };
    once();
    cleanup();
    await api.workspaceFolders.create(ORG_ID, { name: "Projetos" });
    await go(state, api);
    expect(side().querySelector(".qg")).not.toBeNull();
    once();
  });

  test("in one of my categories, once in its tab and once in Todas", async () => {
    const state = scene();
    state.sidebarView = view([], [{ id: "f1", name: "Clientes", items: ["p:u-ana"] }]);
    await go(state);
    expect(links("u-ana")).toHaveLength(1);
    await act(async () => fireEvent.click(within(side()).getByRole("tab", { name: "Clientes" })));
    await settle(3);
    expect(shown()).toEqual(["u-ana"]);
  });

  test("past twelve never talked to, they are a part at the end that closes, open at first", async () => {
    const state = scene(11);
    const { api } = await go(state);
    const part = () => within(side()).getByRole("region", { name: "Pessoas" });
    expect(part().querySelectorAll('a[href*="/dm/person/"]')).toHaveLength(13);
    expect(part().querySelector(`a[href$="/dm/person/u-caio"]`)).toBeNull();
    expect(shown().slice(0, 4)).toEqual(["u-caio", "u-bia", "u-ana", "u-x0"]);
    const toggle = () => part().querySelector(".lab-side__part-toggle") as HTMLElement;
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
    await act(async () => fireEvent.click(toggle()));
    cleanup();
    await go(state, api);
    expect(toggle().getAttribute("aria-expanded")).toBe("false");
    // Collapsed to faces, the sidebar leaves a closed part out.
    await act(async () => toggleSidebar());
    await settle(3);
    expect(shown()).toEqual(["u-caio", "u-bia"]);
  });
});
