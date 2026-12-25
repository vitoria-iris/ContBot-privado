import { describe, expect, test } from "bun:test";
import { OPTION_ROW } from "../../src/ui/option-row";

describe("OptionRow (#46, A11)", () => {
  test("the web's numbers on touch: a face of 24, 10 above and below it, a one-line row of 44", () => {
    expect(OPTION_ROW).toEqual({ face: 24, pad: 10, height: 44 });
    expect(OPTION_ROW.face + 2 * OPTION_ROW.pad).toBe(OPTION_ROW.height);
  });
});
