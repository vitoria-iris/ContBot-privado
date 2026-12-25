import { useApprovalSkip, useSetApprovalSkip } from "@contobot/client";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { Alert, StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, Icon, Text, useTheme } from "@/ui";
import { specularGlassBox } from "@/ui/glass-look";
import { useColors } from "../shared/hooks";

/**
 * "Skip approvals" in your own direct message with an agent (docs/adr/doug-0223-skip-approvals-in-a-conversation.md):
 * the header's shield says what goes ahead and what still asks before turning it on, and turns it off at a second
 * press; the line above the box stays for as long as it is on.
 */
export function useApprovalSkipAction(channelId: string, agentName: string | null) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const state = useApprovalSkip(orgId, agentName ? channelId : undefined);
  const set = useSetApprovalSkip(orgId, channelId);
  const { mutate } = set;
  const change = useCallback(
    (on: boolean) => mutate(on, { onError: () => Alert.alert(t("approvalSkip.failed")) }),
    [mutate, t],
  );
  const press = useCallback(() => {
    if (state.data?.on) return change(false);
    Alert.alert(
      t("approvalSkip.title"),
      [
        t("approvalSkip.lead", { name: agentName }),
        `${t("approvalSkip.passesTitle")} ${t("approvalSkip.passes")}`,
        `${t("approvalSkip.staysTitle")} ${t("approvalSkip.stays")}`,
      ].join("\n\n"),
      [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("approvalSkip.turnOn"), onPress: () => change(true) },
      ],
    );
  }, [state.data?.on, change, t, agentName]);
  return { state: agentName ? state.data : undefined, pending: set.isPending, press, turnOff: () => change(false) };
}

export function ApprovalSkipLine({ pending, onTurnOff }: { pending: boolean; onTurnOff: () => void }) {
  const { t } = useTranslation();
  const c = useColors();
  const { scheme } = useTheme();
  return (
    <View accessibilityLiveRegion="polite" style={[styles.line, specularGlassBox(scheme, "card", 16)]}>
      <Icon name="shield" size={15} color={c.ink2} />
      <Text variant="small" tone="ink2" style={styles.text}>
        {t("approvalSkip.on")}
      </Text>
      <Button variant="secondary" size="sm" label={t("approvalSkip.turnOff")} disabled={pending} onPress={onTurnOff} />
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 12,
    marginBottom: 8,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  text: { flex: 1, minWidth: 0, fontWeight: "600" },
});
