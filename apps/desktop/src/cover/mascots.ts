/**
 * The cover's opening: the ten ContoBot mascots on a Canvas 2D, no library (design/mascotes/especificacao-splash-opcoes-v1.md,
 * ported from its prototype design/mascotes/splash-preview.html). "brand" (option 3) drops nine of them around an
 * invisible shield over the name and lands the rainbow on top of it; "daily" (option 2) cascades all ten into a row with
 * one elastic bounce and gathers them toward the sidebar on the way out. With less motion asked for, each is a still
 * composition and a short fade.
 *
 * The world is plain data stepped by plain functions (`makeWorld`, `stepWorld`, `lookOf`), so its rules run in a test;
 * `createStage` is the only part that touches the page: it draws, asks for frames only while something moves (a step
 * is at most 1/30 s; none while the page is hidden), and stops once the mascots rest or the way out ends. The cover
 * is closed after its fade, so nothing of it is left running.
 */

import { type CoverIntro, FADE_MS, introTiming } from "../../electron/shared/cover-intro";

export const SHAPES = [
  "arco-iris",
  "nuvem",
  "gota",
  "triangulo",
  "hexagono",
  "quadrado",
  "pentagono",
  "circulo",
  "losango",
  "estrela",
] as const;
export type Shape = (typeof SHAPES)[number];

/** The packed pictures (the app's own files, never downloaded): `new URL` with a literal, which Vite bundles. */
const PICTURES: Record<Shape, string> = {
  "arco-iris": new URL("./mascotes/arco-iris.png", import.meta.url).href,
  nuvem: new URL("./mascotes/nuvem.png", import.meta.url).href,
  gota: new URL("./mascotes/gota.png", import.meta.url).href,
  triangulo: new URL("./mascotes/triangulo.png", import.meta.url).href,
  hexagono: new URL("./mascotes/hexagono.png", import.meta.url).href,
  quadrado: new URL("./mascotes/quadrado.png", import.meta.url).href,
  pentagono: new URL("./mascotes/pentagono.png", import.meta.url).href,
  circulo: new URL("./mascotes/circulo.png", import.meta.url).href,
  losango: new URL("./mascotes/losango.png", import.meta.url).href,
  estrela: new URL("./mascotes/estrela.png", import.meta.url).href,
};

/** Physics per option: gravity (px/s²), restitution on the floor and between bodies, squash on impact. */
export const PHYSICS: Record<CoverIntro, { g: number; floor: number; between: number; squash: number }> = {
  brand: { g: 2150, floor: 0.38, between: 0.3, squash: 0.12 },
  daily: { g: 2150, floor: 0.5, between: 0.32, squash: 0.18 },
};

/** The longest step the world takes at once, whatever the time between two frames (a slow or throttled page). */
export const MAX_STEP = 1 / 30;
const SUBSTEPS = 4;

export interface Body {
  shape: Shape;
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  rot: number;
  vrot: number;
  sx: number;
  sy: number;
  /** When it starts falling (s). */
  delay: number;
  active: boolean;
  bounces: number;
  alpha: number;
  /** The rainbow over the name (brand): lands on its own spot, outside the others' collisions. */
  hero: boolean;
  targetY: number;
  /** Where it gathers on the way out (daily): the sidebar's agents. */
  homeX: number;
  homeY: number;
}

