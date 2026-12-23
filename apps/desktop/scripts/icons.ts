// Generate the tray, Dock, taskbar and installer icons from the same mark as Expo.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { png, rounded } from "../../mobile/scripts/icon-png.mjs";
import { CONTOBOT_MARK, iconSvg, READY_ICONS, SHIPPED_ICON } from "../../mobile/src/brand/doug-icons.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const mono = CONTOBOT_MARK.replace(/fill="#[a-f0-9]+"/g, 'fill="black"')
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
function trayPng(state: keyof typeof states) {
  const path = states[state];
  const body = `<g transform="translate(0 9) scale(${path ? 0.68 : 1})">${mono}</g>`;
  const status = path ? `<path d="${path}" fill="none" stroke="black" stroke-width="8" stroke-linecap="round"/>` : "";
  return png(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">${body}${status}</svg>`, 36);
}

function trayColorPng(): Uint8Array {
  return png(rounded(iconSvg({ ...SHIPPED_ICON, pose: "peek" })), 64);
}

/**
 * An icon in macOS's shape: its square on Apple's grid (824 of 1024, corners of 185) with the shadow under it, the
 * margin all round transparent.
 */
function macSvg(icon: (typeof READY_ICONS)[keyof typeof READY_ICONS]["light"]): string {
  const inner = iconSvg(icon)
    .replace(/^<svg[^>]*>/, "")
    .replace(/<\/svg>$/, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs><filter id="mcs" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter><clipPath id="mcc"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath></defs><rect x="100" y="112" width="824" height="824" rx="185" fill="#000" opacity=".3" filter="url(#mcs)"/><g clip-path="url(#mcc)"><g transform="translate(100 100) scale(${824 / 1024})">${inner}</g></g></svg>`;
}

function appIcons(): {
  master: Uint8Array;
  tile: Uint8Array;
  dock: Map<string, Uint8Array>;
  window: Map<string, Uint8Array>;
} {
  const dock = new Map<string, Uint8Array>();
  const window = new Map<string, Uint8Array>();
  const ids = Object.keys(READY_ICONS) as (keyof typeof READY_ICONS)[];
  for (const id of ids) {
    const { light } = READY_ICONS[id];
    dock.set(id, png(macSvg(light), 512));
    window.set(id, png(rounded(iconSvg(light)), 256));
  }
  return { master: png(macSvg(SHIPPED_ICON), 1024), tile: png(rounded(iconSvg(SHIPPED_ICON)), 1024), dock, window };
}

/* ---------- Write ---------- */

const trayDir = join(root, "resources", "icons", "tray");
mkdirSync(trayDir, { recursive: true });
for (const state of ["idle", "working", "paused", "offline", "update", "browsing", "needs"] as const) {
  writeFileSync(join(trayDir, `${state}.png`), trayPng(state));
}
writeFileSync(join(trayDir, "color.png"), trayColorPng());
const icons = appIcons();
const buildDir = join(root, "build", "icons");
mkdirSync(buildDir, { recursive: true });
writeFileSync(join(buildDir, "app-icon.png"), icons.master);
writeFileSync(join(buildDir, "app-icon-tile.png"), icons.tile);
const appDir = join(root, "resources", "icons", "app");
mkdirSync(appDir, { recursive: true });
for (const [id, bytes] of icons.dock) writeFileSync(join(appDir, `${id}.png`), bytes);
for (const [id, bytes] of icons.window) writeFileSync(join(appDir, `${id}-tile.png`), bytes);
console.log(
  `icons: tray (7 states and the color one), app-icon.png, app-icon-tile.png and ${icons.dock.size} app icons written`,
);
