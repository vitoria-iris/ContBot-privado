import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chatTitleWidth, TITLE_LEAD, TITLE_MAX } from "../../src/features/chat/title-room";

const source = (path: string) => readFileSync(join(import.meta.dir, "../../src/features/chat", path), "utf8");

test("the title keeps clear of the bar's buttons on the wider side, since iOS centers it", () => {
  // A 390-point phone, a DM with the pencil and "···": 16 + 2 × 44 on each side.
  expect(chatTitleWidth(390, 2)).toBe(390 - 2 * (16 + 88));
  // A thread with only "···" on a 375-point phone: the back button's side is as wide.
  expect(chatTitleWidth(375, 1)).toBe(375 - 2 * 60);
  expect(chatTitleWidth(375, 0)).toBe(chatTitleWidth(375, 1));
  // Never wider than its most on an iPad, never narrower than its face on the smallest phone.
  expect(chatTitleWidth(1024, 2)).toBe(TITLE_MAX);
  expect(chatTitleWidth(200, 3)).toBe(TITLE_LEAD);
});

test("the title's words grow with the text size only as far as both lines fit the bar", () => {
  const title = source("ChatTitle.tsx");
  expect(title).toContain("const WORDS_MAX_SCALE = BAR / (TITLE_LINE + STATUS_LINE);");
  expect(title.match(/maxFontSizeMultiplier=\{WORDS_MAX_SCALE\}/g)?.length).toBe(2);
});
