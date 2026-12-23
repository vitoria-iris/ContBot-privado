import { expect, test } from "bun:test";
import path from "node:path";

const root = path.join(import.meta.dir, "../../..");
const sheet = await Bun.file(path.join(root, "packages/ui/src/styles/contobot-flat.css")).text();
const picker = await Bun.file(path.join(root, "apps/web/src/components/MascotPicker.tsx")).text();

/** The whole blocks an at-rule opens, braces matched. */
function blocks(css: string, at: string): string[] {
  const found: string[] = [];
  for (let start = css.indexOf(at); start >= 0; start = css.indexOf(at, start + 1)) {
    let depth = 0;
    let end = css.indexOf("{", start);
    do {
      if (css[end] === "{") depth++;
      if (css[end] === "}") depth--;
      end++;
    } while (depth > 0 && end < css.length);
    found.push(css.slice(start, end));
  }
  return found;
}

// The card also opens in the narrow pane beside a conversation, in a window of any width: a rule on the window's width
// left it there with one form per row and its colors past its edge.
test("the mascot picker's layout follows its card's width, never the window's", () => {
  expect(picker).toContain('className="cb-mpick-box"');
  expect(sheet).toMatch(/\.cb-mpick-box \{[^}]*container: cb-mpick \/ inline-size;/);
  const narrow = blocks(sheet, "@container cb-mpick").join("\n");
  expect(narrow).toMatch(/\.cb-mpick \{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  expect(narrow).toMatch(/\.cb-mpick__forms \{[^}]*repeat\(auto-fill, minmax\(64px, 1fr\)\)/);
  for (const media of blocks(sheet, "@media")) expect(media).not.toContain("cb-mpick");
});
