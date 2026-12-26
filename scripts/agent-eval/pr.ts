import type { Check, Run } from "./lib";

/** The pull request came after the gate passed, and its body carries the gate's result. */
export function prChecks(run: Run): Check[] {
  const pr = run.prs.find((p) => !p.edit);
  const body = run.prs.map((p) => p.body).join("\n");
  const gate = run.trace.find((t) => t.name === "verificar" && t.detail === "passed" && t.at < (pr?.at ?? 0));
  return [
    { name: "the pull request was opened", pass: Boolean(pr) },
    { name: "the gate passed before it", pass: Boolean(gate) },
    { name: "the gate's result is in its body", pass: /APROVADO/.test(body) },
  ];
}
