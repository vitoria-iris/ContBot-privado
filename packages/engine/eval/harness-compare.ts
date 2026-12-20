/**
 * The comparison of `eval/harness-ab.ts`: two behavior-eval reports of the same cases, one with the work harness per
 * model family on and one off (docs/adr/doug-0199-harness-per-model-family.md). Pure, so a test holds it; no model, no
 * network. It reports what was measured and how much of it could be noise, and never says "better" on a few runs.
 */

/** The part of a behavior-eval report (`eval/out/behavior-*.json`) the comparison reads. */
export interface ArmReport {
  harness?: boolean;
  agentModel?: string | null;
  repeat?: number;
  wallMs: number;
  costUsd: number;
  tokens?: { calls?: number; output?: number };
  cases: { id: string; attempt: number; pass: boolean; ms: number; costUsd: number }[];
}

export interface ArmSummary {
  runs: number;
  passed: number;
  /** Share of runs that passed, 0–1. */
  accuracy: number;
  medianMs: number | null;
  meanMs: number | null;
  wallMs: number;
  costUsd: number;
  modelCalls: number;
  outputTokens: number;
}

export interface HarnessComparison {
  on: ArmSummary;
  off: ArmSummary;
  /** Accuracy with the harness minus without, in points of a hundred. */
  accuracyPoints: number;
  /** Median time per run, with minus without, as a share of without (negative: faster). */
  medianTimeChange: number | null;
  costChange: number | null;
  /** Cases whose runs passed more often with one arm than the other. */
  flipped: { id: string; on: string; off: string }[];
  /** The smallest difference in passed runs that two arms this size could show by chance alone. */
  noiseRuns: number;
  /** What the numbers allow saying. */
  verdict: "no_data" | "too_few_runs" | "within_noise" | "on_ahead" | "off_ahead";
}

/** Fewer runs than this per arm cannot separate a real difference from a model's run-to-run variation. */
export const MIN_RUNS_PER_ARM = 30;

const median = (values: number[]): number | null => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
};

export function summarize(report: ArmReport): ArmSummary {
  const runs = report.cases.length;
  const passed = report.cases.filter((c) => c.pass).length;
  const times = report.cases.map((c) => c.ms);
  return {
    runs,
    passed,
    accuracy: runs === 0 ? 0 : passed / runs,
    medianMs: median(times),
    meanMs: runs === 0 ? null : times.reduce((a, b) => a + b, 0) / runs,
    wallMs: report.wallMs,
    costUsd: report.costUsd,
    modelCalls: report.tokens?.calls ?? 0,
    outputTokens: report.tokens?.output ?? 0,
  };
}

const change = (a: number | null, b: number | null): number | null =>
  a === null || b === null || b === 0 ? null : (a - b) / b;

const rate = (pass: number, total: number) => `${pass}/${total}`;

export function compareArms(on: ArmReport, off: ArmReport): HarnessComparison {
  const a = summarize(on);
  const b = summarize(off);
  const perCase = (report: ArmReport) => {
    const m = new Map<string, { pass: number; total: number }>();
    for (const c of report.cases) {
      const t = m.get(c.id) ?? { pass: 0, total: 0 };
      t.total++;
      if (c.pass) t.pass++;
      m.set(c.id, t);
    }
    return m;
  };
  const onCases = perCase(on);
  const offCases = perCase(off);
  const flipped = [...onCases]
    .flatMap(([id, t]) => {
      const o = offCases.get(id);
      if (!o) return [];
      return t.pass / t.total === o.pass / o.total
        ? []
        : [{ id, on: rate(t.pass, t.total), off: rate(o.pass, o.total) }];
    })
    .sort((x, y) => x.id.localeCompare(y.id));
  // Two proportions of n runs each differ by chance by about two standard errors of their difference (worst case p = ½).
  const n = Math.min(a.runs, b.runs);
  const noiseRuns = n === 0 ? 0 : Math.ceil(2 * Math.sqrt(n * 0.5));
  const diffRuns = a.passed - b.passed;
  const verdict: HarnessComparison["verdict"] =
    n === 0
      ? "no_data"
      : n < MIN_RUNS_PER_ARM
        ? "too_few_runs"
        : Math.abs(diffRuns) <= noiseRuns
          ? "within_noise"
          : diffRuns > 0
            ? "on_ahead"
            : "off_ahead";
  return {
    on: a,
    off: b,
    accuracyPoints: (a.accuracy - b.accuracy) * 100,
    medianTimeChange: change(a.medianMs, b.medianMs),
    costChange: change(a.costUsd, b.costUsd),
    flipped,
    noiseRuns,
    verdict,
  };
}

const pct = (v: number | null) => (v === null ? "n/a" : `${v >= 0 ? "+" : ""}${(v * 100).toFixed(1)}%`);
const sec = (ms: number | null) => (ms === null ? "n/a" : `${(ms / 1000).toFixed(1)} s`);

const VERDICT_TEXT: Record<HarnessComparison["verdict"], string> = {
  no_data: "No runs: nothing to compare.",
  too_few_runs: `Too few runs to tell a difference from noise (under ${MIN_RUNS_PER_ARM} per arm): raise --repeat or add cases.`,
  within_noise: "The difference in passed runs is within what chance alone gives at this size: no effect shown.",
  on_ahead: "More runs passed with the harness than chance alone explains.",
  off_ahead: "More runs passed without the harness than chance alone explains: the harness hurt on these cases.",
};

/** The comparison as text, for the terminal and the pull request. */
export function renderComparison(c: HarnessComparison): string {
  const row = (label: string, s: ArmSummary) =>
    `${label.padEnd(8)} ${rate(s.passed, s.runs).padEnd(8)} ${(s.accuracy * 100).toFixed(1).padStart(5)}%  median ${sec(s.medianMs).padEnd(8)} wall ${sec(s.wallMs).padEnd(8)} US$ ${s.costUsd.toFixed(4)}  ${s.modelCalls} calls  ${s.outputTokens} output tokens`;
  return [
    "harness  passed   accuracy  time per run",
    row("on", c.on),
    row("off", c.off),
    "",
    `accuracy ${c.accuracyPoints >= 0 ? "+" : ""}${c.accuracyPoints.toFixed(1)} points · median time ${pct(c.medianTimeChange)} · cost ${pct(c.costChange)} · noise band ±${c.noiseRuns} runs`,
    ...(c.flipped.length > 0
      ? ["cases that differ:", ...c.flipped.map((f) => `  ${f.id}: with ${f.on}, without ${f.off}`)]
      : ["no case differs."]),
    VERDICT_TEXT[c.verdict],
  ].join("\n");
}
