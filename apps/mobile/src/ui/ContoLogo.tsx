import { memo, useId, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { SvgXml } from "react-native-svg";
import { CONTOBOT_MARK } from "@/brand/doug-icons.js";

export const CONTO_LOGO_XML = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -8 100 100">${CONTOBOT_MARK}</svg>`;

/**
 * An SVG's ids made its own (`fp` → `fp-r3`, and every `url(#…)`/`href="#…"` with them): a page that draws the logo
 * several times (a browser) resolves each gradient and clip to the first copy's otherwise, and later copies lose them.
 */
export function scopeSvgIds(xml: string, scope: string): string {
  const ids = [...xml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1] ?? "");
  let out = xml;
  for (const id of ids) {
    const own = `${id}-${scope}`;
    out = out
      .split(`id="${id}"`)
      .join(`id="${own}"`)
      .split(`url(#${id})`)
      .join(`url(#${own})`)
      .split(`href="#${id}"`)
      .join(`href="#${own}"`);
  }
  return out;
}

/** The logo at `size`, its corner as the app icon's (24% of the side). */
export const ContoLogo = memo(function ContoLogo({ size }: { size: number }) {
  const scope = useId().replace(/[^a-zA-Z0-9]/g, "");
  const xml = useMemo(() => scopeSvgIds(CONTO_LOGO_XML, scope), [scope]);
  return (
    <View
      style={[styles.box, { width: size, height: size, borderRadius: 0 }]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <SvgXml xml={xml} width={size} height={size} />
    </View>
  );
});

const styles = StyleSheet.create({ box: { overflow: "hidden" } });
