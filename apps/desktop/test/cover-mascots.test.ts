import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { introTiming } from "../electron/shared/cover-intro";
import {
  brandWordY,
  dailyFloor,
  gone,
  lookOf,
  MAX_STEP,
  makeWorld,
  resting,
  SHAPES,
  settled,
  shieldOf,
  startExit,
  stepWorld,
  type World,
} from "../src/cover/mascots";

const W = 1280;
const H = 800;
/** Runs the world at 60 frames a second for `seconds`. */
const run = (world: World, seconds: number) => {
  for (let i = 0; i < Math.ceil(seconds * 60 - 1e-9); i++) stepWorld(world, 1 / 60);
};

test("the ten mascots are packed with the app, not downloaded", () => {
  expect(SHAPES).toHaveLength(10);
  const source = readFileSync(join(import.meta.dir, "../src/cover/mascots.ts"), "utf8");
  for (const shape of SHAPES) {
    expect(existsSync(join(import.meta.dir, `../src/cover/mascotes/${shape}.png`))).toBe(true);
    expect(source).toContain(`new URL("./mascotes/${shape}.png", import.meta.url).href`);
  }
  expect(source).not.toMatch(/https?:\/\//);
});

test("a step is never longer than 1/30 s, however long the page was away", () => {
  const world = makeWorld("daily", false, W, H);
  stepWorld(world, 5);
  expect(world.t).toBeCloseTo(MAX_STEP, 6);
  stepWorld(world, -1);
  expect(world.t).toBeCloseTo(MAX_STEP, 6);
});

describe("daily (option 2)", () => {
  test("all ten fall, bounce once and settle in a row on the floor, none on top of another", () => {
    const world = makeWorld("daily", false, W, H);
    expect(world.bodies.every((b) => b.y < 0)).toBe(true);
    run(world, introTiming("daily", false).settleMs / 1000 + 0.02);
    expect(settled(world)).toBe(true);
    expect(world.bodies.every((b) => b.active && b.bounces >= 1)).toBe(true);
    // Every mascot has finished bouncing and sits still well before the cover may leave.
    expect(resting(world)).toBe(true);
    for (const b of world.bodies) expect(b.y + b.r).toBeCloseTo(dailyFloor(H), 0);
    const xs = world.bodies.map((b) => b.x);
    for (let i = 1; i < xs.length; i++)
      expect((xs[i] as number) - (xs[i - 1] as number)).toBeGreaterThan((world.bodies[0]?.r ?? 0) * 1.8);
  });

  test("its way out gathers them toward the sidebar as the stage fades, and then it is gone", () => {
    const world = makeWorld("daily", false, W, H);
    const timing = introTiming("daily", false);
    run(world, timing.settleMs / 1000);
    startExit(world);
    run(world, (timing.exitMs / 1000) * 0.5);
    expect(world.bodies.every((b) => b.x < W / 2 + 200 && b.sx < 1)).toBe(true);
    expect(lookOf(world).stage).toBeLessThan(1);
    run(world, (timing.exitMs / 1000) * 0.6);
    expect(gone(world)).toBe(true);
    expect(lookOf(world).stage).toBe(0);
  });

  test("an exit asked before the cascade ended starts from where they are", () => {
    const world = makeWorld("daily", false, W, H);
    run(world, 0.4);
    startExit(world);
    run(world, introTiming("daily", false).exitMs / 1000 + 0.05);
    expect(gone(world)).toBe(true);
  });
});

describe("brand (option 3)", () => {
  test("the name comes in, the rainbow lands over it and the others stay out of the shield", () => {
    const world = makeWorld("brand", false, W, H);
    expect(lookOf(world).name).toBe(0);
    run(world, introTiming("brand", false).settleMs / 1000 + 0.02);
    expect(settled(world)).toBe(true);
    expect(resting(world)).toBe(true);
    expect(lookOf(world).name).toBe(1);
    const hero = world.bodies.find((b) => b.hero);
    expect(hero?.shape).toBe("arco-iris");
    expect(hero?.y).toBeCloseTo(hero?.targetY ?? 0, 0);
    expect((hero?.y ?? 0) + (hero?.r ?? 0)).toBeLessThan(brandWordY(H));
    const shield = shieldOf(W, H);
    for (const b of world.bodies.filter((b) => !b.hero)) {
      const nx = (b.x - shield.cx) / shield.rx;
      const ny = (b.y - shield.cy) / shield.ry;
      expect(nx * nx + ny * ny).toBeGreaterThan(1);
    }
  });

  test("its way out grows and fades everything in 0.8 s", () => {
    const world = makeWorld("brand", false, W, H);
    const timing = introTiming("brand", false);
    run(world, timing.settleMs / 1000);
    startExit(world);
    run(world, (timing.exitMs / 1000) * 0.5);
    const look = lookOf(world);
    expect(look.scale).toBeGreaterThan(1);
    expect(look.content).toBeLessThan(1);
    run(world, (timing.exitMs / 1000) * 0.6);
    expect(gone(world)).toBe(true);
  });
});

describe("less motion", () => {
  test("a still composition: nothing moves, the words show after its moment, then a short fade", () => {
    for (const intro of ["daily", "brand"] as const) {
      const world = makeWorld(intro, true, W, H);
      const before = JSON.stringify(world.bodies);
      expect(world.bodies.every((b) => b.active)).toBe(true);
      run(world, introTiming(intro, true).settleMs / 1000 + 0.02);
      expect(JSON.stringify(world.bodies)).toBe(before);
      expect(settled(world)).toBe(true);
      expect(lookOf(world).name).toBe(intro === "brand" ? 1 : 0);
      startExit(world);
      run(world, introTiming(intro, true).exitMs / 1000 + 0.02);
      expect(gone(world)).toBe(true);
    }
  });

  test("a reload's still row leaves with the cover's plain fade", () => {
    const world = makeWorld("daily", true, W, H);
    startExit(world, 260);
    expect(world.exitFor).toBeCloseTo(0.26, 6);
  });

  test("the page reads the system's setting, the shell the same one", () => {
    const page = readFileSync(join(import.meta.dir, "../src/cover/main.ts"), "utf8");
    expect(page).toContain('window.matchMedia("(prefers-reduced-motion: reduce)").matches');
    const shell = readFileSync(join(import.meta.dir, "../electron/main/cover.ts"), "utf8");
    expect(shell).toContain("getAnimationSettings?.().prefersReducedMotion");
  });
});

test("the page asks for frames only while something moves, and never while hidden", () => {
  const source = readFileSync(join(import.meta.dir, "../src/cover/mascots.ts"), "utf8");
  expect(source).toContain("if (asked || document.hidden || !world) return;");
  expect(source).toContain("const more = world.exitAt !== null ? !gone(world) : !resting(world);");
  expect(source).not.toContain("setInterval");
});
