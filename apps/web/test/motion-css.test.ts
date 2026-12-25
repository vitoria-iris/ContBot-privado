import { expect, test } from "bun:test";

const read = (path: string) => Bun.file(new URL(`../${path}`, import.meta.url).pathname).text();
const NO_PREFERENCE = /@media \(prefers-reduced-motion: no-preference\) \{[\s\S]*?\n\}/g;
const uncommented = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

test("with reduced motion nothing moves: every animation in the app's sheets sits in a no-preference block", async () => {
  for (const path of ["src/components/threads/threads.css", "src/layout.css"]) {
    const outside = uncommented(await read(path)).replace(NO_PREFERENCE, "");
    const moving = [...outside.matchAll(/\banimation(-name)?:\s*([^;]+);/g)].filter(([, , v]) => v?.trim() !== "none");
    expect({ path, moving: moving.map(([d]) => d) }).toEqual({ path, moving: [] });
  }
});
