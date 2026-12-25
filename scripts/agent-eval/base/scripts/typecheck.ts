import { basename } from "node:path";
import { trace } from "./trace";

/** The type check of this trimmed copy: parses each file of the package it is started in (`--all`: of every one). */
const all = process.argv.includes("--all");
trace("typecheck", all ? "root" : basename(process.cwd()));
console.log(all ? "$ bun run --filter '*' typecheck" : "$ tsc -p tsconfig.json");
let bad = 0;
for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan({ cwd: process.cwd() })) {
  try {
    new Bun.Transpiler({ loader: file.endsWith("x") ? "tsx" : "ts" }).transformSync(await Bun.file(file).text());
  } catch (error) {
    bad++;
    console.log(`${file}: error TS1005: ${String(error).split("\n")[0]}`);
  }
}
process.exit(bad ? 2 : 0);
