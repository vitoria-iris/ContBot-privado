import type { DougArt } from "@contobot/ui/motion/doug-face";
import { iconParts } from "@/brand/doug-icons.js";

const parts = iconParts();
export const logoFigure = () => parts.figure;
export const logoGround = () => parts.ground;
export const headArt = (_dark: boolean) => parts.figure;

export type DougSurface = "auto" | "light" | "dark";

/** Resolves whether `DougFace` draws its dark-stage green glass head (`true`) or light-surface glossy black head (`false`). */
export function resolveDougDark(scheme: "light" | "dark", surface: DougSurface = "auto"): boolean {
  if (surface === "light") return false;
  if (surface === "dark") return true;
  return scheme === "dark";
}

export function eyeInk(_art: DougArt, _dark: boolean): string {
  return "#0b2426";
}

/** Map the eye animation's center (60,69.6) onto the official mark (50,63 plus 8 of top inset). */
export function eyeSteps(_art: DougArt, size: number) {
  return { scale: size / 100, tx: 50, ty: 71, radians: 0, k: 0.39, solta: { tx: 0, ty: -9.6, scale: 1 } };
}
