import type { Me } from "@contobot/client";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { signOut } from "@/features/account";
import { Button } from "../Button";
import { useTheme } from "../theme";
import { AuthScaffold } from "./AuthScaffold";

/**
 * Every workspace the person belongs to is held (docs/adr/doug-0226-suspend-a-member.md): suspended there, or the
 * session ended there. Said plainly, never the first run; signing in again answers an ended session.
 */
export function HeldWorkspace({ held }: { held: NonNullable<Me["heldWorkspaces"]>[number] }) {
  const { t } = useTranslation();
  const { colors } = useTheme();
  const [leaving, setLeaving] = useState(false);
  const ended = held.reason === "signed_out";
  return (
    <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg }]} accessibilityViewIsModal>
      <AuthScaffold
        title={t(ended ? "members.hold.endedTitle" : "members.hold.pausedTitle", { org: held.name })}
        subtitle={t(ended ? "members.hold.endedText" : "members.hold.pausedText")}
      >
        <Button
          variant={ended ? "primary" : "ghost"}
          wide
          label={t(ended ? "members.hold.signIn" : "mobile.org.signOut")}
          loading={leaving}
          disabled={leaving}
          onPress={() => {
            setLeaving(true);
            void signOut().finally(() => setLeaving(false));
          }}
        />
      </AuthScaffold>
    </View>
  );
}
