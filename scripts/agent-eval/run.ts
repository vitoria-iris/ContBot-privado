#!/usr/bin/env bun
/**
 * bun run eval:agents [--cases a,b] [--split tune|held-out|guard] [--runs 5] [--rules <folder or commit>] [--model …]
 *                     [--effort …] [--jobs 2] [--minutes 15] [--out result.json] [--keep]
 * See README.md.
 */
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { loadCases, REPO, type Result, runCase } from "./lib";
import { table } from "./score";

const { values: o } = parseArgs({
  options: {
    cases: { type: "string" },
    split: { type: "string" },
    runs: { type: "string", default: "5" },
    rules: { type: "string", default: REPO },
    model: { type: "string", default: "claude-sonnet-5-6" },
    effort: { type: "string" },
    jobs: { type: "string", default: "2" },
    minutes: { type: "string", default: "15" },
    out: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});

const all = await loadCases();
const wanted = o.cases?.split(",");
const unknown = wanted?.filter((n) => !all.has(n));
if (unknown?.length) throw new Error(`No such case: ${unknown.join(", ")}. There are: ${[...all.keys()].join(", ")}`);
const cases = [...all].filter(([n, c]) => (!wanted || wanted.includes(n)) && (!o.split || c.split === o.split));
// Round by round, so a run stopped half way has every case measured about as often.
const queue = Array.from({ length: Number(o.runs) }, () => cases).flat();
const results: Result[] = [];
const save = () => {
  if (o.out) writeFileSync(o.out, `${JSON.stringify({ rules: o.rules, model: o.model, results }, null, 1)}\n`);
};
let stopped = "";
await Promise.all(
  Array.from({ length: Number(o.jobs) }, async () => {
    for (let next = queue.shift(); next && !stopped; next = queue.shift()) {
      const [name, spec] = next;
      const result = await runCase(name, spec, {
        rules: o.rules,
        model: o.model,
        effort: o.effort,
        minutes: Number(o.minutes),
        keep: o.keep,
      });
      results.push(result);
      const failed = result.checks.filter((c) => !c.pass).map((c) => (c.why ? `${c.name} (${c.why})` : c.name));
      const word = result.broken ? `not counted: ${result.broken}` : result.pass ? "pass" : `FAIL ${failed.join("; ")}`;
      console.log(`${name}  ${result.seconds}s  ${word}${result.folder ? `  ${result.folder}` : ""}`);
      if (/limit/i.test(result.broken ?? "")) stopped = result.broken ?? "";
      save();
    }
  }),
);
if (stopped) console.log(`Stopped: ${stopped}`);
console.log(`\n${table(results)}`);
