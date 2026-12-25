import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { Avatar } from "../src/components/Avatar";
import { MASCOT_SHAPES, Mascote } from "../src/components/Mascote";

const web = path.join(import.meta.dir, "../../../apps/web/public");
const picturesOf = (html: string) => [
  ...new Set([...html.matchAll(/\/mascotes\/[\w/-]+\.(?:webp|png)/g)].map((m) => m[0])),
];

test("a mascot downloads the picture of the size it is drawn at, whatever its color", () => {
  const ends = (px: number, cor?: string) => [
    ...new Set(
      picturesOf(renderToStaticMarkup(<Mascote forma="gota" cor={cor} tamanho={px} />)).map((p) =>
        p.replace("/mascotes/gota/gota", ""),
      ),
    ),
  ];
  expect(ends(24)).toEqual(["-mini-192.webp"]);
  expect(ends(36)).toEqual(["-192.webp"]);
  expect(ends(48)).toEqual(["-192.webp"]);
  expect(ends(56)).toEqual(["-384.webp"]);
  expect(ends(88)).toEqual(["-384.webp"]);
  expect(ends(112)).toEqual([".png"]);
  expect(ends(200)).toEqual([".png"]);
  expect(ends(24, "#14213d")).toEqual(["-textura-192.webp", "-olhos-brancos-192.webp"]);
  expect(ends(56, "#fff1a8")).toEqual(["-textura-384.webp", "-olhos-pretos-384.webp"]);
  expect(ends(200, "#fff1a8")).toEqual(["-textura.png", "-olhos-pretos.png"]);
});

test("with no size known, the full render", () => {
  expect(picturesOf(renderToStaticMarkup(<Mascote forma="gota" tamanho="fill" />))).toEqual([
    "/mascotes/gota/gota.png",
  ]);
});

test("every picture any form asks for at any size and color is there", () => {
  for (const forma of MASCOT_SHAPES)
    for (const cor of [undefined, "#fff1a8", "#14213d"])
      for (const px of [16, 31, 32, 48, 49, 96, 97])
        for (const file of picturesOf(renderToStaticMarkup(<Mascote forma={forma} cor={cor} tamanho={px} />)))
          expect(existsSync(path.join(web, file)), file).toBe(true);
});

test("no agent's avatar in a list or a chat asks for a 1024 px picture", () => {
  for (const size of ["xs", "sm", "md", "lg"] as const)
    for (const mascotColor of [undefined, "#14213d"] as const) {
      const files = picturesOf(
        renderToStaticMarkup(
          <Avatar kind="agent" name="Theo" size={size} appearance={{ mascot: "nuvem", mascotColor }} />,
        ),
      );
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) expect(file, size).toEndWith(".webp");
    }
});
