import { type AgentColor, agentGradient } from "@contobot/ui/boot";
import { BYE, CARRY, READY, THEME_TURN } from "@contobot/ui/motion/doug-scenes";
import { resetArrivalTyping } from "./arrival-typing";

/**
 * The Doug's moments over the whole app (docs/adr/doug-0060-animations.md, addendum 2026-11-30): a workspace made
 * (`ready`: he rises into his tile, which turns into the workspace's icon) and signing out (`bye`: the opening
 * backwards). One at a time; `DougMoments` draws it and ends it when it has played.
 */
export type DougMoment =
  | { kind: "ready"; name: string; logo: string | null; at: number }
  | { kind: "bye"; at: number }
  | { kind: "theme"; toDark: boolean; at: number }
  | { kind: "agent"; name: string; color: string; at: number };

let current: DougMoment | null = null;
const listeners = new Set<() => void>();
const tell = () => {
  for (const l of listeners) l();
};

/** What a moment's scene plays for, in ms. */
const SCENE_MS: Record<DougMoment["kind"], number> = {
  ready: READY.length,
  bye: BYE.length,
  theme: THEME_TURN.length,
  agent: CARRY.length,
};
/** Past its scene's length, a moment waits this long for the scene to say it played, then it ends anyway. */
export const MOMENT_SLACK_MS = 2500;

/**
 * The latest a moment stays on screen. The scene ends it when it has played, but its clock is the browser's frames,
 * which a window may stop sending (the desktop app's window under its cover, a page the system thinks is hidden): a
 * curtain over the whole app is never left waiting on them, so the moment ends by this time on its own.
 */
export const momentCapMs = (kind: DougMoment["kind"]) => SCENE_MS[kind] + MOMENT_SLACK_MS;

let cap: ReturnType<typeof setTimeout> | undefined;
function play(moment: DougMoment) {
  if (cap !== undefined) clearTimeout(cap);
  current = moment;
  cap = setTimeout(() => {
    cap = undefined;
    if (current === moment) endDougMoment();
  }, momentCapMs(moment.kind));
  tell();
}

export const dougMomentNow = () => current;
export function subscribeDougMoment(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** A workspace was made: `name` and its logo's address, when it has one. */
export function showWorkspaceReady(name: string, logo: string | null) {
  resetArrivalTyping();
  play({ kind: "ready", name, logo, at: Date.now() });
}

/** The person turned the theme to dark or light: his tile turns with it, floating over the page. */
export function showThemeTurn(toDark: boolean) {
  play({ kind: "theme", toDark, at: Date.now() });
}

/** An agent was made: he carries its avatar (in its color, `appearance.color`) in and sets it in its place. */
export function showAgentMade(name: string, color: string | null | undefined) {
  const [, deep] = agentGradient((color ?? "sky") as AgentColor);
  play({ kind: "agent", name, color: deep ?? agentGradient("sky")[1], at: Date.now() });
}

/** The person signs out. */
export function showBye() {
  play({ kind: "bye", at: Date.now() });
}

export function endDougMoment() {
  if (cap !== undefined) clearTimeout(cap);
  cap = undefined;
  current = null;
  tell();
}

/** The workspace's initial for a tile without a logo: its first letter, upper case ("?" for a name without one). */
export const initialOf = (name: string) => (name.trim().match(/\p{L}|\p{N}/u)?.[0] ?? "?").toLocaleUpperCase();
