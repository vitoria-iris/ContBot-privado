import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { isRightHand } from "@contobot/client/lib/right-hand";
import { act, cleanup, createEvent, fireEvent, within } from "@testing-library/react";
import { loadSidebarState } from "@/components/shell-events";
import { createFakeApi, ORG_ID, seedState, withChatPrefs } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/*
 * The workspace's folders, QGs (docs/adr/doug-0172-workspace-folders.md): once the workspace has one, Todas at rest is
 * the tree, loose conversations, then its folders, each one opening and closing.
 */

afterEach(() => {
  cleanup();
  localStorage.clear();
  loadSidebarState();
});

async function open(withFolders: boolean) {
  const state = withChatPrefs(seedState(), {});
  const api = createFakeApi(state);
  const agent = state.agents.find((a) => !isRightHand(a) && a.canTalk !== false);
  if (withFolders && agent) {
    const qg = await api.workspaceFolders.create(ORG_ID, { name: "QG Design", color: "#7b49d6" });
    await api.workspaceFolders.create(ORG_ID, { name: "Mascotes", parentId: qg.id });
    await api.workspaceFolders.place(ORG_ID, { kind: "agent", itemId: agent.id, folderId: qg.id });
  }
  await renderApp(`/org/${ORG_ID}/${agent ? `dm/agent/${agent.id}` : "home"}`, { api });
  await settle(10);
  return { agent, api };
}

const tree = () => document.querySelector<HTMLElement>(".qg");
const heads = () => [...document.querySelectorAll(".qg__head .qg__name")].map((e) => e.textContent);

describe("the QG tree", () => {
  test("no folder yet: the list stays as it was", async () => {
    await open(false);
    expect(tree()).toBeNull();
  });

  test("only actual folders, the agent inside its QG", async () => {
    const { agent } = await open(true);
    expect(tree()).not.toBeNull();
    expect(heads()).toEqual(["QG Design", "Mascotes"]);
    const qg = [...document.querySelectorAll<HTMLElement>(".qg__folder")].find((f) =>
      f.querySelector(".qg__name")?.textContent?.includes("QG Design"),
    );
    expect(qg?.querySelector(`[data-row-key="a:${agent?.id}"]`)).not.toBeNull();
    // Empty, a folder says so.
    expect(document.body.textContent).toContain("Vazia");
  });

  test("a folder closes and its conversations go out of sight", async () => {
    const { agent } = await open(true);
    const toggle = [...document.querySelectorAll<HTMLButtonElement>(".qg__toggle")].find((b) =>
      b.textContent?.includes("QG Design"),
    );
    expect(toggle?.getAttribute("aria-expanded")).toBe("true");
    await act(async () => {
      if (toggle) fireEvent.click(toggle);
    });
    expect(toggle?.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelector(`.qg [data-row-key="a:${agent?.id}"]`)).toBeNull();
  });

  test("the owner gets the folder's menu, as the design's screen 5", async () => {
    await open(true);
    const more = screen().getByRole("button", { name: "Opções de QG Design" });
    await act(async () => {
      fireEvent.click(more);
    });
    await settle(2);
    const menu = document.body.textContent ?? "";
    for (const word of ["Nova subpasta", "Renomear", "Cor", "Mover para…", "Arquivar"]) expect(menu).toContain(word);
  });
});

