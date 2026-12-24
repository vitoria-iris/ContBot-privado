/** An agent's look, the allow-list the server keeps too: plain values every platform and `@contobot/client` share. */

/** The agent symbol's preset colors (sky is the default identity); a custom "#rrggbb" is allowed too. */
export const AGENT_COLORS = ["sky", "indigo", "violet", "rose", "amber", "green", "teal", "graphite"] as const;
export type AgentColor = (typeof AGENT_COLORS)[number] | `#${string}`;

/** Mirrors `isHexColor` in packages/ui/src/agent/engine.js, which imports nothing so plain pages can load it. */
const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export const AGENT_EYES = ["round", "dots", "wide", "happy", "sleepy"] as const;
export type AgentEyes = (typeof AGENT_EYES)[number];

/** Pixel accessories drawn by the agent engine (`ACCESSORIES` in `@contobot/ui`'s agent engine; same list, "none" first). */
export const AGENT_ACCESSORIES = [
  "none",
  "hat",
  "cap",
  "headphones",
  "bow",
  "crown",
  "antenna",
  "headset",
  "beanie",
  "party",
  "flower",
  "scarf",
] as const;
/**
 * What only the ContoBot draws (IDENTIDADE.md §6), not the pixel engine: a tie and keys. Allowed beside
 * `AGENT_ACCESSORIES`; the pixel engine draws nothing for them.
 */
export const AGENT_BOT_ACCESSORIES = ["tie", "keys"] as const;
export type AgentAccessory = (typeof AGENT_ACCESSORIES)[number] | (typeof AGENT_BOT_ACCESSORIES)[number];
const ALL_ACCESSORIES: readonly AgentAccessory[] = [...AGENT_ACCESSORIES, ...AGENT_BOT_ACCESSORIES];

/**
 * The ContoBot's forms (the avatar kit's form names). An appearance with a `shape` was picked for the bot: it draws that form, color,
 * eyes and accessory; without one, the bot comes from the agent's trade and name (`botDoAgente`).
 */
export const AGENT_SHAPES = ["squircle", "quadrado", "petala", "monitor", "torre", "moeda", "hexagono"] as const;
export type AgentShape = (typeof AGENT_SHAPES)[number];

/**
 * The avatar kit's free figures (`FiguraLivre` in `@contobot/ui`'s `dougbot-avatares.js`): a look with one draws that
 * figure instead of `shape`'s. The team's six figures are `AGENT_SHAPES` already (the kit draws each form as the figure
 * of its trade), so they are not repeated here.
 */
export const AGENT_FIGURES = [
  "balao",
  "lampada",
  "foguete",
  "nuvem",
  "cadeado",
  "trofeu",
  "lupa",
  "engrenagem",
  "casa",
  "calendario",
  "camera",
  "coracao",
  "estrela",
  "gato",
  "xicara",
  "maleta",
  "chama",
  "diamante",
  "pino",
  "sino",
] as const;
export type AgentFigure = (typeof AGENT_FIGURES)[number];

/**
 * What the bot's body is made of (`MaterialDoKit`): glass, plush or flat. Left out: glass. Where a device can't draw
 * glass or plush, or the page holds too many living faces, the kit draws it flat by itself.
 */
export const AGENT_MATERIALS = ["vidro", "pelucia", "chapado"] as const;
export type AgentMaterial = (typeof AGENT_MATERIALS)[number];

/**
 * ContoBot's felt mascots (design/mascotes): each agent is one of twelve forms, in a color of its own. The forms' default
 * felt is the design's (`cb-m-*`); the rainbow's default is its body's, its three arcs keep their colors. Torre and
 * Cadeado take the felt color of the delivered art; the other ten keep the colors they had.
 */
export const MASCOT_SHAPES = [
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
  "torre",
  "cadeado",
] as const;
export type MascotShape = (typeof MASCOT_SHAPES)[number];
export const MASCOT_DEFAULT_COLORS: Record<MascotShape, `#${string}`> = {
  "arco-iris": "#8c8dee",
  nuvem: "#7b49d6",
  gota: "#f33b7c",
  triangulo: "#fab21d",
  hexagono: "#0ca49c",
  quadrado: "#2d7ae6",
  pentagono: "#3d4c5c",
  circulo: "#ff7a3d",
  losango: "#22c55e",
  estrela: "#0ea5e9",
  torre: "#744dc7",
  cadeado: "#13b1a2",
};
/** The forms' names as people read them (the picker's labels). */
export const MASCOT_NAMES: Record<MascotShape, string> = {
  "arco-iris": "Arco-íris",
  nuvem: "Nuvem",
  gota: "Gota",
  triangulo: "Triângulo",
  hexagono: "Hexágono",
  quadrado: "Quadrado",
  pentagono: "Pentágono",
  circulo: "Círculo",
  losango: "Losango",
  estrela: "Estrela",
  torre: "Torre",
  cadeado: "Cadeado",
};
/** The rainbow's arcs, outside in (`arco-iris-textura-1..3`); its body (`-textura-4`) is the agent's color. */
export const RAINBOW_ARCS = ["#fc6e58", "#fec335", "#47ccb0"] as const;
/** The color picker's nine dots: the design system's mascot palette (`cb-m-*` and the rainbow's). */
export const MASCOT_PALETTE = [
  "#7b49d6",
  "#f33b7c",
  "#fab21d",
  "#0ca49c",
  "#2d7ae6",
  "#3d4c5c",
  "#f2836b",
  "#23875a",
  "#8c8dee",
] as const;

