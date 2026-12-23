import { usePlanUsage } from "@contobot/client";
import { marketplaceWords } from "@contobot/client/lib/marketplace-words";
import { groupUsageAccounts } from "@contobot/client/lib/plan-usage";
import { useTranslation } from "react-i18next";
import { Modal, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useOrg } from "@/providers/org";
import { Icon, type IconName, PersonAvatar, Text, useTheme } from "@/ui";
import { glassInk } from "@/ui/glass-look";
import { router } from "@/ui/navigation";
import { SCREEN_X } from "@/ui/rhythm";
import { useColors, useOrgId } from "../shared/hooks";
import { useMyFace } from "../shared/tabHeader";
import { type DrawerPlaceId, drawerPlaceIds, planLimitBars } from "./clean-list";

const HREF: Record<DrawerPlaceId, { href: string; icon: IconName }> = {
  tasks: { href: "/issues", icon: "checkc" },
  calendar: { href: "/calendar", icon: "calendar" },
  routines: { href: "/routines", icon: "repeat" },
  dashboards: { href: "/dashboards", icon: "dashboard" },
  marketplace: { href: "/marketplace", icon: "store" },
  usage: { href: "/usage", icon: "chart" },
  wiki: { href: "/wiki", icon: "book" },
  computer: { href: "/settings/devices", icon: "laptop" },
  members: { href: "/me/members", icon: "members" },
};

/** The side drawer: places that already exist, usage at the foot, then the person's profile. */
export function PlacesDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { scheme } = useTheme();
  const ink = glassInk(scheme);
  const c = useColors();
  const safe = useSafeAreaInsets();
  const me = useMyFace();
  const { org } = useOrg();
  const orgId = useOrgId();
  const usage = usePlanUsage(orgId);
  const bars = planLimitBars(usage.data ? groupUsageAccounts(usage.data.accounts, undefined) : []);
  const tight = bars.filter((b) => b.remaining !== null).sort((a, b) => (a.remaining ?? 0) - (b.remaining ?? 0))[0];
  const places = drawerPlaceIds(org?.hiddenTools ?? []);
  const labelOf = (id: DrawerPlaceId) => {
    if (id === "tasks") return t("mobile.me.issues");
    if (id === "calendar") return t("mobile.homeTools.calendar");
    if (id === "routines") return t("routines.title");
    if (id === "dashboards") return t("mobile.me.dashboards");
    if (id === "marketplace") return marketplaceWords(i18n.language).title;
    if (id === "usage") return t("mobile.clean.usage");
    if (id === "wiki") return t("wiki.title");
    if (id === "computer") return t("mobile.homeTools.computer");
    return t("mobile.homeTools.people");
  };
  const go = (href: string) => {
    onClose();
    setTimeout(() => router.push(href as never), 0);
  };
  return (
    <Modal visible={open} animationType="fade" transparent onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable style={styles.scrim} onPress={onClose} accessibilityLabel={t("common.close")} />
        <View
          style={[
            styles.panel,
            {
              backgroundColor: c.bg,
              paddingTop: safe.top + 12,
              paddingBottom: safe.bottom + 12,
              borderRightColor: ink.hair,
            },
          ]}
        >
          <Text variant="title" style={styles.title} accessibilityRole="header">
            {t("mobile.clean.drawer")}
          </Text>
          <ScrollView contentContainerStyle={styles.list}>
            {places.map((id) => {
              const place = HREF[id];
              const label = labelOf(id);
              return (
                <Pressable
                  key={id}
                  onPress={() => go(place.href)}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  style={styles.row}
                >
                  <Icon name={place.icon} size={20} color={ink.ink} />
                  <Text variant="body">{label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
          <Pressable
            onPress={() => go("/plan-limits")}
            accessibilityRole="button"
            accessibilityLabel={t("mobile.clean.limitsTitle")}
            style={[styles.foot, { borderTopColor: ink.hair }]}
          >
            <Text variant="small" tone="muted">
              {t("mobile.clean.limitsTitle")}
            </Text>
            <Text variant="subhead">
              {tight?.remaining != null
                ? t("mobile.clean.limitsLeft", { percent: Math.round(tight.remaining) })
                : t("mobile.clean.limitsEmpty")}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => go("/settings-sheet")}
            accessibilityRole="button"
            accessibilityLabel={t("mobile.vidro.settings")}
            style={styles.profile}
          >
            <PersonAvatar name={me.name} size={36} photo={me.photo} />
            <Text variant="subhead">{me.name}</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: "row" },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(0,0,0,0.35)" },
  panel: { width: "82%", maxWidth: 320, borderRightWidth: StyleSheet.hairlineWidth, paddingHorizontal: SCREEN_X },
  title: { marginBottom: 12 },
  list: { gap: 4, paddingBottom: 16 },
  row: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 12 },
  foot: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12, gap: 4 },
  profile: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 12, marginTop: 12 },
});
