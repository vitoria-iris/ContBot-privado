import { type CSSProperties, type HTMLAttributes, type ReactNode, useSyncExternalStore } from "react";
import { BRAND_NAME, brandName, subscribeBrand } from "../brand/doug";
import type { DougBotEstado } from "../brand/dougbot-avatar.js";
import { cx } from "../cx";

/** Shared web asset for the ContoBot signature and standalone mark. */
export const DOUG_LOGO_URL = "/contobot.svg";

/** The logo as a picture: ContoBot's avatar everywhere and the product's mark. Decoration unless `label` says it. */
export function DougLogoImage({
  size,
  className,
  label,
  fill = false,
}: {
  size?: number;
  className?: string;
  label?: string;
  /** Fills its box (the mark's own size), so the picture never grows past it where no style sizes it. */
  fill?: boolean;
}) {
  return (
    <img
      src={size && size <= 32 ? "/favicon.svg" : DOUG_LOGO_URL}
      className={cx("db-logo", className)}
      width={size}
      height={size}
      alt={label ?? ""}
      aria-hidden={label ? undefined : true}
      style={fill ? { width: "100%", height: "100%", display: "block" } : undefined}
      draggable={false}
      decoding="async"
    />
  );
}

/** The standalone symbol, sized by the caller. */
export function DougMark({
  size,
  className,
  label,
  style,
  estado: _estado,
  ...rest
}: {
  size?: number;
  className?: string;
  label?: string;
  /** His state (§2): at work while something loads. */
  estado?: DougBotEstado;
} & Omit<HTMLAttributes<HTMLSpanElement>, "children">) {
  const shared = {
    ...rest,
    className: cx("ac-logo__mark", className),
    style: size ? { width: size, height: size, ...style } : style,
  };
  // ContoBot's mark is the rainbow mascot in every state (`estado` is kept for callers; it says nothing now).
  const face = <DougLogoImage size={size} fill />;
  return label ? (
    <span {...shared} role="img" aria-label={label}>
      {face}
    </span>
  ) : (
    <span {...shared} aria-hidden="true">
      {face}
    </span>
  );
}

/** The product's mark wherever the app showed its own (kept as `LogoMark` so every caller follows the brand). */
export const LogoMark = DougMark;

export interface LogoProps {
  /** Kept for callers: both variants show the signature. */
  variant?: "main" | "expanded";
  /** One-color version. */
  mono?: boolean;
  /** The name’s size in px. */
  size?: number;
  className?: string;
  style?: CSSProperties;
}

/** ContoBot uses a single weight. Client names keep the split at the first space. */
const SignatureName = ({ name }: { name: string }) => {
  if (name === BRAND_NAME) return <b>{BRAND_NAME}</b>;
  const at = name.indexOf(" ");
  return at < 0 ? (
    <b>{name}</b>
  ) : (
    <>
      <b>{name.slice(0, at)}</b>
      {name.slice(at)}
    </>
  );
};

/**
 * The signature's name alone, without ContoBot beside it (the boot screens, where ContoBot walks into his tile above
 * it): the same two weights, following a client's name (ADR doug-0032).
 */
export function LogoWord({ className, ...rest }: Omit<HTMLAttributes<HTMLSpanElement>, "children">) {
  const name = useSyncExternalStore(subscribeBrand, brandName, brandName);
  return (
    <span {...rest} className={className}>
      <SignatureName name={name} />
    </span>
  );
}

/** The horizontal signature follows the configured product name. */
export function Logo({ mono, size = 22, className, style, mark }: LogoProps & { mark?: ReactNode }) {
  const name = useSyncExternalStore(subscribeBrand, brandName, brandName);
  return (
    <span
      className={cx("ac-logo", "db-assina", mono && "ac-logo--mono", className)}
      style={{ "--t": `${size}px`, ...style } as CSSProperties}
      role="img"
      aria-label={name}
    >
      {mark ? (
        <span className="ac-logo__mark" aria-hidden="true">
          {mark}
        </span>
      ) : (
        <DougMark />
      )}
      <span className="ac-logo__word" aria-hidden="true">
        <SignatureName name={name} />
      </span>
    </span>
  );
}
