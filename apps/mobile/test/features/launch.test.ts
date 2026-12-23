import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { png } from "../../scripts/icon-png.mjs";
import { CONTOBOT_MARK } from "../../src/brand/doug-icons.js";
import { CURTAIN, curtainFrame } from "../../src/features/launch/curtain";
import {
  LAUNCH,
  LOGO,
  launchPose,
  launchSkyTones,
  SPRITES,
  spriteBlinks,
  spriteY,
  waitLine,
} from "../../src/features/launch/logic";
import { eyeInk, headArt, resolveContoDark } from "../../src/ui/motion/conto-art";

describe("launch splash", () => {
  test("starts on the native image: the body is 400 of its 512 px at 120 pt", () => {
    expect(LOGO).toBeCloseTo(93.75, 5);
  });

  test("one line only once it's late: why it waits", () => {
    expect(waitLine(false, true)).toBeNull();
    expect(waitLine(true, false)).toBe("slow");
    expect(waitLine(true, true)).toBe("offline");
  });

  test("the agent looks down at the sky, back up, smiles; closes its eyes offline; smiles leaving", () => {
    // Native frame: facing ahead, eyes open, like the launch image.
    expect(launchPose(0)).toEqual({ turn: [0, 0], blink: false });
    expect(launchPose(0.4).turn?.[1]).toBeGreaterThan(0.5);
    expect(launchPose(0.89).turn?.[1]).toBeLessThan(0);
    expect(launchPose(1.2).expression).toBe("happy");
    expect(launchPose(LAUNCH.lineAfter + 0.1, { offline: true }).expression).toBe("closed");
    expect(launchPose(1, { offline: true }).expression).not.toBe("closed");
    expect(launchPose(3, { offline: true, leaving: true }).expression).toBe("happy");
  });

  test("the sprites stay inside the sky as they rise, and wait while it is low", () => {
    for (const s of SPRITES) {
      expect(spriteY(s, 1, 0.1)).toBeNull();
      for (let t = 0; t < 30; t += 0.7) {
        const y = spriteY(s, t, LAUNCH.sky);
        expect(y).not.toBeNull();
        // From near the bottom up to a little under the sky's top (it starts at 1 - 0.5).
        expect(y as number).toBeLessThanOrEqual(0.95);
        expect(y as number).toBeGreaterThan(1 - LAUNCH.sky + 0.05);
      }
    }
    // They move up over time.
    const s = SPRITES[0];
    expect(spriteY(s, 0.5, LAUNCH.sky) as number).toBeLessThan(spriteY(s, 0, LAUNCH.sky) as number);
  });

  test("waiting on the person, the sprites rise only above the panel at the bottom", () => {
    const bottom = 0.6;
    for (const s of SPRITES)
      for (let t = 0; t < 30; t += 0.7) {
        const y = spriteY(s, t, LAUNCH.waitingSky, bottom);
        expect(y).not.toBeNull();
        expect(y as number).toBeLessThanOrEqual(bottom);
        expect(y as number).toBeGreaterThan(1 - LAUNCH.waitingSky + 0.05);
      }
    // No room between the sky's top and the panel: none.
    expect(spriteY(SPRITES[0], 1, LAUNCH.waitingSky, 0.48)).toBeNull();
  });

  test("a sprite blinks for a moment every 3.6 s", () => {
    const s = SPRITES[0];
    const blinks = Array.from({ length: 360 }, (_, i) => spriteBlinks(s, i / 100)).filter(Boolean).length;
    expect(blinks).toBeGreaterThan(5);
    expect(blinks).toBeLessThan(20);
  });

  test("the sky starts from the screen's own background", () => {
    expect(launchSkyTones("#ffffff", false)[0]).toBe("#ffffff");
    expect(launchSkyTones("#0f0f0e", true)[0]).toBe("#0f0f0e");
    expect(launchSkyTones("#ffffff", false).length).toBeLessThanOrEqual(8);
  });
});

