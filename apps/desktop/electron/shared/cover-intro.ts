/**
 * The main window's opening, shared by the shell (electron/main/cover.ts: how long the cover stays at least and how
 * long its way out takes) and the cover's page (src/cover/mascots.ts: what it plays in that time). The choreography is
 * design/mascotes/especificacao-splash-opcoes-v1.md: every app opening plays "brand" (option 3: the mascots framing
 * the ContoBot name with the rainbow on top, ~4.7 s); "daily" (option 2, ~3.6 s) remains available in the engine and
 * its still row is used on reloads and workspace switches.
 */

export type CoverIntro = "brand" | "daily";

/** How long a showing plays before it may leave (`settleMs`), and how long its way out takes (`exitMs`). */
export interface IntroTiming {
  settleMs: number;
  exitMs: number;
}

/**
 * Moving: each opening finishes its cascade and bounce, holds briefly so the settled mascots can be read, and then
 * leaves cleanly. Brand falls around the name (~2.9 s) and holds the rainbow (~1.0 s), then grows and fades (0.8 s);
 * daily cascades and bounces (~2.0 s) and holds (~0.8 s), then gathers toward the sidebar as the stage fades (0.8 s).
 * With less motion asked for, a still composition for a moment and a short fade.
 */
const TIMINGS: Record<CoverIntro, { motion: IntroTiming; still: IntroTiming }> = {
  brand: { motion: { settleMs: 3900, exitMs: 800 }, still: { settleMs: 750, exitMs: 220 } },
  daily: { motion: { settleMs: 2800, exitMs: 800 }, still: { settleMs: 450, exitMs: 180 } },
};

export const introTiming = (intro: CoverIntro, still: boolean): IntroTiming =>
  TIMINGS[intro][still ? "still" : "motion"];

/** The cover's way out when it plays no opening (a reload, a workspace switch): a plain fade. */
export const FADE_MS = 260;
