import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/** Configurações › Geral: the daily update (docs/adr/doug-0174-contobot-daily-update.md), on at 10:00 by default. */

afterEach(() => cleanup());

const card = () => {
  const title = screen().getByRole("heading", { name: "Atualização automática" });
  const section = title.closest("section, .ac-card, [aria-labelledby]");
  if (!section) throw new Error("no card");
  return within(section as HTMLElement);
};

describe("daily update", () => {
  test("the installation's owner sees it on at 10:00, changes the hour and turns it off", async () => {
    const state = seedState();
    state.autoUpdate = { on: true, at: "10:00", zone: "America/Sao_Paulo", canEdit: true };
    await renderApp(`/org/${ORG_ID}/settings/general`, { api: createFakeApi(state) });
    await settle(6);
    const toggle = card().getByRole("switch", { name: "Atualizar todo dia" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    const time = card().getByLabelText("Horário") as HTMLInputElement;
    expect(time.value).toBe("10:00");

    await act(async () => {
      fireEvent.change(time, { target: { value: "07:30" } });
      fireEvent.blur(time);
    });
    await settle(4);
    await act(async () => fireEvent.click(card().getByRole("switch", { name: "Atualizar todo dia" })));
    await settle(4);
    expect(state.calls.filter((c) => c.method === "system.setAutoUpdate").map((c) => c.args[0])).toEqual([
      { on: true, at: "07:30" },
      { on: false, at: "07:30" },
    ]);
  });

  test("anyone else doesn't see the card", async () => {
    const state = seedState();
    state.autoUpdate = { on: true, at: "10:00", zone: "America/Sao_Paulo", canEdit: false };
    await renderApp(`/org/${ORG_ID}/settings/general`, { api: createFakeApi(state) });
    await settle(6);
    expect(screen().queryByRole("heading", { name: "Atualização automática" })).toBeNull();
  });
});
