import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { ApiError } from "@contobot/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { ADA_ID, ATLAS_ID, createFakeApi, GENERAL_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

// Archiving an agent with its outstanding work decided (docs/adr/doug-0209-archive-agent-dependencies.md).
afterEach(() => cleanup());

const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(4);
};

/** Ajustes › its cover's menu › Arquivar a Ada: the dialog. */
async function openArchive(state = seedState()) {
  const { services } = await renderApp(`/org/${ORG_ID}/agents/${ADA_ID}?tab=overview`, { api: createFakeApi(state) });
  await settle(8);
  const more = screen().getByRole("button", { name: "Mais ações" });
  await act(async () => {
    fireEvent.keyDown(more, { key: "Enter" });
    fireEvent.keyUp(more, { key: "Enter" });
  });
  await settle(2);
  await click(within(screen().getByRole("menu")).getByRole("menuitem", { name: "Arquivar a Ada" }));
  await settle(4);
  return { state, services, dialog: screen().getByRole("dialog", { name: "Arquivar a Ada?" }) };
}

const pick = async (dialog: HTMLElement, select: string, option: string) => {
  const trigger = within(dialog).getByRole("combobox", { name: select });
  trigger.focus();
  await act(async () => fireEvent.keyDown(trigger, { key: "Enter" }));
  await click(screen().getByRole("option", { name: option }));
};

const archived = (state: ReturnType<typeof seedState>) => state.calls.filter((c) => c.method === "agents.archive");

const busy = () => {
  const state = seedState();
  state.archiveDependencies = {
    revision: "r1",
    routines: [{ id: "rt-1", title: "Resumo diário" }],
    tasks: [{ id: "is-1", title: "Fechar o mês", number: 7 }],
    channels: [{ id: GENERAL_ID, title: "general", lead: true, browser: false }],
    approvals: [
      { id: "ap-1", title: "Enviar o relatório", scheduled: false },
      { id: null, title: null, scheduled: false },
    ],
    canTransferRoutines: true,
  };
  return state;
};

