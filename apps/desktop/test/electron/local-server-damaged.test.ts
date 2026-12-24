/**
 * The server here with files gone from its copy (a disk cleaner takes the big ones): they come back from the app before
 * it starts, and what can't be put back says so once, with no restarts.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as ls from "../../electron/main/local-server";
import { configurePaths } from "../../electron/main/paths";
import * as f from "../../electron/main/server-folder";
import { appVersion } from "../../electron/main/version";

const ENTRY = 'import { main } from "./lib/native.js";\n';
const BUNDLE = {
  "server/native.js": ENTRY,
  "server/lib/native.js": "export const main = () => 0;",
  "server/lib/freeze-watch-worker.js": "watch",
  "server/node_modules/pg/data.wasm": "wasm",
  "web/index.html": "<html></html>",
};

let root = "";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "contobot-damaged-"));
});
afterEach(() => {
  ls.resetLocalServer();
  configurePaths(null);
  rmSync(root, { recursive: true, force: true });
});

const folder = () => new f.Folder(join(root, "contobot"));
const read = (path: string) => readFileSync(path, "utf8");

function write(dir: string, files: Record<string, string>): string {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

describe("a copy of the server with files missing", () => {
  test("gets back only what it lacks or has cut short, from the app", () => {
    const bundle = write(join(root, "bundle"), BUNDLE);
    const dir = folder();
    f.installVersion(dir, bundle, "0.8.0");
    const copy = dir.copy("0.8.0");
    rmSync(join(copy, "server/lib/native.js"));
    writeFileSync(join(copy, "web/index.html"), "<ht");
    // Something beside the bundle's files stays.
    writeFileSync(join(copy, "server/extra"), "kept");
    expect(f.runnable(dir, "0.8.0")).toBe(false);
    const mended: string[] = [];
    expect(f.installVersion(dir, bundle, "0.8.0", (files) => mended.push(...files))).toEqual({ kind: "same" });
    expect(mended.sort()).toEqual([join("server", "lib", "native.js"), join("web", "index.html")]);
    expect(read(join(copy, "server/lib/native.js"))).toBe(BUNDLE["server/lib/native.js"]);
    expect(read(join(copy, "web/index.html"))).toBe(BUNDLE["web/index.html"]);
    expect(read(join(copy, "server/extra"))).toBe("kept");
    expect(f.damagedFiles(copy, bundle)).toEqual([]);
    expect(f.runnable(dir, "0.8.0")).toBe(true);
  });

  /** The app's own server here, set up, whose program records each start and then exits 7 (the database's exit). */
  async function here(bundle: Record<string, string>): Promise<{ dir: f.Folder; calls: string }> {
    const resources = write(join(root, "resources"), bundle);
    const calls = join(root, "calls.txt");
    mkdirSync(join(resources, "bin"), { recursive: true });
    writeFileSync(join(resources, "bin", "agentes-runner"), `#!/bin/sh\necho "$*" >> "${calls}"\nexit 7\n`, {
      mode: 0o755,
    });
    configurePaths({ home: root, platform: "linux", env: { XDG_CONFIG_HOME: join(root, "config") }, resources });
    const dir = folder();
    await f.prepare(dir, true, async () => 4393);
    return { dir, calls };
  }

  async function startAndFail(): Promise<void> {
    ls.startFromWindow();
    const deadline = Date.now() + 10_000;
    while (ls.status(false).phase !== "failing" && Date.now() < deadline) await Bun.sleep(50);
  }

  test("is mended before the server starts", async () => {
    if (process.platform === "win32") return;
    const { dir, calls } = await here(BUNDLE);
    f.installVersion(dir, join(root, "resources"), appVersion());
    const lib = join(dir.copy(appVersion()), "server/lib/native.js");
    rmSync(lib);
    await startAndFail();
    expect(existsSync(lib)).toBe(true);
    expect(read(calls).trim().split("\n")).toHaveLength(1);
    expect(ls.notes().some((l) => l.startsWith("restored 1 of the server's files"))).toBe(true);
  });

  test("that the app can't put back is never started, and says why once", async () => {
    if (process.platform === "win32") return;
    const { "server/lib/native.js": _lost, ...without } = BUNDLE;
    const { calls } = await here(without);
    await startAndFail();
    const status = ls.status(false);
    expect([status.phase, status.reason]).toEqual(["failing", "damaged"]);
    expect(existsSync(calls)).toBe(false);
  });
});
