import { expect, test } from "bun:test";
import { MASCOT_DEFAULT_COLORS, MASCOT_SHAPES } from "@contobot/tokens/look";
import { AgentAppearance } from "../src/routes/app/schemas";

test("the API takes every mascot the pickers offer, and no other", () => {
  const look = { color: "sky", eyes: "round", accessory: "none" };
  for (const mascot of MASCOT_SHAPES)
    expect(AgentAppearance.parse({ ...look, mascot, mascotColor: MASCOT_DEFAULT_COLORS[mascot] }).mascot).toBe(mascot);
  expect(AgentAppearance.safeParse({ ...look, mascot: "cubo" }).success).toBe(false);
});
