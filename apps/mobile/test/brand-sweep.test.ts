import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { mascotFor } from "../src/agent/mascot";
import { svgDoBot } from "../src/brand/bots";
import { CONTOBOT_MARK, markWithLook } from "../src/brand/doug-icons.js";
import type { featureKeysEn } from "../src/features/i18n/keys.en";
import { FEATURES } from "../src/features/i18n/locales";
import type { mobileEn } from "../src/i18n/keys.en";
import { withMobileKeys } from "../src/i18n/merge";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8");

test("the right hand's still face is the product's mark in every state", () => {
  const arches = CONTOBOT_MARK.replace(/<ellipse[^>]*\/>/g, "").trim();
  for (const estado of ["ok", "trabalhando", "pedindo", "terminou", "dormindo"] as const) {
    const svg = svgDoBot({ bot: "doug", tamanho: 96, estado });
    expect(svg).toContain(arches.slice(0, 80));
    expect(svg).not.toContain("linearGradient");
  }
  expect(markWithLook("dormindo")).not.toBe(CONTOBOT_MARK);
});

test("the right hand's face on the phone is the felt rainbow, never the kit's green head", () => {
  expect(mascotFor({ handle: "ana", builtin: "right_hand" }).shape).toBe("arco-iris");
  expect(mascotFor({ name: "ContoBot" }).shape).toBe("arco-iris");
  expect(read("src/agent/AgentAvatar.tsx")).toContain("<Mascote forma={mascot.shape}");
});

test("native words name this product", () => {
  for (const file of ["targets/live-activity/ContoTalk.xcstrings", "plugins/carplay/words.json"])
    expect(read(file)).not.toContain("DougBot");
});

test("welcome uses the build name on both screen sizes and in shared strings", () => {
  const screen = read("src/features/auth/WhereChoice.tsx");
  expect(screen).toContain("accessibilityLabel={BRAND_NAME}");
  expect(screen).not.toContain("Doug");
  for (const [locale, extra] of Object.entries(FEATURES)) {
    const resources = withMobileKeys({ [locale]: { translation: { title: "DougBot" } } }, { [locale]: extra });
    const strings = resources[locale]?.translation;
    expect(strings?.title).toBe("ContoBot");
    const mobile = strings?.mobile as typeof mobileEn & typeof featureKeysEn;
    expect(mobile.auth.where.title).toContain("ContoBot");
    expect(mobile.brand.basedOn).toContain("agentes.chat");
    expect(mobile.brand.basedOn).toContain("Codari Global, LLC");
    expect(mobile.brand.basedOn).not.toContain("DougBot");
    const copy = JSON.stringify(mobile, (key, value) => (key === "basedOn" ? undefined : value));
    expect(copy).not.toMatch(/":\s*"[^"]*Doug/);
  }
});
