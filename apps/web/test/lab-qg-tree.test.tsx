import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import { isRightHand } from "@dougbot/client/lib/right-hand";
import { act, cleanup, createEvent, fireEvent } from "@testing-library/react";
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
  await act(async () => fireEvent.drop(outside, { dataTransfer }));
  await settle(5);
  expect((await api.workspaceFolders.tree(ORG_ID)).items).toEqual([]);
  expect(element(`.qg > ul > ${row}`)).toBeTruthy();
  expect(heads()).toEqual(["Projetos", "Arte"]);
});
