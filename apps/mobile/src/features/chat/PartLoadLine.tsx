import type { Message } from "@contobot/client";
import { type AgentPart, LoadNotesContext } from "@contobot/client/lib/part-loads";
import { Fragment, useContext } from "react";
import { useTranslation } from "react-i18next";
import { Text } from "react-native";
import { router } from "@/ui/navigation";
import { useColors } from "../shared/hooks";
import { ReplyNoteLine } from "./ReplyNoteLine";

function openPart(part: AgentPart, id: string) {
  switch (part) {
    case "instructions":
      return router.push({ pathname: "/agent-instructions/[id]", params: { id } });
    case "memory":
      return router.push({ pathname: "/memory", params: { agent: id } });
    case "skills":
      return router.push({ pathname: "/agent-skills/[id]", params: { id } });
    case "apps":
      return router.push("/connectors");
    case "computer":
      return router.push({ pathname: "/settings/computers/agent", params: { agentId: id } });
  }
}

export function PartLoadLine({ message }: { message: Message }) {
  const { t } = useTranslation();
  const colors = useColors();
  const issues = useContext(LoadNotesContext).get(message.id);
  const agentId = message.author.id;
  if (!agentId || !issues?.length) return null;
  return (
    <ReplyNoteLine
      icon="info"
      line={
        <>
          {t("partLoads.lead")}{" "}
          {issues.map(({ part, reason }, index) => (
            <Fragment key={part}>
              {index ? ", " : ""}
              <Text
                accessibilityRole="link"
                onPress={() => openPart(part, agentId)}
                style={{ color: colors.ink, fontWeight: "600" }}
              >
                {t(`partLoads.${part}`)}
              </Text>{" "}
              ({t(`partLoads.${reason}`)})
            </Fragment>
          ))}
          {". "}
          {t("partLoads.retry")}
        </>
      }
    />
  );
}
