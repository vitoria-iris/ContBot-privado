import { useTranslation } from "react-i18next";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Count, PersonAvatar, Text } from "@/ui";
import { router } from "@/ui/navigation";
import { SCREEN_X } from "@/ui/rhythm";
import { chatHref } from "../links/logic";
import { AgentFace, Face } from "../shared/Face";
import { rowName } from "./clean-list";
import type { ConversationRow } from "./logic";
import { ChannelFace } from "./RowFace";

const FACE = 64;

/** Favorites as large faces at the top of Conversas: a press opens the conversation. */
export function FavoritesStrip({
  rows,
  onStart,
}: {
  rows: readonly ConversationRow[];
  onStart?: (agentId: string) => void;
}) {
  const { t } = useTranslation();
  if (rows.length === 0) return null;
  return (
    <View style={styles.wrap}>
      <Text variant="caption" tone="muted" style={styles.label}>
        {t("mobile.clean.favorites")}
      </Text>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.row}
        accessibilityRole="list"
      >
        {rows.map((r) => {
          const name = rowName(r);
          const open = () => {
            if (r.kind === "dm" && !r.channelId && r.with.type === "agent") {
              onStart?.(r.with.id);
              return;
            }
            if (r.channelId) router.push(chatHref(r.channelId));
          };
          return (
            <Pressable
              key={r.key}
              onPress={open}
              accessibilityRole="button"
              accessibilityLabel={
                r.unread > 0 ? `${name}, ${t("mobile.chats.unreadLabel", { count: r.unread })}` : name
              }
              style={styles.item}
            >
              <View style={styles.face}>
                {r.kind === "dm" && r.with.type === "agent" ? (
                  <AgentFace agentId={r.with.id} size={FACE} live={false} framed={false} />
                ) : r.kind === "channel" ? (
                  <ChannelFace channelId={r.channelId} icon={r.icon} size={FACE} />
                ) : r.kind === "dm" ? (
                  <Face who={{ type: r.with.type, id: r.with.id }} size={FACE} live={false} />
                ) : (
                  <PersonAvatar name={name} size={FACE} />
                )}
                {r.unread > 0 ? (
                  <View style={styles.badge}>
                    <Count value={r.unread} inverted />
                  </View>
                ) : null}
              </View>
              <Text variant="caption" numberOfLines={1} style={styles.name}>
                {name}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingTop: 4, paddingBottom: 8, gap: 8 },
  label: { paddingHorizontal: SCREEN_X },
  row: { paddingHorizontal: SCREEN_X, gap: 12, alignItems: "flex-start" },
  item: { width: 72, alignItems: "center", gap: 6 },
  face: { width: FACE, height: FACE },
  name: { width: 72, textAlign: "center" },
  badge: { position: "absolute", top: -2, right: -4 },
});
