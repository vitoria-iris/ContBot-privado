import { expect, test } from "bun:test";
import { ptBR } from "@contobot/i18n";
import { createInstance } from "i18next";
import { rightHandConnectNote, rightHandConnectScope, rightHandPlanWait, withBrainScope } from "../src/lib/right-hand";

const t = (() => {
  const i18n = createInstance();
  void i18n.init({
    lng: "pt-BR",
    resources: { "pt-BR": { translation: ptBR } },
    interpolation: { escapeValue: false },
  });
  return i18n.t.bind(i18n);
})();

const hand = { builtin: "right_hand" as const };
const other = { builtin: undefined };

test("Connect for the right hand defaults to Sua IA, and takes the workspace when asked", () => {
  expect(rightHandConnectScope(hand)).toBe("mine");
  expect(rightHandConnectScope(hand, "workspace")).toBe("workspace");
  expect(rightHandConnectScope(other, "workspace")).toBeUndefined();
  expect(withBrainScope({ brain: "claude_code" }, "workspace")).toEqual({ brain: "claude_code", scope: "workspace" });
  expect(withBrainScope({ brain: "claude_code" }, undefined)).toEqual({ brain: "claude_code" });
});

test("the Connect dialog names which of the two AIs it sets", () => {
  const g = { name: "ContoBot" };
  expect(rightHandConnectNote(t, "mine", g)).toContain("Sua IA");
  expect(rightHandConnectNote(t, "workspace", g)).toContain("plano próprio");
});

test("a plan blocked for the right hand says the next step, on the phone too", () => {
  const missing = { state: "missing" as const };
  expect(rightHandPlanWait(t, missing, "base", { mayAddKey: true, computer: "Mac" })).toContain("chave de API");
  expect(rightHandPlanWait(t, missing, "base", { phone: true, mayAddKey: false, computer: "Mac" })).toContain(
    "computador",
  );
  expect(
    rightHandPlanWait(t, { state: "locked", who: "computer" }, "base", {
      mayAddKey: false,
      pairer: "Ana",
      computer: "Mac",
    }),
  ).toContain("Ana");
  expect(rightHandPlanWait(t, { state: "ready" }, "já pode", { mayAddKey: true, computer: "Mac" })).toBe("já pode");
});
