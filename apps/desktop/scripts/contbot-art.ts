import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { BRAND_NAME } from "@dougbot/i18n/brand";
import { Resvg } from "@resvg/resvg-js";

const mark = readFileSync("../web/public/contbot.svg", "utf8")
  .replace(/^<svg[^>]*>/, "")
  .replace(/<\/svg>\s*$/, "");
function draw(file: string, w: number, h: number, body: string, scale = 1) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
  writeFileSync(file, new Resvg(svg, { fitTo: { mode: "zoom", value: scale } }).render().asPng());
}
const tile = `<rect x="96" y="104" width="832" height="832" rx="188" fill="#0b2426" opacity=".16"/><rect x="96" y="94" width="832" height="832" rx="188" fill="#fffaf0"/><g transform="translate(172 212) scale(6.8)">${mark}</g>`;
for (const [path, size] of [
  ["build/icons/app-icon.png", 1024],
  ["build/icons/app-icon-tile.png", 1024],
  ["resources/icons/app/night.png", 512],
  ["resources/icons/app/night-tile.png", 256],
  ["resources/icons/tray/color.png", 64],
] as const)
  draw(path, 1024, 1024, tile, size / 1024);
const mono = mark
  .replace(/fill="#[a-f0-9]+"/g, 'fill="black"')
  .replace(/<ellipse[^>]*\/>/g, "")
  .replace(/<path fill="black" d="M35[^>]*\/>/, "");
const states = {
  idle: "",
  paused: "M75 64v22m14-22v22",
  offline: "M69 65l18 18m0-18L69 83",
  working: "M65 77l9 9 17-22",
  needs: "M80 61v13m0 12v1",
  update: "M79 88V62m-12 12 12-12 12 12",
  browsing: "M70 62h20v20H70z",
};
for (const [state, path] of Object.entries(states)) {
  draw(
    `resources/icons/tray/${state}.png`,
    100,
    100,
    `<g transform="translate(0 9) scale(${path ? 0.68 : 1})">${mono}</g><path d="${path}" fill="none" stroke="black" stroke-width="8" stroke-linecap="round"/>`,
    0.4,
  );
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
