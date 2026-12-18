import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  BUILD_STEPS,
  buildPercent,
  compatibleMain,
  STALE_STAGE_MS,
  sweepStaleStages,
  switchScript,
} from "../../electron/main/github-update";
import { APP_ID, SERVER_FOLDER } from "../../electron/main/paths";
import { buildNumber, contbotVersion, readableVersion, versionParts } from "../../electron/shared/contbot-version";

test("only a main with ContBot identity, storage and publishing disabled can replace the app", () => {
  const read = (file: string) => readFileSync(join(import.meta.dir, "../..", file), "utf8");
  const config = read("electron-builder.yml");
  const paths = read("electron/main/paths.ts");
  expect(compatibleMain(config, paths)).toBe(true);
  expect(compatibleMain(config.replace(APP_ID, "app.dougbot.desktop"), paths)).toBe(false);
  expect(compatibleMain(config.replace("productName: ContBot", "productName: DougBot"), paths)).toBe(false);
  expect(compatibleMain(config.replace("publish: null", "publish: github"), paths)).toBe(false);
  expect(
    compatibleMain(config, paths.replace(`SERVER_FOLDER = "${SERVER_FOLDER}"`, 'SERVER_FOLDER = ".agentes"')),
  ).toBe(false);
});

test("a ContBot build reads as its version and commit count", () => {
  expect(contbotVersion("0.8.26", 13566)).toBe("0.8.26-contbot.13566");
  expect(readableVersion("0.8.26-contbot.13566")).toBe("0.8.26.13566");
  expect(versionParts("0.8.26-contbot.13566")).toEqual({ base: "0.8.26", build: 13566 });
  // Builds made before the number keep their commit, as written.
  expect(readableVersion("0.8.26-contbot.67c9844fb0")).toBe("0.8.26-contbot.67c9844fb0");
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
  const root = mkdtempSync(join(tmpdir(), "contbot-switch-"));
  const apps = join(root, "Applications");
  mkdirSync(join(apps, "ContBot.app"), { recursive: true });
  writeFileSync(join(apps, "ContBot.app", "version"), "old");
  const stage = join(apps, ".contbot-update-test");
  mkdirSync(join(stage, "ContBot.app"), { recursive: true });
  writeFileSync(join(stage, "ContBot.app", "version"), "new");
  // A stand-in for /usr/bin/open, which can't open anything here: it says whether opening worked.
  const bin = join(root, "bin");
  mkdirSync(bin);
  const open = (code: number) => writeFileSync(join(bin, "open"), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 });
  const dead = spawnSync("/bin/true");
  return {
    installed: join(apps, "ContBot.app"),
    stage,
    open,
    run: () =>
      spawnSync(
        "/bin/sh",
        [
          "-c",
          switchScript(),
          "contbot",
          String(dead.pid),
          join(apps, "ContBot.app"),
          join(stage, "Anterior.app"),
          join(stage, "ContBot.app"),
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
  const dir = mkdtempSync(join(tmpdir(), "contbot-stages-"));
  const old = join(dir, ".contbot-update-old");
  mkdirSync(old);
  const fresh = join(dir, ".contbot-update-fresh");
  mkdirSync(fresh);
  const other = join(dir, "ContBot.app");
  mkdirSync(other);
  const now = Date.now();
  utimesSync(old, new Date(now - 2 * STALE_STAGE_MS), new Date(now - 2 * STALE_STAGE_MS));
  const swept = await sweepStaleStages(now, dir);
  expect(swept).toEqual([old]);
  expect(existsSync(old)).toBe(false);
  expect(existsSync(fresh)).toBe(true);
  expect(existsSync(other)).toBe(true);
});
