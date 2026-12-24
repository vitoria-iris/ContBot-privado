// Shared by Expo, the native icon generators and Electron. Keep the public icon IDs stable.
import DougBot from "./dougbot-avatar.js";

/** The icon's side: every scene is drawn on this square. */
export const SIDE = 1024;

/** The grounds, the colors, the faces and the poses, in the pickers' order (the first of each is the shipped icon's). */
export const ICON_GROUNDS = ["day", "night"];
export const ICON_COLORS = ["green", "yellow", "orange", "pink", "violet", "blue", "cyan", "white"];
export const ICON_FACES = [
  "normal",
  "happy",
  "wink",
  "surprised",
  "unimpressed",
  "sad",
  "angry",
  "aside",
  "laugh",
  "asleep",
];
export const ICON_POSES = ["front", "peek"];

/** Each color's glass: the brand's teal (the id stays `green`), then the team's bots' own colors (Kiara, Mark, Rosa, Chess, Junin, Sony). */
export const ICON_HEX = {
  green: "#0E7C7B",
  yellow: "#FACC15",
  orange: "#FB923C",
  pink: "#EC4899",
  violet: "#A78BFA",
  blue: "#60A5FA",
  cyan: "#22D3EE",
  white: "#F4F6F2",
};

/** Each face as the drawer's `olhar`. */
export const ICON_LOOKS = {
  normal: "normal",
  happy: "feliz",
  wink: "piscando",
  surprised: "surpreso",
  unimpressed: "desconfiado",
  sad: "triste",
  angry: "bravo",
  aside: "de-lado",
  laugh: "rindo",
  asleep: "dormindo",
};

/** The shipped icon: the official logo, the existing device preference key. */
export const SHIPPED_ICON = { ground: "day", color: "green", face: "normal", pose: "peek" };

// Exact paths of apps/web/public/contobot.svg. The parity test guards the native copy.
export const CONTOBOT_MARK = `<path fill="#f4806e" d="M4 80l0-22a46 46 0 0 1 92 0l0 22-9 0 0-22a37 37 0 0 0-74 0l0 22z"/>
  <path fill="#f5c047" d="M15 80l0-22a35 35 0 0 1 70 0l0 22-9 0 0-22a26 26 0 0 0-52 0l0 22z"/>
  <path fill="#4fbfa8" d="M26 80l0-22a24 24 0 0 1 48 0l0 22-7 0 0-22a17 17 0 0 0-34 0l0 22z"/>
  <path fill="#8e8fe0" d="M35 80l0-22a15 15 0 0 1 30 0l0 22z"/>
  <ellipse fill="#0b2426" cx="44.8" cy="63" rx="2.8" ry="3.5"/>
  <ellipse fill="#0b2426" cx="55.2" cy="63" rx="2.8" ry="3.5"/>`;
const svg = (body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${body}</svg>`;

/** The mark with another look in its eyes (the drawer's `olhar`), on its own 100 × 84 frame. */
export function markWithLook(look) {
  if (look === "normal" || look === "ok") return CONTOBOT_MARK;
  const eyes = DougBot.olhosDoDoug(look, "#0b2426");
  return `${CONTOBOT_MARK.replace(/<ellipse[^>]*\/>/g, "")}<g transform="translate(50 63) scale(.39) translate(-60 -69.6)">${eyes}</g>`;
}

/** Animation layers leave the eyes to the existing motion engine. */
export function iconParts() {
  const paths = CONTOBOT_MARK.replace(/<ellipse[^>]*\/>/g, "");
  const frame = (body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -8 100 100">${body}</svg>`;
  return { ground: frame(""), figure: frame(paths) };
}

export function iconSvg(icon, layer = "whole") {
  const i = { ...SHIPPED_ICON, ...icon };
  const adaptive = layer === "front" || layer === "mono";
  const front = i.pose === "front";
  const scale = adaptive ? (front ? 4.8 : 5) : layer === "favicon" ? (front ? 9 : 10) : front ? 7 : 8;
  const base = i.ground === "night" || layer === "tinted" ? "#0b2426" : "#fffaf0";
  const fill = i.color === "green" ? base : DougBot.mix(base, ICON_HEX[i.color], 0.32);
  const back = `<rect width="1024" height="1024" fill="${fill}"/>`;
  if (layer === "back") return svg(back);
  let mark = CONTOBOT_MARK;
  if (layer === "mono") {
    mark = mark
      .replace(/<ellipse[^>]*\/>/g, "")
      .replace(/<path fill="#8e8fe0"[^>]*\/>/, "")
      .replace(/fill="#[a-f0-9]+"/g, 'fill="#fff"');
  } else if (i.face !== "normal") {
    // A custom expression uses only the existing eye shapes, positioned on the inner arch.
    mark = markWithLook(ICON_LOOKS[i.face]);
  }
  return svg(`${adaptive ? "" : back}<g transform="translate(512 512) scale(${scale}) translate(-50 -42)">${mark}</g>`);
}

/** A made icon's id, as the build names its files: `made-night-pink-wink`, and `…-peek` leaning. */
export const madeIconId = (icon) =>
  `made-${icon.ground}-${icon.color}-${icon.face}${icon.pose === "peek" ? "-peek" : ""}`;

/** Every icon a person can make, in the lists' order: the facing ones, then the leaning ones. */
export const madeIcons = () =>
  ICON_POSES.flatMap((pose) =>
    ICON_GROUNDS.flatMap((ground) =>
      ICON_COLORS.flatMap((color) => ICON_FACES.map((face) => ({ ground, color, face, pose }))),
    ),
  );

/**
 * The ready icons (the ids every app lists, ADR 0179), each in iOS's light and dark looks: the first is the shipped
 * icon, his black head peeking in on the green glass, and by night his head in green glass on the stage.
 */
export const READY_ICONS = {
  night: { light: SHIPPED_ICON, dark: { ...SHIPPED_ICON, ground: "night" } },
  moon: {
    light: { ...SHIPPED_ICON, ground: "night", face: "asleep", pose: "front" },
    dark: { ...SHIPPED_ICON, ground: "night", face: "asleep", pose: "front" },
  },
  sky: {
    light: { ...SHIPPED_ICON, color: "white", pose: "front" },
    dark: { ...SHIPPED_ICON, ground: "night", color: "white", pose: "front" },
  },
  // The id is upstream's (ADR 0179); since the shipped icon peeks, this one is his head from the front.
  peekNight: {
    light: { ...SHIPPED_ICON, pose: "front" },
    dark: { ...SHIPPED_ICON, ground: "night", pose: "front" },
  },
  peekSky: {
    light: { ...SHIPPED_ICON, ground: "night", face: "wink", pose: "peek" },
    dark: { ...SHIPPED_ICON, ground: "night", face: "wink", pose: "peek" },
  },
};
