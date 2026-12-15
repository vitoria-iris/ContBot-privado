import { expect, test } from "bun:test";
import { join } from "node:path";

test("the page gives iOS the ContoBot home-screen name", async () => {
  const html = await Bun.file(join(import.meta.dir, "..", "index.html")).text();
  expect(html).toMatch(/<link\s+rel="apple-touch-icon"\s+href="\/apple-touch-icon\.png"\s*\/>/);
  expect(html).toMatch(/<meta\s+name="apple-mobile-web-app-title"\s+content="ContoBot"\s*\/>/);
});

test("added to the home screen, the site opens full screen", async () => {
  const dir = join(import.meta.dir, "..");
  const html = await Bun.file(join(dir, "index.html")).text();
  expect(html).toMatch(/<link\s+rel="manifest"\s+href="\/manifest\.webmanifest"\s*\/>/);
  expect(html).toMatch(/<meta\s+name="apple-mobile-web-app-capable"\s+content="yes"\s*\/>/);
  const manifest = await Bun.file(join(dir, "public", "manifest.webmanifest")).json();
  expect(manifest.display).toBe("standalone");
  expect(manifest.name).toBe("ContoBot");
  expect(manifest.start_url).toBe("/");
  for (const icon of manifest.icons) expect(await Bun.file(join(dir, "public", icon.src)).exists()).toBe(true);
});
