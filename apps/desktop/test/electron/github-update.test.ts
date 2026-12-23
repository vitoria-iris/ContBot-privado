import { expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { provideApi } from "../../electron/main/api";
import {
  BUILD_STEPS,
  buildPercent,
  checkMain,
  compatibleMain,
  githubUpdate,
  githubUpdateBusy,
  STALE_STAGE_MS,
  sweepStaleStages,
  switchScript,
} from "../../electron/main/github-update";
import { APP_ID, SERVER_FOLDER } from "../../electron/main/paths";
import { buildNumber, contobotVersion, readableVersion, versionParts } from "../../electron/shared/contobot-version";

/** A Git server on disk. A file URL exercises the same filtered fetch as GitHub, with no network. */
function mainFixture(root: string) {
  const repo = join(root, "remote");
  const cache = join(root, "Application Support", "github-update.git");
  const desktop = join(repo, "apps/desktop");
  const git = (...args: string[]) => execFileSync("/usr/bin/git", args, { cwd: repo, encoding: "utf8" }).trim();
  mkdirSync(join(desktop, "electron/main"), { recursive: true });
  mkdirSync(join(desktop, "scripts"));
  git("init", "-q", "-b", "main");
  git("config", "uploadpack.allowFilter", "true");
  const commit = (title: string) => {
    git("add", ".");
    git("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "--no-gpg-sign", "-qm", title);
    return git("rev-parse", "HEAD");
  };
  const config = join(desktop, "electron-builder.yml");
  writeFileSync(config, "appId: app.contobot.desktop\nproductName: ContoBot\npublish: null\n");
  writeFileSync(join(desktop, "electron/main/paths.ts"), 'export const SERVER_FOLDER = "contobot";');
  writeFileSync(join(desktop, "scripts/package-mac-local.ts"), "// build");
  writeFileSync(join(desktop, "package.json"), JSON.stringify({ version: "0.8.26" }));
  const current = commit("Installed");
  const file = join(repo, "change.txt");
  writeFileSync(file, "first");
  const next = commit("First change");
  return { cache, url: pathToFileURL(repo).href, current, next, file, config, commit };
}

test("the Mac needs no checkout and builds the exact main it offered, even after another check", async () => {
  const root = mkdtempSync(join(tmpdir(), "contobot-main-"));
  try {
    const { cache, url, current, next, file, commit } = mainFixture(root);
    expect(await checkMain(next, cache, url)).toBeNull();
    expect(existsSync(cache)).toBe(false);
    const offered = await checkMain(current, cache, url);
    expect(offered).toMatchObject({ sha: next, build: 2, version: "0.8.26.2", changes: "First change" });
    writeFileSync(file, "second");
    const newer = commit("Second change");
    expect(await checkMain(next, cache, url)).toMatchObject({ sha: newer, build: 3, changes: "Second change" });
    const tar = join(root, "main.tar");
    await offered?.archive(tar);
    expect(execFileSync("/usr/bin/tar", ["-xOf", tar, "change.txt"], { encoding: "utf8" })).toBe("first");
    expect(readFileSync(file, "utf8")).toBe("second");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the updater distinguishes a local folder failure, an unreachable remote and unsafe replacements", async () => {
  const root = mkdtempSync(join(tmpdir(), "contobot-check-"));
  try {
    const { cache, url, current, file, config, commit } = mainFixture(root);
    await expect(checkMain(current, file, url)).rejects.toThrow("pasta da atualização");
    await expect(checkMain(current, cache, pathToFileURL(join(root, "missing")).href)).rejects.toThrow("consultar");
    await expect(checkMain("f".repeat(40), cache, url)).rejects.toThrow("mais recente");
    writeFileSync(config, "productName: Other\n");
    commit("Wrong app");
    await expect(checkMain(current, cache, url)).rejects.toThrow("compatível");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a build without a revision reports the installed version problem before asking GitHub", async () => {
  const dialogs: unknown[] = [];
  provideApi({ app: {}, dialog: { showMessageBox: (options: unknown) => dialogs.push(options) } } as never);
  try {
    expect(await githubUpdate()).toBe(false);
    expect(dialogs).toEqual([
      {
        message: "Atualização interrompida",
        detail: "Não foi possível identificar a versão instalada do ContoBot.",
        buttons: ["OK"],
      },
    ]);
    expect(githubUpdateBusy()).toBe(false);
  } finally {
    provideApi(null);
  }
});

test("only a main with ContoBot identity, storage and publishing disabled can replace the app", () => {
  const read = (file: string) => readFileSync(join(import.meta.dir, "../..", file), "utf8");
  const config = read("electron-builder.yml");
  const paths = read("electron/main/paths.ts");
  expect(compatibleMain(config, paths)).toBe(true);
  expect(compatibleMain(config.replace(APP_ID, "app.dougbot.desktop"), paths)).toBe(false);
  expect(compatibleMain(config.replace("productName: ContoBot", "productName: DougBot"), paths)).toBe(false);
  expect(compatibleMain(config.replace("publish: null", "publish: github"), paths)).toBe(false);
  expect(
    compatibleMain(config, paths.replace(`SERVER_FOLDER = "${SERVER_FOLDER}"`, 'SERVER_FOLDER = ".agentes"')),
  ).toBe(false);
});

test("a ContoBot build reads as its version and commit count", () => {
  expect(contobotVersion("0.8.26", 13566)).toBe("0.8.26-contobot.13566");
  expect(readableVersion("0.8.26-contobot.13566")).toBe("0.8.26.13566");
  expect(versionParts("0.8.26-contobot.13566")).toEqual({ base: "0.8.26", build: 13566 });
  // Builds made before the number keep their commit, as written.
  expect(readableVersion("0.8.26-contobot.67c9844fb0")).toBe("0.8.26-contobot.67c9844fb0");
  expect(buildNumber("13566\n")).toBe(13566);
  expect(buildNumber("")).toBeNull();
  expect(buildNumber("abc")).toBeNull();
});

test("the build's percent moves with each step and its time, never past the next step or 99", () => {
  expect(buildPercent("snapshot", 0)).toBe(0);
  // A step that runs long slows near its share and never reaches the next step's start.
  expect(buildPercent("install", 60 * 60_000)).toBeLessThan(BUILD_STEPS.snapshot.share + BUILD_STEPS.install.share);
  expect(buildPercent("package", 0)).toBe(BUILD_STEPS.snapshot.share + BUILD_STEPS.install.share);
  const early = buildPercent("package", 60_000);
  const later = buildPercent("package", 4 * 60_000);
  expect(later).toBeGreaterThan(early);
  expect(buildPercent("backup", 60 * 60_000)).toBeLessThanOrEqual(99);
  const shares = Object.values(BUILD_STEPS).reduce((sum, step) => sum + step.share, 0);
  expect(shares).toBe(100);
});

/** The switch's folders: Applications holding the old app, and the staging folder with the new one and the room for the old. */
function switchFixture() {
  const root = mkdtempSync(join(tmpdir(), "contobot-switch-"));
  const apps = join(root, "Applications");
  mkdirSync(join(apps, "ContoBot.app"), { recursive: true });
  writeFileSync(join(apps, "ContoBot.app", "version"), "old");
  const stage = join(apps, ".contobot-update-test");
  mkdirSync(join(stage, "ContoBot.app"), { recursive: true });
  writeFileSync(join(stage, "ContoBot.app", "version"), "new");
  // A stand-in for /usr/bin/open, which can't open anything here: it says whether opening worked.
  const bin = join(root, "bin");
  mkdirSync(bin);
  const open = (code: number) => writeFileSync(join(bin, "open"), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
  const dead = spawnSync("/bin/true");
  return {
    installed: join(apps, "ContoBot.app"),
    stage,
    open,
    run: () =>
      spawnSync(
        "/bin/sh",
        [
          "-c",
          switchScript(),
          "contobot",
          String(dead.pid),
          join(apps, "ContoBot.app"),
          join(stage, "Anterior.app"),
          join(stage, "ContoBot.app"),
          stage,
        ],
        { env: { ...process.env, PATH: `${bin}:/usr/bin:/bin` }, encoding: "utf8" },
      ),
  };
}

test("the switch installs the new bundle and leaves no hidden folder in Applications", () => {
  const f = switchFixture();
  f.open(0);
  expect(f.run().status).toBe(0);
  expect(readFileSync(join(f.installed, "version"), "utf8")).toBe("new");
  expect(existsSync(f.stage)).toBe(false);
});

test("a new bundle that won't open brings the old one back, and the staging folder still goes away", () => {
  const f = switchFixture();
  f.open(1);
  f.run();
  expect(readFileSync(join(f.installed, "version"), "utf8")).toBe("old");
  expect(existsSync(f.stage)).toBe(false);
});

test("stale staging folders are swept at start, fresh ones kept for a helper still switching", async () => {
  const dir = mkdtempSync(join(tmpdir(), "contobot-stages-"));
  const old = join(dir, ".contobot-update-old");
  mkdirSync(old);
  const fresh = join(dir, ".contobot-update-fresh");
  mkdirSync(fresh);
  const other = join(dir, "ContoBot.app");
  mkdirSync(other);
  const now = Date.now();
  utimesSync(old, new Date(now - 2 * STALE_STAGE_MS), new Date(now - 2 * STALE_STAGE_MS));
  const swept = await sweepStaleStages(now, dir);
  expect(swept).toEqual([old]);
  expect(existsSync(old)).toBe(false);
  expect(existsSync(fresh)).toBe(true);
  expect(existsSync(other)).toBe(true);
});
