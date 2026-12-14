import type { CSSProperties } from "react";
import { cx } from "../cx";
import type { DougArt, DougFaceName } from "../motion/doug-face";

/**
 * ContBot's mark where the upstream drew the Doug's face that moves, on the web and the desktop (docs/adr/doug-0060-animations.md): the identity's still
 * drawing as images (decoded once, composited), his eyes drawn over it from `motion/doug-face` (the phone's numbers).
 * He blinks now and then, a face change opens behind a quick squash, a thinking face drifts its eyes, a sleeping one
 * breathes: CSS on transform only (`motion.css`), nothing with prefers-reduced-motion. Decoration unless `label` says
 * what it is.
 */
export function DougFace({
  size,
  art: _art = "logo",
  face: _face = "idle",
  alive: _alive = true,
  dark: _dark = false,
  seed: _seed = 1,
  label,
  className,
  style,
}: {
  size: number;
  /** The official logo (the green tile, the Doug peeking) or his head alone. */
  art?: DougArt;
  face?: DougFaceName;
  /** Blinks and the faces' loops; off for a still picture. */
  alive?: boolean;
  /** His head alone on a dark ground: green glass with ink eyes (the icon by night). */
  dark?: boolean;
  /** Two faces on a page blink out of step. */
  seed?: number;
  label?: string;
  className?: string;
  style?: CSSProperties;
}) {
  // ContBot: its mark, still, in the face's box (the Doug's eyes and blinks are not drawn; the props stay for callers).
  return (
    <span
      className={cx("db-face", className)}
      style={{ width: size, height: size, display: "inline-block", ...style }}
      {...(label ? { role: "img", "aria-label": label } : { "aria-hidden": true })}
    >
      <img
        src={size <= 32 ? "/favicon.svg" : "/contbot.svg"}
        alt=""
        draggable={false}
        decoding="async"
        style={{ width: "100%", height: "100%", objectFit: "contain" }}
      />
    </span>
  );
}
