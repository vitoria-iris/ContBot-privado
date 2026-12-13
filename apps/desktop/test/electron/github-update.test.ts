import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BRAND_NAME } from "@dougbot/i18n/brand";
import { compatibleMain } from "../../electron/main/github-update";
import { APP_ID, SERVER_FOLDER } from "../../electron/main/paths";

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