describe("archiving an agent: who takes its work", () => {
  test("with nothing outstanding it says so and archives at once", async () => {
    const { state, dialog } = await openArchive();
    expect(dialog.textContent).toContain("Nada fica sem dono");
    for (const label of ["Rotinas · 0", "Tarefas abertas · 0", "Grupos que lidera · 0", "Aprovações abertas · 0"])
      expect(dialog.textContent).toContain(label);
    expect(within(dialog).queryAllByRole("combobox")).toHaveLength(0);
    await click(within(dialog).getByRole("button", { name: "Arquivar" }));
    expect(archived(state)).toHaveLength(1);
  });

  test("the four groups with their counts and links; archiving waits for every decision", async () => {
    const { state, dialog } = await openArchive(busy());
    for (const label of ["Rotinas · 1", "Tarefas abertas · 1", "Grupos que lidera · 1", "Aprovações abertas · 2"])
      expect(within(dialog).getByRole("combobox", { name: label })).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Resumo diário" }).getAttribute("href")).toContain(
      "routines?open=rt-1",
    );
    expect(within(dialog).getByRole("link", { name: "#7 Fechar o mês" }).getAttribute("href")).toContain("/issues/7");
    expect(within(dialog).getByRole("link", { name: "#general" }).getAttribute("href")).toContain(`/c/${GENERAL_ID}`);
    expect(within(dialog).getByRole("link", { name: "Enviar o relatório" })).toBeTruthy();
    // One approval this person can't open: counted, never named.
    expect(dialog.textContent).toContain("+1 outro");

    await click(within(dialog).getByRole("button", { name: "Arquivar" }));
    expect(archived(state)).toHaveLength(0);
    expect(dialog.querySelector(".agp-archive__missing")?.textContent).toBe(
      "Falta decidir: rotinas, tarefas, grupos, aprovações.",
    );

    await pick(dialog, "Rotinas · 1", "Atlas");
    await pick(dialog, "Tarefas abertas · 1", "Deixar sem dono");
    await pick(dialog, "Grupos que lidera · 1", "Atlas");
    await click(within(dialog).getByRole("button", { name: "Arquivar" }));
    expect(archived(state)).toHaveLength(0);
    expect(dialog.querySelector(".agp-archive__missing")?.textContent).toBe("Falta decidir: aprovações.");

    await pick(dialog, "Aprovações abertas · 2", "Cancelar as aprovações abertas");
    await click(within(dialog).getByRole("button", { name: "Arquivar" }));
    await settle(4);
    expect(archived(state)[0]?.args).toEqual([
      ORG_ID,
      ADA_ID,
      { revision: "r1", routines: ATLAS_ID, tasks: null, channels: ATLAS_ID, approvals: "cancel" },
    ]);
  });

  test("a long list links every visible item and keeps empty groups visible", async () => {
    const state = seedState();
    state.archiveDependencies = {
      revision: "r1",
      routines: [],
      tasks: [],
      channels: [],
      canTransferRoutines: true,
      approvals: [
        ...Array.from({ length: 7 }, (_, n) => ({ id: `ap-${n}`, title: `Relatório ${n}`, scheduled: n === 6 })),
        { id: null, title: null, scheduled: false },
      ],
    };
    const { dialog } = await openArchive(state);
    expect(dialog.textContent).toContain("Rotinas · 0");
    expect(within(dialog).getAllByRole("combobox")).toHaveLength(1);
    expect(within(dialog).getByRole("combobox", { name: "Aprovações abertas · 8" })).toBeTruthy();
    expect(within(dialog).getAllByRole("link")).toHaveLength(7);
    expect(within(dialog).getByRole("link", { name: "Relatório 6" }).getAttribute("href")).toContain(
      "approvals?open=ap-6",
    );
    expect(dialog.textContent).toContain("+1 outro");
  });

  test("a refresh cannot apply an earlier cancellation to a new approval", async () => {
    const state = seedState();
    const first = { id: "ap-1", title: "Enviar o relatório", scheduled: false };
    state.archiveDependencies = {
      revision: "r1",
      routines: [],
      tasks: [],
      channels: [],
      approvals: [first],
      canTransferRoutines: true,
    };
    const { dialog, services } = await openArchive(state);
    await pick(dialog, "Aprovações abertas · 1", "Cancelar as aprovações abertas");
    state.archiveDependencies = {
      ...state.archiveDependencies,
      revision: "r2",
      approvals: [first, { id: "ap-2", title: "Enviar a fatura", scheduled: false }],
    };
    await act(async () => {
      await services.queryClient.invalidateQueries({ queryKey: ["agent-archive-dependencies", ORG_ID, ADA_ID] });
    });
    await settle(4);
    expect(dialog.textContent).toContain("Enviar a fatura");
    await click(within(dialog).getByRole("button", { name: "Arquivar" }));
    expect(archived(state)).toHaveLength(0);
    expect(dialog.textContent).toContain("Falta decidir: aprovações.");
    await pick(dialog, "Aprovações abertas · 2", "Cancelar as aprovações abertas");
    await click(within(dialog).getByRole("button", { name: "Arquivar" }));
    expect(archived(state)[0]?.args).toEqual([ORG_ID, ADA_ID, { revision: "r2", approvals: "cancel" }]);
  });

  test("a failed refresh blocks submission even when the last list was empty", async () => {
    const { state, dialog, services } = await openArchive();
    state.archiveDependencies = new ApiError(500, "internal", "boom");
    await act(async () => {
      await services.queryClient.invalidateQueries({ queryKey: ["agent-archive-dependencies", ORG_ID, ADA_ID] });
    });
    await settle(4);
    expect(within(dialog).getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
    const form = dialog.querySelector("form");
    if (!form) throw new Error("missing archive form");
    await act(async () => fireEvent.submit(form));
    expect(archived(state)).toHaveLength(0);
  });

  test("a list that couldn't be read archives nothing and offers to try again", async () => {
    const state = seedState();
    state.archiveDependencies = new ApiError(500, "internal", "boom");
    const { dialog } = await openArchive(state);
    expect(within(dialog).getByRole("alert").textContent).toContain("Não deu para ver o que fica com Ada");
    expect(within(dialog).queryByRole("button", { name: "Arquivar" })).toBeNull();
    state.archiveDependencies = undefined;
    await click(within(dialog).getByRole("button", { name: "Tentar de novo" }));
    await settle(4);
    await click(within(dialog).getByRole("button", { name: "Arquivar" }));
    expect(archived(state)).toHaveLength(1);
  });
});
