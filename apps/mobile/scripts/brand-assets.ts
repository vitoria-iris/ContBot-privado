// Regenerate the store, launcher, splash and notification bitmaps with Bun.
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { CONTOBOT_MARK, iconSvg, SHIPPED_ICON } from "../src/brand/doug-icons.js";
import { opaquePng, png } from "./icon-png.mjs";

const out = join(import.meta.dir, "..", "assets", "images");

// The icon, opaque and square (the system rounds it), in iOS's three appearances, drawn as the app icons are
// (src/brand/doug-icons.js, the shipped one): by day his black head on the green glass; by night his head in green
// glass lighting the stage; tinted, the night's picture in greys.
const S = 1024;
const night = { ...SHIPPED_ICON, ground: "night" as const };
writeFileSync(join(out, "icon.png"), opaquePng(iconSvg(SHIPPED_ICON), S));
writeFileSync(join(out, "icon-dark.png"), opaquePng(iconSvg(night), S));
writeFileSync(join(out, "icon-tinted.png"), opaquePng(iconSvg(night, "tinted"), S, true));
// Android adaptive icon: the green glass behind, his head in front inside the safe circle (61% of the side), and
// the one-colour layer a themed home screen tints.
writeFileSync(join(out, "adaptive-icon-background.png"), opaquePng(iconSvg(SHIPPED_ICON, "back"), S));
writeFileSync(join(out, "adaptive-icon.png"), png(iconSvg(SHIPPED_ICON, "front"), S));
writeFileSync(join(out, "adaptive-icon-monochrome.png"), png(iconSvg(SHIPPED_ICON, "mono"), S));
const splash = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -8 100 100">${CONTOBOT_MARK}</svg>`;
writeFileSync(join(out, "splash-icon.png"), png(splash, 512));
writeFileSync(join(out, "notification-icon.png"), png(iconSvg(SHIPPED_ICON, "mono"), 96));
