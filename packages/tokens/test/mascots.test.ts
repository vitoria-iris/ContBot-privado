import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import path from "node:path";
import { defaultMascotShape, MASCOT_DEFAULT_COLORS, MASCOT_NAMES, MASCOT_PALETTE, MASCOT_SHAPES } from "../src/look";

const pictures = path.join(import.meta.dir, "../../../apps/web/public/mascotes");

test("ten mascots to pick from, each once, with a name, a color and every picture the apps draw it from", () => {
  expect(MASCOT_SHAPES).toHaveLength(10);
  expect(new Set(MASCOT_SHAPES).size).toBe(10);
  expect(new Set(Object.values(MASCOT_NAMES)).size).toBe(10);
  expect(new Set(Object.values(MASCOT_DEFAULT_COLORS)).size).toBe(10);
  expect(MASCOT_PALETTE).toHaveLength(9);
  for (const shape of MASCOT_SHAPES) {
    const felt = shape === "arco-iris" ? [1, 2, 3, 4].map((n) => `-textura-${n}`) : ["-textura"];
    for (const part of ["", "-mini", "-detalhes", ...felt])
      expect(existsSync(path.join(pictures, shape, `${shape}${part}.png`)), `${shape}${part}.png`).toBe(true);
  }
});

test("an agent nobody picked a mascot for keeps the face it had when the list was shorter", () => {
  const before = { vitalina: "nuvem", conto: "gota", pils: "triangulo", lia: "quadrado", rosa: "pentagono" };
  for (const [seed, shape] of Object.entries(before)) expect(defaultMascotShape(seed)).toBe(shape as never);
  expect(defaultMascotShape("conto", true)).toBe("arco-iris");
  for (let i = 0; i < 500; i++) expect(["circulo", "losango", "estrela"]).not.toContain(defaultMascotShape(`a${i}`));
});
