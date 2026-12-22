import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, useTheme } from "@/ui";
import { glassInk, glassLook } from "@/ui/glass-look";
import { SCREEN_X } from "@/ui/rhythm";
import { tabRootEnd } from "../shell/places";

/** The search field at the foot of Conversas, above the tab bar. */
export function ChatsSearchBar({ query, onQuery }: { query: string; onQuery: (query: string) => void }) {
  const { t } = useTranslation();
  const { scheme } = useTheme();
  const ink = glassInk(scheme);
  const well = glassLook(scheme, "well");
  const safe = useSafeAreaInsets();
  return (
    <View
      pointerEvents="box-none"
      style={[styles.bar, { bottom: tabRootEnd(Platform.OS, safe.bottom), paddingHorizontal: SCREEN_X }]}
    >
      <View
        style={[
          styles.field,
          {
            backgroundColor: well.solid,
            borderTopColor: well.rim.borderTopColor,
            borderLeftColor: well.rim.borderLeftColor,
            borderRightColor: well.rim.borderRightColor,
            borderBottomColor: well.rim.borderBottomColor,
            borderWidth: well.rimWidth,
          },
        ]}
      >
        <Icon name="search" size={16} color={ink.ink3} />
        <TextInput
          value={query}
          onChangeText={onQuery}
          placeholder={t("mobile.clean.search")}
          placeholderTextColor={ink.ink3}
          returnKeyType="search"
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel={t("mobile.clean.search")}
          style={[styles.input, { color: ink.ink }]}
        />
      </View>
    </View>
  );
}

/** Extra room at the list's end so the last row clears the search bar. */
export const CHATS_SEARCH_ROOM = 56;

const styles = StyleSheet.create({
  bar: { position: "absolute", left: 0, right: 0, paddingBottom: 8 },
  field: {
    height: 40,
    borderRadius: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
  },
  input: { flex: 1, fontSize: 16, paddingVertical: 0 },
});
