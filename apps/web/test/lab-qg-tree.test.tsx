import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@dougbot/ui/testing/dom";

setupDom();

import { isRightHand } from "@dougbot/client/lib/right-hand";
import { act, cleanup, fireEvent } from "@testing-library/react";
import { loadSidebarState } from "@/components/shell-events";
import { createFakeApi, ORG_ID, seedState, withChatPrefs } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/*
 * The workspace's folders, QGs (docs/adr/doug-0172-workspace-folders.md): once the workspace has one, Todas at rest is
 * the tree, the workspace on top with what is in no folder, then its folders, each one opening and closing.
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
  return { agent };
}

const tree = () => document.querySelector<HTMLElement>(".qg");
const heads = () => [...document.querySelectorAll(".qg__head .qg__name")].map((e) => e.textContent);

describe("the QG tree", () => {
  test("no folder yet: the list stays as it was", async () => {
    await open(false);
    expect(tree()).toBeNull();
  });

  test("the workspace on top, then its folders, the agent inside its QG", async () => {
    const { agent } = await open(true);
    expect(tree()).not.toBeNull();
    expect(heads().slice(1)).toEqual(["QG Design", "Mascotes"]);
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
