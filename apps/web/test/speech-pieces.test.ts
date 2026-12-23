import { expect, test } from "bun:test";
import { cutPiece, spokenSteps } from "../src/live-voice/speech-pieces";

test("a piece ends at a full stop, once it is long enough to be worth a request", () => {
  expect(cutPiece("Sim. ")).toBeNull();
  expect(cutPiece("Sim. O relatório já está pronto. E o ")).toEqual({
    piece: "Sim. O relatório já está pronto. ",
    rest: "E o ",
  });
  expect(cutPiece("Custa US$ 0.05 por minuto e nada mais")).toBeNull();
});

test("a long stretch with no full stop is cut at a space", () => {
  const long = "palavra ".repeat(60);
  const cut = cutPiece(long);
  expect(cut?.piece.length).toBeLessThanOrEqual(281);
  expect(cut?.piece.endsWith(" ")).toBe(true);
  expect(`${cut?.piece}${cut?.rest}`).toBe(long);
});

test("the words are told across the audio's length, in order and whole", () => {
  const steps = spokenSteps(" Oi, tudo bem?", 1000);
  expect(steps.map((s) => s.text).join("")).toBe(" Oi, tudo bem?");
  expect(steps[0]?.atMs).toBe(0);
  expect(steps.at(-1)?.atMs).toBeLessThan(1000);
});
