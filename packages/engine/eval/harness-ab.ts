/**
 * The work harness per model family, measured (docs/adr/doug-0199-harness-per-model-family.md): the same behavior
 * cases run twice on the same model, once with the harness on and once off, then compared on passed runs, time per run
 * and cost. It tells whether the harness helps on OUR cases and model; it promises no figure from anywhere else.
 *
 * Manual, never in CI (it calls the real model):
 *
 *   bun run eval:harness [--model claude-sonnet-5-5] [--repeat 5] [--only id,id] [--concurrency 3] [--lang en]
 *                        [--tools-on-demand] [--no-judge]
 *
 * Every flag goes on to `eval/behavior.ts` unchanged, twice, one arm after the other (so the two share no database and
 * no rate limit at the same time). `--repeat` matters: one run per case cannot tell an effect from the model's own
 * variation, and the comparison says so when the arms are too small. The reports stay in `eval/out/`.
 *
 * To measure another family, give its model: `--model gpt-6.2-sol` (needs `OPENAI_API_KEY` where the behavior eval
 * supports that model's provider). The arm that matters is always on-versus-off for the SAME model.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type ArmReport, compareArms, renderComparison } from "./harness-compare";

const here = import.meta.dir;
const passthrough = process.argv.slice(2).filter((a, i, all) => a !== "--harness" && all[i - 1] !== "--harness");

async function arm(harness: "on" | "off"): Promise<ArmReport> {
  console.log(`\n══ harness ${harness}`);
  const proc = Bun.spawn(["bun", join(here, "behavior.ts"), ...passthrough, "--harness", harness], {
    stdout: "pipe",
    stderr: "inherit",
    env: process.env,
  });
  let text = "";
  const decoder = new TextDecoder();
  for await (const chunk of proc.stdout) {
    const part = decoder.decode(chunk);
    text += part;
    process.stdout.write(part);
  }
  await proc.exited;
  // A failing case is a result, not an error: the exit code only says some case failed.
  const file = /^report: (.+)$/m.exec(text)?.[1]?.trim();
  if (!file) throw new Error(`the ${harness} arm wrote no report (see its output above)`);
  return JSON.parse(readFileSync(file, "utf8")) as ArmReport;
}

const on = await arm("on");
const off = await arm("off");
console.log(`\n══ comparison${on.agentModel ? ` · ${on.agentModel}` : ""}\n`);
console.log(renderComparison(compareArms(on, off)));
