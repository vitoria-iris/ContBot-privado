import { type ShadowLayer, type ShadowName, type ThemeColors, shadows as tokenShadows } from "@contobot/tokens";
import { CORES_BOTS, dbTokens } from "../brand/tokens";

/**
 * The phone app's colors (pure: no React Native import, so it is unit-tested). The design system's tokens,
 * with the light theme made native like iOS: white lists and
 * chat, the grouped gray only where iOS groups (profile, Atividade, sheets) with white cards on it, lighter
 * fills, darker secondary text and lighter hairlines. The dark theme stays the tokens'.
 */
export type Scheme = "light" | "dark";

export interface AppColors extends ThemeColors {
  /** The grouped background (Settings-like screens, Atividade, sheets); white cards sit on it. */
  grouped: string;
  /** My own message bubble: the soft teal (`--cb-primaria-suave`). */
  bubble: string;
  /** Someone else's bubble: the glass's own step (the site's `.ac-msg__text`). */
  bubbleTheirs: string;
  /**
   * A bubble's 1 px rim as a plain border color (mine in the teal, theirs in white), never a box shadow: a box shadow
   * on every row is an offscreen layer redrawn each frame on iOS (`surfaces.ts`).
   */
  bubbleEdge: string;
  bubbleTheirsEdge: string;
  /** The only color for "waits on you" (requests, questions, what expires). */
  amber: string;
  /** Words in amber on an amber-tinted fill (a "Needs you" chip): darker in light, so they keep 4.5:1. */
  amberInk: string;
  /** A small tag's fill (chips, states). */
  chip: string;
  /** Unread: the row's dot, the same red as the tab bar's badge (the system red). */
  badge: string;
  /** A sheet's grabber where we draw it (Android; iOS draws its own), the system's tone for it. */
  grabber: string;
  /** The ContoBot teal (`--cb-primaria`): the screen's main action. */
  green: string;
  /** Ink on the teal (`--cb-primaria-tinta`). */
  greenInk: string;
  /** The green as words, an icon or a thin edge: the dark variant in light, for AA. */
  greenText: string;
  /** A chosen item's fill: the green at 12% (`--db-verde-suave`). */
  chosen: string;
  /** An active field's edge: the green at 35% (`--db-verde-luz`). */
  greenGlow: string;
  /** The glass's 1 px edge (`--db-vidro-borda`). */
  glassEdge: string;
  /** The glass's lit top line (`--db-vidro-brilho`). */
  glassTop: string;
  /** A small glass piece's fill, top to bottom (`--db-vidro-cartao`). */
  glassCard: readonly [string, string];
}

/**
 * The ContoBot design system (`packages/ui/src/styles/contobot-tokens.css`, mirrored in `src/brand/tokens.ts`): one teal
 * for the main action and what is chosen, cool grays for the stage. An agent's own color stays on its mascot.
 */
function fromBrand(scheme: Scheme): AppColors {
  const t = dbTokens(scheme);
  const dark = scheme === "dark";
  return {
    bg: t.palco,
    raised: t.palco2,
    raised2: t.palco3,
    sunken: t.palco3,
    side: t.palco,
    pane: t.palco2,
    glass: t.vidro,
    glassSolid: t.palco2,
    line: t.linha,
    line2: t.linha2,
    lineStrong: t.linha3,
    ink: t.texto,
    ink2: dark ? "#C9D0D6" : "#1F2B2D",
    muted: t.texto2,
    faint: t.texto3,
    focusColor: t.verdeTexto,
    agent: t.texto,
    agent2: t.texto2,
    agentSoft: t.palco3,
    onAgent: t.palco,
    ok: dark ? "#C9D0D6" : "#1F2B2D",
    warn: t.atencao,
    warnSoft: dark ? "#33270F" : "#FBEED5",
    onWarn: t.verdeTinta,
    danger: t.erro,
    info: CORES_BOTS.azul,
    plate: dark ? "rgba(255, 255, 255, 0.06)" : "rgba(10, 10, 10, 0.05)",
    plateSoft: dark ? "rgba(255, 255, 255, 0.04)" : "rgba(10, 10, 10, 0.03)",
    scrim: dark ? "rgba(0, 0, 0, 0.6)" : "rgba(10, 10, 10, 0.32)",
    surface: t.palco,
    surfaceRaised: t.palco2,
    surfaceSunken: t.palco3,
    inkMuted: t.texto2,
    action: t.texto,
    onAction: t.palco,
    attention: t.atencao,
    onAttention: t.verdeTinta,
    attentionSoft: dark ? "#33270F" : "#FBEED5",
    success: t.texto,
    grouped: t.palco,
    // The person's own message: the soft teal with a teal rim.
    bubble: t.verdeSuave,
    // Someone else's bubble: one step off the stage, its words and quiet words AA.
    bubbleTheirs: t.palco3,
    bubbleEdge: t.verdeLuz,
    bubbleTheirsEdge: dark ? "rgba(255, 255, 255, 0.11)" : "rgba(10, 10, 10, 0.07)",
    amber: t.atencao,
    amberInk: dark ? t.atencao : "#7A4700",
    chip: t.palco3,
    badge: t.erro,
    grabber: dark ? "rgba(237, 237, 237, 0.3)" : "rgba(10, 10, 10, 0.25)",
    green: t.verde,
    greenInk: t.verdeTinta,
    greenText: t.verdeTexto,
    chosen: t.verdeSuave,
    greenGlow: t.verdeLuz,
    glassEdge: t.vidroBorda,
    glassTop: t.vidroBrilho,
    glassCard: t.vidroCartao,
  };
}

