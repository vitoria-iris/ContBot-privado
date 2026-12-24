import { afterEach, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import type { ServerUpdate } from "@contobot/client";
import { keys } from "@contobot/client";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { resetOutdatedHidden } from "@/components/ServerOutdated";
import { resetServerUpdateFlow, updaterCommand } from "@/components/ServerUpdate";
import { createFakeApi, ENG_ID, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

// The sidebar's foot (docs/adr/doug-0063-update-from-the-app.md): Uso for everyone, and the installation owner's update
// while a newer DougBot is published.

afterEach(() => {
  cleanup();
  localStorage.clear();
  resetServerUpdateFlow();
  resetOutdatedHidden();
});

const OLD = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEW = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const available = (over: Partial<ServerUpdate> = {}): ServerUpdate => ({
  current: OLD,
  latest: NEW,
  available: true,
  behind: 2,
  changes: ["Celular: Editar antes abre uma tela do app", "Rodapé com Uso e Atualizar"],
  updater: true,
  state: "idle",
  since: null,
  ...over,
});

type State = ReturnType<typeof seedState>;
let path = () => "";
const go = async (state: State) => {
  const rendered = await renderApp(`/org/${ORG_ID}/c/${ENG_ID}`, { api: createFakeApi(state) });
  path = () => rendered.router.state.location.pathname;
  await settle(8);
  return { state, ...rendered };
};
const click = async (el: Element) => {
  await act(async () => fireEvent.click(el));
  await settle(3);
};
const nav = () => document.getElementById("app-nav") as HTMLElement;
const foot = () => nav().querySelector(".sidebar__footbar") as HTMLElement;

test("Uso is at the foot for every member; the update only when the owner has one", async () => {
  await go(seedState());
  const uso = within(foot()).getByRole("button", { name: "IA e uso" });
  expect(within(foot()).queryByRole("button", { name: "Atualizar ContoBot" })).toBeNull();
  await click(uso);
  expect(path()).toBe(`/org/${ORG_ID}/settings/usage`);
});

test("a newer DougBot: the dialog says from where to where and what changed, and asks the updater", async () => {
  const { state, services } = await go(seedState({ serverUpdate: available() }));
  await click(within(foot()).getByRole("button", { name: "Atualizar ContoBot" }));
  const dialog = screen().getByRole("dialog", { name: "Atualizar ContoBot" });
  expect(dialog.textContent).toContain("Da versão 1111111 para a 2222222");
  expect([...dialog.querySelectorAll(".server-update__changes li")].map((li) => li.textContent)).toEqual([
    "Celular: Editar antes abre uma tela do app",
    "Rodapé com Uso e Atualizar",
  ]);
  expect(dialog.querySelector(".machine-command")).toBeNull();
  await click(within(dialog).getByRole("button", { name: "Atualizar agora" }));
  expect(state.calls.some((c) => c.method === "system.requestServerUpdate")).toBe(true);
  expect(dialog.textContent).toContain("Pedido. O servidor começa em até um minuto.");
  expect(within(dialog).getByRole("button", { name: "Atualizar agora" }).hasAttribute("disabled")).toBe(true);

  // When the updated server comes back with state "done", the dialog stays open with success feedback and Reload.
  state.serverUpdate = available({
    current: NEW,
    latest: NEW,
    available: false,
    behind: 0,
    changes: [],
    state: "done",
    since: new Date().toISOString(),
  });
  await act(async () => {
    await services.queryClient.refetchQueries({ queryKey: keys.serverUpdate });
  });
  await settle(5);
  expect(dialog.textContent).toContain("ContoBot atualizado.");
  expect(within(dialog).getByRole("button", { name: "Recarregar" })).toBeTruthy();
});

test("the manual server dialog uses the same summary as the ready card, with every change available", async () => {
  const changes = ["ci: build", "feat: mensagens agendadas (#44)", "Mensagens agendadas", "fix: busca no chat"];
  await go(seedState({ serverUpdate: available({ changes }) }));
  await click(within(foot()).getByRole("button", { name: "Atualizar ContoBot" }));
  const dialog = screen().getByRole("dialog", { name: "Atualizar ContoBot" });
  const lines = () => [...dialog.querySelectorAll(".server-update__changes li")].map((li) => li.textContent);
  expect(lines()).toEqual(["Mensagens agendadas", "Busca no chat"]);
  await click(within(dialog).getByRole("button", { name: "Mostrar todas as 4" }));
  expect(lines()).toEqual(changes);
  await click(within(dialog).getByRole("button", { name: "Mostrar menos" }));
  expect(lines()).toEqual(["Mensagens agendadas", "Busca no chat"]);
});

test("no updater on the machine: the command comes from the server address, never private GitHub, and no button to press", async () => {
  await go(seedState({ serverUpdate: available({ updater: false, current: null }) }));
  await click(within(foot()).getByRole("button", { name: "Atualizar ContoBot" }));
  const dialog = screen().getByRole("dialog", { name: "Atualizar ContoBot" });
  expect(dialog.textContent).toContain("Versão nova: 2222222");
  const code = dialog.querySelector(".machine-command code")?.textContent ?? "";
  expect(code).toBe(
    "sudo curl -fsSL https://app.agentes.chat/install/doug-update.sh -o doug-update.sh && sudo sh doug-update.sh install",
  );
  expect(code).not.toContain("raw.githubusercontent.com");
  expect(code).not.toContain("github.com/ContoBotAPP");
  expect(within(dialog).getByRole("button", { name: "Atualizar agora" }).hasAttribute("disabled")).toBe(true);

  cleanup();
  await go(
    seedState({
      serverUpdate: available({ updater: false, current: null }),
      instance: { url: "https://meu.servidor.example" },
    }),
  );
  await click(within(foot()).getByRole("button", { name: "Atualizar ContoBot" }));
  const customCode = screen()
    .getByRole("dialog", { name: "Atualizar ContoBot" })
    .querySelector(".machine-command code")?.textContent;
  expect(customCode).toBe(
    "sudo curl -fsSL https://meu.servidor.example/install/doug-update.sh -o doug-update.sh && sudo sh doug-update.sh install",
  );
});

test("updaterCommand normalizes the server origin and falls back cleanly", () => {
  expect(updaterCommand("https://srv.example.com/app/path")).toBe(
    "sudo curl -fsSL https://srv.example.com/install/doug-update.sh -o doug-update.sh && sudo sh doug-update.sh install",
  );
  expect(updaterCommand(null)).toBe(
    "sudo curl -fsSL https://dougbot.app/install/doug-update.sh -o doug-update.sh && sudo sh doug-update.sh install",
  );
  expect(updaterCommand("javascript:alert(1)")).toBe(
    "sudo curl -fsSL https://dougbot.app/install/doug-update.sh -o doug-update.sh && sudo sh doug-update.sh install",
  );
});

test("in the desktop app with a newer ContoBot on main: one button, the same words, the version in its hint", async () => {
  const w = window as { __agentesDesktop?: unknown; __TAURI_INTERNALS__?: unknown };
  const asked: unknown[] = [];
  w.__agentesDesktop = { version: "0.8.26" };
  w.__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, args: { request?: { kind?: string; install?: boolean } }) => {
      if (cmd !== "this_mac") return {};
      if (args.request?.kind === "contobotUpdate") {
        asked.push(args.request);
        return { update: { version: "0.8.26 (13570)" }, busy: false };
      }
      return { orgs: [] };
    },
  };
  try {
    // The server has one too: the app's update brings its server along, so only one shows.
    await go(seedState({ serverUpdate: available() }));
    const buttons = within(foot()).getAllByRole("button", { name: "Atualizar ContoBot" });
    expect(buttons).toHaveLength(1);
    const button = buttons[0] as HTMLElement;
    expect(button.textContent).toBe("Atualizar ContoBot");
    expect(button.getAttribute("title")).toBe("Nova versão do ContoBot: 0.8.26 (13570)");
    await click(button);
    await click(within(nav()).getByRole("button", { name: "Minimizar barra lateral" }));
    expect(within(nav()).getByRole("button", { name: "Atualizar ContoBot" }).textContent).toBe("");
    expect(asked).toContainEqual({ kind: "contobotUpdate", install: true });
    expect(screen().queryByRole("dialog", { name: "Atualizar ContoBot" })).toBeNull();
  } finally {
    delete w.__agentesDesktop;
    delete w.__TAURI_INTERNALS__;
  }
});

