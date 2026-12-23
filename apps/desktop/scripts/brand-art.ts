// Shared artwork for the Windows installer and macOS disk image.

import { join } from "node:path";
import { BRAND_NAME } from "@contobot/i18n/brand";
import { Resvg } from "@resvg/resvg-js";
import { CONTOBOT_MARK } from "../../mobile/src/brand/doug-icons.js";

import { Picture } from "./pixel-art";

/** Pixels per point: everything is drawn at twice the size it shows at 100%. */
export const K = 2;
/** The brand's dark stage, and the installer's own white header. */
export const STAGE = "#0A0A0A";
export const PAPER = "#FFFFFF";

export function mark(x: number, y: number, size: number) {
  return `<g transform="translate(${x} ${y}) scale(${size / 100}) translate(0 8)">${CONTOBOT_MARK}</g>`;
}

export function name(cx: number, y: number, width: number, fill: string) {
  const size = width / 4.9;
  return `<text x="${cx}" y="${y + size}" fill="${fill}" text-anchor="middle" font-family="Onest" font-weight="bold" font-size="${size}">${BRAND_NAME}</text>`;
}

/** An SVG of `w`×`h` points on `bg`, as a picture at `k` pixels a point. */
export function picture(w: number, h: number, bg: string, body: string, k = K): Picture {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${bg}"/>${body}</svg>`;
  const img = new Resvg(svg, {
    fitTo: { mode: "width", value: w * k },
    font: {
      loadSystemFonts: false,
      fontFiles: [join(import.meta.dir, "../../../packages/engine/assets/fonts/Onest-Bold.ttf")],
    },
  }).render();
  const p = new Picture(img.width, img.height, k);
  const rgba = img.pixels;
  for (let i = 0; i < img.width * img.height; i++)
    for (let c = 0; c < 3; c++) p.px[i * 3 + c] = rgba[i * 4 + c] as number;
  return p;
}
