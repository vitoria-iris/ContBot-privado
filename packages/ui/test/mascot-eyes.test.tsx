import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MASCOT_SHAPES, Mascote } from "../src/components/Mascote";

const eyesOf = (html: string) => html.match(/-olhos-(pretos|brancos)\.png/)?.[1];

test("in any color, every form takes the eyes the color asks for, not the form's", () => {
  for (const forma of MASCOT_SHAPES) {
    expect(eyesOf(renderToStaticMarkup(<Mascote forma={forma} cor="#fff1a8" />)), `${forma} light`).toBe("pretos");
    expect(eyesOf(renderToStaticMarkup(<Mascote forma={forma} cor="#14213d" />)), `${forma} dark`).toBe("brancos");
  }
});
