import { describe, expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import path from "node:path";

import {
  blockGap,
  fitTableColumns,
  TABLE_LINK_MAX,
  TABLE_LINK_MIN,
  TABLE_TEXT_MIN,
  TEXT_RHYTHM,
} from "../../src/features/chat/logic";

const MOBILE_ROOT = path.resolve(import.meta.dir, "../..");

function readMobile(rel: string) {
  return readFile(path.join(MOBILE_ROOT, rel), "utf8");
}

describe("fitTableColumns", () => {
  test("returns empty without scrolling when given no columns", () => {
    expect(fitTableColumns([], [], 320)).toEqual({ widths: [], scrolls: false });
  });

  test("keeps columns within the frame without horizontal scrolling when they fit", () => {
    const result = fitTableColumns([80, 90], ["text", "number"], 300);
    expect(result.scrolls).toBe(false);
    expect(result.widths).toHaveLength(2);
    expect(result.widths[0]).toBeGreaterThanOrEqual(80);
    expect(result.widths[1]).toBeGreaterThanOrEqual(90);
    expect(result.widths.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(300);
  });

  test("scrolls horizontally when wide columns exceed frame and clamps link/text bounds", () => {
    const result = fitTableColumns([240, 260, 100], ["text", "link", "number"], 320);
    expect(result.scrolls).toBe(true);
    expect(result.widths[0]).toBeGreaterThanOrEqual(TABLE_TEXT_MIN);
    expect(result.widths[1]).toBeLessThanOrEqual(TABLE_LINK_MAX);
    expect(result.widths[1]).toBeGreaterThanOrEqual(TABLE_LINK_MIN);
    expect(result.widths.reduce((a, b) => a + b, 0)).toBeGreaterThan(320);
  });

  test("respects fontScale when sizing minimums", () => {
    const base = fitTableColumns([60, 220], ["index", "text"], 200, 1);
    const scaled = fitTableColumns([60, 220], ["index", "text"], 200, 1.5);
    expect(scaled.widths[1]).toBeGreaterThanOrEqual(base.widths[1]);
  });
});

describe("TEXT_RHYTHM and blockGap", () => {
  test("computes spacing between adjacent markdown blocks", () => {
    expect(blockGap(undefined, "paragraph")).toBe(0);
    expect(blockGap("paragraph", "paragraph")).toBe(TEXT_RHYTHM.block);
    expect(blockGap("paragraph", "bullet")).toBe(TEXT_RHYTHM.intoList);
    expect(blockGap("bullet", "bullet")).toBe(TEXT_RHYTHM.item);
    expect(blockGap("paragraph", "heading")).toBe(TEXT_RHYTHM.heading);
    expect(blockGap("heading", "paragraph")).toBe(TEXT_RHYTHM.underHeading);
  });
});

describe("mobile table card, scroller, and message rhythm invariants", () => {
  test("TableCard provides TSV copy, row collapsing, full-screen route, and free orientation unlock", async () => {
    const card = await readMobile("src/features/chat/TableCard.tsx");
    expect(card).toContain('<CopyButton text={tsv} label={t("mobile.table.copy")} />');
    expect(card).toContain("<FullScreenButton onPress={open} />");
    expect(card).toContain("rows.slice(0, TABLE_PREVIEW_ROWS)");
    expect(card).toContain("ScreenOrientation.OrientationLock.DEFAULT");
    expect(card).toContain("ScreenOrientation.OrientationLock.PORTRAIT_UP");
  });
});
