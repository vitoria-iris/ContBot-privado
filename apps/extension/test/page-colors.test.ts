import { describe, expect, test } from "bun:test";
import { join } from "node:path";

/** The card on the page carries its own copy of ContoBot's colors (a page's CSS can't be trusted to hold them). */

const read = (path: string) => Bun.file(join(import.meta.dir, path)).text();
const script = await read("../src/content/page-status.ts");
const tokens = await read("../../../packages/ui/src/styles/contobot-tokens.css");
const values = (css: string) =>
  Object.fromEntries([...css.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]])) as Record<
    string,
    string
  >;
const between = (text: string, from: string) => text.slice(text.indexOf(from), text.indexOf("}", text.indexOf(from)));

const light = (hex: string) => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const v = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a = "", b = "") => {
  const [x = 0, y = 0] = [light(a), light(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe("the card on the page", () => {
  for (const [name, card, sheet] of [
    ["dark", between(script, ".p {"), between(tokens, ":root,")],
    ["light", between(script, ".p.light {"), between(tokens, '[data-theme="light"] {')],
  ] as const) {
    const c = values(card);
    const t = values(sheet);
    test(`${name}: ContoBot's teal, and words that read`, () => {
      expect([c.teal, c["teal-hover"], c["on-teal"]]).toEqual([
        t["cb-primaria"],
        t["cb-primaria-forte"],
        t["cb-primaria-tinta"],
      ] as string[]);
      for (const [words, ground] of [
        ["on-teal", "teal"],
        ["on-teal", "teal-hover"],
        ["ink", "ground"],
        ["soft", "ground"],
        ["ink", "plate"],
        ["ink", "plate-hover"],
      ] as const)
        expect([words, ground, contrast(c[words], c[ground]) >= 4.5]).toEqual([words, ground, true]);
      expect(contrast(c.teal, c.ground)).toBeGreaterThan(3);
    });
  }
  test("nothing of the lime is left in the extension", async () => {
    for (const file of ["../src/content/page-status.ts", "../static/panel.css", "../static/pages.css"])
      expect(await read(file)).not.toMatch(/#c5ff52|#9cfa05|#84e407|156, 250, 5|197, 255, 82/);
  });
});
