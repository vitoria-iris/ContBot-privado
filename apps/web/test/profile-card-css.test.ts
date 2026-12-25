import { expect, test } from "bun:test";
import path from "node:path";
import { declarations } from "./built-css";

const ROOT = path.join(import.meta.dir, "../../..");
const sheet = (file: string) => Bun.file(path.join(ROOT, file)).text();
const last = (pairs: (readonly [string, string])[], property: string) => pairs.findLast(([p]) => p === property)?.[1];

test("the audience popover's Cancelar and Salvar stay pinned to its foot when the choice scrolls", async () => {
  const card = await sheet("apps/web/src/components/profile-card.css");
  expect(last(declarations(card, ".mcard-audience.ac-popover"), "padding")).toBe("var(--menu-pad) var(--menu-pad) 0");
  expect(last(declarations(card, ".mcard-audience__acts"), "position")).toBe("sticky");
  expect(last(declarations(card, ".mcard-audience__acts"), "bottom")).toBe("0");
  expect(last(declarations(card, ".mcard-audience__acts"), "padding")).toBe("12px 0 var(--menu-pad)");
});
