import { usePlanUsage } from "@contobot/client";
import { groupUsageAccounts } from "@contobot/client/lib/plan-usage";
import { useTranslation } from "react-i18next";
import { ActivityIndicator, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, ProviderLogo, SheetScreen, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { planLimitBars } from "../chats/clean-list";
import { useColors } from "../shared/hooks";
import { goBack } from "../shared/parts";
import { Meter, usePlanTone } from "./parts";

/** Remaining share of each AI plan the usage read knows; empty when none has a window. */
export function PlanLimitsSheet() {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const c = useColors();
  const toneOf = usePlanTone();
  const usage = usePlanUsage(orgId);
  const accounts = usage.data ? groupUsageAccounts(usage.data.accounts, undefined) : [];
  const bars = planLimitBars(accounts);
  const known = bars.filter((b) => b.remaining !== null);
  return (
    <SheetScreen>
      <Text variant="title" accessibilityRole="header">
        {t("mobile.clean.limitsTitle")}
      </Text>
      {usage.isLoading ? <ActivityIndicator color={c.muted} /> : null}
      {!usage.isLoading && known.length === 0 ? (
        <Text variant="small" tone="muted">
          {t("mobile.clean.limitsEmpty")}
        </Text>
      ) : null}
      {bars.map((bar) => (
        <View key={bar.id} style={styles.row}>
          <View style={styles.head}>
            <ProviderLogo id={bar.logoId} size="sm" />
            <Text variant="subhead" style={styles.grow}>
              {bar.name}
            </Text>
            <Text variant="subhead" tone="muted">
              {bar.remaining === null
                ? t("mobile.clean.limitsUnknown")
                : t("mobile.clean.limitsLeft", { percent: Math.round(bar.remaining) })}
            </Text>
          </View>
          {bar.remaining !== null ? (
            <Meter
              value={bar.remaining}
              label={t("mobile.clean.limitsLeft", { percent: Math.round(bar.remaining) })}
              color={toneOf(bar.remaining <= 10 ? "critical" : bar.remaining <= 20 ? "almost" : "ok")}
            />
          ) : null}
        </View>
      ))}
      <Button
        variant="secondary"
        wide
        label={t("mobile.usageSheet.seeAll")}
        onPress={() => {
          goBack();
          setTimeout(() => router.push("/usage"), 0);
        }}
      />
    </SheetScreen>
  );
}

const styles = StyleSheet.create({
  row: { gap: 8, paddingVertical: 8 },
  head: { flexDirection: "row", alignItems: "center", gap: 8 },
  grow: { flex: 1 },
});
