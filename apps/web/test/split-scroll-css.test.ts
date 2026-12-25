import { expect, test } from "bun:test";
import { join } from "node:path";
import { atRule, builtCss, declarations } from "./built-css";

const WIDE = "@media (min-width: 941px) and (min-height: 560px)";
const NARROW = "@media (max-width: 940px)";
const SPLIT_PAGES = ["src/pages/ApprovalsPage.tsx", "src/pages/ProposalsPage.tsx", "src/pages/SettingsPage.tsx"];

test("a list beside what it opens: each column scrolls on its own, and under half the work area the columns keep its height and the page scrolls to them; narrower the columns stack, and shorter the page scrolls", async () => {
  const css = await builtCss("src/styles.css", "src/pages/approvals.css");
  const wide = atRule(css, WIDE);
  // The work area holding a split scrolls only up and down, and only when its columns run past the split; the height
  // reaches the split; each column scrolls.
  const main = declarations(wide, ".shell__main:has(.page-split)");
  expect(main).toContainEqual(["overflow", "hidden auto"]);
  expect(main).toContainEqual(["container-type", "size"]);
  expect(declarations(wide, ".shell__main .page-split")).toContainEqual(["min-height", "0"]);
  const column = declarations(wide, ".shell__main .page-split>*");
  expect(column).toContainEqual(["overflow-y", "auto"]);
  // A step: nothing while the split keeps half the work area (its height then), the area's height less 8px under it.
  const floor = column.find(([p]) => p === "min-height")?.[1] ?? "";
  expect(floor.replace(/\s+/g, "")).toMatch(/^min\(100cqh-var\(--space-2\),\(50cqh-100%\)\*(10000|1e4)\)$/);
  // Sideways a column keeps its scroll to itself; up and down it hands over to the page's.
  expect(column).toContainEqual(["overscroll-behavior-x", "contain"]);
  expect(column.filter(([p]) => p === "overscroll-behavior" || p === "overscroll-behavior-y")).toEqual([]);
  expect(declarations(wide, ".shell__main .page-split>*>*")).toContainEqual(["flex-shrink", "0"]);
  // The open request's column runs out over the page's side room to the work area's edge, by the page's own token.
  const review = declarations(wide, ".page-split>.ap-review");
  expect(review).toContainEqual(["margin-right", "calc(-1 * var(--page-x))"]);
  expect(review).toContainEqual(["padding-right", "var(--page-x)"]);
  // A short window (small or zoomed in) keeps the page's scroll: under the header the columns would have no room.
  expect(declarations(atRule(css, "@media (min-width: 941px)"), ".shell__main:has(.page-split)")).toEqual([]);
  // Below that width the pages stack their columns, so the page scrolls as one again.
  const narrow = atRule(css, NARROW);
  expect(declarations(narrow, ".ap-split")).toContainEqual(["grid-template-columns", "minmax(0,1fr)"]);
  expect(declarations(narrow, ".settings")).toContainEqual(["flex-direction", "column"]);
  // The old way, a list stuck to the top of a scrolling page, is gone.
  expect(declarations(css, ".ap-list").filter(([p]) => p === "position" || p === "max-height")).toEqual([]);
  for (const page of SPLIT_PAGES)
    expect(await Bun.file(join(import.meta.dir, "..", page)).text()).toContain("page-split");
});
