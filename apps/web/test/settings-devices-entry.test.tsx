import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { COMPACT_QUERY, PHONE_QUERY } from "@/components/NavDrawer";
import { createFakeApi, ORG_ID, seedState, withChatPrefs } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/* Configurações lists Dispositivos (docs/adr/doug-0045-simple-mode.md, addendum 2026-12-21): one click opens the
   existing `/settings/devices` screen. Who may not `read` still cannot open it. */

afterEach(() => cleanup());

const go = async (path: string, state = withChatPrefs(seedState(), {})) => {
  const r = await renderApp(`/org/${ORG_ID}/${path}`, { api: createFakeApi(state) });
  await settle(8);
  return r;
};
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(6);
};
const nav = () => screen().getByRole("navigation", { name: "Seções das configurações" });

describe("Dispositivos in Configurações", () => {
  test("without Modo Dev the settings list shows Dispositivos, and one click opens the existing screen", async () => {
    const { router } = await go("settings");
    const link = within(nav()).getByRole("link", { name: "Dispositivos" });
    expect(link.getAttribute("href")).toBe(`/org/${ORG_ID}/settings/devices`);
    await click(link);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/settings/devices`);
    expect(screen().getByRole("heading", { level: 2, name: "Dispositivos" })).toBeTruthy();
    expect(nav().querySelector('[aria-current="page"]')?.lastChild?.textContent).toBe("Dispositivos");
  });

  test("who may not read the workspace sees no Dispositivos entry, and the address still refuses them", async () => {
    const state = withChatPrefs(seedState(), {});
    if (state.me?.organizations[0]) state.me.organizations[0].permissions = ["post"];
    await go("settings", state);
    expect(within(nav()).queryByRole("link", { name: "Dispositivos" })).toBeNull();
    cleanup();
    await go("settings/devices", state);
    expect(screen().queryByRole("heading", { level: 2, name: "Dispositivos" })).toBeNull();
    expect(screen().getByText(/não abre com o seu cargo/).textContent).toContain("Dispositivos");
  });

  test("on a phone width the account sheet lists Dispositivos and opens the same screen", async () => {
    const media = spyOnMatch();
    try {
      const { router } = await go("home");
      await click(screen().getByRole("button", { name: "Sua conta e o workspace" }));
      const sheet = screen().getByRole("dialog", { name: "Sua conta e o workspace" });
      await click(within(sheet).getByRole("button", { name: "Dispositivos" }));
      expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/settings/devices`);
    } finally {
      media.mockRestore();
    }
  });
});

function spyOnMatch() {
  return spyOn(window, "matchMedia").mockImplementation(
    (q: string) =>
      ({
        matches: q === COMPACT_QUERY || q === PHONE_QUERY || q.includes("max-width"),
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
}
