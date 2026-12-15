import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { svgDoBot } from "../src/brand/bots";
import { CONTBOT_MARK, markWithLook } from "../src/brand/doug-icons.js";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8");

test("the right hand's still face is the product's mark in every state", () => {
  const arches = CONTBOT_MARK.replace(/<ellipse[^>]*\/>/g, "").trim();
  for (const estado of ["ok", "trabalhando", "pedindo", "terminou", "dormindo"] as const) {
    const svg = svgDoBot({ bot: "doug", tamanho: 96, estado });
    expect(svg).toContain(arches.slice(0, 80));
    expect(svg).not.toContain("linearGradient");
  }
  expect(markWithLook("dormindo")).not.toBe(CONTBOT_MARK);
});

test("the right hand's face on the phone is the felt rainbow, never the kit's green head", () => {
  expect(read("src/agent/AgentAvatar.tsx")).toMatch(/bot\.bot === "doug" \? \([\s\S]*?<Mascote forma="arco-iris"/);
});

test("native words name this product", () => {
  for (const file of ["targets/live-activity/DougTalk.xcstrings", "plugins/carplay/words.json"])
    expect(read(file)).not.toContain("DougBot");
});
