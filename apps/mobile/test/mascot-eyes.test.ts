import { expect, test } from "bun:test";
import { MASCOT_SHAPES } from "@contobot/tokens/look";
import { mascotArt } from "../src/agent/mascot";

test("on the phone too, the color picks every form's eyes", () => {
  for (const shape of MASCOT_SHAPES) {
    expect(mascotArt(shape, "#fff1a8").details).toBe(`/mascotes/${shape}/${shape}-olhos-pretos.png`);
    expect(mascotArt(shape, "#14213d").details).toBe(`/mascotes/${shape}/${shape}-olhos-brancos.png`);
  }
});
