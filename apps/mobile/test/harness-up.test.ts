import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const logs: string[] = [];
const ports: number[] = [];

afterEach(() => {
  for (const port of ports.splice(0)) Bun.spawnSync(["fuser", "-k", `${port}/tcp`]);
  for (const dir of logs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A port nobody listens on, under the range outgoing connections take theirs from: `up.sh` stops what is on its port. */
function freePort(): number {
  for (;;) {
    const port = 21_000 + Math.floor(Math.random() * 10_000);
    try {
      Bun.listen({ hostname: "0.0.0.0", port, socket: { data() {} } }).stop(true);
      return port;
    } catch {
      // Taken: another one.
    }
  }
}

function up(api: string) {
  const dir = mkdtempSync(join(tmpdir(), "harness-up-"));
  logs.push(dir);
  const run = Bun.spawnSync(["bash", join(root, "harness/up.sh"), "server"], {
    env: { ...process.env, HARNESS_API: api, HARNESS_LOGS: dir, HARNESS_CACHE: join(dir, "cache"), HARNESS_WAIT: "50" },
  });
  return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString(), dir };
}

test("the harness returns once its fixtures answer, so nothing after it sleeps", async () => {
  const port = freePort();
  ports.push(port);
  const { code, out, err } = up(String(port));
  expect({ code, err }).toEqual({ code: 0, err: expect.any(String) });
  expect(out).toContain(`harness: ready in`);
  expect((await fetch(`http://localhost:${port}/api/app/me`)).status).toBe(200);
}, 60_000);

test("a fixture server that dies at its start is said at once, with its log", () => {
  // No such port: the server throws as it opens.
  const { code, out, err, dir } = up("99999");
  expect(code).toBe(1);
  expect(out).not.toContain("ready");
  expect(err).toContain("stopped before it answered");
  const log = readFileSync(join(dir, "server.log"), "utf8").trim().split("\n");
  expect(err).toContain(log.at(-1) ?? "no log");
}, 60_000);
