import { expect, test } from "bun:test";
// The command line's logo lives in the MIT setup package: it keeps a 12×12 copy of apps/web/public/contobot.svg.
import { LOGO_MARK } from "../../setup/src/term";

/** Classifies a point on contobot.svg's 100×84 viewBox: 0–3 rainbow arches, w eyes, . background. */
function pixel(px: number, py: number): string {
  if (py > 80) return ".";
  if (((px - 44.8) / 2.8) ** 2 + ((py - 63) / 3.5) ** 2 <= 1) return "w";
  if (((px - 55.2) / 2.8) ** 2 + ((py - 63) / 3.5) ** 2 <= 1) return "w";
  const dx = Math.abs(px - 50);
  const d = py <= 58 ? Math.hypot(px - 50, py - 58) : dx;
  if (d <= 15) return "3";
  if (d >= 17 && d <= 24) return "2";
  if (d >= 26 && d <= 35) return "1";
  if (d >= 37 && d <= 46) return "0";
  return ".";
}

test("the command line's logo is the ContoBot rainbow: contobot.svg's arches and eyes on a 12×12 grid", () => {
  const n = 12;
  const side = 92 / n;
  const left = 50 - (n / 2) * side;
  const top = 46 - (n / 2) * side;
  const grid = Array.from({ length: n }, (_, gy) =>
    Array.from({ length: n }, (_, gx) => {
      const counts: Record<string, number> = { ".": 0, "0": 0, "1": 0, "2": 0, "3": 0, w: 0 };
      for (let a = 0; a < 6; a++)
        for (let b = 0; b < 6; b++) {
          const px = left + (gx + (a + 0.5) / 6) * side;
          const py = top + (gy + (b + 0.5) / 6) * side;
          counts[pixel(px, py)] = (counts[pixel(px, py)] ?? 0) + 1;
        }
      if ((counts.w ?? 0) >= 6) return "w";
      const best = ["0", "1", "2", "3"].reduce((a, b) => ((counts[b] ?? 0) > (counts[a] ?? 0) ? b : a));
      return (counts[best] ?? 0) >= 10 ? best : ".";
    }).join(""),
  );
  expect(LOGO_MARK).toEqual(grid);
});
