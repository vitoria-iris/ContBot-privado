import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { extensionStoreUrl } from "@contobot/i18n/brand";
import { act, cleanup, fireEvent, within } from "@testing-library/react";
import { xRepliesFeature } from "@/components/XReplies";
import { openConnected, service } from "./catalog";
import { createFakeApiWithComputer, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/** Replies on X that call DougBot (docs/adr/doug-0148-x-replies.md): the catalog's entry, its two steps, its row. */

// ContoBot shows none of it today (docs/adr/doug-0228); what it does when shown is kept and tested.
beforeEach(() => {
  xRepliesFeature.shown = true;
});
afterEach(() => {
  xRepliesFeature.shown = false;
  cleanup();
});

const click = (el: Element) => act(async () => fireEvent.click(el));

test("the store's address is made only from an id of the store's", () => {
  expect(extensionStoreUrl("")).toBeNull();
  expect(extensionStoreUrl("a".repeat(32))).toBe(`https://chromewebstore.google.com/detail/${"a".repeat(32)}`);
});

describe("Respostas no X", () => {
  test("hidden by default: not in the catalog, not among the connected", async () => {
    xRepliesFeature.shown = false;
    const state = seedState({ connections: [] });
    state.xReplies = { agent: { id: "agent-x", name: "X", handle: "x-agent" }, handles: [], canSetUp: true };
    await renderApp(`/org/${ORG_ID}/settings/connectors`, { api: createFakeApiWithComputer(state) });
    await settle(8);
    await click(screen().getByRole("button", { name: "Conectar um app" }));
    expect(document.body.textContent).toContain("Canva");
    expect(document.body.textContent).not.toContain("Respostas no X");
  });

  test("how it works, the extension, then the X agent added and its conversation opened", async () => {
    const state = seedState({ connections: [] });
    const api = createFakeApiWithComputer(state);
    const { router } = await renderApp(`/org/${ORG_ID}/settings/connectors`, { api });
    await settle(8);
    await click(screen().getByRole("button", { name: "Conectar um app" }));
    const catalog = screen().getByRole("dialog", { name: "Conectar um app" });
    await click(within(catalog).getByRole("button", { name: "Respostas no X" }));

    // The service: how it works in three steps, through the extension, and its button.
    const detail = service("Respostas no X");
    expect(detail.textContent).toContain("Como funciona");
    expect(detail.textContent).toContain("“@dougbotapp resume isso”");
    expect(detail.textContent).toContain("Nada do ContoBot aparece no X.");
    expect(detail.textContent).toContain("Pela extensão do ContoBot no Chrome");
    await click(within(detail).getByRole("button", { name: "Conectar Respostas no X" }));

    // Step 1: the Chrome extension, from the store.
    const one = screen().getByRole("dialog", { name: "Adicione o ContoBot ao Chrome" });
    expect(one.querySelectorAll(".xr-steps li")).toHaveLength(3);
    // No extension of ContoBot's on the store yet: the button says so, and leads nowhere.
    const store = extensionStoreUrl();
    const get = within(one).getByRole<HTMLButtonElement>("button", { name: store ? "Baixar a extensão" : "Em breve" });
    expect(get.disabled).toBe(!store);
    await click(within(one).getByRole("button", { name: "Próximo" }));

    // Step 2: the X agent, what it does, and that it never posts.
    const two = screen().getByRole("dialog", { name: "Adicione o agente X" });
    expect(two.textContent).toContain("Nunca posta no X: a resposta espera na conversa dele");
    await click(within(two).getByRole("button", { name: "Adicionar agente" }));
    await settle(4);
    expect(state.calls.filter((c) => c.method === "orgs.setUpXReplies")).toHaveLength(1);
    expect(router.state.location.pathname).toBe(`/org/${ORG_ID}/dm/agent/agent-x`);
  });

  test("set up: a connected row with the agent, Abrir conversa and Desligar", async () => {
    const state = seedState({ connections: [] });
    state.xReplies = {
      agent: { id: "agent-x", name: "X", handle: "x-agent" },
      handles: ["dougbotapp"],
      canSetUp: true,
    };
    await renderApp(`/org/${ORG_ID}/settings/connectors`, { api: createFakeApiWithComputer(state) });
    await settle(8);
    await openConnected();
    const row = [...document.querySelectorAll(".connected-row")].find((r) => r.textContent?.includes("Respostas no X"));
    expect(row?.textContent).toContain("X responde às respostas com @dougbotapp");
    await click(within(row as HTMLElement).getByRole("button", { name: "Desconectar Respostas no X" }));
    const manage = screen().getByRole("dialog", { name: "Respostas no X" });
    await click(within(manage).getByRole("button", { name: "Desligar" }));
    await settle(2);
    expect(state.calls.filter((c) => c.method === "orgs.turnOffXReplies")).toHaveLength(1);
  });
});
