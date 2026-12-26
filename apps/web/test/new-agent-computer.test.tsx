import { afterEach, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import type { ApiClient } from "@contobot/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, fakeMachinesOf, ORG_ID, seedState } from "./fake-api";
import { pick } from "./new-agent-flow";
import { renderApp, screen, settle } from "./render";

/** Choosing a computer before an agent is made (docs/adr/doug-0228-new-agent-computer.md). */

afterEach(() => {
  cleanup();
  sessionStorage.clear();
});

const press = async (el: HTMLElement, times = 6) => {
  await act(async () => fireEvent.click(el));
  await settle(times);
};
const pair = (api: ApiClient, id: string, name: string) => fakeMachinesOf.get(api)?.pair({ id, name });

describe("the create dialog", () => {
  const open = async (computers: [string, string][]) => {
    const state = seedState();
    const api = createFakeApi(state);
    for (const [id, name] of computers) pair(api, id, name);
    await renderApp(`/org/${ORG_ID}/team`, { api });
    await settle(8);
    await press(screen().getAllByRole("button", { name: /^(Criar|Novo) agente$/ })[0] as HTMLElement, 10);
    const box = screen().getByRole("dialog", { name: "Novo agente" });
    return { state, api, box, create: within(box).getByRole("button", { name: /^Criar / }) as HTMLButtonElement };
  };
  const made = (state: ReturnType<typeof seedState>) =>
    state.calls.filter((c) => c.method === "agents.create").map((c) => c.args[1]);

  test("a single computer is already chosen, in sight, and the agent is made on it", async () => {
    const { state, box, create } = await open([["pc-1", "Servidor"]]);
    expect(within(box).getByRole("combobox", { name: "Computador" }).textContent).toContain("Servidor");
    await press(create, 10);
    expect(made(state)).toEqual([expect.objectContaining({ machineId: "pc-1" })]);
  });

  test("several: Create waits for one of them", async () => {
    const { state, box, create } = await open([
      ["pc-1", "Servidor"],
      ["pc-2", "Notebook"],
    ]);
    expect(within(box).getByRole("combobox", { name: "Computador" }).textContent).toBe("Escolha um computador");
    expect(create.disabled).toBe(true);
    await pick(within(box).getByRole("combobox", { name: "Computador" }), /Notebook/);
    expect(create.disabled).toBe(false);
    await press(create, 10);
    expect(made(state)).toEqual([expect.objectContaining({ machineId: "pc-2" })]);
  });

  test("none: locked, and Conectar computador opens over the card", async () => {
    const { state, box, create } = await open([]);
    expect(create.disabled).toBe(true);
    await press(within(box).getByRole("button", { name: "Conectar computador" }));
    expect(screen().getByRole("dialog", { name: "Conectar um dispositivo" })).toBeTruthy();
    expect(made(state)).toEqual([]);
  });
});

describe("the Marketplace, which has no computer field of its own", () => {
  const open = async (computers: [string, string][]) => {
    const state = seedState();
    const api = createFakeApi(state);
    for (const [id, name] of computers) pair(api, id, name);
    await renderApp(`/org/${ORG_ID}/marketplace`, { api });
    await settle(8);
    await press(screen().getAllByRole("button", { name: /^Importar/ })[0] as HTMLElement, 10);
    return state;
  };
  const imported = (state: ReturnType<typeof seedState>) =>
    state.calls.filter((c) => c.method === "marketplace.importBot").map((c) => c.args[2]);
  const dialog = () => screen().queryByRole("dialog", { name: "Em qual computador?" });

  test("a single computer is taken without a question", async () => {
    const state = await open([["pc-1", "Servidor"]]);
    expect(dialog()).toBeNull();
    expect(imported(state)).toEqual([expect.objectContaining({ machineId: "pc-1" })]);
  });

  test("several: it asks, and nothing is made before one is chosen", async () => {
    const state = await open([
      ["pc-1", "Servidor"],
      ["pc-2", "Notebook"],
    ]);
    const box = dialog() as HTMLElement;
    const go = within(box).getByRole("button", { name: "Continuar" }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    expect(imported(state)).toEqual([]);
    await pick(within(box).getByRole("combobox", { name: "Computador" }), /Notebook/);
    expect(go.disabled).toBe(false);
    await press(go, 10);
    expect(dialog()).toBeNull();
    expect(imported(state)).toEqual([expect.objectContaining({ machineId: "pc-2" })]);
  });

  test("none: it is locked, with the way to connect one; giving up makes nothing", async () => {
    const state = await open([]);
    const box = dialog() as HTMLElement;
    expect(box.textContent).toContain("Todo agente trabalha em um computador. Conecte um para criar.");
    expect((within(box).getByRole("button", { name: "Continuar" }) as HTMLButtonElement).disabled).toBe(true);
    await press(within(box).getByRole("button", { name: "Conectar computador" }));
    const connect = screen().getByRole("dialog", { name: "Conectar um dispositivo" });
    await press(within(connect).getByRole("button", { name: "Fechar" }));
    await press(within(dialog() as HTMLElement).getByRole("button", { name: "Cancelar" }));
    expect(dialog()).toBeNull();
    expect(imported(state)).toEqual([]);
  });
});

test("every screen that makes agents has a computer for them", () => {
  // The mutations that make agents, each called where a computer was chosen first.
  const makes =
    /\b(useCreateAgent|useCreateProposedAgent|useTeamCard|useApplyTeamTemplate|useCarry|useSetXReplies|useImportMarketplaceBot|useInstallMarketplaceOperation|useImportSharedMarketplace|applyInChunks)\(/;
  const src = join(import.meta.dir, "../src");
  const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.tsx?$/.test(f));
  const makers = files.filter((f) => makes.test(readFileSync(join(src, f), "utf8")));
  expect(makers.length).toBeGreaterThan(10);
  expect(makers.filter((f) => !/use(Choose|NewAgent)Computer\(/.test(readFileSync(join(src, f), "utf8")))).toEqual([]);
});
