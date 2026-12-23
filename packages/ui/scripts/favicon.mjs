// Render the exported web symbols with the same PNG and ICO encoder as the other app icons.
import { readFileSync, writeFileSync } from "node:fs";
import { ico, opaquePng, png } from "../../../apps/mobile/scripts/icon-png.mjs";

const file = (name) => new URL(`../../../apps/web/public/${name}`, import.meta.url);
const small = readFileSync(file("favicon.svg"), "utf8");
const regular = readFileSync(file("contobot.svg"), "utf8").replace("0 0 100 84", "0 -8 100 100");
const icons = [16, 32].map((size) => ({ size, png: png(small, size) }));
for (const icon of icons) writeFileSync(file(`favicon-${icon.size}x${icon.size}.png`), icon.png);
writeFileSync(file("favicon.ico"), ico(icons));
const apple = regular.replace(">", '><rect y="-8" width="100" height="100" fill="#e6f4f1"/>');
writeFileSync(file("apple-touch-icon.png"), opaquePng(apple, 180));
writeFileSync(file("icon-512.png"), png(regular, 512));
