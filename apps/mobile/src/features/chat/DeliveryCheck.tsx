import {
  type Delivery,
  type DeliveryPicture,
  type DeliveryTone,
  deliveryTone,
  deliveryWord,
} from "@contobot/client/lib/delivery";
import { useTranslation } from "react-i18next";
import { Pressable, type StyleProp, StyleSheet, View, type ViewStyle } from "react-native";
import { openLink } from "@/lib/open-link";
import { Icon, type IconName, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { useColors } from "../shared/hooks";

const MARKS: Record<DeliveryTone, IconName> = {
  verified: "check",
  unchecked: "info",
  error: "x",
  stale: "clock",
  stopped: "stop",
};

/** A tone's colour: only a verified delivery takes the success one. */
export function deliveryColor(c: ReturnType<typeof useColors>, tone: DeliveryTone): string {
  if (tone === "verified") return c.ok;
  if (tone === "error") return c.danger;
  // The glass theme paints "warn" teal, as the success colour: these two keep the ink.
  if (tone === "stale" || tone === "stopped") return c.ink;
  return c.muted;
}

/**
 * How a delivery was checked (docs/adr/doug-0231-verified-delivery.md) on the phone, above its proof: the web's
 * `DeliveryCheck`, with the same rules.
 */
export function DeliveryCheck({ delivery: d, style }: { delivery: Delivery; style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation();
  const c = useColors();
  const tone = deliveryTone(d);
  const also = d.state === "stopped" && (d.check === "error" || d.check === "stale") ? d.check : null;
  const color = deliveryColor(c, tone);
  return (
    <View style={[styles.box, style]} accessibilityLabel={t("deliveryCheck.group")}>
      <View style={styles.head}>
        <Icon name={MARKS[tone]} size={13} color={color} />
        <Text variant="caption" style={[styles.words, { color }]}>
          {t(deliveryWord(tone))}
          {also ? (
            <Text variant="caption" style={{ color: deliveryColor(c, also) }}>
              {" "}
              · {t(deliveryWord(also))}
            </Text>
          ) : null}
        </Text>
      </View>
      {d.ran ? (
        <Text variant="caption" tone="ink2">
          {d.ran.result
            ? t("deliveryCheck.ran", { step: d.ran.label, result: d.ran.result })
            : t("deliveryCheck.ranOnly", { step: d.ran.label })}
        </Text>
      ) : null}
      {d.notChecked ? (
        <Text variant="caption" tone="ink2">
          {d.notChecked}
        </Text>
      ) : null}
      {d.needs ? (
        <Text variant="caption" tone="ink">
          {t("deliveryCheck.needs", { what: d.needs })}
        </Text>
      ) : null}
      {d.link || d.after ? (
        <View style={styles.acts}>
          {d.before ? <Picture file={d.before} label={t("deliveryCheck.before")} /> : null}
          {d.after ? <Picture file={d.after} label={d.before ? t("deliveryCheck.after") : d.after.label} /> : null}
          {d.link ? (
            <Act icon="link" label={t("deliveryCheck.open")} onPress={() => openLink(d.link as string)} />
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function Picture({ file, label }: { file: DeliveryPicture; label: string }) {
  return (
    <Act icon="image" label={label} onPress={() => router.push({ pathname: "/file/[id]", params: { id: file.ref } })} />
  );
}

function Act({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={{ top: 8, bottom: 8 }}
      style={({ pressed }) => [styles.act, { borderColor: c.bubbleTheirsEdge }, pressed && styles.pressed]}
    >
      <Icon name={icon} size={13} color={c.ink2} />
      <Text variant="caption" tone="ink2" numberOfLines={1} style={styles.label}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  box: { marginTop: 8, rowGap: 4 },
  head: { flexDirection: "row", alignItems: "center", columnGap: 6 },
  words: { flexShrink: 1 },
  acts: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  act: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    minHeight: 28,
    maxWidth: 220,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
  },
  label: { flexShrink: 1 },
  pressed: { opacity: 0.6 },
});
