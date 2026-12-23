import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AdoptDeps, adoptContbot, adoptProblem } from "../../electron/main/adopt-contbot";
import { configurePaths } from "../../electron/main/paths";
import * as f from "../../electron/main/server-folder";

let home = "";
let unloaded: string[] = [];
beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "contobot-adopt-")));
  unloaded = [];
  configurePaths({ home, platform: "darwin", env: {}, resources: null, appRoot: home });
});
afterEach(() => {
  configurePaths(null);
  rmSync(home, { recursive: true, force: true });
});

const at = (...parts: string[]) => join(home, ...parts);
const support = (...parts: string[]) => at("Library", "Application Support", ...parts);
const put = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};
const deps = (lines: Record<number, string> = {}): AdoptDeps => ({
  platform: "darwin",
  commandOf: (pid) => lines[pid] ?? null,
  unloadAgent: (label) => unloaded.push(label),
  wait: () => {},
});

const ENV = "PORT=4310\nAGENTES_SECRET=not-a-real-secret\n";
function oldInstall(): void {
  put(at("contbot", ".env"), ENV);
  put(at("contbot", "owner-key"), "owner");
  put(at("contbot", "db", "PG_VERSION"), "17");
  put(at("contbot", "files", "a.txt"), "a file");
  put(at(".contbot-runner", "orgs", "one", "config.json"), "{}");
  put(support("app.contbot.desktop", "servers.json"), '{"servers":[]}');
  put(support("app.contbot.desktop", "contbot-update.json"), "{}");
}

describe("taking over what the old spelling's folders hold", () => {
  test("renames each folder, keeps the data as it was and leaves a link at the old path", () => {
    oldInstall();
    put(at("Library", "LaunchAgents", "app.contbot.runner.desktop.one.plist"), "<plist/>");
    put(at("Library", "LaunchAgents", "other.plist"), "<plist/>");
    const result = adoptContbot(deps());
    expect(result.kind).toBe("moved");
    expect(adoptProblem(result)).toBeNull();
    expect(readFileSync(at("contobot", ".env"), "utf8")).toBe(ENV);
    expect(readFileSync(at("contobot", "db", "PG_VERSION"), "utf8")).toBe("17");
    expect(existsSync(at(".contobot-runner", "orgs", "one", "config.json"))).toBe(true);
    expect(existsSync(support("app.contobot.desktop", "servers.json"))).toBe(true);
    expect(existsSync(support("app.contobot.desktop", "contobot-update.json"))).toBe(true);
    for (const old of [at("contbot"), at(".contbot-runner"), support("app.contbot.desktop")])
      expect(lstatSync(old).isSymbolicLink()).toBe(true);
    expect(readFileSync(at("contbot", "files", "a.txt"), "utf8")).toBe("a file");
    expect(unloaded).toEqual(["app.contbot.runner.desktop.one"]);
    expect(readdirSync(at("Library", "LaunchAgents"))).toEqual(["other.plist"]);
    // The next launch finds nothing left to do.
    expect(adoptContbot(deps()).kind).toBe("none");
  });

  test("moves nothing on a computer that never ran it", () => {
    expect(adoptContbot(deps()).kind).toBe("none");
    expect(existsSync(at("contobot"))).toBe(false);
  });

  test("an empty new folder is not in the way", () => {
    oldInstall();
    mkdirSync(at("contobot"));
    expect(adoptContbot(deps()).kind).toBe("moved");
    expect(existsSync(at("contobot", "owner-key"))).toBe(true);
  });

  test("moves nothing when both folders hold something", () => {
    oldInstall();
    put(at("contobot", "mine.txt"), "something else");
    const result = adoptContbot(deps());
    expect(result).toEqual({ kind: "both", from: at("contbot"), to: at("contobot") });
    expect(adoptProblem(result)).toContain("Nada foi movido");
    expect(lstatSync(at(".contbot-runner")).isDirectory()).toBe(true);
    expect(existsSync(support("app.contobot.desktop"))).toBe(false);
  });

  const running: Array<[string, () => Record<number, string>]> = [
    [
      "the server",
      () => {
        put(at("contbot", "server.lock"), '{"pid":4242}');
        return { 4242: "agentes-runner /Users/ana/contbot/app/current/server/native.js" };
      },
    ],
    [
      "a runner",
      () => {
        put(at(".contbot-runner", "orgs", "one", "runner.lock"), '{"pid":4343}');
        return { 4343: "agentes-runner app --home /Users/ana/.contbot-runner/orgs/one" };
      },
    ],
    [
      "the app",
      () => {
        symlinkSync("mac.local-4444", support("app.contbot.desktop", "SingletonLock"));
        return { 4444: "/Applications/ContBot.app/Contents/MacOS/ContBot" };
      },
    ],
  ];
  for (const [what, start] of running) {
    test(`moves nothing while ${what} runs`, () => {
      oldInstall();
      const result = adoptContbot(deps(start()));
      expect(result.kind).toBe("running");
      expect(lstatSync(at("contbot")).isDirectory()).toBe(true);
      expect(existsSync(at("contobot"))).toBe(false);
    });
  }

  test("a lock left by a process that is gone, or whose pid another program took, does not hold it", () => {
    oldInstall();
    put(at("contbot", "server.lock"), '{"pid":4242}');
    put(at(".contbot-runner", "orgs", "one", "runner.lock"), '{"pid":4343}');
    expect(adoptContbot(deps({ 4242: "/usr/bin/vim notes" })).kind).toBe("moved");
  });

  test("a backup made before restores in a copy, key and data included", () => {
    oldInstall();
    mkdirSync(at("contbot", "backups"));
    const archive = at("contbot", "backups", "agentes-2026-12-20-030000.tar.gz");
    execFileSync("tar", ["-czf", archive, "-C", at("contbot"), ...f.DATA_PARTS]);
    expect(adoptContbot(deps()).kind).toBe("moved");
    const folder = new f.Folder(at("contobot"));
    const [backup] = f.backupFiles(folder.backups());
    expect(backup?.path.endsWith("agentes-2026-12-20-030000.tar.gz")).toBe(true);
    const copy = at("restored");
    mkdirSync(copy);
    execFileSync("tar", ["-xzf", backup?.path ?? "", "-C", copy]);
    expect(readFileSync(join(copy, ".env"), "utf8")).toBe(ENV);
    expect(readFileSync(join(copy, "files", "a.txt"), "utf8")).toBe("a file");
    expect(readFileSync(join(copy, "db", "PG_VERSION"), "utf8")).toBe("17");
  });

  test("the server's key keeps the name it was written with: no second one is added", async () => {
    oldInstall();
    adoptContbot(deps());
    const folder = new f.Folder(at("contobot"));
    await f.prepare(folder, true, async () => 4311);
    const env = f.readEnv(folder);
    expect(f.envGet(env, "AGENTES_SECRET")).toBe("not-a-real-secret");
    expect(f.envGet(env, "CONTOBOT_SECRET")).toBeNull();
  });
});
