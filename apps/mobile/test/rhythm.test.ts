import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const SRC = join(import.meta.dir, "../src");
const source = (file: string) => readFileSync(new URL(`../src/ui/${file}`, import.meta.url), "utf8");
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : [];
  });

test("a small button and a card's footer button are the web's 32, their targets grown to 44 above and below only", () => {
  const button = source("Button.tsx");
  // Round as on dougbot.app: the small button is a pill (half its height).
  expect(button).toContain("const SMALL = { height: TOOL_H, radius: TOOL_H / 2, padding: 14");
  expect(button).toMatch(/card: SMALL,\s*sm: SMALL,/);
  expect(button).toContain("const grow = (TOUCH - height) / 2;");
  expect(button).toContain("return grow > 0 ? { top: grow, bottom: grow } : undefined;");
  expect(button).toContain("hitSlop={slopOf(s.height)}");
  expect(source("HoldButton.tsx")).toContain("hitSlop={slopOf(s.height)}");
  // Nothing sizes a button of its own past the kit's sizes.
  const sized = files(SRC).filter((f) => /<(Button|HoldButton)\b[^>]*\bminHeight/.test(readFileSync(f, "utf8")));
  expect(sized.map((f) => relative(SRC, f))).toEqual([]);
});

test("an icon button in a row or a heading is the toolbar's 32, its target still a finger's 44", () => {
  const button = source("IconButton.tsx");
  expect(button).toContain("const side = small ? TOOL_H : SIZE;");
  expect(button).toContain("hitSlop={small ? (TOUCH - TOOL_H) / 2 : 4}");
});

test("no screen keeps a 20-point side of its own: screens read SCREEN_X and cards CARD_PAD", () => {
  // A button's own padding isn't a screen's side.
  const NOT_A_SIDE = new Set(["ui/Button.tsx"]);
  const offenders = files(SRC)
    .filter((path) => !NOT_A_SIDE.has(relative(SRC, path)))
    .flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .flatMap((line, i) =>
          /\b(padding|paddingHorizontal|marginHorizontal): 20\b/.test(line) ? [`${relative(SRC, path)}:${i + 1}`] : [],
        ),
    );
  expect(offenders).toEqual([]);
});

test("no screen keeps a grouped row of its own at the old 50: its rows and fields read GROUPED_ROW", () => {
  // Not a grouped list's rows: the chat's receipt cards (a 50 row around a 32 action), a new channel's bordered name
  // field and the sheets' title bars (Novo, Compartilhar).
  const CARD_ROWS = new Set([
    "features/chat/TeamChecks.tsx",
    "features/chat/ReachLines.tsx",
    "features/new/NewChannelForm.tsx",
    "features/new/parts.tsx",
    "features/new/NewScreen.tsx",
    "features/share/ShareScreen.tsx",
  ]);
  const offenders = files(join(SRC, "features"))
    .filter((path) => !CARD_ROWS.has(relative(SRC, path)))
    .flatMap((path) =>
      readFileSync(path, "utf8")
        .split("\n")
        .flatMap((line, i) => (/\bminHeight: 50\b/.test(line) ? [`${relative(SRC, path)}:${i + 1}`] : [])),
    );
  expect(offenders).toEqual([]);
});
