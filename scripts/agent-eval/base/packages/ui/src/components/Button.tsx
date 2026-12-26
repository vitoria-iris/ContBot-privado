import type { ButtonHTMLAttributes } from "react";

/** The kit's button. `sm` in toolbars and rows, the default in forms and pages. */
export function Button({
  variant = "quiet",
  size = "md",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "main" | "quiet"; size?: "sm" | "md" }) {
  return <button type="button" className={`ac-button ac-button--${variant} ac-button--${size}`} {...rest} />;
}
