import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { isRightHand } from "@contobot/client/lib/right-hand";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { COMPACT_QUERY } from "@/components/NavDrawer";
import { MOBILE_TABS } from "@/components/Places";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, settle } from "./render";

let restore: (() => void) | null = null;
function onPhone() {
  restore?.();
  const real = window.matchMedia.bind(window);
  window.matchMedia = ((query: string) =>
    query === COMPACT_QUERY || query === "(max-width: 640px)" || query === "(max-width: 760px)"
      ? ({
          matches: true,
          media: query,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        } as unknown as MediaQueryList)
      : real(query)) as typeof window.matchMedia;
  restore = () => {
    window.matchMedia = real;
  };
}

afterEach(() => {
  cleanup();
  restore?.();
  restore = null;
});

describe("phone: five tabs, summary on Início, conversations on Conversas", () => {
  test("the tab bar lists Início, Conversas, Gestão, Revisão, Ferramentas", () => {
    expect(MOBILE_TABS.map((t) => t.id)).toEqual(["home", "conversations", "portal", "review", "tools"]);
  });

  test("Início shows the greeting summary; Conversas lists loose agents, nested/empty folders and all groups, and switching tabs works", async () => {
    onPhone();
    const state = seedState();
    const agent = state.agents.find((a) => !isRightHand(a) && a.canTalk !== false);
    const channel = state.channels.find((c) => c.isMember);
    if (!agent || !channel) throw new Error("the seed changed");
    // Give one group a recent message and add a quiet group with no messages yet: Conversas must show both.
    channel.lastMessage = {
      id: "last-1",
      authorType: "person",
      authorId: null,
      authorName: "Ana",
      preview: "Oi",
      createdAt: new Date().toISOString(),
    };
    state.channels.push({
      ...channel,
      id: "quiet-group",
      name: "planejamento",
      lastMessage: null,
    });
    const api = createFakeApi(state);
    const top = await api.workspaceFolders.create(ORG_ID, { name: "Atendimento" });
    await api.workspaceFolders.create(ORG_ID, { name: "Pasta vazia", parentId: top.id });
    await api.workspaceFolders.place(ORG_ID, { kind: "agent", itemId: agent.id, folderId: top.id });

    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(12);
    expect(document.body.textContent).toMatch(/Bom dia|Boa tarde|Boa noite/);
    expect(document.body.textContent).toContain("Personalizar");
    expect(document.querySelector(".vd-roster")).not.toBeNull();

    const bar = () => document.querySelector(".vd-tabbar.ac-tabbar") as HTMLElement;
    expect([...bar().querySelectorAll(".ac-tabbar__label")].map((el) => el.textContent?.trim())).toEqual([
      "Início",
      "Conversas",
      "Gestão",
      "Revisão",
      "Ferramentas",
    ]);
    expect(
      within(bar())
        .getByRole("link", { name: /^Início/ })
        .getAttribute("aria-current"),
    ).toBe("page");

    // Switch to Conversas via the bottom tab bar.
    await act(async () => {
      fireEvent.click(within(bar()).getByRole("link", { name: /^Conversas/ }));
    });
    await settle(12);
    expect(document.body.textContent).not.toMatch(/Bom dia|Boa tarde|Boa noite/);
    expect(document.querySelector(".vd-roster")).not.toBeNull();
    expect([...document.querySelectorAll(".vd-roster .qg__name")].map((el) => el.textContent)).toEqual([
      "Atendimento",
      "Pasta vazia",
    ]);
    const loose = [...document.querySelectorAll('.vd-roster section[aria-label="Agentes"] .vd-roster__row b')].map(
      (el) => el.textContent,
    );
    expect(loose.length).toBeGreaterThan(0);
    const groups = [...document.querySelectorAll('.vd-roster section[aria-label="Grupos"] .vd-roster__row b')].map(
      (el) => el.textContent,
    );
    expect(groups).toContain("planejamento");
    expect(
      within(bar())
        .getByRole("link", { name: /^Conversas/ })
        .getAttribute("aria-current"),
    ).toBe("page");

    // Switch across the three preserved tabs: Gestão, Revisão, Ferramentas.
    for (const label of ["Gestão", "Revisão", "Ferramentas"]) {
      await act(async () => {
        fireEvent.click(within(bar()).getByRole("link", { name: new RegExp(`^${label}`) }));
      });
      await settle(10);
      expect(
        within(bar())
          .getByRole("link", { name: new RegExp(`^${label}`) })
          .getAttribute("aria-current"),
      ).toBe("page");
    }
  });
});
