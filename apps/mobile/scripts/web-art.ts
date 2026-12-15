/**
 * The glyph a browser notification shows in Android's status bar (`apps/web/public/push-badge.png`): the mark in one
 * color on transparent, the system tints it. The same as the phone app's own (`brand-assets.ts`).
 *
 *   cd apps/mobile && bun scripts/web-art.ts
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { Resvg } from "@resvg/resvg-js";
import { iconSvg, SHIPPED_ICON } from "../src/brand/doug-icons.js";

const out = join(import.meta.dir, "..", "..", "web", "public");
const png = (svg: string, width: number) =>
  new Resvg(svg, {
    fitTo: { mode: "width", value: width },
    font: { loadSystemFonts: false },
  })
    .render()
    .asPng();

writeFileSync(join(out, "push-badge.png"), png(iconSvg(SHIPPED_ICON, "mono"), 96));
console.log(`push-badge.png written into ${out}`);
