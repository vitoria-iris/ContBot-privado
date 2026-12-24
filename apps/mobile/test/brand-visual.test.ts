import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { loadStrings } from "@contobot/i18n/load";
import { LOCALE_CODES } from "@contobot/i18n/locale";
import { MASCOT_SHAPES, mascotOf } from "@contobot/tokens/look";
import { FEATURES } from "../src/features/i18n/locales";
import { botColor } from "../src/features/shared/bot-color";
import { agentLook } from "../src/features/shared/logic";
import { withMobileKeys } from "../src/i18n/merge";
import { contrastRatio } from "../src/lib/nav";
import { glassLook } from "../src/ui/glass-look";
import { appColors } from "../src/ui/palette";

const root = join(import.meta.dir, "..");
const read = (file: string) => readFileSync(join(root, file), "utf8");
const oldName = /doug/i;

test("the phone's actions, stages and selected bubbles follow the ContoBot design tokens", () => {
  const css = read("../../packages/ui/src/styles/contobot-tokens.css");
  for (const scheme of ["light", "dark"] as const) {
    const block = css.split(`[data-theme="${scheme}"] {`)[1]?.split("}")[0] ?? "";
    const token = (key: string) => block.match(new RegExp(`--cb-${key}: (#[0-9a-f]+)`))?.[1];
    const colors = appColors(scheme);
    const button = glassLook(scheme, "green");
    expect(colors.green.toLowerCase()).toBe(token("primaria"));
    expect(colors.greenInk.toLowerCase()).toBe(token("primaria-tinta"));
    expect(colors.bg.toLowerCase()).toBe(token("trilho"));
    expect(colors.bubble.toLowerCase()).toBe(token("primaria-suave"));
    expect(button.solid).toBe(colors.green);
    expect(button.ink).toBe(colors.greenInk);
    expect(contrastRatio(button.ink, button.solid)).toBeGreaterThanOrEqual(4.5);
  }
});

test("the editor, lists, sticker and activity use the same felt mascot", () => {
  const base = { handle: "rosa", name: "Rosa" };
  for (const mascot of MASCOT_SHAPES) {
    const appearance = { mascot, mascotColor: "#8a65bf" } as const;
    const look = agentLook({ ...base, appearance });
    expect(look).toMatchObject(appearance);
    expect(botColor(look)).toBe(appearance.mascotColor);
  }
  expect(botColor(agentLook(base))).toBe(mascotOf(null, base.handle).color);
  for (const file of ["agent/AgentAvatar.tsx", "agent/StickerCanvas.tsx", "features/live-activity/face.ts"]) {
    expect(read(`src/${file}`)).not.toMatch(/<BotVivoMobile|botDoAgente\(/);
  }
});

test("no legacy brand in the values the phone loads, including shared errors", async () => {
  const hits: string[] = [];
  function visit(value: unknown, key: string) {
    if (typeof value === "string") {
      // NOTICE attribution and the exact deployment variable an administrator must edit.
      if (key === "mobile.brand.basedOn") return;
      let words = key === "serverOutdated.runPinned" ? value.replaceAll("DOUGBOT_IMAGE", "") : value;
      // The MCP server's name a person types in Claude Code or T3 Code: renaming it would break their setup.
      if (/^apps\.(dialog\.(claudeCode\.step2|t3code\.signIn)|consent\.error\.app_desconhecidoText)$/.test(key))
        words = words.replace(/(?<![\w.])doug(?![\w.])/g, "");
      if (oldName.test(words)) hits.push(key);
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) visit(v, key ? `${key}.${k}` : k);
    }
  }
  for (const locale of LOCALE_CODES) {
    const shared = await loadStrings[locale]();
    const merged = withMobileKeys({ [locale]: { translation: shared } }, { [locale]: FEATURES[locale] });
    visit(merged[locale]?.translation, "");
  }
  expect([...new Set(hits)]).toEqual([]);
});

test("no upstream lime in native resources, the app, or Skia shaders", () => {
  // The legacy drawing library supplies eye paths and color mixing only. No screen may render its head.
  const oldColor =
    /#(?:ff)?(?:9cfa05|c5ff52|84e407|b8fa32|b8ff33|b8f74a|336b00|3e6b00|7fd800|bff36a)|156,\s*250,\s*5\b|182,\s*242,\s*62\b|62,\s*107,\s*0\b|0\.612,\s*0\.980?,\s*0\.020?|0x9C \/ 255, green: 0xFA/i;
  const hits = [];
  const files = new Bun.Glob("{src,app,plugins,modules,targets}/**/*.{js,ts,tsx,kt,swift,xml}");
  for (const file of ["app.config.ts", ...files.scanSync({ cwd: root })]) {
    if (file === "src/brand/dougbot-avatar.js") continue;
    const source = read(file).replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
    if (oldColor.test(source) || /DougBot\.avatar\(/.test(source)) hits.push(file);
  }
  expect(hits.sort()).toEqual([]);
});
