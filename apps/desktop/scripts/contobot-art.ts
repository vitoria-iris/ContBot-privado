import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { BRAND_NAME } from "@contobot/i18n/brand";
import { Resvg } from "@resvg/resvg-js";

const mark = readFileSync("../web/public/contobot.svg", "utf8")
  .replace(/^<svg[^>]*>/, "")
  .replace(/<\/svg>\s*$/, "");
function draw(file: string, w: number, h: number, body: string, scale = 1) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
  writeFileSync(file, new Resvg(svg, { fitTo: { mode: "zoom", value: scale } }).render().asPng());
}
mkdirSync("build/dmg", { recursive: true });
const background = `<rect width="720" height="500" fill="#fffaf0"/><g transform="translate(308 39)">${mark}</g>
<text x="360" y="175" text-anchor="middle" font-family="Helvetica Neue" font-size="44" font-weight="bold" fill="#0b2426">${BRAND_NAME}</text>
<path d="M312 312h96m-24-24 24 24-24 24" fill="none" stroke="#198575" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>`;
draw("build/dmg/background.png", 720, 500, background);
draw("build/dmg/background@2x.png", 720, 500, background, 2);
const tiff = Bun.spawnSync([
  "tiffutil",
  "-cathidpicheck",
  "build/dmg/background.png",
  "build/dmg/background@2x.png",
  "-out",
  "build/dmg/background.tiff",
]);
if (tiff.exitCode !== 0) throw new Error("Falha ao criar a arte do DMG");
