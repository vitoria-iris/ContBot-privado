import { expect, test } from "bun:test";
import { type ArmReport, compareArms, MIN_RUNS_PER_ARM, renderComparison, summarize } from "../eval/harness-compare";

/** An arm with `runs` per case over the given cases, where `fails(id, attempt)` says which runs failed. */
const arm = (
  ids: string[],
  runs: number,
  fails: (id: string, attempt: number) => boolean,
  ms = 1000,
  costUsd = 0.5,
): ArmReport => ({
  wallMs: 60_000,
  costUsd,
  tokens: { calls: ids.length * runs, output: 100 },
  cases: ids.flatMap((id) =>
    Array.from({ length: runs }, (_, k) => ({ id, attempt: k + 1, pass: !fails(id, k + 1), ms, costUsd: 0.01 })),
  ),
});

const ids = ["a", "b", "c", "d", "e", "f"];

test("an arm is summarized by its runs: passed, accuracy, median time", () => {
  const s = summarize({
    wallMs: 1,
    costUsd: 1,
    cases: [
      { id: "a", attempt: 1, pass: true, ms: 100, costUsd: 0 },
      { id: "a", attempt: 2, pass: false, ms: 300, costUsd: 0 },
      { id: "b", attempt: 1, pass: true, ms: 200, costUsd: 0 },
    ],
  });
  expect(s).toMatchObject({ runs: 3, passed: 2, medianMs: 200 });
  expect(s.accuracy).toBeCloseTo(2 / 3);
});

test("too few runs: a difference is never called", () => {
  const c = compareArms(
    arm(ids, 1, () => false),
    arm(ids, 1, (id) => id === "a"),
  );
  expect(c.verdict).toBe("too_few_runs");
  expect(c.accuracyPoints).toBeCloseTo(100 / 6);
  expect(renderComparison(c)).toContain("Too few runs");
});

test("a gap inside the noise band is no effect; one past it is called, in the right direction", () => {
  const n = Math.ceil(MIN_RUNS_PER_ARM / ids.length) + 1;
  const base = arm(ids, n, () => false);
  const small = arm(ids, n, (id, k) => id === "a" && k === 1);
  const within = compareArms(base, small);
  expect(within.noiseRuns).toBeGreaterThanOrEqual(1);
  expect(within.verdict).toBe("within_noise");
  const worse = arm(ids, n, (id) => id === "a" || id === "b" || id === "c");
  expect(compareArms(base, worse).verdict).toBe("on_ahead");
  expect(compareArms(worse, base).verdict).toBe("off_ahead");
});

test("it names the cases whose pass rate differs, and the time and cost change", () => {
  const n = 6;
  const on = arm(ids, n, () => false, 800, 0.4);
  const off = arm(ids, n, (id, k) => id === "b" && k <= 2, 1000, 0.5);
  const c = compareArms(on, off);
  expect(c.flipped).toEqual([{ id: "b", on: "6/6", off: "4/6" }]);
  expect(c.medianTimeChange).toBeCloseTo(-0.2);
  expect(c.costChange).toBeCloseTo(-0.2);
  const text = renderComparison(c);
  expect(text).toContain("b: with 6/6, without 4/6");
  expect(text).toContain("median time -20.0%");
});

test("no runs, no comparison", () => {
  const empty: ArmReport = { wallMs: 0, costUsd: 0, cases: [] };
  const c = compareArms(empty, empty);
  expect(c.verdict).toBe("no_data");
  expect(c.medianTimeChange).toBeNull();
});
