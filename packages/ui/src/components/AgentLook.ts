import {
  AGENT_COLORS,
  AGENT_SHAPES,
  type AgentAppearance,
  type AgentColor,
  MASCOT_PALETTE,
  MASCOT_SHAPES,
} from "@contobot/tokens/look";
import type { CSSProperties } from "react";
import { gradientOf } from "../agent/gradients";

export {
  AGENT_ACCESSORIES,
  AGENT_BOT_ACCESSORIES,
  AGENT_COLORS,
  AGENT_EYES,
  AGENT_FIGURES,
  AGENT_MATERIALS,
  AGENT_SHAPES,
  type AgentAccessory,
  type AgentAppearance,
  type AgentColor,
  type AgentEyes,
  type AgentFigure,
  type AgentFullLook,
  type AgentMaterial,
  type AgentShape,
  mascotOf,
  normalizeAppearance,
  pickedLook,
} from "@contobot/tokens/look";

/**
 * A random look ("Sortear"): ContoBot's felt mascot form and color (plus legacy ContoBot fields for older clients),
 * different from `current` when possible.
 */
export function randomAppearance(current: AgentAppearance = {}, rand: () => number = Math.random): AgentAppearance {
  const one = <T>(list: readonly T[]) => list[Math.floor(rand() * list.length)] as T;
  const roll = (): AgentAppearance => ({
    mascot: one(MASCOT_SHAPES),
    mascotColor: one(MASCOT_PALETTE),
    shape: one(AGENT_SHAPES),
    color: one(AGENT_COLORS),
    eyes: one(RANDOM_EYES),
    accessory: one(RANDOM_ACCESSORIES),
  });
  for (let i = 0; i < 5; i++) {
    const next = roll();
    const sameMascot =
      current.mascot !== undefined && next.mascot === current.mascot && next.mascotColor === current.mascotColor;
    const sameLegacy =
      next.shape === current.shape &&
      next.color === current.color &&
      next.eyes === current.eyes &&
      next.accessory === current.accessory;
    if (!sameMascot && !sameLegacy) return next;
  }
  return roll();
}

/** What the bot draws differently (`OLHOS_DO_PICKER`, `ACESSORIOS_DO_PICKER` in `brand/dougbot-time.ts`). */
const RANDOM_EYES = ["round", "dots", "wide", "sleepy"] as const;
const RANDOM_ACCESSORIES = ["none", "headphones", "tie", "keys"] as const;

/** Top and bottom of an agent color as fixed hex (sky as on the landing: the same in both themes). For drawing, e.g. the pixel sky. */
export function agentGradient(color: AgentColor = "sky"): [string, string] {
  return gradientOf(color);
}

/** CSS variables for the symbol's color (none for sky: the tokens). */
export function appearanceStyle(a: AgentAppearance | undefined): CSSProperties | undefined {
  if (!a?.color || a.color === "sky") return undefined;
  const [top, bottom] = gradientOf(a.color);
  return { "--av-top": top, "--av-bottom": bottom } as CSSProperties;
}
