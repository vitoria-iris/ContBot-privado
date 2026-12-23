import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import {
  ACCESSORIES,
  AGENT_ACCESSORIES,
  Avatar,
  MASCOT_PALETTE,
  MASCOT_SHAPES,
  normalizeAppearance,
  randomAppearance,
} from "@contobot/ui";
import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { ADA_ID, createFakeApi, ORG_ID, seedDm, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const click = (el: Element) => act(async () => fireEvent.click(el));

describe("accessories: pixel art from the agent engine", () => {
  test("every accessory the app offers is drawn by the engine; glasses are gone", () => {
    for (const a of AGENT_ACCESSORIES) if (a !== "none") expect(ACCESSORIES[a]).toBeTruthy();
    expect(AGENT_ACCESSORIES).not.toContain("glasses" as never);
    expect(normalizeAppearance({ accessory: "glasses" }).accessory).toBeUndefined();
    expect(normalizeAppearance({ accessory: "antenna" }).accessory).toBe("antenna");
  });
});

describe("the agent's look", () => {
  test("only known values; random differs from the current look", () => {
    expect(normalizeAppearance({ color: "rose", eyes: "laser", accessory: "crown", extra: 1 })).toEqual({
      color: "rose",
      eyes: undefined,
      accessory: "crown",
    });
    expect(normalizeAppearance(null)).toEqual({ color: undefined, eyes: undefined, accessory: undefined });
    let i = 0;
    const seq = [0, 0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5];
    const r = randomAppearance(
      { mascot: MASCOT_SHAPES[0], mascotColor: MASCOT_PALETTE[0], color: "sky", eyes: "round", accessory: "none" },
      () => seq[i++ % seq.length] ?? 0,
    );
    expect(MASCOT_SHAPES as readonly unknown[]).toContain(r.mascot);
    expect(MASCOT_PALETTE as readonly unknown[]).toContain(r.mascotColor);
    expect([r.mascot, r.mascotColor]).not.toEqual([MASCOT_SHAPES[0], MASCOT_PALETTE[0]]);
  });

  test("the avatar draws the saved mascot and keeps its live state", () => {
    const { container } = render(
      <Avatar
        kind="agent"
        name="Theo"
        size="sm"
        state="thinking"
        appearance={{ mascot: "nuvem", mascotColor: "#123456", eyes: "happy", accessory: "crown" }}
      />,
    );
    const a = container.querySelector(".ac-avatar") as HTMLElement;
    expect(a.className).toContain("ac-avatar--thinking");
    expect(a.getAttribute("data-eyes")).toBe("happy");
    expect(a.getAttribute("data-accessory")).toBe("crown");
    expect(a.querySelector(".cb-mascote--tingido")?.getAttribute("data-forma")).toBe("nuvem");
  });

  test("Configurações: the mascot picker and photo controls", async () => {
    const state = seedState();
    seedDm(state, { type: "agent", id: ADA_ID });
    await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}?tab=settings`, { api: createFakeApi(state) });
    await settle(8);
    for (const group of ["Forma", "Cor"]) expect(screen().getByRole("group", { name: group })).toBeTruthy();
    const block = document.querySelector(".agent-photo") as HTMLElement;
    expect(block).not.toBeNull();
    expect(within(block).getByRole("button", { name: /Enviar foto/ })).toBeTruthy();
    // No photo yet: going back to the bot has nothing to undo.
    expect((within(block).getByRole("button", { name: /Usar avatar do ContoBot/ }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    expect(block.querySelector(".ac-avatar--mascote .cb-mascote")).not.toBeNull();
  });
});

describe("the agent's name and role", () => {
  const key = async (el: Element, k: string) => {
    await act(async () => {
      fireEvent.keyDown(el, { key: k });
      fireEvent.keyUp(el, { key: k });
    });
    await act(() => new Promise((r) => setTimeout(r, 0)));
  };

  test("Mais ações → Editar nome e função: edited in Configurações, saved together; the @handle follows", async () => {
    const state = seedState();
    // The full page (`?tab=`): the agent's address alone is its lean front (ADR doug-0017).
    await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}?tab=overview`, { api: createFakeApi(state) });
    await settle(8);
    const trigger = screen().getAllByRole("button", { name: "Mais ações" })[0] as HTMLElement;
    trigger.focus();
    await key(trigger, "Enter");
    // The name and role edit in Configurações, saved together.
    await click(within(screen().getByRole("menu")).getByRole("menuitem", { name: "Editar nome e função" }));
    await settle(6);
    expect(document.body.textContent).toContain("É como todo mundo vê o agente. O @ acompanha o nome.");
    // The menu's item leaves the name's field open, ready to type.
    const name = screen().getByLabelText("Nome") as HTMLInputElement;
    await act(async () => fireEvent.change(name, { target: { value: "Ada Lovelace" } }));
    await act(async () => fireEvent.keyDown(name, { key: "Enter" }));
    await click(screen().getByRole("button", { name: /^Editar função/ }));
    const role = screen().getByRole("combobox", { name: "Função" });
    await act(async () => fireEvent.change(role, { target: { value: "Tech lead" } }));
    await act(async () => fireEvent.keyDown(role, { key: "Enter" }));
    // The page title follows the draft.
    expect(screen().getByRole("heading", { level: 1 }).textContent).toBe("Ada Lovelace");
    await click(
      within(screen().getByRole("region", { name: "Alterações não salvas" })).getByRole("button", { name: /^Salvar/ }),
    );
    await settle(6);
    const call = state.calls.find((c) => c.method === "agents.update");
    expect(call?.args[2]).toEqual({ name: "Ada Lovelace", handle: "adalovelace", role: "Tech lead" });
    expect(state.agents.find((a) => a.id === ADA_ID)?.handle).toBe("adalovelace");
  });
});