/** The tone of a mascot's eyes, as its pictures are named (`{forma}-olhos-{tom}.png`). */
export type MascotEyes = "pretos" | "brancos";

/**
 * The eyes that stand out on a felt color, whatever the form: black on a light one, white on a dark one. The one with
 * the higher WCAG contrast wins; 0.179 is the relative luminance where black and white tie. A color that isn't
 * "#rrggbb" takes black.
 */
export function mascotEyes(color: string): MascotEyes {
  if (!HEX_COLOR.test(color)) return "pretos";
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179 ? "pretos" : "brancos";
}

export const isMascotShape = (v: unknown): v is MascotShape =>
  typeof v === "string" && (MASCOT_SHAPES as readonly string[]).includes(v);

/**
 * The forms given to an agent nobody picked one for. Kept to these six: the pick is a hash over the list's length, so a
 * longer list would change the face of agents that already have one, and the boot step that saves it
 * (`packages/db/src/client.ts`) picks from the same six. Newer forms, Torre and Cadeado among them, are only picked by a
 * person or by "Sortear".
 */
const DEFAULT_MASCOT_SHAPES = [
  "nuvem",
  "gota",
  "triangulo",
  "hexagono",
  "quadrado",
  "pentagono",
] as const satisfies readonly MascotShape[];

/** The form an agent gets before one is saved: the rainbow for the right hand, else one picked from its id or name. */
export function defaultMascotShape(seed: string, rightHand = false): MascotShape {
  if (rightHand) return "arco-iris";
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  return DEFAULT_MASCOT_SHAPES[Math.abs(h) % DEFAULT_MASCOT_SHAPES.length] as MascotShape;
}

/** An agent's mascot: its saved form and color, or the defaults (`seed`: its id, else its name). */
export function mascotOf(
  a: AgentAppearance | null | undefined,
  seed: string,
  rightHand = false,
): { shape: MascotShape; color: `#${string}` } {
  const shape = a?.mascot ?? defaultMascotShape(seed, rightHand);
  const color = a?.mascotColor ?? MASCOT_DEFAULT_COLORS[shape];
  return { shape, color };
}

export interface AgentAppearance {
  /** ContoBot's felt mascot: its form (design/mascotes). */
  mascot?: MascotShape;
  /** The mascot's felt color, "#rrggbb" (for the rainbow, its body's). */
  mascotColor?: `#${string}`;
  color?: AgentColor;
  eyes?: AgentEyes;
  accessory?: AgentAccessory;
  shape?: AgentShape;
  /** A free figure of the kit, drawn instead of `shape` (which an editor still sends, `squircle`, for older apps). */
  figure?: AgentFigure;
  /** The body's material; it holds whether or not a form was picked. */
  material?: AgentMaterial;
}

/** A look as the editors hold it: color, eyes and accessory always there, the form, figure and material once picked. */
export type AgentFullLook = Required<
  Omit<AgentAppearance, "shape" | "figure" | "material" | "mascot" | "mascotColor">
> & {
  mascot?: MascotShape;
  mascotColor?: `#${string}`;
  shape?: AgentShape;
  figure?: AgentFigure;
  material?: AgentMaterial;
};

const pick = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  typeof v === "string" && (list as readonly string[]).includes(v) ? (v as T) : undefined;

/** Only known values (the backend's allow-list); anything else falls back to the default look. */
export function normalizeAppearance(raw: unknown): AgentAppearance {
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    color:
      pick(AGENT_COLORS, o.color) ??
      (typeof o.color === "string" && HEX_COLOR.test(o.color) ? (o.color.toLowerCase() as AgentColor) : undefined),
    eyes: pick(AGENT_EYES, o.eyes),
    accessory: pick(ALL_ACCESSORIES, o.accessory),
    ...(pick(AGENT_SHAPES, o.shape) ? { shape: pick(AGENT_SHAPES, o.shape) } : {}),
    ...(pick(AGENT_FIGURES, o.figure) ? { figure: pick(AGENT_FIGURES, o.figure) } : {}),
    ...(pick(AGENT_MATERIALS, o.material) ? { material: pick(AGENT_MATERIALS, o.material) } : {}),
    ...(isMascotShape(o.mascot) ? { mascot: o.mascot } : {}),
    ...(typeof o.mascotColor === "string" && HEX_COLOR.test(o.mascotColor)
      ? { mascotColor: o.mascotColor.toLowerCase() as `#${string}` }
      : {}),
  };
}

/** Whether a look was picked for the bot (a form or a figure): it draws as picked, not from the agent's trade. */
export const pickedLook = (a: AgentAppearance | null | undefined): boolean => Boolean(a?.shape || a?.figure);
