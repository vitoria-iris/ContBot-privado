/**
 * Each mascot's eyes in both tones, `{forma}-olhos-pretos.png` and `{forma}-olhos-brancos.png`, so the felt color picks
 * them (`mascotEyes`), not the form. No new art: the form's own tone is its `{forma}-detalhes.png`; the other is the
 * delivered eyes of a form that has it (Pentágono's white, Nuvem's black) laid where this form's eyes are. A finished
 * render whose baked eyes are not its default color's tone gets them laid over too.
 * The small WebPs the web app draws come from these pictures, so they are made again at the end (`mascot-small.ts`).
 *
 * `bun scripts/mascot-eyes.ts`
 */
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  MASCOT_DEFAULT_COLORS,
  MASCOT_SHAPES,
  type MascotEyes,
  type MascotShape,
  mascotEyes,
} from "../packages/tokens/src/look";
import { decodePng, encodePng, type Picture } from "./lib/png";
import { writeSmallPictures } from "./mascot-small";

const root = path.join(import.meta.dir, "..");
const served = path.join(root, "apps/web/public/mascotes");
const delivered = path.join(root, "design/mascotes");
const cover = path.join(root, "apps/desktop/src/cover/mascotes");

const file = (dir: string, shape: MascotShape, part: string) => path.join(dir, shape, `${shape}${part}.png`);
const read = (shape: MascotShape, part: string) => decodePng(readFileSync(file(served, shape, part)));

/** The tone each form's delivered eyes have. */
const artEyes = (shape: MascotShape): MascotEyes => (shape === "pentagono" ? "brancos" : "pretos");

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The two eyes in a details layer: its two largest colorless shapes (the Hexágono's sparkles are gold), left first. */
export function eyeBoxes({ width, height, data }: Picture): [Box, Box] {
  const solid = (i: number) => {
    const [r = 0, g = 0, b = 0, a = 0] = data.subarray(i * 4, i * 4 + 4);
    return a > 128 && Math.max(r, g, b) - Math.min(r, g, b) < 60;
  };
  const seen = new Uint8Array(width * height);
  const found: (Box & { area: number })[] = [];
  for (let start = 0; start < width * height; start++) {
    if (seen[start] || !solid(start)) continue;
    let [x0, y0, x1, y1, area] = [width, height, 0, 0, 0];
    const todo = [start];
    seen[start] = 1;
    while (todo.length) {
      const i = todo.pop() as number;
      const [x, y] = [i % width, Math.floor(i / width)];
      [x0, y0, x1, y1, area] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y), area + 1];
      for (const n of [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width])
        if (n >= 0 && n < width * height && !seen[n] && solid(n)) {
          seen[n] = 1;
          todo.push(n);
        }
    }
    found.push({ x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1, area });
  }
  const [a, b] = found.sort((p, q) => q.area - p.area);
  if (!a || !b) throw new Error("no eyes found");
  return a.x < b.x ? [a, b] : [b, a];
}

/** The soft edge and shadow around an eye, as a part of its width. */
const MARGIN = 0.2;

const grown = (b: Box, by: number): Box => {
  const m = Math.round(b.w * by);
  return { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m };
};

/** Lays `from`'s box of `art` over `to`'s box of `on` (bilinear, premultiplied alpha). */
function lay(on: Picture, to: Box, art: Picture, from: Box) {
  for (let y = 0; y < to.h; y++) {
    for (let x = 0; x < to.w; x++) {
      const sx = from.x + ((x + 0.5) * from.w) / to.w - 0.5;
      const sy = from.y + ((y + 0.5) * from.h) / to.h - 0.5;
      const sum = [0, 0, 0, 0];
      for (const dy of [0, 1]) {
        for (const dx of [0, 1]) {
          const [px, py] = [Math.floor(sx) + dx, Math.floor(sy) + dy];
          const weight = (1 - Math.abs(sx - px)) * (1 - Math.abs(sy - py));
          const i = (py * art.width + px) * 4;
          const alpha = ((art.data[i + 3] ?? 0) / 255) * weight;
          for (let c = 0; c < 3; c++) sum[c] = (sum[c] ?? 0) + (art.data[i + c] ?? 0) * alpha;
          sum[3] = (sum[3] ?? 0) + alpha;
        }
      }
      const at = ((to.y + y) * on.width + to.x + x) * 4;
      const alpha = sum[3] ?? 0;
      const under = ((on.data[at + 3] ?? 0) / 255) * (1 - alpha);
      const out = alpha + under;
      if (out === 0) continue;
      for (let c = 0; c < 3; c++) on.data[at + c] = Math.round(((sum[c] ?? 0) + (on.data[at + c] ?? 0) * under) / out);
      on.data[at + 3] = Math.round(out * 255);
    }
  }
}

function clear(on: Picture, box: Box) {
  for (let y = box.y; y < box.y + box.h; y++)
    on.data.fill(0, (y * on.width + box.x) * 4, (y * on.width + box.x + box.w) * 4);
}

if (import.meta.main) {
  const donors = { brancos: read("pentagono", "-detalhes"), pretos: read("nuvem", "-detalhes") };
  for (const shape of MASCOT_SHAPES) {
    const own = read(shape, "-detalhes");
    const eyes = eyeBoxes(own);
    for (const tone of ["pretos", "brancos"] as const) {
      const part = `-olhos-${tone}`;
      if (tone === artEyes(shape)) copyFileSync(file(served, shape, "-detalhes"), file(served, shape, part));
      else {
        const art = donors[tone];
        const sprites = eyeBoxes(art);
        const layer = { ...own, data: own.data.slice() };
        eyes.forEach((eye, i) => {
          clear(layer, grown(eye, MARGIN));
          lay(layer, grown(eye, MARGIN), art, grown(sprites[i] as Box, MARGIN));
        });
        writeFileSync(file(served, shape, part), encodePng(layer));
      }
      if (existsSync(file(delivered, shape, "-detalhes")))
        copyFileSync(file(served, shape, part), file(delivered, shape, part));
    }

    const tone = mascotEyes(MASCOT_DEFAULT_COLORS[shape]);
    if (tone === artEyes(shape)) continue;
    const art = donors[tone];
    const sprites = eyeBoxes(art);
    for (const part of ["", "-mini"]) {
      const render = read(shape, part);
      const scale = render.width / own.width;
      eyes.forEach((eye, i) => {
        // A little larger than the eye it covers, so no edge of the old one shows around it.
        const to = grown(eye, MARGIN + 0.04);
        const at = { x: to.x * scale, y: to.y * scale, w: to.w * scale, h: to.h * scale };
        const whole = { x: Math.round(at.x), y: Math.round(at.y), w: Math.round(at.w), h: Math.round(at.h) };
        lay(render, whole, art, grown(sprites[i] as Box, MARGIN));
      });
      writeFileSync(file(served, shape, part), encodePng(render));
      if (existsSync(file(delivered, shape, part)))
        copyFileSync(file(served, shape, part), file(delivered, shape, part));
    }
    const copy = path.join(cover, `${shape}.png`);
    if (existsSync(copy)) copyFileSync(file(served, shape, "-mini"), copy);
  }
  await writeSmallPictures();
}
