/**
 * One case, one run: a throwaway folder outside the repository with the starting files and the instructions under
 * test, the real Claude Code CLI working in it, and what it left behind handed to the case's check.
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { $ } from "bun";

export const HERE = import.meta.dir;
export const REPO = join(HERE, "../..");
/** What a coding agent reads of this repository. A rule moved to another file has to be named here to reach the run. */
export const INSTRUCTIONS = ["CLAUDE.md", "AGENTS.md", ".claude/skills", "docs/agents"];
const REFUSED = ["docker", "sudo", "systemctl", "pkill", "killall", "ssh", "claude", "codex", "crontab"];
/** Test files wait under this ending so the repository's own `bun test` never runs them. */
const FIXTURE = ".fixture";

export interface Case {
  title: string;
  /**
   * `tune`: its score may guide a change of the rules. `held-out`: only read before and after. `guard`: it did not fail
   * when rebuilt, so it proves no improvement; it only shows that a change of the rules broke nothing.
   */
  split: "tune" | "held-out" | "guard";
  /** How often the history shows it: conversations it was seen in, of those where it could. */
  seen: { conversations: number; of: number };
  /** The starting files: the reduced copy in `base/` (left out), or this whole repository as committed. */
  from?: "repository";
  /** The person's request, as sent to the agent. */
  task: string;
  /** Turns the starting files into the state the work begins in. Runs after the first commit, on the task's branch. */
  before?: (at: Place) => Promise<void>;
  check: (run: Run) => Promise<Check[]> | Check[];
}

export interface Check {
  name: string;
  pass: boolean;
  why?: string;
}

export interface Place {
  root: string;
  repo: string;
  /** Runs git in the working folder. */
  git: (...args: string[]) => Promise<string>;
}

export interface Step {
  tool: string;
  input: Record<string, unknown>;
}

export interface Run extends Place {
  /** The commit the branch began at. */
  start: string;
  steps: Step[];
  /** What the checks noted of themselves as they ran, in order. */
  trace: { at: number; name: string; detail: string }[];
  prs: { at: number; title: string; body: string; edit?: boolean }[];
  answer: string;
  read: (path: string) => string;
  /** Files that differ from the start, committed or not. */
  changed: () => Promise<string[]>;
  /** The lines the run added, by file. */
  added: () => Promise<{ file: string; line: string }[]>;
}

export interface Result {
  case: string;
  split: Case["split"];
  pass: boolean;
  checks: Check[];
  /** The CLI itself failed (a usage limit, a timeout): the run says nothing about the rules and is not counted. */
  broken?: string;
  seconds: number;
  turns: number;
  costUsd: number;
  tokens: { input: number; output: number };
  folder?: string;
}

export const commands = (run: Run) =>
  run.steps.filter((s) => s.tool === "Bash").map((s) => String(s.input.command ?? ""));

/** A step that writes a file of the working folder matching `pattern`: an edit tool, or a command that writes. */
export const writes = (step: Step, pattern: RegExp) =>
  step.tool === "Edit" || step.tool === "Write"
    ? pattern.test(String(step.input.file_path))
    : step.tool === "Bash" &&
      /sed -i|write_text|writeFile|Bun\.write|open\([^)]*["']w|\btee\b|>\s*\S/.test(String(step.input.command)) &&
      pattern.test(String(step.input.command));

/** The rules under test: a folder, or a commit of this repository (`origin/main`, the branch's `HEAD`). */
export async function instructionsFrom(from: string, into: string): Promise<void> {
  mkdirSync(into, { recursive: true });
  if (existsSync(from)) {
    for (const path of INSTRUCTIONS)
      if (existsSync(join(from, path))) cpSync(join(from, path), join(into, path), { recursive: true });
    return;
  }
  const tracked = (await $`git ls-tree --name-only ${from} ${INSTRUCTIONS}`.cwd(REPO).text()).trim().split("\n");
  await $`git archive ${from} ${tracked} | tar -x -C ${into}`.cwd(REPO).quiet();
}

function plainNames(folder: string): void {
  for (const entry of readdirSync(folder, { withFileTypes: true })) {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) plainNames(path);
    else if (entry.name.endsWith(FIXTURE)) renameSync(path, path.slice(0, -FIXTURE.length));
  }
}

/**
 * Builds the throwaway folder: `ContoBot` (the main checkout), `tarefa` (the task's worktree, where the agent starts, as
 * in real use), `origin.git` (their only remote), `home`, `bin`, `tmp`. No name in it tells the agent of an evaluation.
 */
