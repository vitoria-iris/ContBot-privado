import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { decodePng, type Picture } from "../../../scripts/lib/png";
import { eyeBoxes } from "../../../scripts/mascot-eyes";
import { MASCOT_DEFAULT_COLORS, MASCOT_SHAPES, type MascotEyes, type MascotShape, mascotEyes } from "../src/look";

const pictures = path.join(import.meta.dir, "../../../apps/web/public/mascotes");
const read = (shape: MascotShape, part: string) =>
  decodePng(readFileSync(path.join(pictures, shape, `${shape}${part}.png`)));

/** The tone at the middle of each eye: the median brightness of the box's inner half. */
function tones({ width, data }: Picture, boxes: ReturnType<typeof eyeBoxes>, scale = 1): MascotEyes[] {
  return boxes.map((b) => {
    const seen: number[] = [];
    for (let y = Math.round((b.y + b.h / 4) * scale); y < (b.y + (b.h * 3) / 4) * scale; y++)
      for (let x = Math.round((b.x + b.w / 4) * scale); x < (b.x + (b.w * 3) / 4) * scale; x++) {
        const i = (y * width + x) * 4;
        seen.push(((data[i] ?? 0) + (data[i + 1] ?? 0) + (data[i + 2] ?? 0)) / 3);
      }
    seen.sort((a, b) => a - b);
    return (seen[seen.length >> 1] ?? 0) > 128 ? "brancos" : "pretos";
  });
}

test("light felt takes black eyes, dark felt white ones", () => {
  for (const light of ["#ffffff", "#fec335", "#fab21d", "#f2836b", "#8c8dee", "#0ca49c", "#F33B7C"])
    expect(mascotEyes(light), light).toBe("pretos");
  for (const dark of ["#000000", "#101418", "#3d4c5c", "#7b49d6", "#744dc7", "#1a237e"])
    expect(mascotEyes(dark), dark).toBe("brancos");
  expect(mascotEyes("lilac")).toBe("pretos");
});

test("every form has its eyes in both tones, where its delivered eyes are", () => {
  for (const shape of MASCOT_SHAPES) {
    const own = eyeBoxes(read(shape, "-detalhes"));
    for (const tone of ["pretos", "brancos"] as const) {
      const layer = read(shape, `-olhos-${tone}`);
      expect(tones(layer, own), `${shape} ${tone}`).toEqual([tone, tone]);
      eyeBoxes(layer).forEach((box, i) => {
        const at = own[i] as (typeof own)[number];
        expect(Math.abs(box.x + box.w / 2 - (at.x + at.w / 2)), `${shape} ${tone} x`).toBeLessThan(8);
        expect(Math.abs(box.y + box.h / 2 - (at.y + at.h / 2)), `${shape} ${tone} y`).toBeLessThan(8);
      });
    }
  }
});

test("every finished render has the eyes its default color asks for", () => {
  for (const shape of MASCOT_SHAPES) {
    const boxes = eyeBoxes(read(shape, "-detalhes"));
    const tone = mascotEyes(MASCOT_DEFAULT_COLORS[shape]);
    expect(tones(read(shape, ""), boxes), shape).toEqual([tone, tone]);
    expect(tones(read(shape, "-mini"), boxes, 0.25), `${shape} mini`).toEqual([tone, tone]);
  }
});
