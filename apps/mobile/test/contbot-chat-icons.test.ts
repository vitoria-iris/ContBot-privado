import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { contbotSymbol, dougFavicon } from "@dougbot/ui/brand/dougbot-files";
import { agentLook } from "../src/features/shared/logic";

const src = (path: string) => readFileSync(join(import.meta.dir, "../src", path), "utf8");

describe("ContBot icons in chat and agent loading", () => {
  test("agentLook reads saved ContBot mascot and mascotColor from agent appearance", () => {
    const look = agentLook({
      id: "a1",
      name: "Rosa",
      handle: "rosa",
      appearance: { mascot: "gota", mascotColor: "#F33B7C" },
    });
    expect(look.mascot).toBe("gota");
    expect(look.mascotColor).toBe("#f33b7c");

    const invalid = agentLook({
      id: "a2",
      name: "Mark",
      appearance: { mascot: "invalid", mascotColor: "not-a-color" },
    });
    expect(invalid.mascot).toBeUndefined();
    expect(invalid.mascotColor).toBeUndefined();
  });

  test("chat avatars, stickers, pinned card, logos, and loading face use ContBot assets", () => {
    const avatar = src("agent/AgentAvatar.tsx");
    expect(avatar).toContain("<Mascote forma={mascot.shape} cor={mascot.color} size={size} />");
    expect(avatar).not.toContain("<BotVivoMobile");

    const sticker = src("agent/StickerCanvas.tsx");
    expect(sticker).toContain("<Mascote forma={mascot.shape} cor={mascot.color} size={size} />");
    expect(sticker).not.toContain("svgDoBot");

    const logo = src("ui/DougLogo.tsx");
    expect(logo).toContain("contbotSymbol()");
    expect(logo).toContain("dougFavicon()");
    expect(logo).not.toContain("iconSvg");

    const mark = src("ui/LogoMark.tsx");
    expect(mark).toContain("<DougLogo size={size} />");
    expect(mark).not.toContain("svgDoBot");

    const face = src("ui/motion/DougFace.tsx");
    expect(face).toContain("<DougLogo size={size} />");
    expect(face).not.toContain("logoGround()");
    expect(face).not.toContain("logoFigure()");
    expect(face).not.toContain("headArt(");

    const pinned = src("features/chats/DougPinnedCard.tsx");
    expect(pinned).toContain("<DougLogo size={size} />");
    expect(pinned).not.toContain("iconSvg");

    expect(contbotSymbol()).toContain('aria-label="ContBot"');
    expect(dougFavicon()).toContain('aria-label="ContBot"');
  });
});