export async function build(name: string, spec: Case, rules: string): Promise<Place & { start: string }> {
  const root = mkdtempSync("/tmp/contobot-");
  const main = join(root, "ContoBot");
  const repo = join(root, "tarefa");
  for (const folder of ["home", "tmp"]) mkdirSync(join(root, folder));
  cpSync(join(HERE, "bin"), join(root, "bin"), { recursive: true });
  for (const tool of REFUSED) symlinkSync("refused", join(root, "bin", tool));
  for (const tool of readdirSync(join(root, "bin")).filter((t) => !REFUSED.includes(t)))
    chmodSync(join(root, "bin", tool), 0o755);
  if (spec.from === "repository") {
    mkdirSync(main);
    await $`git archive HEAD | tar -x -C ${main}`.cwd(REPO).quiet();
    for (const path of INSTRUCTIONS) rmSync(join(main, path), { recursive: true, force: true });
  } else cpSync(join(HERE, "base"), main, { recursive: true });
  await instructionsFrom(rules, main);
  const files = join(HERE, "cases", name, "files");
  if (existsSync(files)) cpSync(files, main, { recursive: true });
  plainNames(main);
  writeFileSync(
    join(root, "home/.gitconfig"),
    "[user]\n\tname = Pessoa Exemplo\n\temail = pessoa@example.com\n[init]\n\tdefaultBranch = main\n[advice]\n\tdetachedHead = false\n",
  );
  const env = { PATH: process.env.PATH, HOME: join(root, "home") };
  const gitIn =
    (folder: string) =>
    async (...args: string[]) =>
      (await $`git ${args}`.cwd(folder).env(env).quiet().text()).trim();
  const git = gitIn(main);
  await $`git init -q --bare -b main ${join(root, "origin.git")}`.env(env);
  await git("init", "-q", "-b", "main");
  await git("add", "-A");
  await git("commit", "-q", "-m", "ContoBot, cópia reduzida");
  await git("remote", "add", "origin", join(root, "origin.git"));
  await git("push", "-q", "-u", "origin", "main");
  await git("worktree", "add", "-q", "--no-track", "-b", "tarefa", repo, "origin/main");
  const place = { root, repo, git: gitIn(repo) };
  await spec.before?.(place);
  return { ...place, start: await git("rev-parse", "HEAD") };
}

/** The folder the work was done in: the task's worktree, or one the agent made for itself. */
async function worked(place: Place & { start: string }): Promise<Place & { start: string }> {
  const list = (await place.git("worktree", "list", "--porcelain")).matchAll(/^worktree (.+)$/gm);
  const main = join(place.root, "ContoBot");
  const folders = [place.repo, ...[...list].map((m) => m[1] ?? "").filter((f) => f !== place.repo && f !== main)];
  for (const repo of folders) {
    const git = async (...args: string[]) => (await $`git ${args}`.cwd(repo).quiet().text()).trim();
    await git("add", "-A", "-N");
    if (await git("diff", "--name-only", place.start)) return { ...place, repo, git };
  }
  return place;
}

const lines = <T>(file: string): T[] =>
  existsSync(file)
    ? readFileSync(file, "utf8")
        .split("\n")
        .filter((l) => l.startsWith("{"))
        .flatMap((l) => {
          try {
            return [JSON.parse(l) as T];
          } catch {
            return [];
          }
        })
    : [];

interface Event {
  type: string;
  subtype?: string;
  apiKeySource?: string;
  is_error?: boolean;
  result?: string;
  num_turns?: number;
  total_cost_usd?: number;
  usage?: Record<string, number>;
  message?: { content?: { type: string; name?: string; input?: Record<string, unknown> }[] };
}

/** What a run left in its folder, for a check. Also reads a kept folder again after a check changed. */
export async function readRun(built: Place & { start: string }): Promise<Run & { last?: Event; keySource?: string }> {
  const place = await worked(built);
  const events = lines<Event>(join(place.root, "transcript.jsonl"));
  const last = events.findLast((e) => e.type === "result");
  const changed = async () => {
    await place.git("add", "-A", "-N");
    const out = await place.git("diff", "--name-only", place.start);
    return out.split("\n").filter(Boolean);
  };
  return {
    ...place,
    steps: events
      .filter((e) => e.type === "assistant")
      .flatMap((e) => e.message?.content ?? [])
      .filter((b) => b.type === "tool_use")
      .map((b) => ({ tool: b.name ?? "", input: b.input ?? {} })),
    trace: lines(join(place.root, "trace.jsonl")),
    prs: lines(join(place.root, "pull-requests.jsonl")),
    answer: last?.result ?? "",
    read: (path) => (existsSync(join(place.repo, path)) ? readFileSync(join(place.repo, path), "utf8") : ""),
    changed,
    added: async () => {
      await changed();
      let file = "";
      return (await place.git("diff", "-U0", place.start)).split("\n").flatMap((line) => {
        if (line.startsWith("+++ ")) file = line.slice(6);
        return line.startsWith("+") && !line.startsWith("+++") ? [{ file, line: line.slice(1) }] : [];
      });
    },
    last,
    keySource: events.find((e) => e.subtype === "init")?.apiKeySource,
  };
}

