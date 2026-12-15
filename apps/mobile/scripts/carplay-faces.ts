/**
 * The product's mark on the car's voice screen (docs/adr/doug-0130-carplay-voice.md): one picture per state, a few frames each,
 * drawn from the mark (src/brand/doug-icons.js) and committed under plugins/carplay/doug, which
 * the CarPlay plugin copies into the app. Apple's voice control image is 150 points at most, its animation a cycle of
 * 0.3 to 5 seconds (`CPVoiceControlState`). It shows the state, never anything of an answer.
 * Run it again after the drawing changes: `bun apps/mobile/scripts/carplay-faces.ts`.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { markWithLook } from "../src/brand/doug-icons.js";
import { CAR_FACES } from "../src/features/carplay/faces";
import { png } from "./icon-png.mjs";

const OUT = join(import.meta.dir, "../plugins/carplay/doug");
/** Points, and the scales the car's screens use. */
const SIZE = 150;
// Twice the points: what car screens are; a sharper one for the few at three times isn't worth the app's weight.
const SCALES = [2];

/** One frame: the mark grown by `scale`, moved by `dx`, over a soft glow of `glow` (0 to 1). */
function frame(look: { estado?: string; olhar?: string }, f: { scale: number; dx: number; glow: number }, id: string) {
  const s = f.scale * 0.8;
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120">',
    `<defs><filter id="${id}glow" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="9"/></filter></defs>`,
    f.glow > 0
      ? `<ellipse cx="60" cy="62" rx="40" ry="34" fill="#8e8fe0" opacity="${f.glow.toFixed(2)}" filter="url(#${id}glow)"/>`
      : "",
    `<g transform="translate(${(60 + f.dx).toFixed(2)} 60) scale(${s.toFixed(4)}) translate(-50 -46)">${markWithLook(look.olhar ?? look.estado ?? "normal")}</g>`,
    "</svg>",
  ].join("");
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
for (const [state, face] of Object.entries(CAR_FACES))
  face.frames.forEach((f, i) => {
    const svg = frame(f.look ?? face.look, f, `c${state}${i}`);
    for (const scale of SCALES)
      writeFileSync(join(OUT, `doug-car-${state}-${i}@${scale}x.png`), png(svg, SIZE * scale));
  });
console.log(readdirSync(OUT).length, "files in", OUT);
