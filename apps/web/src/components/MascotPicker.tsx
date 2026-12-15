import {
  type AgentFullLook,
  MASCOT_DEFAULT_COLORS,
  MASCOT_NAMES,
  MASCOT_PALETTE,
  MASCOT_SHAPES,
  Mascote,
  type MascotShape,
  mascotOf,
} from "@dougbot/ui";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * ContBot's mascot picker (design/contbot.pen): the seven felt forms, the design system's nine colors and a custom
 * hex, with the mascot drawn live as it changes. It edits the look's `mascot` and `mascotColor`; the agent's page saves
 * them with the rest of its look, and every place the agent shows follows (they all draw its look).
 */
export function MascotPicker({
  look,
  seed,
  rightHand,
  onChange,
}: {
  look: AgentFullLook;
  /** Who it is, for the default form until one is saved (its handle, else its name). */
  seed: string;
  rightHand?: boolean;
  onChange: (look: AgentFullLook) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { shape, color } = mascotOf(look, seed, rightHand);
  const [hex, setHex] = useState<string>(color);
  useEffect(() => setHex(color), [color]);

  const pick = (next: { mascot?: MascotShape; mascotColor?: string }) =>
    onChange({
      ...look,
      mascot: next.mascot ?? shape,
      mascotColor: (next.mascotColor ?? color).toLowerCase() as `#${string}`,
    });
  // A new form takes its own color, unless a color other than the old form's was picked.
  const pickForm = (form: MascotShape) =>
    pick({ mascot: form, mascotColor: color === MASCOT_DEFAULT_COLORS[shape] ? MASCOT_DEFAULT_COLORS[form] : color });
  const typed = (value: string) => {
    const v = value.trim().startsWith("#") ? value.trim() : `#${value.trim()}`;
    setHex(value);
    if (HEX.test(v)) pick({ mascotColor: v });
  };

  return (
    <div className="cb-mpick-box">
      <div className="cb-mpick">
        <div className="cb-mpick__preview" aria-label={t("look.mascot.preview")} role="img">
          <Mascote forma={shape} cor={color} tamanho={112} />
        </div>
        <div className="cb-mpick__controls">
          <div className="cb-mpick__head">
            <span className="newag__label">{t("look.mascot.title")}</span>
            <span className="cb-mpick__hint">{t("look.mascot.hint")}</span>
          </div>

          <fieldset className="cb-mpick__group">
            <legend className="cb-mpick__legend">{t("look.mascot.form")}</legend>
            <div className="cb-mpick__forms">
              {MASCOT_SHAPES.map((form) => (
                <button
                  key={form}
                  type="button"
                  className="cb-mpick__form"
                  aria-pressed={form === shape}
                  title={MASCOT_NAMES[form]}
                  onClick={() => pickForm(form)}
                >
                  <Mascote forma={form} cor={form === shape ? color : MASCOT_DEFAULT_COLORS[form]} tamanho={40} />
                  <span className="cb-mpick__form-name">{MASCOT_NAMES[form]}</span>
                </button>
              ))}
            </div>
          </fieldset>

          <fieldset className="cb-mpick__group">
            <legend className="cb-mpick__legend">{t("look.mascot.color")}</legend>
            <div className="cb-mpick__dots">
              {MASCOT_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="cb-mpick__dot"
                  style={{ background: c }}
                  aria-pressed={c === color}
                  aria-label={c}
                  title={c}
                  onClick={() => pick({ mascotColor: c })}
                />
              ))}
              <button
                type="button"
                className="cb-mpick__reset ac-btn ac-btn--ghost ac-btn--sm"
                onClick={() => pick({ mascotColor: MASCOT_DEFAULT_COLORS[shape] })}
                disabled={color === MASCOT_DEFAULT_COLORS[shape]}
              >
                {t("look.mascot.default")}
              </button>
            </div>
            <label className="cb-mpick__custom" htmlFor={`${id}-hex`}>
              <span className="cb-mpick__legend">{t("look.mascot.custom")}</span>
              <span className="cb-mpick__custom-row">
                <input
                  type="color"
                  className="cb-mpick__swatch"
                  value={HEX.test(color) ? color : "#000000"}
                  aria-label={t("look.mascot.custom")}
                  onChange={(e) => pick({ mascotColor: e.target.value })}
                />
                <input
                  id={`${id}-hex`}
                  className="ac-input cb-mpick__hex"
                  value={hex}
                  spellCheck={false}
                  maxLength={7}
                  placeholder="#7b49d6"
                  aria-describedby={`${id}-hexhint`}
                  onChange={(e) => typed(e.target.value)}
                />
              </span>
              <span id={`${id}-hexhint`} className="cb-mpick__hint">
                {shape === "arco-iris" ? t("look.mascot.bodyHint") : t("look.mascot.customHint")}
              </span>
            </label>
          </fieldset>
        </div>
      </div>
    </div>
  );
}
