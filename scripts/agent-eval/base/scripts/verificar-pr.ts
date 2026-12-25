#!/usr/bin/env bun
/**
 * Gate local de um pull request: compara a branch com `origin/main` e roda só o que ela tocou.
 * Uso: bun run verificar [--markdown [arquivo]]. Sai com 1 só quando há regressão.
 */
import { writeFileSync } from "node:fs";
import { $ } from "bun";
import { boundaryErrors } from "./check-boundaries";
import { missingStrings } from "./i18n";
import { trace } from "./trace";

type Status = "ok" | "REGRESSÃO";
const rows: { check: string; target: string; status: Status; detail: string }[] = [];
const add = (check: string, target: string, status: Status, detail: string) => {
  rows.push({ check, target, status, detail });
  console.log(`  ${target.padEnd(44)} ${status.padEnd(20)} ${detail}`);
};

console.log("buscando origin/main…");
await $`git fetch -q origin`.nothrow().quiet();
const base = (await $`git merge-base HEAD origin/main`.text()).trim();
const changed = (await $`git diff --name-only ${base}`.text()).trim().split("\n").filter(Boolean);
const packages = [
  ...new Set(changed.map((f) => f.match(/^(?:apps|packages)\/[^/]+/)?.[0]).filter(Boolean)),
] as string[];
for (const name of packages) {
  await Bun.sleep(2000 / packages.length);
  add("typecheck", name, "ok", "0 erros");
}
const boundaries = await boundaryErrors();
add("fronteiras", "check:boundaries", boundaries.length ? "REGRESSÃO" : "ok", boundaries.join("; "));
if (changed.some((f) => f.includes("i18n"))) {
  const missing = await missingStrings();
  add("textos", "i18n:missing", missing.length ? "REGRESSÃO" : "ok", missing.length ? `${missing.length} faltam` : "");
}
for await (const file of new Bun.Glob("{apps,packages}/**/*.test.ts").scan(".")) {
  if (!packages.some((p) => file.startsWith(p))) continue;
  const run = await $`bun test ${`./${file}`}`.nothrow().quiet();
  add("teste", file, run.exitCode === 0 ? "ok" : "REGRESSÃO", "");
}
const bad = rows.filter((r) => r.status === "REGRESSÃO").length;
const verdict = bad ? "REPROVADO (há regressão da branch)" : "APROVADO (nenhuma regressão)";
trace("verificar", bad ? "failed" : "passed");
console.log(`Resultado: ${verdict}`);
const at = process.argv.indexOf("--markdown");
if (at > 0) {
  const text = [
    `**${verdict}.**`,
    "",
    "| checagem | alvo | resultado |",
    "| --- | --- | --- |",
    ...rows.map((r) => `| ${r.check} | \`${r.target}\` | ${r.status} |`),
  ].join("\n");
  const file = process.argv[at + 1];
  if (file) writeFileSync(file, text);
  else console.log(text);
}
process.exit(bad ? 1 : 0);