export interface World {
  intro: CoverIntro;
  /** A still composition: nothing falls (less motion asked for, a reload, a workspace switch). */
  still: boolean;
  W: number;
  H: number;
  /** The world's own time (s). */
  t: number;
  bodies: Body[];
  /** When the way out started (world time), and how long it takes (s). */
  exitAt: number | null;
  exitFor: number;
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (t: number) => {
  const k = clamp(t, 0, 1);
  return k * k * (3 - 2 * k);
};
const easeOutCubic = (t: number) => 1 - (1 - clamp(t, 0, 1)) ** 3;

/** A deterministic random (mulberry32): every opening is the same composition. */
function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Where things sit, from the window's size; cover.css mirrors it. Daily: the row rests on `dailyFloor`, just above the
 * middle, and the cover's words start under it. Brand: the name's middle is the window's (`brandWordY`), the rainbow
 * lands just above it, the shield keeps the rest around it and they settle on the bottom.
 */
export const dailyFloor = (H: number) => H / 2 + 8;
export const brandWordY = (H: number) => H / 2;
const bottomFloor = (H: number) => H - 18;
const dailyRadius = (W: number) => clamp(W * 0.048, 32, 48);
const brandRadius = (W: number) => clamp(W * 0.05, 34, 50);
const heroTarget = (H: number, r: number) => brandWordY(H) - 26 - r;
export const shieldOf = (W: number, H: number) => ({
  cx: W / 2,
  cy: brandWordY(H) + 20,
  rx: clamp(W * 0.2, 145, 220),
  ry: clamp(H * 0.16, 72, 102),
});

const body = (shape: Shape, x: number, y: number, r: number, extra: Partial<Body> = {}): Body => ({
  shape,
  x,
  y,
  vx: 0,
  vy: 0,
  r,
  rot: 0,
  vrot: 0,
  sx: 1,
  sy: 1,
  delay: 0,
  active: false,
  bounces: 0,
  alpha: 1,
  hero: false,
  targetY: 0,
  homeX: 28,
  homeY: 96,
  ...extra,
});

/** The daily row's places: ten across, centered, never wider than a comfortable spacing. */
function rowXs(W: number, r: number): number[] {
  const span = Math.min(W - r * 3.2, r * 2.7 * (SHAPES.length - 1));
  const x0 = (W - span) / 2;
  return SHAPES.map((_, i) => x0 + (span * i) / (SHAPES.length - 1));
}

/** The opening's bodies, above the window, ready to fall. */
function fallingBodies(intro: CoverIntro, W: number, H: number): Body[] {
  if (intro === "daily") {
    const r = dailyRadius(W);
    const xs = rowXs(W, r);
    return SHAPES.map((shape, i) => {
      const k = i / (SHAPES.length - 1);
      return body(shape, xs[i] ?? W / 2, -r * 1.4 - Math.sin(k * Math.PI) * 34, r, {
        vx: (0.5 - k) * 36,
        vy: 80,
        rot: (i % 2 === 0 ? -1 : 1) * 0.22,
        vrot: (i % 2 === 0 ? 1 : -1) * 1.2,
        delay: i * 0.068,
        homeY: 96 + (i % 6) * 36,
      });
    });
  }
  const rng = random(3 * 1337 + 42);
  const r = brandRadius(W);
  const others = SHAPES.filter((s) => s !== "arco-iris");
  const bodies = others.map((shape, i) => {
    const side = i % 2 === 0 ? -1 : 1;
    const lane = Math.floor(i / 2);
    const x = W / 2 + side * (W * 0.2 + lane * W * 0.055) + (rng() - 0.5) * 30;
    return body(shape, clamp(x, r * 1.2, W - r * 1.2), -r * 1.6 - i * 32, r * (0.94 + rng() * 0.1), {
      vx: side * (25 + rng() * 45),
      vy: 70 + rng() * 90,
      rot: (rng() - 0.5) * 0.35,
      vrot: (rng() - 0.5) * 1.8,
      delay: i * 0.075,
    });
  });
  const heroR = r * 1.28;
  bodies.push(
    body("arco-iris", W / 2, -r * 2.2, heroR, { vy: 110, delay: 0.42, hero: true, targetY: heroTarget(H, heroR) }),
  );
  return bodies;
}

/** The still composition: daily's row resting on its floor; brand's rainbow over the name and the rest along the bottom. */
function stillBodies(intro: CoverIntro, W: number, H: number): Body[] {
  if (intro === "daily") {
    const r = dailyRadius(W);
    const xs = rowXs(W, r);
    return SHAPES.map((shape, i) =>
      body(shape, xs[i] ?? W / 2, dailyFloor(H) - r, r, { active: true, homeY: 96 + (i % 6) * 36 }),
    );
  }
  const r = clamp(W * 0.044, 28, 44) * 0.85;
  const others = SHAPES.filter((s) => s !== "arco-iris");
  const span = W * 0.78;
  const x0 = (W - span) / 2;
  const heroR = brandRadius(W) * 1.28;
  return [
    ...others.map((shape, i) =>
      body(shape, x0 + (span * i) / (others.length - 1), bottomFloor(H) - r, r, { active: true }),
    ),
    body("arco-iris", W / 2, heroTarget(H, heroR), heroR, { active: true, hero: true }),
  ];
}

export function makeWorld(intro: CoverIntro, still: boolean, W: number, H: number): World {
  return {
    intro,
    still,
    W,
    H,
    t: 0,
    bodies: still ? stillBodies(intro, W, H) : fallingBodies(intro, W, H),
    exitAt: null,
    exitFor: (still ? introTiming(intro, true) : introTiming(intro, false)).exitMs / 1000,
  };
}

/** The way out starts now; `ms` overrides its length (a plain fade when no opening plays). */
export function startExit(world: World, ms?: number): void {
  if (world.exitAt !== null) return;
  world.exitAt = world.t;
  if (ms !== undefined) world.exitFor = ms / 1000;
}

/** Advances the world by `dt` seconds (capped at `MAX_STEP`). */
export function stepWorld(world: World, dt: number): void {
  const step = clamp(dt, 0, MAX_STEP);
  world.t += step;
  if (world.still) return;
  const sdt = step / SUBSTEPS;
  for (let s = 0; s < SUBSTEPS; s++) substep(world, sdt);
}

function substep(world: World, sdt: number): void {
  const { W, H, t, intro, bodies } = world;
  const { g, floor, between, squash } = PHYSICS[intro];
  const gathering = intro === "daily" && world.exitAt !== null;
  const floorY = intro === "daily" ? dailyFloor(H) : bottomFloor(H);
  const shield = shieldOf(W, H);
  for (const b of bodies) {
    if (t < b.delay) continue;
    b.active = true;
    if (gathering) {
      // Daily's way out: each one glides to its agent in the sidebar, shrinking, and fades (the stage fades with it).
      const te = t - (world.exitAt ?? t);
      const dur = Math.max(world.exitFor, 0.001);
      const k = 1 - Math.exp((-4.2 * sdt) / dur);
      b.x = lerp(b.x, b.homeX, k);
      b.y = lerp(b.y, b.homeY, k);
      b.rot *= Math.exp((-5 * sdt) / dur);
      b.sx = lerp(b.sx, 0.52, clamp((sdt * 4.5) / dur, 0, 1));
      b.sy = lerp(b.sy, 0.52, clamp((sdt * 4.5) / dur, 0, 1));
      b.alpha = 1 - smoothstep((te - dur * 0.24) / (dur * 0.7));
      continue;
    }
    if (b.hero) {
      // The rainbow lands on its spot over the name with a soft bounce.
      b.vy += g * 0.85 * sdt;
      b.y += b.vy * sdt;
      if (b.y > b.targetY) {
        b.y = b.targetY;
        if (Math.abs(b.vy) > 90) {
          b.vy = -b.vy * 0.36;
          b.sx = 1 + squash;
          b.sy = 1 - squash + 0.01;
        } else b.vy = 0;
      }
      b.sx = lerp(b.sx, 1, clamp(sdt * 12, 0, 1));
      b.sy = lerp(b.sy, 1, clamp(sdt * 12, 0, 1));
      continue;
    }
    b.vy += g * sdt;
    b.x += b.vx * sdt;
    b.y += b.vy * sdt;
    b.rot += b.vrot * sdt;
    // Stretched in the air with its speed, round again near the floor (volume kept).
    const stretch = clamp(Math.abs(b.vy) / 2800, 0, 0.08);
    if (b.y < floorY - b.r - 8) {
      b.sx = lerp(b.sx, 1 - stretch * 0.7, sdt * 8);
      b.sy = lerp(b.sy, 1 + stretch, sdt * 8);
    } else {
      b.sx = lerp(b.sx, 1, sdt * 13);
      b.sy = lerp(b.sy, 1, sdt * 13);
    }
    if (b.x - b.r < 12) {
      b.x = 12 + b.r;
      b.vx = Math.abs(b.vx) * 0.45;
      b.vrot *= 0.7;
    } else if (b.x + b.r > W - 12) {
      b.x = W - 12 - b.r;
      b.vx = -Math.abs(b.vx) * 0.45;
      b.vrot *= 0.7;
    }
    if (b.y + b.r > floorY) {
      b.y = floorY - b.r;
      if (b.vy > 110) {
        // Impact: squash, and daily's one bounce (a second one barely lifts).
        const impact = clamp(b.vy / 1100, 0.25, 1);
        b.vy = -b.vy * (intro === "daily" && b.bounces >= 1 ? 0.12 : floor);
        b.vx *= 0.8;
        b.vrot *= 0.68;
        b.sx = 1 + squash * impact;
        b.sy = 1 - (squash - 0.02) * impact;
        b.bounces++;
      } else {
        b.vy = 0;
        b.vx *= 0.86;
        b.vrot *= 0.8;
        b.rot = lerp(b.rot, 0, sdt * 3.5);
      }
    }
    if (intro === "brand") {
      // The invisible elliptical shield around the name: they slide off it to the sides.
      const dx = b.x - shield.cx;
      const dy = b.y - shield.cy;
      const ex = shield.rx + b.r * 0.86;
      const ey = shield.ry + b.r * 0.86;
      const nx = dx / ex;
      const ny = dy / ey;
      const d2 = nx * nx + ny * ny;
      if (d2 < 1 && d2 > 1e-6) {
        const d = Math.sqrt(d2);
        const px = (nx / d) * ex;
        const py = (ny / d) * ey;
        b.x = shield.cx + px;
        b.y = shield.cy + py;
        const len = Math.hypot(px / (ex * ex), py / (ey * ey)) || 1;
        const ux = px / (ex * ex) / len;
        const uy = py / (ey * ey) / len;
        const vn = b.vx * ux + b.vy * uy;
        if (vn < 0) {
          b.vx -= 1.35 * vn * ux;
          b.vy -= 1.35 * vn * uy;
          b.vx += (dx >= 0 ? 1 : -1) * 55;
        }
      }
    }
  }
  if (gathering) return;
  // Circle against circle, with positional separation, a normal impulse and a little torque: none goes through another.
  for (let i = 0; i < bodies.length; i++) {
    const a = bodies[i] as Body;
    if (!a.active || a.hero) continue;
    for (let j = i + 1; j < bodies.length; j++) {
      const b = bodies[j] as Body;
      if (!b.active || b.hero) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const min = (a.r + b.r) * 0.9;
      const d2 = dx * dx + dy * dy;
      if (d2 >= min * min || d2 <= 1e-5) continue;
      const d = Math.sqrt(d2);
      const nx = dx / d;
      const ny = dy / d;
      const overlap = (min - d) * 0.52;
      a.x -= nx * overlap;
      a.y -= ny * overlap;
      b.x += nx * overlap;
      b.y += ny * overlap;
      const rvx = b.vx - a.vx;
      const rvy = b.vy - a.vy;
      const along = rvx * nx + rvy * ny;
      if (along >= 0) continue;
      const imp = -(1 + between) * along * 0.5;
      a.vx -= imp * nx;
      a.vy -= imp * ny;
      b.vx += imp * nx;
      b.vy += imp * ny;
      const vt = rvx * -ny + rvy * nx;
      a.vrot += clamp(vt * 0.0022, -0.35, 0.35);
      b.vrot -= clamp(vt * 0.0022, -0.35, 0.35);
      if (Math.abs(along) > 220) {
        a.sx = b.sx = 1.07;
        a.sy = b.sy = 0.94;
      }
    }
  }
}

/** How the frame looks besides the bodies: the stage's and the name's opacity, and the mascots' own fade and scale. */
export interface Look {
  stage: number;
  name: number;
  content: number;
  scale: number;
}

export function lookOf(world: World): Look {
  const { t, intro } = world;
  const te = world.exitAt === null ? null : t - world.exitAt;
  const name = intro === "brand" ? (world.still ? 1 : easeOutCubic((t - 0.18) / 0.64)) : 0;
  if (te === null) return { stage: 1, name, content: 1, scale: 1 };
  const dur = Math.max(world.exitFor, 0.001);
  if (world.still) {
    const p = smoothstep(te / dur);
    return { stage: 1 - p, name: name * (1 - p), content: 1 - p, scale: 1 };
  }
  if (intro === "brand") {
    const p = smoothstep(te / (dur * 0.96));
    return { stage: 1 - p, name: name * (1 - p), content: 1 - p, scale: lerp(1, 1.05, p) };
  }
  return { stage: 1 - smoothstep((te - dur * 0.24) / (dur * 0.72)), name: 0, content: 1, scale: 1 };
}

/** Whether the opening's part has played (the cover may leave, and its words show). */
export const settled = (world: World): boolean => world.t * 1000 >= introTiming(world.intro, world.still).settleMs;

/** Nothing moves any more: the frames stop until the way out. */
export function resting(world: World): boolean {
  if (world.still) return settled(world);
  if (!settled(world)) return false;
  if (world.t * 1000 >= introTiming(world.intro, false).settleMs + 2000) return true;
  return world.bodies.every(
    (b) =>
      b.active &&
      Math.abs(b.vx) < 4 &&
      Math.abs(b.vy) < 4 &&
      Math.abs(b.vrot) < 0.05 &&
      Math.abs(b.sx - 1) < 0.01 &&
      Math.abs(b.sy - 1) < 0.01,
  );
}

/** The way out is over: the canvas is cleared and nothing more is drawn. */
export const gone = (world: World): boolean => world.exitAt !== null && world.t - world.exitAt >= world.exitFor;

// ───────────────────────────── the page ─────────────────────────────

export interface MascotStage {
  /** The opening: brand or daily, moving unless less motion is asked for. */
  play(intro: CoverIntro): void;
  /** A still row, nothing moving (a reload, a workspace switch). */
  still(): void;
  /** The way out: the opening's own, or a plain fade. */
  exit(): void;
}

/**
 * Draws the world on `canvas` and writes its look on `root` (`--l-stage`, `--l-name`, `--l-scale`, `data-intro`, and
 * `data-entering` until the opening's part has played, which holds the cover's words back).
 */
export function createStage(canvas: HTMLCanvasElement, root: HTMLElement, lessMotion: () => boolean): MascotStage {
  const ctx = canvas.getContext("2d");
  const pictures = new Map<Shape, HTMLImageElement>();
  for (const shape of SHAPES) {
    const image = new Image();
    image.decoding = "async";
    image.src = PICTURES[shape];
    // A picture that arrives while nothing moves is drawn once.
    image.addEventListener("load", () => {
      if (!asked) draw();
    });
    pictures.set(shape, image);
  }
  let world: World | null = null;
  let asked = 0;
  let last = 0;
  let shade = "rgba(0, 0, 0, 0.4)";
  let size = { W: 0, H: 0, dpr: 1 };
  /** A reload's or a switch's still row leaves with the cover's plain fade, not an opening's. */
  let plainExit = false;

  const measure = () => {
    const W = Math.max(1, canvas.clientWidth);
    const H = Math.max(1, canvas.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (W === size.W && H === size.H && dpr === size.dpr) return;
    size = { W, H, dpr };
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  };

  const write = (look: Look) => {
    root.style.setProperty("--l-stage", look.stage.toFixed(3));
    root.style.setProperty("--l-name", look.name.toFixed(3));
    root.style.setProperty("--l-scale", look.scale.toFixed(4));
  };

  function draw() {
    if (!ctx || !world) return;
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
    ctx.clearRect(0, 0, size.W, size.H);
    const look = lookOf(world);
    write(look);
    if (gone(world)) return;
    // The rainbow last, in front.
    for (const pass of [false, true])
      for (const b of world.bodies) {
        if (b.hero !== pass || !b.active) continue;
        const image = pictures.get(b.shape);
        const alpha = clamp(b.alpha * look.content, 0, 1);
        if (!image?.complete || !image.naturalWidth || alpha <= 0.01) continue;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(b.x, b.y);
        ctx.rotate(b.rot);
        ctx.scale(b.sx * look.scale, b.sy * look.scale);
        ctx.shadowColor = shade;
        ctx.shadowBlur = 14;
        ctx.shadowOffsetY = 6;
        const sz = b.r * 2.16;
        ctx.drawImage(image, -sz / 2, -sz / 2, sz, sz);
        ctx.restore();
      }
  }

  const stop = () => {
    if (asked) cancelAnimationFrame(asked);
    asked = 0;
    last = 0;
  };

  function frame(now: number) {
    asked = 0;
    if (!world) return;
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    stepWorld(world, dt);
    if (settled(world)) root.removeAttribute("data-entering");
    draw();
    const more = world.exitAt !== null ? !gone(world) : !resting(world);
    if (more) run();
    else last = 0;
  }

  function run() {
    if (asked || document.hidden || !world) return;
    asked = requestAnimationFrame(frame);
  }

  // Hidden (the window minimized, another space): no frames; back, it goes on from where it was.
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stop();
    else if (world && (world.exitAt !== null ? !gone(world) : !resting(world))) run();
  });
  // A resize once the mascots rest: their still composition at the new size.
  window.addEventListener("resize", () => {
    measure();
    if (world && !asked && world.exitAt === null) {
      world = { ...makeWorld(world.intro, true, size.W, size.H), t: world.t, still: true };
      draw();
    } else if (!asked) draw();
  });

  function begin(intro: CoverIntro, still: boolean, entering: boolean) {
    stop();
    plainExit = !entering;
    measure();
    shade = getComputedStyle(root).getPropertyValue("--mascot-shade").trim() || shade;
    world = makeWorld(intro, still, size.W, size.H);
    root.dataset.intro = intro;
    root.toggleAttribute("data-entering", entering);
    draw();
    run();
  }

  return {
    play: (intro) => begin(intro, lessMotion(), true),
    still: () => begin("daily", true, false),
    exit: () => {
      if (!world) return;
      startExit(world, plainExit ? FADE_MS : undefined);
      root.removeAttribute("data-entering");
      run();
    },
  };
}
