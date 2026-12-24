/**
 * Draws `doug-walk` frames (docs/adr/doug-0060-animations.md, addendum 2026-11-29) into an SVG, with no framework: the
 * web's `DougStage` and the desktop's cover both mount it. The SVG is the tile's own size with its overflow visible, in
 * tile units, so he walks and jumps outside it; the host only places the tile.
 *
 * The art is the identity's (`doug-face-art.gen.ts`): the logo's green glass ground, his head without eyes in black and
 * in green glass, his eyes drawn over it from `doug-face`. He is drawn twice in one pose: green (only while some of
 * him is outside the tile) and black clipped by the tile on top, so whatever of him is over the green tile is black.
 * Each frame only sets attributes on a few elements: transform and opacity, and the eyes' paths.
 */
import type { DougFaceName } from "../motion/doug-face";
import type { DougPose, WalkFrame } from "../motion/doug-walk";
import { WALK } from "../motion/doug-walk";

const SVG = "http://www.w3.org/2000/svg";
const uri = (svg: string) => `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
/** The tile's corner, as a share of its side (the app icon's 28%). */
const CORNER = 0.28;
let stages = 0;

export interface DougStageHandle {
  /** Paints one frame. */
  draw(frame: WalkFrame): void;
  /** Removes what it added. */
  destroy(): void;
}

/**
 * The tile of every scene, as an image address. ContoBot's: a light paper with the rainbow's lavender in the corner
 * where its symbol stands (the upstream's was the Doug logo's green glass).
 */
export const DOUG_GROUND_URI = uri(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="1024"><stop offset="0" stop-color="#FFFFFF"/><stop offset="1" stop-color="#EEEDF8"/></linearGradient><radialGradient id="gl" gradientUnits="userSpaceOnUse" cx="512" cy="760" r="560"><stop offset="0" stop-color="#8E8FE0" stop-opacity=".22"/><stop offset="1" stop-color="#8E8FE0" stop-opacity="0"/></radialGradient></defs><rect width="1024" height="1024" fill="url(#g)"/><rect width="1024" height="1024" fill="url(#gl)"/></svg>',
);
/**
 * The night's ground (the app icons' `night` stage, `doug-icons.js`): near black with the lime light where his head is,
 * for the theme turning dark; its light is ContoBot's lavender.
 */
export const DOUG_NIGHT_URI = uri(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="1024"><stop offset="0" stop-color="#2A2D31"/><stop offset=".45" stop-color="#16171A"/><stop offset="1" stop-color="#08080A"/></linearGradient><radialGradient id="gl" gradientUnits="userSpaceOnUse" cx="655" cy="740" r="560"><stop offset="0" stop-color="#8E8FE0" stop-opacity=".28"/><stop offset=".5" stop-color="#8E8FE0" stop-opacity=".1"/><stop offset="1" stop-color="#8E8FE0" stop-opacity="0"/></radialGradient></defs><rect width="1024" height="1024" fill="url(#g)"/><rect width="1024" height="1024" fill="url(#gl)"/></svg>',
);

/** An SVG element with its attributes, appended to `parent` when given. */
export function el<K extends keyof SVGElementTagNameMap>(
  name: K,
  attrs: Record<string, string | number>,
  parent?: Element,
) {
  const node = document.createElementNS(SVG, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  parent?.appendChild(node);
  return node;
}

/** His pose as an SVG transform, from his 120 box: the squash about his base, then his turn and size about his middle. */
export function poseTransform(p: DougPose): string {
  const k = p.size / 120;
  const off = p.size * WALK.base;
  const r = (v: number) => Math.round(v * 10000) / 10000;
  return `translate(${r(p.x)} ${r(p.y + off)}) scale(${r(p.squashX)} ${r(p.squashY)}) translate(0 ${r(-off)}) rotate(${r(p.turn)}) scale(${r(k)}) translate(-60 -60)`;
}

/** What his eyes do in a frame. */
export interface DougEyes {
  face: DougFaceName;
  lookX: number;
  lookY: number;
  blink: number;
}

export interface DougHeadHandle {
  g: SVGGElement;
  /** Puts him in `pose` with `eyes`; `opacity` 0 hides him. */
  draw(pose: DougPose, eyes: DougEyes, opacity?: number): void;
}

/** ContoBot's rainbow (design/contobot.pen, `contobotSymbol`), without its eyes: the arcs and the body, in 100×84. */
const CONTOBOT_ARCS: readonly [string, string][] = [
  ["#f4806e", "M4 80l0-22a46 46 0 0 1 92 0l0 22-9 0 0-22a37 37 0 0 0-74 0l0 22z"],
  ["#f5c047", "M15 80l0-22a35 35 0 0 1 70 0l0 22-9 0 0-22a26 26 0 0 0-52 0l0 22z"],
  ["#4fbfa8", "M26 80l0-22a24 24 0 0 1 48 0l0 22-7 0 0-22a17 17 0 0 0-34 0l0 22z"],
  ["#8e8fe0", "M35 80l0-22a15 15 0 0 1 30 0l0 22z"],
];
/** The symbol's eyes: centers, radii and ink. */
const CONTOBOT_EYES = { y: 63, xs: [44.8, 55.2], rx: 2.8, ry: 3.5, ink: "#0b2426" } as const;
/** How far the eyes go when he looks all the way to one side, in the symbol's units. */
const LOOK_REACH = 2.2;
/** How open each face leaves the eyes (1 open, 0 shut). */
const FACE_OPEN: Record<DougFaceName, number> = {
  idle: 1,
  lookLeft: 1,
  lookRight: 1,
  happy: 0.45,
  thinking: 0.8,
  sleeping: 0.12,
  surprised: 1.25,
  wink: 1,
};

/**
 * His head in `parent`, in its user units (a 120 box). ContoBot draws its rainbow there (the same symbol as its logo)
 * where the upstream drew the Doug's head, so every scene (`DougScenes`) and the stage keep their timing and motion
 * in this instance's identity: the eyes look where the scene looks, close on a blink and follow the face. `material`
 * is kept for the callers (black in a tile, green outside it); the rainbow is the same in both.
 */
export function createDougHead(parent: Element, _material: "black" | "green"): DougHeadHandle {
  const g = el("g", {}, parent);
  // The symbol's 100×84 centered in the 120 box, standing on the same base as the head it replaces.
  const art = el("g", { transform: "translate(6 18) scale(1.08)" }, g);
  for (const [fill, d] of CONTOBOT_ARCS) el("path", { fill, d }, art);
  const eyes = CONTOBOT_EYES.xs.map((cx) =>
    el(
      "ellipse",
      { fill: CONTOBOT_EYES.ink, cx, cy: CONTOBOT_EYES.y, rx: CONTOBOT_EYES.rx, ry: CONTOBOT_EYES.ry },
      art,
    ),
  );
  let last = "";
  return {
    g,
    draw(pose, e, opacity = 1) {
      g.setAttribute("display", opacity > 0 ? "inline" : "none");
      if (opacity <= 0) return;
      g.setAttribute("transform", poseTransform(pose));
      g.setAttribute("opacity", String(opacity));
      const key = `${e.face} ${e.lookX.toFixed(3)} ${e.lookY.toFixed(3)} ${e.blink.toFixed(3)}`;
      if (key === last) return;
      last = key;
      const side = e.face === "lookLeft" ? -1 : e.face === "lookRight" ? 1 : 0;
      const dx = Math.max(-1, Math.min(1, e.lookX + side)) * LOOK_REACH;
      const dy = Math.max(-1, Math.min(1, e.lookY)) * LOOK_REACH * 0.6;
      const open = Math.max(0.08, (FACE_OPEN[e.face] ?? 1) * (1 - Math.max(0, Math.min(1, e.blink))));
      eyes.forEach((eye, i) => {
        const shut = e.face === "wink" && i === 1 ? 0.12 : open;
        eye.setAttribute("cx", String((CONTOBOT_EYES.xs[i] ?? 50) + dx));
        eye.setAttribute("cy", String(CONTOBOT_EYES.y + dy));
        eye.setAttribute("ry", String(CONTOBOT_EYES.ry * shut));
      });
    },
  };
}

/** Mounts a stage in `svg` (emptied first). */
export function mountDougStage(svg: SVGSVGElement): DougStageHandle {
  const id = `dstg${++stages}`;
  svg.replaceChildren();
  svg.setAttribute("viewBox", "0 0 1 1");
  svg.setAttribute("overflow", "visible");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("focusable", "false");
  svg.classList.add("db-stage");

  const defs = el("defs", {}, svg);
  const clip = el("clipPath", { id: `${id}t` }, defs);
  const clipRect = el("rect", { width: 1, height: 1, rx: CORNER }, clip);
  const glowBlur = el("filter", { id: `${id}g`, x: "-60%", y: "-60%", width: "220%", height: "220%" }, defs);
  el("feGaussianBlur", { stdDeviation: 0.13 }, glowBlur);
  const floorBlur = el("filter", { id: `${id}f`, x: "-60%", y: "-200%", width: "220%", height: "500%" }, defs);
  el("feGaussianBlur", { stdDeviation: 0.045 }, floorBlur);

  const all = el("g", {}, svg);
  const floor = el("ellipse", { class: "db-stage__floor", cy: 1.02, rx: 0.27, ry: 0.045, filter: `url(#${id}f)` }, all);
  const glow = el("rect", { class: "db-stage__glow", width: 1, height: 1, rx: CORNER, filter: `url(#${id}g)` }, all);
  const tile = el("g", {}, all);
  el(
    "image",
    {
      href: DOUG_GROUND_URI,
      width: 1,
      height: 1,
      preserveAspectRatio: "none",
      "clip-path": `url(#${id}t)`,
    },
    tile,
  );

  const green = createDougHead(all, "green");
  const blackClip = el("g", { "clip-path": `url(#${id}t)` }, all);
  const black = createDougHead(blackClip, "black");

  return {
    draw(f) {
      const middle = `translate(${f.landX} ${f.landY}) translate(0.5 0.5) scale(${f.shrink}) translate(0 ${f.lift}) translate(-0.5 -0.5)`;
      all.setAttribute("transform", middle);
      const tileT = `translate(0.5 0.5) scale(${f.tile * f.tileTurn} ${f.tile}) translate(-0.5 -0.5)`;
      tile.setAttribute("transform", tileT);
      tile.setAttribute("opacity", String(f.tileOpacity));
      clipRect.setAttribute("transform", tileT);
      glow.setAttribute("opacity", String(f.glow));
      const d = f.doug;
      const shown = d !== null && f.dougOpacity > 0;
      floor.setAttribute("opacity", String(shown ? 0.45 * f.floor * f.outside * f.dougOpacity : 0));
      if (d) {
        floor.setAttribute("cx", String(d.x));
        floor.setAttribute("rx", String(0.27 * Math.max(0.3, f.floor)));
      }
      if (!d || !shown) {
        green.g.setAttribute("display", "none");
        black.g.setAttribute("display", "none");
        return;
      }
      const eyes = { face: f.face, lookX: f.lookX, lookY: f.lookY, blink: f.blink };
      green.draw(d, eyes, f.outside * f.dougOpacity);
      black.draw(d, eyes, f.dougOpacity);
    },
    destroy() {
      svg.replaceChildren();
    },
  };
}