test("while the app builds its update, the button says how far it is", async () => {
  const w = window as { __agentesDesktop?: unknown; __TAURI_INTERNALS__?: unknown };
  w.__agentesDesktop = { version: "0.8.26" };
  w.__TAURI_INTERNALS__ = {
    invoke: async (cmd: string, args: { request?: { kind?: string } }) => {
      if (cmd !== "this_mac") return {};
      if (args.request?.kind === "contobotUpdate")
        return { update: { version: "0.8.26 (13570)" }, busy: true, progress: 42 };
      return { orgs: [] };
    },
  };
  try {
    await go(seedState({}));
    const button = within(foot()).getByRole("button", { name: /Atualizando… 42%/ });
    expect(button.textContent).toContain("Atualizando… 42%");
    expect(button.getAttribute("title")).toBe("Atualizando… 42%");
  } finally {
    delete w.__agentesDesktop;
    delete w.__TAURI_INTERNALS__;
  }
});

test("an update held for the database offers Reparar banco, not Atualizar agora, and asks for the repair once", async () => {
  const state = seedState();
  state.serverUpdate = available({ state: "held", reason: "database" });
  await go(state);
  await click(within(foot()).getByRole("button", { name: "Atualizar ContoBot" }));
  const dialog = screen().getByRole("dialog", { name: "Atualizar ContoBot" });
  expect(within(dialog).getByText(/conferência de integridade/)).toBeTruthy();
  expect(within(dialog).queryByRole("button", { name: "Atualizar agora" })).toBeNull();
  await click(within(dialog).getByRole("button", { name: "Reparar banco" }));
  expect(state.calls.filter((c) => c.method === "system.repairServerDatabase")).toHaveLength(1);
  expect(state.serverUpdate?.state).toBe("repairing");
});
