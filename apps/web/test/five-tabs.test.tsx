import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { isRightHand } from "@contobot/client/lib/right-hand";
import { cleanup, within } from "@testing-library/react";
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

  test("Início shows the greeting summary; Conversas lists loose agents, folders and groups", async () => {
    onPhone();
    const state = seedState();
    const agent = state.agents.find((a) => !isRightHand(a) && a.canTalk !== false);
    const channel = state.channels.find((c) => c.isMember);
    if (!agent || !channel) throw new Error("the seed changed");
    const api = createFakeApi(state);
    const top = await api.workspaceFolders.create(ORG_ID, { name: "Atendimento" });
    await api.workspaceFolders.place(ORG_ID, { kind: "agent", itemId: agent.id, folderId: top.id });

    await renderApp(`/org/${ORG_ID}/home`, { api });
    await settle(12);
    expect(document.body.textContent).toMatch(/Bom dia|Boa tarde|Boa noite/);
    expect(document.body.textContent).toContain("Personalizar");
    expect(document.querySelector(".vd-roster")).not.toBeNull();

    cleanup();
    onPhone();
    await renderApp(`/org/${ORG_ID}/conversations`, { api });
    await settle(12);
    expect(document.body.textContent).not.toMatch(/Bom dia|Boa tarde|Boa noite/);
    expect(document.querySelector(".vd-roster")).not.toBeNull();
    expect(document.querySelector(".vd-roster .qg__name")?.textContent).toBe("Atendimento");
    const loose = [...document.querySelectorAll('.vd-roster section[aria-label="Agentes"] .vd-roster__row b')].map(
      (el) => el.textContent,
    );
    expect(loose.length).toBeGreaterThan(0);
    expect(document.querySelector('.vd-roster section[aria-label="Grupos"]')).not.toBeNull();
    const bar = document.querySelector(".vd-tabbar.ac-tabbar") as HTMLElement;
    expect([...bar.querySelectorAll(".ac-tabbar__label")].map((el) => el.textContent?.trim())).toEqual([
      "Início",
      "Conversas",
      "Gestão",
      "Revisão",
      "Ferramentas",
    ]);
    expect(
      within(bar)
        .getByRole("link", { name: /^Conversas/ })
        .getAttribute("aria-current"),
    ).toBe("page");
  });
});
