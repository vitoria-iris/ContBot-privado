import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  contobotSymbol,
  dougBoot,
  dougFavicon,
  dougOutageIcon,
  dougOutageMark,
} from "../../../packages/ui/src/brand/dougbot-files";

// The places that can't run the identity's code are written from it (packages/ui/scripts/dougbot-files.ts):
// a new dougbot-avatar.js shows up here until they are written again. No image files: the mark is SVG from code.
const web = join(import.meta.dir, "..");
const read = (p: string) => readFileSync(join(web, p), "utf8").replace(/\r\n/g, "\n");

describe("DougBot's files", () => {
  test("the small symbol has two arcs and the full one has three", () => {
    expect(read("public/favicon.svg")).toBe(dougFavicon());
    expect(read("public/contobot.svg")).toBe(contobotSymbol());
    expect(dougFavicon()).not.toContain("#f5c047");
    expect(contobotSymbol()).toContain("#f5c047");
    expect(read("index.html")).toContain('rel="icon" href="/favicon.svg"');
  });
  test("the boot screen shows ContoBot's symbol beside its name, as the code writes it", () => {
    const html = read("index.html");
    expect(html).toContain(`<!-- dougbot:boot -->${dougBoot()}<!-- /dougbot:boot -->`);
    expect(html).toContain("<title>ContoBot</title>");
  });
  test("the page shown while the server is away carries both ContoBot symbols", () => {
    const html = read("public/unavailable.html");
    expect(html).toContain(dougOutageIcon());
    expect(html).toContain(dougOutageMark());
    // The mark is decoration there (the title says the product), and the page stays free of what Compose reads.
    expect(dougOutageMark()).toStartWith('<svg class="doug" ');
    expect(dougOutageMark()).toContain('aria-hidden="true"');
    expect(dougOutageIcon() + dougOutageMark()).not.toContain("$");
  });
});
