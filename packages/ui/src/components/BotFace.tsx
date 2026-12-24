import type { DougBotEstado, DougBotOpcoes } from "../brand/dougbot-avatar.js";
import { cx } from "../cx";
import { DOUG_LOGO_URL } from "./Logo";
import { Mascote, mascotOfBot } from "./Mascote";

/**
 * A bot standing still. ContoBot draws its felt mascot (design/mascotes) where the upstream drew a ContoBot by code, so
 * every place that still hands it a house bot (the landing pages, a still fallback of a face) shows this instance's
 * identity: the rainbow for ContoBot, a form picked from who it is for the rest (`mascotOfBot`). `marca` is the
 * product's mark: ContoBot's own symbol. `estado` stays on the box (`data-estado`) for the motions the CSS gives it.
 * `guess` is the size it draws at, to choose the mascot's small picture below 32 px.
 */
export function BotFace({
  bot,
  estado = "ok",
  guess = 36,
  marca = false,
  className,
}: {
  bot: DougBotOpcoes;
  estado?: DougBotEstado;
  guess?: number;
  /** The product's own mark (the boot's), ContoBot's symbol. */
  marca?: boolean;
  className?: string;
}) {
  if (marca)
    return (
      <span className={cx("ac-bot", className)} data-estado={estado}>
        <img className="ac-bot__img" src={DOUG_LOGO_URL} alt="" draggable={false} decoding="async" />
      </span>
    );
  const { shape, color } = mascotOfBot(bot);
  return (
    <span className={cx("ac-bot", className)} data-estado={estado}>
      <Mascote forma={shape} cor={color} tamanho="fill" medida={guess} />
    </span>
  );
}
