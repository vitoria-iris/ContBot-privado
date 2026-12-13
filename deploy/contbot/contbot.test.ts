// biome-ignore-all lint/suspicious/noTemplateCurlyInString: the expected lines are the compose file's own ${…} syntax.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// ContBot's install built from its own repository (docs/adr/doug-0173-contbot-update-from-main.md).
const root = resolve(import.meta.dir, "../..");
const compose = readFileSync(join(root, "deploy/contbot/docker-compose.yml"), "utf8");
const script = join(root, "deploy/contbot/contbot-update.sh");
const dir = mkdtempSync(join(tmpdir(), "contbot-update-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A service's block of the compose file, up to the next service. */
const service = (name: string) => {
  const start = compose.indexOf(`\n  ${name}:\n`);
  expect(start).toBeGreaterThan(-1);
  const next = compose.slice(start + 1).search(/\n {2}[a-z-]+:\n|\n[a-z]+:\n/);
  return compose.slice(start, next === -1 ? undefined : start + 1 + next);
};

describe("the compose file", () => {
  test("builds the app here and never pulls it, with no automatic updater", () => {
    const app = service("dougbot");
    expect(app).toContain('image: "${CONTBOT_IMAGE:-contbot:local}"');
    expect(app).toContain("pull_policy: never");
    expect(app).toContain("UPDATE_SOURCE: host");
    expect(compose).not.toMatch(/\n {2}updater:\n/);
    expect(compose).not.toContain("dougbotapp/dougbot");
  });

  test("the app on loopback unless told an address, the database on no port", () => {
    expect(service("dougbot")).toContain('"${BIND_ADDRESS:-127.0.0.1}:${HOST_PORT:-3100}:3000"');
    expect(service("postgres")).not.toContain("ports:");
  });

  test("the usage report, the upstream's notice, WhatsApp and the meeting bot are off by default", () => {
    const app = service("dougbot");
    expect(app).toContain('TELEMETRY: "${TELEMETRY:-off}"');
    expect(app).toContain('SERVER_UPDATE_CHECK: "${SERVER_UPDATE_CHECK:-off}"');
    expect(app).toContain('WHATSAPP_GATEWAY_URL: "${WHATSAPP_GATEWAY_URL:-}"');
    expect(app).toContain('MEETING_BRIDGE_URL: "${MEETING_BRIDGE_URL:-}"');
    for (const name of ["whatsapp", "whatsapp-db"]) expect(service(name)).toContain('profiles: ["whatsapp"]');
    for (const name of ["meeting-bot", "meeting-egress"]) expect(service(name)).toContain('profiles: ["meetings"]');
  });
});

/** Runs a command, failing the test with its output when it fails. */
function sh(cmd: string[], env: Record<string, string> = {}, cwd = dir) {
  const run = Bun.spawnSync(cmd, { cwd, env: { ...process.env, ...env }, stdout: "pipe", stderr: "pipe" });
  if (run.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${run.stderr.toString()}${run.stdout.toString()}`);
  return run.stdout.toString().trim();
}

describe("reading main", () => {
  // A repository whose main has the running commit, then two that carry this updater, then one merge.
  const repo = join(dir, "repo");
  const install = join(dir, "install");
  const state = join(dir, "state");
  const bin = join(dir, "bin");
  mkdirSync(join(repo, "deploy/contbot"), { recursive: true });
  for (const d of [install, state, bin]) mkdirSync(d, { recursive: true });
  const git = (...args: string[]) =>
    sh(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {}, repo);
  git("init", "--quiet", "-b", "main");
  writeFileSync(join(repo, "Dockerfile"), "FROM scratch\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "Running now");
  const running = git("rev-parse", "HEAD");
  writeFileSync(join(repo, "deploy/contbot/docker-compose.yml"), "services: {}\n");
  writeFileSync(join(repo, "deploy/contbot/contbot-update.sh"), "#!/bin/sh\n");
  git("add", ".");
  git("commit", "--quiet", "-m", 'First "quoted" change');
  writeFileSync(join(repo, "a.txt"), "a\n");
  git("add", ".");
  git("commit", "--quiet", "-m", "Second change");
  const newest = git("rev-parse", "HEAD");
  writeFileSync(join(install, "docker-compose.yml"), "services: {}\n");
  writeFileSync(join(install, ".env"), "BIND_ADDRESS=\n");

  // docker: the running container's image says `running`; a file written into the app's folder lands in $STATE.
  writeFileSync(
    join(bin, "docker"),
    `#!/usr/bin/env bash
case "$*" in
"compose ps -q dougbot") echo cid ;;
"inspect --format {{.Image}} cid") echo sha256:img ;;
"image inspect"*) printf 'PATH=/bin\\nDOUG_COMMIT=%s\\n' "$STUB_RUNNING" ;;
"compose exec -T dougbot sh -c"*"/request"*) echo "$STUB_REQUEST" ;;
"compose exec -T dougbot sh -c"*) cat >"$STUB_STATE/\${@: -1}" ;;
esac
`,
  );
  chmodSync(join(bin, "docker"), 0o755);
  const env = {
    PATH: `${bin}:${process.env.PATH}`,
    CONTBOT_DIR: install,
    CONTBOT_REMOTE: repo,
    STUB_STATE: state,
    STUB_RUNNING: running,
  };

  test("offers main's newest commit, with how far ahead it is and what it brings", () => {
    expect(sh(["sh", script, "check"], env)).toBe(`main: ${newest}`);
    const latest = JSON.parse(readFileSync(join(state, "latest"), "utf8"));
    expect(latest).toMatchObject({ commit: newest, behind: 2, changes: ["Second change", 'First "quoted" change'] });
    expect(existsSync(join(install, "source.git"))).toBe(true);
  });

  test("a stale request cannot rebuild the running commit even with newer changes on main", () => {
    sh(["sh", script, "run"], { ...env, STUB_REQUEST: JSON.stringify({ to: running }) });
    expect(JSON.parse(readFileSync(join(state, "status"), "utf8")).state).toBe("failed");
    expect(readFileSync(join(install, "update.log"), "utf8")).not.toContain("building ");
  });

  test("nothing to offer when the server already runs main, or main doesn't carry this updater", () => {
    sh(["sh", script, "check"], { ...env, STUB_RUNNING: newest });
    expect(JSON.parse(readFileSync(join(state, "latest"), "utf8")).commit).toBe(null);
    git("rm", "--quiet", "-r", "deploy");
    git("commit", "--quiet", "-m", "Without the updater");
    sh(["sh", script, "check"], env);
    expect(JSON.parse(readFileSync(join(state, "latest"), "utf8")).commit).toBe(null);
  });
});