/**
 * The redesign's stage, inks and lines (docs/adr/doug-0057-redesign-vidro-celular.md) in the ContoBot palette. Every
 * screen that reads the theme takes them.
 */
const GLASS_INKS: Record<Scheme, Partial<AppColors>> = {
  dark: {
    bg: "#0E1114",
    side: "#0E1114",
    surface: "#0E1114",
    grouped: "#0E1114",
    ink: "#E6EAEE",
    ink2: "#C9D0D6",
    muted: "#9BA6B0",
    inkMuted: "#9BA6B0",
    faint: "#87919B",
    line: "rgba(230, 234, 238, 0.08)",
    line2: "rgba(230, 234, 238, 0.12)",
    lineStrong: "rgba(230, 234, 238, 0.18)",
    raised: "#1A1F24",
    pane: "#1A1F24",
    glassSolid: "#1A1F24",
    surfaceRaised: "#1A1F24",
    raised2: "#20262D",
    sunken: "#14181C",
    surfaceSunken: "#14181C",
    agentSoft: "#20262D",
    plate: "rgba(230, 234, 238, 0.06)",
    plateSoft: "rgba(230, 234, 238, 0.04)",
    chip: "rgba(230, 234, 238, 0.05)",
    // What waits on you: the teal's light step as words.
    amber: "#7ADBD1",
    amberInk: "#7ADBD1",
    warn: "#7ADBD1",
    attention: "#7ADBD1",
    warnSoft: "rgba(51, 172, 162, 0.16)",
    attentionSoft: "rgba(51, 172, 162, 0.16)",
    // No blue: a found word's mark and the few words that point somewhere are the teal too (rule 7).
    info: "#7ADBD1",
    // My bubble is the soft teal (`--cb-primaria-suave`), theirs one step off the stage.
    bubble: "#143634",
    bubbleEdge: "rgba(122, 219, 209, 0.22)",
    bubbleTheirs: "#20262D",
  },
  light: {
    bg: "#EEF0F2",
    side: "#EEF0F2",
    surface: "#EEF0F2",
    grouped: "#EEF0F2",
    ink: "#0B3B3C",
    ink2: "#1F2B2D",
    muted: "#596466",
    inkMuted: "#596466",
    // Times and the quietest words: 4.5:1 on the light stage's gray too (AA).
    faint: "#5F6A6C",
    line: "rgba(11, 59, 60, 0.09)",
    line2: "rgba(11, 59, 60, 0.13)",
    lineStrong: "rgba(11, 59, 60, 0.22)",
    raised: "#FFFFFF",
    pane: "#FFFFFF",
    glassSolid: "#FFFFFF",
    surfaceRaised: "#FFFFFF",
    raised2: "#F6F7F8",
    sunken: "#E6EAEB",
    surfaceSunken: "#E6EAEB",
    agentSoft: "#F6F7F8",
    plate: "rgba(11, 59, 60, 0.05)",
    plateSoft: "rgba(11, 59, 60, 0.03)",
    chip: "rgba(255, 255, 255, 0.7)",
    // What waits on you: the teal's deep step as words.
    amber: "#0B6E6D",
    amberInk: "#0B6E6D",
    warn: "#0B6E6D",
    onWarn: "#FFFFFF",
    attention: "#0B6E6D",
    onAttention: "#FFFFFF",
    warnSoft: "#E6F4F1",
    attentionSoft: "#E6F4F1",
    info: "#0B6E6D",
    bubble: "#E6F4F1",
    bubbleEdge: "rgba(255, 255, 255, 0.9)",
    bubbleTheirs: "#F6F7F8",
  },
};

export function appColors(scheme: Scheme): AppColors {
  return { ...fromBrand(scheme), ...GLASS_INKS[scheme] };
}

/** A card inside a dark sheet: one step above the sheet, as the sheet is one above the screen. */
const DARK_SHEET_CARD = "#2A323B";

