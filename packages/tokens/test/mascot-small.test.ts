import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { decodePng, type Picture } from "../../../scripts/lib/png";
import { makeSmall, mascotPictures, SMALL_PICTURES } from "../../../scripts/mascot-small";

const pixels = async (webp: Uint8Array) => decodePng(Buffer.from(await new Bun.Image(webp).png().bytes()));

/** The largest mean difference (0 to 255, each color times its alpha) of any 8 x 8 px square of two pictures. */
function worstSquare(a: Picture, b: Picture): number {
  if (a.width !== b.width || a.height !== b.height) return 255;
  const seen = (p: Picture, i: number, c: number) =>
    c === 3 ? (p.data[i + 3] ?? 0) : ((p.data[i + c] ?? 0) * (p.data[i + 3] ?? 0)) / 255;
  let worst = 0;
  for (let y = 0; y < a.height; y += 8)
    for (let x = 0; x < a.width; x += 8) {
      let sum = 0;
      for (let k = 0; k < 64; k++) {
        const i = ((y + (k >> 3)) * a.width + x + (k & 7)) * 4;
        for (let c = 0; c < 4; c++) sum += Math.abs(seen(a, i, c) - seen(b, i, c));
      }
      worst = Math.max(worst, sum / 256);
    }
  return worst;
}

test("every small picture is made from the one beside it as it is now, or `bun scripts/mascot-small.ts` was forgotten", async () => {
  for (const picture of SMALL_PICTURES) {
    const kept = readFileSync(path.join(mascotPictures, picture.file));
    const made = await makeSmall(picture);
    // The same bytes, or, from another version of the encoder, the same drawing.
    if (!kept.equals(made))
      expect(worstSquare(await pixels(kept), await pixels(made)), picture.file).toBeLessThan(6);
  }
}, 60_000);

test("the check tells a small picture of other eyes from its own", async () => {
  const of = (part: string) => {
    const p = SMALL_PICTURES.find((s) => s.file === `nuvem/nuvem${part}-192.webp`);
    if (!p) throw new Error(part);
    return makeSmall(p).then(pixels);
  };
  expect(worstSquare(await of("-olhos-pretos"), await of("-olhos-brancos"))).toBeGreaterThan(30);
});

test("the small pictures stay small, and none is left over", () => {
  for (const { file, side } of SMALL_PICTURES)
    expect(statSync(path.join(mascotPictures, file)).size, file).toBeLessThan(side === 192 ? 16_000 : 48_000);
  const kept = readdirSync(mascotPictures, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".webp"));
  expect(kept.sort()).toEqual(SMALL_PICTURES.map((s) => s.file).sort());
});
