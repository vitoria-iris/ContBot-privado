import { contbotSymbol, dougFavicon } from "@dougbot/ui/brand/dougbot-files";
import { memo, useId, useMemo } from "react";
import { StyleSheet, View } from "react-native";
import { SvgXml } from "react-native-svg";

/** ContBot's official symbol (design/contbot.pen), shared with the web app. */
export const DOUG_LOGO_XML = contbotSymbol();

/** Simplified 3-arc ContBot symbol for small marks (<= 32 pt), matching web's `/favicon.svg`. */
export const CONTBOT_MARK_SMALL_XML = dougFavicon();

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

/** ContBot's official logo at `size` (simplified small mark under 32 pt, full symbol above). */
export const DougLogo = memo(function DougLogo({ size }: { size: number }) {
  const scope = useId().replace(/[^a-zA-Z0-9]/g, "");
  const source = size <= 32 ? CONTBOT_MARK_SMALL_XML : DOUG_LOGO_XML;
  const xml = useMemo(() => scopeSvgIds(source, scope), [source, scope]);
  return (
    <View
      style={[styles.box, { width: size, height: size }]}
      accessibilityElementsHidden
      importantForAccessibility="no"
    >
      <SvgXml xml={xml} width={size} height={size} />
    </View>
  );
});

const styles = StyleSheet.create({ box: { alignItems: "center", justifyContent: "center" } });
