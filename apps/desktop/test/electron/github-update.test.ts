import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BRAND_NAME } from "@dougbot/i18n/brand";
import { BUILD_STEPS, buildPercent, compatibleMain } from "../../electron/main/github-update";
import { APP_ID, SERVER_FOLDER } from "../../electron/main/paths";
import { buildNumber, contbotVersion, readableVersion, versionParts } from "../../electron/shared/contbot-version";

test("only a main with ContBot identity, storage and publishing disabled can replace the app", () => {
  const read = (file: string) => readFileSync(join(import.meta.dir, "../..", file), "utf8");
  const config = read("electron-builder.yml");
  const paths = read("electron/main/paths.ts");
  expect(compatibleMain(config, paths)).toBe(true);
  expect(compatibleMain(config.replace(APP_ID, "app.dougbot.desktop"), paths)).toBe(false);
  expect(compatibleMain(config.replace(`productName: ${BRAND_NAME}`, "productName: DougBot"), paths)).toBe(false);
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
