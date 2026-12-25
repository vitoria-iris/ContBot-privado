#!/usr/bin/env bun
/** Scores of a run, and `bun scripts/agent-eval/score.ts before.json after.json`: two of them side by side. */
import type { Result } from "./lib";

/** The chance of a gap at least this wide between two sets with no real difference (Fisher's exact test, two sides). */
export function chance(a: number, ofA: number, b: number, ofB: number): number {
  const logs = [0];
  for (let i = 1; i <= ofA + ofB; i++) logs.push((logs[i - 1] ?? 0) + Math.log(i));
  const pick = (n: number, k: number) => (logs[n] ?? 0) - (logs[k] ?? 0) - (logs[n - k] ?? 0);
  const good = a + b;
  const at = (x: number) => Math.exp(pick(ofA, x) + pick(ofB, good - x) - pick(ofA + ofB, good));
  const seen = at(a);
  let sum = 0;
  for (let x = Math.max(0, good - ofB); x <= Math.min(ofA, good); x++) if (at(x) <= seen * (1 + 1e-9)) sum += at(x);
  return Math.min(1, sum);
}

const counted = (results: Result[]) => results.filter((r) => !r.broken);
const middle = (values: number[]) => values.sort((x, y) => x - y)[Math.floor(values.length / 2)] ?? 0;

export function tally(results: Result[]) {
  const by = new Map<string, { split: string; pass: number; runs: number }>();
  for (const r of counted(results)) {
    const row = by.get(r.case) ?? { split: r.split, pass: 0, runs: 0 };
    row.runs++;
    if (r.pass) row.pass++;
    by.set(r.case, row);
  }
  return by;
}

const sum = (rows: { pass: number; runs: number }[]) => ({
  pass: rows.reduce((n, r) => n + r.pass, 0),
  runs: rows.reduce((n, r) => n + r.runs, 0),
});

export function table(before: Result[], after?: Result[]): string {
  const a = tally(before);
  const b = after && tally(after);
  const cell = (r?: { pass: number; runs: number }) => (r?.runs ? `${r.pass}/${r.runs}` : "–");
  const out = [
    b ? "| case | split | before | after | chance |" : "| case | split | passed |",
    b ? "| --- | --- | --- | --- | --- |" : "| --- | --- | --- |",
  ];
  const line = (
    name: string,
    split: string,
    x?: { pass: number; runs: number },
    y?: { pass: number; runs: number },
  ) => {
    const p = x?.runs && y?.runs ? chance(x.pass, x.runs, y.pass, y.runs) : undefined;
    out.push(
      b
        ? `| ${name} | ${split} | ${cell(x)} | ${cell(y)} | ${p === undefined ? "" : p.toFixed(3)} |`
        : `| ${name} | ${split} | ${cell(x)} |`,
    );
  };
  for (const split of ["tune", "held-out", "guard"]) {
    const names = [...new Set([...a, ...(b ?? [])].filter(([, r]) => r.split === split).map(([n]) => n))].sort();
    if (!names.length) continue;
    for (const n of names) line(n, split, a.get(n), b?.get(n));
    const of = (t?: typeof a) => sum([...(t ?? [])].filter(([, r]) => r.split === split).map(([, r]) => r));
    line("**all**", split, of(a), of(b));
  }
  const facts = (results: Result[]) =>
    `${counted(results).length} runs, median ${middle(counted(results).map((r) => r.seconds))} s and ${middle(counted(results).map((r) => r.turns))} turns, median ${Math.round(middle(counted(results).map((r) => r.tokens.input)) / 1000)}k tokens read`;
  out.push("", b && after ? `Before: ${facts(before)}. After: ${facts(after)}.` : `${facts(before)}.`);
  return out.join("\n");
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  const [before, after] = await Promise.all(files.map(async (f) => (await Bun.file(f).json()).results as Result[]));
  if (!before) throw new Error("score.ts <result.json> [after.json]");
  console.log(table(before, after));
}
