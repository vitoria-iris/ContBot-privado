import { DougLogo } from "./DougLogo";

/**
 * ContBot's official mark. A workspace without a logo of its own wears it, matching web's `LogoMark = DougMark`.
 */
export function LogoMark({ size }: { size: number }) {
  return <DougLogo size={size} />;
}
