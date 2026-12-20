import { afterEach, describe, expect, test } from "bun:test";
import { setupDom } from "@contobot/ui/testing/dom";

setupDom();

import { act, cleanup, fireEvent } from "@testing-library/react";
import { createFakeApi, ORG_ID, seedState } from "./fake-api";
import { renderApp, screen, settle } from "./render";

/** Configurações › Privacidade (docs/adr/doug-0198-ai-route-privacy.md). */

afterEach(() => cleanup());

const open = async (state = seedState()) => {
  await renderApp(`/org/${ORG_ID}/settings/privacy`, { api: createFakeApi(state) });
  await settle(6);
  return state;
};
const decision = () => screen().getByRole("switch", { name: "O modelo de decisão lê as conversas" });

describe("the privacy page", () => {
  test("as before by default: anywhere, the decision model reading", async () => {
    await open();
    expect(screen().getByText(/Vale para todas as chamadas de IA/)).toBeTruthy();
    expect(
      screen()
        .getByRole("radio", { name: /Qualquer lugar/ })
        .getAttribute("aria-checked"),
    ).toBe("true");
    expect(decision().getAttribute("aria-checked")).toBe("true");
  });

  test("Europe turns the decision model off and locks it", async () => {
    const state = await open();
    await act(async () => fireEvent.click(screen().getByRole("radio", { name: /Europa/ })));
    await settle(4);
    expect(state.calls.filter((c) => c.method === "orgs.setAiPrivacy").map((c) => c.args[1])).toEqual([
      { route: "europe" },
    ]);
    expect(decision().getAttribute("aria-checked")).toBe("false");
    expect(decision().hasAttribute("disabled")).toBe(true);
    expect(screen().getByText(/Com a rota Europa o modelo de decisão fica desligado/)).toBeTruthy();
  });

  test("USA: the switch turns off as chosen", async () => {
    const state = seedState();
    state.aiPrivacy = { route: "usa", decisionModelReads: true, canEdit: true };
    await open(state);
    await act(async () => fireEvent.click(decision()));
    await settle(4);
    expect(state.aiPrivacy).toMatchObject({ route: "usa", decisionModelReads: false });
  });

  test("a member who isn't an administrator reads it and can't change it", async () => {
    const state = seedState();
    state.aiPrivacy = { route: "anywhere", decisionModelReads: true, canEdit: false };
    await open(state);
    expect(decision().hasAttribute("disabled")).toBe(true);
    expect(screen().getByText("Só donos e administradores mudam isso.")).toBeTruthy();
  });
});
