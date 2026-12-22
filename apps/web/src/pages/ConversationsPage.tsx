import { useTranslation } from "react-i18next";
import { useNavDrawer } from "@/components/NavDrawer";
import { HomeRoster } from "@/components/widgets/HomeRoster";

/**
 * Conversas on a phone: agents in folders and out of them, and the groups, with the workspace folder tree kept as
 * the sidebar draws it. The summary (greeting, day, Personalizar, Widget) lives on Início (`/home`).
 */
export function ConversationsPage() {
  const { t } = useTranslation();
  const drawer = useNavDrawer();
  if (!drawer?.compact) {
    return (
      <div className="page page--list">
        <HomeRoster listLooseAgents />
      </div>
    );
  }
  return (
    <div className="page page--list">
      <h1 className="ac-visually-hidden">{t("places.conversations")}</h1>
      <HomeRoster listLooseAgents />
    </div>
  );
}
