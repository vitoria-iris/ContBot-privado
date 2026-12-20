import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import type { Routine } from "@contobot/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

afterEach(() => cleanup());

const NAME = "Resumo da semana";
const click = (el: Element) => act(async () => fireEvent.click(el));

/** The routine's page, its script as given (docs/adr/doug-0215-proven-routine-scripts.md). */
async function open(
  script: Routine["script"],
  over: Partial<Routine> = {},
  run?: Routine["recentRuns"][number]["script"],
) {
  const state = seedState();
  const api = createFakeApi(state);
  const { list, runs } = api.routines;
  let changed = false;
  const change = api.routines.script;
  api.routines.script = async (...args) => {
    changed = true;
    return change(...args);
  };
  api.routines.list = async (orgId) =>
    (await list(orgId)).map((r) => (r.name === NAME ? { ...r, ...over, ...(changed ? {} : { script }) } : r));
  if (run) api.routines.runs = async (...args) => (await runs(...args)).map((x, i) => (i ? x : { ...x, script: run }));
  await renderApp(`/org/${ORG_ID}/routines`, { api });
  await settle(8);
  const trigger = within(screen().getByRole("article", { name: NAME })).getByRole("button", {
    name: `Mais ações: ${NAME}`,
  });
  trigger.focus();
  await act(async () => fireEvent.keyDown(trigger, { key: "Enter" }));
  await settle(1);
  await click(
    within(screen().getByRole("menu")).getByRole("menuitem", {
      name: over.canManage === false ? "Ver execuções" : "Editar",
    }),
  );
  await settle(4);
  return { state, page: screen().getByRole("dialog", { name: NAME }) };
}

const latest = {
  version: 12,
  enabled: true,
  provedAt: "2026-12-19T12:00:00.000Z",
  reads: ["list_boards", "search_board_cards", "list_events", "find_free_time", "list_artifacts", "list_dashboards"],
  reports: false,
  sourceRunId: "a",
  testRunId: "b",
};

test("a routine that hasn't repeated itself shows no script", async () => {
  const { page } = await open(undefined);
  expect(within(page).queryByText("Script guardado")).toBeNull();
});

test("the offer proves the run the server named, and the version in use goes back to the prompt", async () => {
  const { page, state } = await open({ offer: "run-9", latest: null });
  await click(within(page).getByRole("button", { name: "Provar e ativar" }));
  await settle(6);
  expect(state.calls.find((c) => c.method === "routines.script")?.args[1]).toEqual({
    action: "promote",
    testRunId: "run-9",
  });
  expect(page.textContent).toContain("Versão 1 em uso");
  await click(within(page).getByRole("button", { name: "Voltar ao prompt" }));
  await settle(6);
  expect(state.calls.filter((c) => c.method === "routines.script").at(-1)?.args[1]).toEqual({
    action: "disable",
    version: 1,
  });
  expect(page.textContent).toContain("Versão 1 desativada");
});

test("who can't change the routine sees the version and what it checks, with no button", async () => {
  const { page } = await open({ offer: null, latest }, { canManage: false });
  expect(page.textContent).toContain("Versão 12 em uso");
  expect(page.textContent).toContain("Listar quadros");
  expect(page.textContent).not.toContain("list_boards");
  expect(within(page).queryByRole("button", { name: "Voltar ao prompt" })).toBeNull();
});

test("a run that fell back says why in the history", async () => {
  const { page } = await open(
    { offer: null, latest: { ...latest, enabled: false } },
    {},
    { version: 12, fallback: "diverged" },
  );
  await act(async () => fireEvent.mouseDown(within(page).getByRole("tab", { name: /Execuções/ }), { button: 0 }));
  await settle(4);
  expect(page.textContent).toContain("Script v12: os dados mudaram, rodou pelo prompt");
});
