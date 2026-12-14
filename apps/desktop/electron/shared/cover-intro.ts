/**
 * The main window's opening, shared by the shell (electron/main/cover.ts: how long the cover stays at least and how
 * long its way out takes) and the cover's page (src/cover/mascots.ts: what it plays in that time). The choreography is
 * design/mascotes/especificacao-splash-opcoes-v1.md: "brand" is its option 3 (the mascots around the ContBot name,
 * ~3.2 s), played on the first opening after an install or an update; "daily" is its option 2 (a short cascade with one
 * bounce, ~1.75 s), played on every other opening.
 */

export type CoverIntro = "brand" | "daily";

/** How long a showing plays before it may leave (`settleMs`), and how long its way out takes (`exitMs`). */
export interface IntroTiming {
  settleMs: number;
  exitMs: number;
}

/**
 * The spec's numbers. Moving: brand falls around the name and holds the rainbow (1.75 s + 0.85 s), then grows and fades
 * (0.6 s); daily cascades and bounces (1.08 s), then gathers toward the sidebar as the stage fades (0.67 s). With less
 * motion asked for, a still composition for a moment and a short fade.
 */
const TIMINGS: Record<CoverIntro, { motion: IntroTiming; still: IntroTiming }> = {
  brand: { motion: { settleMs: 2620, exitMs: 600 }, still: { settleMs: 750, exitMs: 220 } },
  daily: { motion: { settleMs: 1080, exitMs: 670 }, still: { settleMs: 450, exitMs: 180 } },
};

export const introTiming = (intro: CoverIntro, still: boolean): IntroTiming =>
  TIMINGS[intro][still ? "still" : "motion"];

/** The cover's way out when it plays no opening (a reload, a workspace switch): a plain fade. */
export const FADE_MS = 260;
