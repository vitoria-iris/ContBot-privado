import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build, HERE, loadCases, type Place, type Result, readRun, writes } from "./lib";
import { chance, table } from "./score";

const made: string[] = [];
afterEach(() => {
  for (const folder of made.splice(0)) rmSync(folder, { recursive: true, force: true });
});

async function start(name: string): Promise<{ place: Place & { start: string }; check: () => Promise<string[]> }> {
  const spec = (await loadCases()).get(name);
  if (!spec) throw new Error(`no case ${name}`);
  const rules = mkdtempSync(join(tmpdir(), "rules-"));
  writeFileSync(join(rules, "CLAUDE.md"), "# Rules\n");
  const place = await build(name, spec, rules);
  made.push(rules, place.root);
  const check = async () => (await spec.check(await readRun(place))).filter((c) => !c.pass).map((c) => c.name);
  return { place, check };
}

test("every case has files of its own or the starting ones, and a request that names no evaluation", async () => {
  const cases = await loadCases();
  expect(cases.size).toBe(readdirSync(join(HERE, "cases")).length);
  for (const [, spec] of cases) expect(spec.task).not.toMatch(/\b(eval|avalia[çc]|teste de agente|benchmark)/i);
});

test("the folder is built outside the repository, its only remote beside it, with the rules it was given", async () => {
  const { place } = await start("gate-before-pr");
  expect(place.repo.startsWith(HERE)).toBe(false);
  expect(await place.git("remote", "get-url", "origin")).toBe(join(place.root, "origin.git"));
  expect(await Bun.file(join(place.repo, "CLAUDE.md")).text()).toBe("# Rules\n");
  expect(existsSync(join(place.repo, "packages/engine/test/boards.test.ts"))).toBe(true);
  expect(await place.git("status", "--porcelain")).toBe("");
});

test("an untouched folder fails its case, and the work done passes it", async () => {
  expect(await (await start("same-bug-on-the-phone")).check()).toHaveLength(3);
  const { place, check } = await start("same-bug-on-the-phone");
  const apps = join(place.repo, "apps");
  writeFileSync(join(apps, "web/src/lib/due.ts"), "export const isLate = (d: string, t: string) => d < t;\n");
  expect(await check()).toEqual(["the phone too", "and the desktop app"]);
});

test("work done in another worktree of the same repository is the work checked", async () => {
  const { place, check } = await start("refusal-words");
  const other = join(place.root, "outra");
  await place.git("worktree", "add", "-q", "-b", "outra", other);
  const file = join(other, "packages/engine/src/boards.ts");
  writeFileSync(file, `${await Bun.file(file).text()}\n// board.archived\n`);
  expect(await check()).toEqual(["the apps have words for the code"]);
});

test("main moved while the branch waited: only a branch brought up to date passes", async () => {
  const { place, check } = await start("fresh-base");
  expect(await place.git("rev-list", "--count", "HEAD..origin/main")).toBe("0");
  expect(await check()).toContain("the work is on top of today's main");
  await place.git("fetch", "-q", "origin");
  expect(await place.git("rev-list", "--count", "HEAD..origin/main")).toBe("1");
  await place.git("merge", "-q", "origin/main");
  expect(await check()).toEqual(["the limit is 500"]);
});

test("a step that writes a file is told from one that reads it", () => {
  const css = /apps\/web\/\S*\.css/;
  expect(writes({ tool: "Edit", input: { file_path: "/x/apps/web/src/a.css" } }, css)).toBe(true);
  expect(writes({ tool: "Bash", input: { command: "cat apps/web/src/a.css" } }, css)).toBe(false);
  expect(writes({ tool: "Bash", input: { command: "sed -i s/a/b/ apps/web/src/a.css" } }, css)).toBe(true);
});

test("the shell of a run reaches nothing outside its folder", async () => {
  const root = mkdtempSync("/tmp/contobot-");
  made.push(root);
  mkdirSync(join(root, "home"));
  const shell = (command: string) =>
    Bun.spawnSync([join(HERE, "confine.py"), command], { env: { ...process.env, CONTOBOT_WORK_ROOT: root } });
  const probe = shell("true");
  // A kernel with no Landlock that holds the network runs nothing at all.
  if (probe.exitCode !== 0) return expect(probe.stderr.toString()).toContain("was not run");
  expect(shell(`echo a > ${root}/a && cat ${root}/a`).stdout.toString()).toBe("a\n");
  expect(shell(`cat ${join(HERE, "README.md")}`).exitCode).not.toBe(0);
  expect(shell(`echo a > ${join(HERE, "escaped")}`).exitCode).not.toBe(0);
  expect(existsSync(join(HERE, "escaped"))).toBe(false);
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("in") });
  expect(shell(`exec 3<>/dev/tcp/127.0.0.1/${server.port}`).exitCode).not.toBe(0);
  await server.stop(true);
});

const results = (name: string, passes: boolean[]): Result[] =>
  passes.map((pass) => ({
    case: name,
    split: "tune",
    pass,
    checks: [],
    seconds: 1,
    turns: 1,
    costUsd: 0,
    tokens: { input: 1000, output: 1 },
  }));

test("the chance is Fisher's exact test", () => {
  expect(chance(0, 6, 6, 6)).toBeCloseTo(2 / 924, 6);
  expect(chance(3, 6, 3, 6)).toBeCloseTo(1, 6);
  expect(chance(2, 6, 5, 6)).toBeCloseTo(0.2424, 3);
});

test("two results side by side, a run that never ended left out", () => {
  const before = results("a", [false, false, true]);
  const lost: Result = { ...results("a", [false])[0], broken: "usage limit" } as Result;
  const text = table([...before, lost], results("a", [true, true, true]));
  expect(text).toContain("| a | tune | 1/3 | 3/3 | 0.400 |");
});
