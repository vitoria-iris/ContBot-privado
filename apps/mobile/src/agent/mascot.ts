import {
  MASCOT_DEFAULT_COLORS,
  MASCOT_SHAPES,
  type MascotShape,
  mascotEyes,
  mascotOf,
  RAINBOW_ARCS,
} from "@contobot/tokens/look";

/**
 * ContBot's felt mascot on the phone, the rules shared by the views (`Mascote`), the stickers and the Live Activity's
 * faces. Pure (no React Native): unit-tested.
 */

const HEX = /^#[0-9a-f]{6}$/i;

export interface MascotWho {
  id?: string | null | undefined;
  name?: string | null | undefined;
  handle?: string | null | undefined;
  builtin?: string | null | undefined;
  mascot?: MascotShape | undefined;
  mascotColor?: `#${string}` | undefined;
}

/** An agent's mascot, as the web's `Avatar` picks it: the saved look, else a form by handle or name. */
export function mascotFor(who: MascotWho): { shape: MascotShape; color: `#${string}` } {
  return mascotOf(
    {
      ...(who.mascot ? { mascot: who.mascot } : {}),
      ...(who.mascotColor ? { mascotColor: who.mascotColor } : {}),
    },
    who.handle || who.name || who.id || "",
    // Looks that stand for the product before any agent is read carry no `builtin`, only its name.
    who.builtin === "right_hand" || /^(doug|contobot)$/i.test(who.handle || who.name || ""),
  );
}

/**
 * The pictures (under the server's `/mascotes`) that draw a mascot: the finished render in the form's default color,
 * else the felt pieces to tint and, over them, the eyes in the tone that color asks for (`mascotEyes`).
 */
export function mascotArt(forma: string, cor?: string | null) {
  const shape: MascotShape = (MASCOT_SHAPES as readonly string[]).includes(forma) ? (forma as MascotShape) : "nuvem";
  const base = MASCOT_DEFAULT_COLORS[shape];
  const color = cor && HEX.test(cor) ? (cor.toLowerCase() as `#${string}`) : base;
  const dir = `/mascotes/${shape}/${shape}`;
  if (color === base) return { plain: `${dir}.png`, mini: `${dir}-mini.png`, pieces: [], details: null };
  const pieces: { texture: string; color: string }[] =
    shape === "arco-iris"
      ? [
          ...RAINBOW_ARCS.map((c, i) => ({ texture: `${dir}-textura-${i + 1}.png`, color: c as string })),
          { texture: `${dir}-textura-4.png`, color },
        ]
      : [{ texture: `${dir}-textura.png`, color }];
  return { plain: null, mini: null, pieces, details: `${dir}-olhos-${mascotEyes(color)}.png` };
}