describe("the native launch image & Vidro Lima entrance", () => {
  test("the native splash uses the official web mark on transparent ground", () => {
    const source = readFileSync(join(import.meta.dir, "../../../web/public/contobot.svg"), "utf8");
    expect(source.split("</title>")[1]?.split("</svg>")[0]?.trim()).toBe(CONTOBOT_MARK);
    const splashSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -8 100 100">${CONTOBOT_MARK}</svg>`;
    expect(readFileSync(join(import.meta.dir, "../../assets/images/splash-icon.png")).equals(png(splashSvg, 512))).toBe(
      true,
    );
  });

  test("GPU curtain translateY slides cleanly off-screen with zero sliver across iPhone heights", () => {
    for (const screenH of [667, 844, 852, 926, 932]) {
      const minCenterY = 59 + 12 + 6 + CURTAIN.splashHead / 2;
      const idle = curtainFrame(0, screenH, 320, false, false, minCenterY);
      expect(idle.curtainTotalHeight).toBe(screenH + CURTAIN.heroRadius);
      expect(idle.curtainTranslateY).toBe(0);
      expect(idle.visibleBottomY).toBe(screenH + CURTAIN.heroRadius);
      expect(idle.dougTranslateY).toBe(0);

      for (const p of [0.1, 0.25, 0.45, 0.59]) {
        const f = curtainFrame(p, screenH, 320, false, false, minCenterY);
        expect(f.curtainTotalHeight).toBe(screenH + CURTAIN.heroRadius);
        const dougScreenCenterY = screenH / 2 + f.curtainTranslateY + f.dougTranslateY;
        expect(dougScreenCenterY).toBeGreaterThanOrEqual(minCenterY - 1e-6);
        expect(dougScreenCenterY + CURTAIN.splashHead / 2).toBeLessThan(f.visibleBottomY);
        expect(f.dougScale).toBeGreaterThan(CURTAIN.dougScaleEnd);
        expect(f.dougScale).toBeLessThan(1);
      }

      // ContoBot stays visibly riding the rising curtain through the midpoint before fading cleanly away.
      const mid = curtainFrame(0.5, screenH, 320, false, false, minCenterY);
      expect(mid.contentOpacity).toBeGreaterThan(0.5);
      expect(mid.curtainOpacity).toBe(1);

      const end = curtainFrame(1, screenH, 320, false, false, minCenterY);
      expect(end.curtainTranslateY).toBe(-(screenH + CURTAIN.heroRadius));
      expect(end.visibleBottomY).toBe(0);
      expect(end.curtainOpacity).toBe(0);
      expect(end.contentOpacity).toBe(0);
      expect(end.statusOpacity).toBe(0);
      expect(end.dougScale).toBe(CURTAIN.dougScaleEnd);
      expect(end.done).toBe(true);
    }
  });

  test("the mark keeps the same eye ink in both themes", () => {
    expect(resolveContoDark("dark", "light")).toBe(false);
    expect(resolveContoDark("light", "light")).toBe(false);
    expect(resolveContoDark("light", "dark")).toBe(true);
    expect(resolveContoDark("dark", "dark")).toBe(true);
    expect(resolveContoDark("dark", "auto")).toBe(true);
    expect(resolveContoDark("light", "auto")).toBe(false);

    expect(eyeInk("head", resolveContoDark("dark", "light"))).toBe("#0b2426");
    expect(eyeInk("head", resolveContoDark("dark", "auto"))).toBe("#0b2426");
    expect(headArt(resolveContoDark("dark", "light"))).toBe(headArt(false));
  });

  test("ContoBot raised over the server panel never rides into the status bar as the curtain leaves", () => {
    const screenH = 844;
    const minCenterY = 107;
    const raise = screenH * (0.5 - LAUNCH.waitingAgent);
    for (const reduced of [false, true]) {
      expect(curtainFrame(0, screenH, 320, false, reduced, minCenterY, raise).dougTranslateY).toBeCloseTo(-raise);
    }
    for (const hasHero of [false, true]) {
      for (let p = 0; p <= 1.0001; p += 0.01) {
        const f = curtainFrame(p, screenH, 320, hasHero, false, minCenterY, raise);
        const screenY = screenH / 2 + f.curtainTranslateY + f.dougTranslateY;
        expect(screenY).toBeGreaterThanOrEqual(minCenterY - 1e-6);
        expect(screenY).toBeLessThanOrEqual(screenH / 2 - raise + 1e-6);
      }
    }
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -50]) {
      expect(curtainFrame(0.5, screenH, 320, false, false, minCenterY, bad)).toEqual(
        curtainFrame(0.5, screenH, 320, false, false, minCenterY),
      );
      for (const f of [
        curtainFrame(bad, bad, bad, true, false, bad, bad),
        curtainFrame(0.5, bad, bad, false, true, bad, bad),
      ]) {
        for (const value of Object.values(f)) if (typeof value === "number") expect(Number.isFinite(value)).toBe(true);
      }
    }
  });

  test("LaunchSplash uses GPU-only translateY, smooth handover fade, post-commit exit, and legible dark StatusBar", () => {
    const splash = readFileSync(join(import.meta.dir, "../../src/features/launch/LaunchSplash.tsx"), "utf8");
    expect(splash).not.toContain("useFrameCallback");
    expect(splash).not.toContain("useAnimatedReaction");
    expect(splash).not.toContain("runOnJS");
    expect(splash).toContain('from "react-native-worklets"');
    expect(splash).toContain("scheduleOnRN(finish)");
    expect(splash).toContain("Easing.bezier(0.4, 0, 0.2, 1)");
    expect(splash).toContain("const gradientIn = useSharedValue(0);");
    expect(splash).toContain("const lineIn = useSharedValue(0);");
    expect(splash).toContain('"#B8FA32"');
    expect(splash).toContain('phase === "servers"');
    expect(splash).toContain('phase === "connecting"');
    expect(splash).toContain("drive={dougDrive}");
    // The exit clock has an effect of its own, keyed on `leaving`: `ready` flipping back can't cancel it for good.
    expect(splash).toMatch(/if \(!leaving\) return;\s*const rafExit = requestAnimationFrame\(/);
    expect(splash).toContain("return () => cancelAnimationFrame(rafExit);");
    expect(splash).toContain("}, [leaving, reduced, exitProgress, finish]);");
    // A greeting blink cut short leaves the eyes open.
    expect(splash).toMatch(/cancelAnimation\(greetingBlink\);\s*greetingBlink\.value = 0;/);
    expect(splash).toContain('surface={asking ? "auto" : "light"}');
    expect(splash).toContain("insets.bottom + 28");
    expect(splash).not.toContain("styles.word");
    expect(splash).not.toMatch(/curtainStyle[\s\S]{0,200}borderBottomLeftRadius/);
    expect(splash).not.toMatch(/curtainStyle[\s\S]{0,200}\bheight:/);

    const layout = readFileSync(join(import.meta.dir, "../../app/_layout.tsx"), "utf8");
    expect(layout).toContain(
      '<StatusBar style={launching && down === null ? "dark" : scheme === "dark" ? "light" : "dark"} animated />',
    );

    const island = readFileSync(join(import.meta.dir, "../../src/features/island/NoticeIsland.tsx"), "utf8");
    expect(island).toContain("const launched = useLaunched();");
    // The island only hides the bar: a color of its own would override the root's dark one when the splash comes back
    // after the server was down (`launched` stays true), and an open picture viewer's light one.
    expect(island).toContain("{attached && launched ? <StatusBar hidden={coversBar} animated /> : null}");
    expect(island).not.toContain('from "expo-status-bar"');

    const appConfig = readFileSync(join(import.meta.dir, "../../app.config.ts"), "utf8");
    expect(appConfig).toContain('UIStatusBarStyle: "UIStatusBarStyleDarkContent"');
  });
});
