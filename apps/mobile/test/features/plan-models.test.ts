import { describe, expect, test } from "bun:test";
import { planModelUsage } from "@contobot/client/lib/plan-usage";
import { translator } from "./fixtures";

describe("Uso: a plan's models at a limit of their own", () => {
  test("one line each in the phone's words, in the plan's order, an expired limit left out", async () => {
    const t = await translator("pt-BR");
    const now = new Date("2026-11-13T12:00:00.000Z");
    const at = now.toISOString();
    const rows = planModelUsage(
      t,
      "pt-BR",
      {
        models: {
          "glm-5.3": { at, until: "2026-11-14T18:00:00.000Z" },
          "minimax-m3": { at, off: true },
          "deepseek-v4.1-pro": { at, until: "2026-11-13T11:00:00.000Z" },
        },
      },
      "opencode",
      now,
    );
    expect(rows.map((r) => r.label)).toEqual(["MiniMax M3", "GLM-5.3"]);
    expect(rows[0]?.text).toBe("Desligado");
    expect(rows[1]?.text).toMatch(/^Sem cota · renova /);
  });
});
