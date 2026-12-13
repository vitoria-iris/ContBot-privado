import {
  type AgentAppearance,
  defaultMascotShape,
  MASCOT_DEFAULT_COLORS,
  MASCOT_SHAPES,
  type MascotShape,
  mascotOf,
  RAINBOW_ARCS,
} from "@dougbot/tokens/look";
import type { CSSProperties, HTMLAttributes } from "react";
import { cx } from "../cx";

export {
  MASCOT_DEFAULT_COLORS,
  MASCOT_PALETTE,
  MASCOT_SHAPES,
  type MascotShape,
  mascotOf,
} from "@dougbot/tokens/look";

/**
 * The mascot for one of the upstream's drawn bots (`DougBotOpcoes`: a house bot by name, or a free form), where no
 * agent's saved look is at hand (the landing pages, a still fallback): the rainbow for the Doug, else a form picked
 * from who it is, in its default color. Where the agent is known, `mascotOfWho` reads its saved mascot instead.
 */
export function mascotOfBot(bot: {
  bot?: string | undefined;
  forma?: string | undefined;
  figura?: string | undefined;
  cor?: string | undefined;
}): { shape: MascotShape; color: `#${string}` } {
  const shape = defaultMascotShape(
    bot.bot ?? `${bot.forma ?? ""}|${bot.figura ?? ""}|${bot.cor ?? ""}`,
    bot.bot === "doug",
  );
  return { shape, color: MASCOT_DEFAULT_COLORS[shape] };
}

/** An agent's mascot from who it is (`AgenteParaBot`'s fields): its saved look, else its form by handle or name. */
export function mascotOfWho(
  who: { name: string; handle?: string | null; builtin?: string | null; look?: AgentAppearance | null } | undefined,
  appearance?: AgentAppearance | null,
): { shape: MascotShape; color: `#${string}` } {
  if (!who) return mascotOf(appearance, "", true);
  return mascotOf(appearance ?? who.look, who.handle || who.name, who.builtin === "right_hand");
}

/** Where the web app serves the felt pictures (apps/web/public/mascotes, copied from design/mascotes). */
export const MASCOT_BASE = "/mascotes";

/** Below this, the form's own small picture (`{forma}-mini.png`) when its color is the default. */
const MINI_BELOW = 32;

/** The forms' names as people read them (the picker's labels). */
export const MASCOT_NAMES: Record<MascotShape, string> = {
  "arco-iris": "Arco-íris",
  nuvem: "Nuvem",
  gota: "Gota",
  triangulo: "Triângulo",
  hexagono: "Hexágono",
  quadrado: "Quadrado",
  pentagono: "Pentágono",
};

const HEX = /^#[0-9a-f]{6}$/i;

export interface MascoteProps extends Omit<HTMLAttributes<HTMLSpanElement>, "children"> {
  /** Its form (design/mascotes). */
  forma: MascotShape;
  /** Its felt color, "#rrggbb"; for the rainbow, its body's. Left out or invalid: the form's default. */
  cor?: string | null;
  /** Its side in px; `"fill"` fills its box (the box decides its size, as an avatar's does). */
  tamanho?: number | "fill";
  /**
   * For `"fill"`: the size it will draw at, to choose the small picture under 32 px. Left out with `"fill"`: the
   * full render.
   */
  medida?: number;
  /** Its name, said to a screen reader; left out, it is decoration. */
  rotulo?: string;
}

/**
 * ContBot's felt mascot in any color. In the form's default color it is the finished render: `{forma}.png`, or under
 * 32 px its small picture (`{forma}-mini.png`). In any other color each felt piece is drawn in layers: the color, cut
 * to the piece by its texture (`mask-image: {forma}-textura.png`); the texture itself over it in `multiply`, which
 * gives the felt its light and fibers; and the details (`{forma}-detalhes.png`: eyes) on top. The textures' felt is a
 * light gray (about #dedede), so the tinted piece is brightened by 1.15 to bring the chosen color back to its value.
 * The rainbow has four pieces (`arco-iris-textura-1..4`): three arcs in their own colors and the body, which takes the
 * chosen color.
 */
export function Mascote({ forma, cor, tamanho = 40, medida, rotulo, className, style, ...rest }: MascoteProps) {
  const shape: MascotShape = (MASCOT_SHAPES as readonly string[]).includes(forma) ? forma : "nuvem";
  const base = MASCOT_DEFAULT_COLORS[shape];
  const color = cor && HEX.test(cor) ? cor.toLowerCase() : base;
  const px = tamanho === "fill" ? medida : tamanho;
  const dir = `${MASCOT_BASE}/${shape}/${shape}`;
  const custom = color !== base;
  const mini = !custom && px !== undefined && px < MINI_BELOW;
  const box: CSSProperties =
    tamanho === "fill" ? { width: "100%", height: "100%" } : { width: tamanho, height: tamanho };
  const a11y = rotulo ? ({ role: "img", "aria-label": rotulo } as const) : ({ "aria-hidden": true } as const);
  const pieces: { texture: string; color: string }[] =
    shape === "arco-iris"
      ? [
          ...RAINBOW_ARCS.map((c, i) => ({ texture: `${dir}-textura-${i + 1}.png`, color: c })),
          { texture: `${dir}-textura-4.png`, color },
        ]
      : [{ texture: `${dir}-textura.png`, color }];
  return (
    <span
      {...rest}
      {...a11y}
      className={cx("cb-mascote", mini && "cb-mascote--mini", custom && "cb-mascote--tingido", className)}
      data-forma={shape}
      style={{ ...box, ...style }}
    >
      {!custom ? (
        <img
          className="cb-mascote__camada"
          src={mini ? `${dir}-mini.png` : `${dir}.png`}
          alt=""
          draggable={false}
          decoding="async"
        />
      ) : (
        <>
          {pieces.map((p) => (
            <span key={p.texture} className="cb-mascote__peca">
              <span
                className="cb-mascote__cor"
                style={
                  {
                    backgroundColor: p.color,
                    maskImage: `url("${p.texture}")`,
                    WebkitMaskImage: `url("${p.texture}")`,
                  } as CSSProperties
                }
              />
              <img
                className="cb-mascote__camada cb-mascote__textura"
                src={p.texture}
                alt=""
                draggable={false}
                decoding="async"
              />
            </span>
          ))}
          <img className="cb-mascote__camada" src={`${dir}-detalhes.png`} alt="" draggable={false} decoding="async" />
        </>
      )}
    </span>
  );
}