/**
 * The colors inside a form sheet. In dark the sheet is lifted one step above the screen behind it (the dark
 * page's own color made the two read as one) and its cards one more, as the system's own sheets do. Light
 * keeps the grouped gray with white cards on it, which already stands apart from the dimmed white screen.
 */
export function sheetColors(colors: AppColors, scheme: Scheme): AppColors {
  if (scheme !== "dark") return colors;
  return {
    ...colors,
    // The sheet on the glass's own step (`--db-palco-3`), its cards one more: each step told apart.
    bg: colors.raised2,
    grouped: colors.raised2,
    surface: colors.raised2,
    raised: DARK_SHEET_CARD,
    raised2: DARK_SHEET_CARD,
    surfaceRaised: DARK_SHEET_CARD,
    // Android's "glass" plates (round buttons) are opaque: a card's tone, so they don't vanish into the sheet.
    glassSolid: DARK_SHEET_CARD,
  };
}

/** Light elevations are softer (a hairline and a short shadow, like iOS); dark keeps the tokens'. */
const NATIVE_LIGHT_SHADOWS: Partial<Record<ShadowName, ShadowLayer[]>> = {
  e1: [
    { x: 0, y: 1, blur: 2, spread: 0, color: "rgba(0, 0, 0, 0.04)" },
    { x: 0, y: 0, blur: 0, spread: 0.5, color: "rgba(60, 60, 67, 0.12)" },
  ],
  e2: [
    { x: 0, y: 4, blur: 14, spread: -6, color: "rgba(0, 0, 0, 0.12)" },
    { x: 0, y: 0, blur: 0, spread: 0.5, color: "rgba(60, 60, 67, 0.14)" },
  ],
};

export function appShadows(scheme: Scheme): Record<ShadowName, ShadowLayer[]> {
  return scheme === "dark" ? tokenShadows.dark : { ...tokenShadows.light, ...NATIVE_LIGHT_SHADOWS };
}

/** A `#rrggbb` color at `alpha` (0–1), as `#rrggbbaa`. */
export const withAlpha = (hex: string, alpha: number) =>
  `${hex.slice(0, 7)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;

function parseHexRgb(hex: string): [number, number, number] | null {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return null;
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const c = [r, g, b].map((v) => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

/**
 * A bright bot/accent color made readable as text on the current theme: in dark it stays as-is; in light the brand
 * lime maps to `#336B00` and any other bright hex is deepened until it holds at least 4.5:1 on the light stage.
 */
export function accentInk(hex: string, scheme: Scheme): string {
  if (scheme === "dark") return hex;
  if (hex.toLowerCase() === "#33aca2") return "#0B6E6D";
  const rgb = parseHexRgb(hex);
  if (!rgb) return "#0B6E6D";
  const stageLum = relativeLuminance([0xee, 0xf0, 0xf2]);
  const ratio = (c: [number, number, number]) => {
    const l = relativeLuminance(c);
    return (Math.max(l, stageLum) + 0.05) / (Math.min(l, stageLum) + 0.05);
  };
  if (ratio(rgb) >= 4.5) return hex;
  for (let step = 1; step <= 16; step++) {
    const f = 1 - step * 0.055;
    const next: [number, number, number] = [
      Math.max(10, Math.round(rgb[0] * f)),
      Math.max(10, Math.round(rgb[1] * f)),
      Math.max(10, Math.round(rgb[2] * f)),
    ];
    if (ratio(next) >= 4.5) {
      return `#${next.map((n) => n.toString(16).padStart(2, "0")).join("")}`;
    }
  }
  return "#0B3B3C";
}

export type ToastTone = "success" | "info" | "warning" | "danger" | "neutral";

/**
 * A toast's tone: a failure (`x`, `alert`) is danger, a done check (or no icon) success, any other icon neutral.
 * The web's toasts glow the same way per tone (`.ac-toast--*`).
 */
export const toastToneOf = (icon: string | undefined): ToastTone =>
  icon === "x" || icon === "alert" ? "danger" : icon === undefined || icon === "check" ? "success" : "neutral";

/** A tone's color: its icon's, and its glow's (neutral's glow is fainter than its icon). */
export const toneColor = (colors: AppColors, tone: ToastTone) =>
  ({ success: colors.ok, info: colors.agent, warning: colors.warn, danger: colors.danger, neutral: colors.ink2 })[tone];

/**
 * The tone's soft glow from the toast's right edge, as the web's (24% of the tone in light, 30% in dark, fading out
 * over the last 45%): the gradient's colors and stops, left to right.
 */
export function toastGlow(colors: AppColors, tone: ToastTone, scheme: Scheme) {
  const color = tone === "neutral" ? colors.faint : toneColor(colors, tone);
  return {
    colors: [withAlpha(color, 0), withAlpha(color, 0), withAlpha(color, scheme === "dark" ? 0.3 : 0.24)] as const,
    locations: [0, 0.55, 1] as const,
  };
}
