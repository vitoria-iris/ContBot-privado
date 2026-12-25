/**
 * The mascots' pictures at the size the web app draws them: beside each 1024 px picture of apps/web/public/mascotes,
 * a WebP 192 px on a side (faces up to 48 px, at 4 device pixels each) and one of 384 px (up to 128 px, at 3). `Mascote`
 * picks one from the size it draws at. The 1024 px pictures stay the source, for the large drawings and the phone.
 *
 * `bun scripts/mascot-small.ts` (`scripts/mascot-eyes.ts` runs it too, after it writes the pictures these come from)
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { MASCOT_SHAPES, type MascotShape } from "../packages/tokens/src/look";

export const mascotPictures = path.join(import.meta.dir, "../apps/web/public/mascotes");

/** The size-to-look balance: above it the files grow with no difference seen at these sizes. */
const QUALITY = 85;

export interface SmallPicture {
  shape: MascotShape;
  /** The picture it is made from, and its own file, both under `mascotPictures`. */
  source: string;
  file: string;
  side: number;
}

/** Every small picture there is: the finished render, the felt and the eyes on two sides, the `-mini` on one. */
export const SMALL_PICTURES: SmallPicture[] = MASCOT_SHAPES.flatMap((shape) => {
  const felt = shape === "arco-iris" ? [1, 2, 3, 4].map((n) => `-textura-${n}`) : ["-textura"];
  const of = (part: string, side: number) => ({
    shape,
    source: `${shape}/${shape}${part}.png`,
    file: `${shape}/${shape}${part}-${side}.webp`,
    side,
  });
  return [
    of("-mini", 192),
    ...["", ...felt, "-olhos-pretos", "-olhos-brancos"].flatMap((part) => [of(part, 192), of(part, 384)]),
  ];
});

export const makeSmall = ({ source, side }: SmallPicture) =>
  new Bun.Image(readFileSync(path.join(mascotPictures, source))).resize(side, side).webp({ quality: QUALITY }).bytes();

export async function writeSmallPictures() {
  for (const picture of SMALL_PICTURES)
    writeFileSync(path.join(mascotPictures, picture.file), await makeSmall(picture));
}

if (import.meta.main) await writeSmallPictures();