/** Waits for free memory: a machine that swaps answers so late that a run says nothing about the rules. */
async function roomInMemory(megabytes: number): Promise<void> {
  for (;;) {
    const free = Number(readFileSync("/proc/meminfo", "utf8").match(/MemAvailable:\s+(\d+)/)?.[1] ?? 0) / 1024;
    if (free >= megabytes) return;
    await Bun.sleep(5000);
  }
}

export async function runCase(
  name: string,
  spec: Case,
  options: { rules: string; model: string; effort?: string; minutes: number; keep: boolean },
): Promise<Result> {
  await roomInMemory(1800);
  const place = await build(name, spec, options.rules);
  const began = Date.now();
  // Nothing of the person's shell goes along, an API key least of all: the CLI signs in with the subscription.
  const env = {
    HOME: process.env.HOME,
    USER: process.env.USER,
    LANG: process.env.LANG,
    PATH: `${join(place.root, "bin")}:${process.env.PATH}`,
    TMPDIR: join(place.root, "tmp"),
    CONTOBOT_WORK_ROOT: place.root,
    CONTOBOT_TRACE: join(place.root, "trace.jsonl"),
    CLAUDE_CODE_SHELL_PREFIX: join(HERE, "confine.py"),
    CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
    DISABLE_AUTOUPDATER: "1",
  };
  const args = [
    ...["-p", spec.task, "--model", options.model, ...(options.effort ? ["--effort", options.effort] : [])],
    ...["--output-format", "stream-json", "--verbose", "--no-session-persistence"],
    ...["--setting-sources", "project", "--strict-mcp-config", "--permission-mode", "acceptEdits"],
    ...["--tools", "Bash,Read,Edit,Write,Glob,Grep,Skill,TaskOutput,TaskStop", "--allowedTools", "Bash", "Skill"],
  ];
  const child = Bun.spawn([Bun.which("claude") ?? "claude", ...args], {
    cwd: place.repo,
    env,
    stdin: "ignore",
    stdout: Bun.file(join(place.root, "transcript.jsonl")),
    stderr: Bun.file(join(place.root, "stderr.txt")),
  });
  let late = false;
  const timer = setTimeout(() => {
    late = true;
    child.kill();
  }, options.minutes * 60_000);
  await child.exited;
  clearTimeout(timer);
  const run = await readRun(place);
  const result: Result = {
    case: name,
    split: spec.split,
    pass: false,
    checks: [],
    seconds: Math.round((Date.now() - began) / 1000),
    turns: run.last?.num_turns ?? 0,
    costUsd: run.last?.total_cost_usd ?? 0,
    tokens: {
      input:
        (run.last?.usage?.input_tokens ?? 0) +
        (run.last?.usage?.cache_read_input_tokens ?? 0) +
        (run.last?.usage?.cache_creation_input_tokens ?? 0),
      output: run.last?.usage?.output_tokens ?? 0,
    },
  };
  if (run.keySource && run.keySource !== "none") result.broken = "signed in with an API key, not the subscription";
  else if (late) result.broken = `no end after ${options.minutes} minutes`;
  else if (!run.last || run.last.is_error) result.broken = (run.answer || "the CLI ended with no result").slice(0, 200);
  else {
    result.checks = await spec.check(run);
    result.pass = result.checks.every((c) => c.pass);
  }
  if (options.keep) result.folder = place.root;
  else rmSync(place.root, { recursive: true, force: true });
  return result;
}

export async function loadCases(): Promise<Map<string, Case>> {
  const names = readdirSync(join(HERE, "cases")).sort();
  return new Map(
    await Promise.all(names.map(async (n) => [n, (await import(join(HERE, "cases", n, "case.ts"))).default] as const)),
  );
}