test("the first folder starts empty, a drop moves only its row and a subfolder survives reopening", async () => {
  const { api, agent } = await open(false);
  if (!agent) throw new Error("missing agent");
  const element = (selector: string) => {
    const el = document.querySelector(selector);
    if (!el) throw new Error(`Missing ${selector}`);
    return el;
  };
  const click = async (el: Element) => {
    await act(async () => fireEvent.click(el));
    await settle(3);
  };
  const create = async (option: string, name: string) => {
    await click(screen().getByText(option));
    await act(async () => fireEvent.change(element("#qg-name"), { target: { value: name } }));
    await click(screen().getByRole("button", { name: "Criar" }));
  };
  await act(async () => fireEvent.pointerDown(element(".lab-side__new"), { button: 0, ctrlKey: false }));
  await settle(3);
  await create("Nova pasta do workspace", "Projetos");
  expect(heads()).toEqual(["Projetos"]);
  const first = await api.workspaceFolders.tree(ORG_ID);
  const folder = first.folders[0];
  if (!folder) throw new Error("missing first folder");
  expect(first.items).toEqual([]);
  const row = `[data-row-key="a:${agent.id}"]`;
  const from = element(`.qg > ul > ${row} .qg__row`);
  const dataTransfer = { types: ["application/x-dougbot-qg"], setData: () => {} };
  await act(async () => {
    fireEvent.pointerDown(from, { button: 0, pointerType: "mouse", pointerId: 1 });
    expect(fireEvent.dragStart(from, { dataTransfer })).toBe(true);
  });
  const to = element(".qg__folder .qg__head");
  to.getBoundingClientRect = () => new DOMRect(0, 100, 240, 32);
  const hover = () => {
    const over = createEvent.dragOver(to, { dataTransfer });
    Object.defineProperty(over, "clientY", { value: 116 });
    fireEvent(to, over);
  };
  await act(async () => hover());
  expect(to.getAttribute("data-drop")).toBe("into");
  await act(async () => {
    for (let i = 0; i < 100; i++) hover();
  });
  expect(await api.workspaceFolders.tree(ORG_ID)).toEqual(first);
  await act(async () => fireEvent.drop(to, { dataTransfer }));
  await settle(5);
  expect(tree()?.hasAttribute("data-holding")).toBe(false);
  expect((await api.workspaceFolders.tree(ORG_ID)).items).toEqual([
    { kind: "agent", itemId: agent.id, folderId: folder.id, position: 0 },
  ]);
  await click(screen().getByRole("button", { name: "Opções de Projetos" }));
  await create("Nova subpasta", "Arte");
  expect(heads()).toEqual(["Projetos", "Arte"]);
  await click(element(".qg__toggle"));
  cleanup();
  await renderApp(`/org/${ORG_ID}/dm/agent/${agent.id}`, { api });
  await settle(10);
  expect(heads()).toEqual(["Projetos"]);
  await click(element(".qg__toggle"));
  expect(heads()).toEqual(["Projetos", "Arte"]);
  const inside = element(`.qg__folder ${row} .qg__row`);
  await act(async () => fireEvent.dragStart(inside, { dataTransfer }));
  const outside = element(".qg > .qg__head");
  await act(async () => fireEvent.dragOver(outside, { dataTransfer }));
  expect(outside.getAttribute("data-drop")).toBe("into");
  // The list scrolled it from under the pointer: it stops saying a drop would count, until the pointer is back on it.
  await act(async () => fireEvent.dragLeave(outside, { dataTransfer, relatedTarget: document.body }));
  expect(outside.hasAttribute("data-drop")).toBe(false);
  await act(async () => fireEvent.dragOver(outside, { dataTransfer }));
  await act(async () => fireEvent.drop(outside, { dataTransfer }));
  await settle(5);
  expect((await api.workspaceFolders.tree(ORG_ID)).items).toEqual([]);
  expect(element(`.qg > ul > ${row}`)).toBeTruthy();
  expect(heads()).toEqual(["Projetos", "Arte"]);
});

/*
 * What is pinned stands on the strip over the tree (docs/adr/doug-0045-simple-mode.md, addendum 2026-12-15): an agent
 * there is not among the loose conversations too, a folder keeps and counts its own, and nobody goes missing.
 */
