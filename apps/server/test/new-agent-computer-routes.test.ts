import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** docs/adr/doug-0228-new-agent-computer.md: a route that makes agents says which computer they work on. */
test("every route that makes agents says the computer the person chose", () => {
  const dir = join(import.meta.dir, "../src/routes/app");
  const makes =
    /(?<!function )\b(createAgent|createProposedAgent|createTeam|useTeamTemplate|useDougTeam|applyMigration|carryOver|setUpXReplies|importMarketplaceBot|installMarketplaceOperation|importSharedMarketplaceItem)\(/g;
  const loose: string[] = [];
  let said = 0;
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".ts"))) {
    const source = readFileSync(join(dir, file), "utf8");
    for (const call of source.matchAll(makes)) {
      const before = source.slice(Math.max(0, call.index - 260), call.index);
      // Made right there, or named first (`const make = () => createAgent(…)`) and passed to it.
      const named = /const (\w+) = \(\) =>\s*$/.exec(before)?.[1];
      const says = named
        ? new RegExp(`withAgentComputer\\([^;]*\\b${named}\\b`).test(source)
        : /withAgentComputer\([^;]*$/.test(before);
      if (says) said += 1;
      else loose.push(`${file}: ${call[1]}`);
    }
  }
  expect(loose).toEqual([]);
  expect(said).toBeGreaterThan(5);
});

test("the server requires it", () => {
  expect(readFileSync(join(import.meta.dir, "../src/start.ts"), "utf8")).toContain("setAgentComputerRequired(true);");
});
