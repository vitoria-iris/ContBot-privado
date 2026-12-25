import { expect, test } from "bun:test";
import path from "node:path";
import { atRule, declarations, topLevel } from "./built-css";

const ROOT = path.join(import.meta.dir, "../../..");
const read = (file: string) => Bun.file(path.join(ROOT, file)).text();
const last = (sheet: string, selector: string, property: string) =>
  declarations(sheet, selector)
    .filter(([p]) => p === property)
    .at(-1)?.[1];

test("the floating date sits at the list's top centre, fades out unless shown, and never takes a click", async () => {
  const layout = await read("apps/web/src/layout.css");
  const top = topLevel(layout);
  expect(last(top, ".channel__date", "opacity")).toBe("0");
  expect(last(top, ".channel__date", "pointer-events")).toBe("none");
  expect(last(top, ".channel__date[data-shown]", "opacity")).toBe("1");
  expect(last(top, ".channel__date-pill", "left")).toBe("50%");
  expect(last(top, ".channel__date-pill", "transform")).toBe("translateX(-50%)");
  expect(last(top, ".channel__date-pill", "white-space")).toBe("nowrap");
  expect(last(atRule(layout, "@media (prefers-reduced-motion: reduce)"), ".channel__date", "transition")).toBe("none");
});

test("a toast given no tone is a done confirmation, green like the phone's, never the informational blue", async () => {
  const { createToastStore } = await import("@/lib/toast");
  const store = createToastStore();
  store.show("Link copiado");
  store.show("Pedido enviado", "info");
  expect(store.get().map((x) => x.tone)).toEqual(["success", "info"]);
});
