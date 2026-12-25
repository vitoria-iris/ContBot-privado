import { expect, test } from "bun:test";
import { join } from "node:path";
import { atRule, declarations, rules } from "./built-css";

const sheet = (file: string) => Bun.file(join(import.meta.dir, "../src", file)).text();

test("the chat's band fits an AI and four apps at 360px and at 300px, and scrolls sideways past that (ADR 0164)", async () => {
  const card = await sheet("components/new-agent/new-agent-card.css");
  const wide = atRule(card, "@container nac-band (max-width: 520px)");
  const narrow = atRule(card, "@container nac-band (max-width: 400px)");
  // A value in force at a width: the narrower block's over the wider one's.
  const px = (blocks: string[], selector: string, property: string) => {
    const found = blocks
      .flatMap((b) => declarations(b, selector))
      .filter(([p]) => p === property)
      .at(-1)?.[1];
    return Number.parseFloat(found ?? "NaN");
  };
  for (const [width, blocks] of [
    [360, [wide]],
    [300, [wide, narrow]],
  ] as const) {
    const room =
      px([...blocks], ".nac-band__path", "left") +
      px([...blocks], ".nac-band__path", "right") +
      5 * (px([...blocks], ".nac-band__trail", "width") + px([...blocks], ".nac-band__slot", "width"));
    expect(room).toBeLessThanOrEqual(width);
  }
  // Narrower still, the path scrolls and fades only at an edge with more past it.
  expect(declarations(wide, ".nac-band__path")).toContainEqual(["overflow-x", "auto"]);
  expect(declarations(wide, '.nac-band__path[data-fade-end="true"]')).toEqual([["--nac-band-fade-end", "24px"]]);
});

test("a select's trigger is the kit's one control tall: no screen class sets its height, bar the two-line row", async () => {
  const sheets = `${await sheet("layout.css")}\n${await sheet("pages/new-agent.css")}`;
  const tall = rules(sheets)
    .filter((r) => r.declarations.some(([p]) => p === "min-height" || p === "height"))
    .flatMap((r) => r.selectors.filter((s) => /\.(newag__sel|agp-brainsel)\b.*\.ac-select__trigger/.test(s)));
  expect(tall).toEqual([".agp-brainsel.agp-advrow .ac-select__trigger"]);
});