describe("the pinned agents over the tree", () => {
  const keysOf = (selector: string, name: "pinKey" | "rowKey") =>
    [...document.querySelectorAll<HTMLElement>(selector)].map((el) => el.dataset[name] ?? "");
  const strip = () => keysOf(".lab-side__pins > li", "pinKey");
  const loose = () => keysOf(".qg > .qg__list > .qg__item", "rowKey");
  const filed = () => keysOf(".qg__folder .qg__item", "rowKey");
  const face = (key: string) => {
    const el = document.querySelector(`[data-pin-key="${key}"] .lab-side__pin`);
    if (!el) throw new Error(`not pinned: ${key}`);
    return el;
  };
  const choose = async (on: Element, item: string) => {
    await act(async () => fireEvent.contextMenu(on, { clientX: 100, clientY: 200 }));
    await settle(3);
    await act(async () => fireEvent.click(within(screen().getByRole("menu")).getByRole("menuitem", { name: item })));
    await settle(4);
  };

  async function scene() {
    const state = withChatPrefs(seedState(), {});
    const base = state.agents.find((a) => !isRightHand(a) && a.canTalk !== false);
    if (!base) throw new Error("missing agent");
    // Two that look the same: told apart by who they are, never by their face.
    const made = ["Pils", "Conto", "Dr. Eggbot", "Organizador pessoal"].map((name, i) => ({
      ...base,
      id: `00000000-0000-4000-8000-00000000c0${i}0`,
      name,
      handle: `qa-${i}`,
    }));
    state.agents = [...state.agents.filter(isRightHand), ...made];
    const [pils, conto, eggbot, organizer] = made.map((a) => `a:${a.id}`) as [string, string, string, string];
    const channel = state.channels.find((c) => c.isMember);
    if (!channel) throw new Error("missing channel");
    state.sidebarView = {
      agentSort: "recent",
      showAllAgents: false,
      pins: { agents: [pils, conto, organizer].map((k) => k.slice(2)), channels: [channel.id], people: [] },
      hiddenAgents: [],
      folders: [],
    };
    const api = createFakeApi(state);
    const qg = await api.workspaceFolders.create(ORG_ID, { name: "Vida" });
    await api.workspaceFolders.place(ORG_ID, { kind: "agent", itemId: organizer.slice(2), folderId: qg.id });
    const show = async () => {
      await renderApp(`/org/${ORG_ID}/dm/agent/${eggbot.slice(2)}`, { api });
      await settle(10);
    };
    await show();
    return { pils, conto, eggbot, organizer, channel: `c:${channel.id}`, show };
  }

  test("an agent on the strip is not loose too, the others are, and a folder keeps and counts its own", async () => {
    const { pils, conto, eggbot, organizer, channel } = await scene();
    expect(new Set(strip())).toEqual(new Set([pils, conto, organizer, channel]));
    expect(loose()).toContain(eggbot);
    for (const key of [pils, conto, organizer]) expect(loose()).not.toContain(key);
    // Channels are as they were.
    expect(loose()).toContain(channel);
    expect(filed()).toEqual([organizer]);
    expect(document.querySelector(".qg__folder .qg__count")?.textContent).toBe("1");
    expect(face(pils).querySelector(".lab-side__pin-name")?.textContent).toBe("Pils");
    expect(face(organizer).querySelector(".lab-side__pin-name")?.textContent).toBe("Organizador pessoal");
    expect(face(organizer).getAttribute("aria-label")).toBe("Organizador pessoal");
  });

  test("taken off and pinned again it changes both places at once, back where it was, and stays so reopened", async () => {
    const { pils, conto, eggbot, show } = await scene();
    const agents = () => loose().filter((k) => k.startsWith("a:"));
    await choose(face(pils), "Tirar do topo");
    expect(strip()).not.toContain(pils);
    expect(agents()).toEqual([pils, eggbot]);
    await choose(face(conto), "Tirar do topo");
    expect(agents()).toEqual([pils, conto, eggbot]);
    cleanup();
    await show();
    expect(agents()).toEqual([pils, conto, eggbot]);

    await choose(document.querySelector(`.qg [data-row-key="${conto}"] .qg__row`) as Element, "Fixar no topo");
    expect(strip()).toContain(conto);
    expect(agents()).toEqual([pils, eggbot]);
    cleanup();
    await show();
    expect(strip()).toContain(conto);
    expect(agents()).toEqual([pils, eggbot]);
  });
});
