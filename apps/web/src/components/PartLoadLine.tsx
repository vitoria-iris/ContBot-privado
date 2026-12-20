import type { Message } from "@contobot/client";
import { type AgentPart, LoadNotesContext } from "@contobot/client/lib/part-loads";
import { Link } from "@tanstack/react-router";
import { Fragment, useContext } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "./org-context";
import { ReplyNoteLine } from "./ReplyNoteLine";

function RepairLink({ part, agentId }: { part: AgentPart; agentId: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const label = t(`partLoads.${part}`);
  if (part === "apps" || part === "skills")
    return (
      <Link
        className="ac-link"
        to="/org/$orgId/settings/$section"
        params={{ orgId: org.id, section: part === "apps" ? "connectors" : "skills" }}
      >
        {label}
      </Link>
    );
  return (
    <Link
      className="ac-link"
      to="/org/$orgId/agents/$agentId"
      params={{ orgId: org.id, agentId }}
      search={part === "computer" ? { tab: "settings", sec: "computer" } : { tab: part }}
    >
      {label}
    </Link>
  );
}

export function PartLoadLine({ message }: { message: Message }) {
  const { t } = useTranslation();
  const issues = useContext(LoadNotesContext).get(message.id);
  const agentId = message.author.id;
  if (!agentId || !issues?.length) return null;
  return (
    <ReplyNoteLine
      icon="info"
      className="part-loads"
      line={
        <>
          {t("partLoads.lead")}{" "}
          {issues.map(({ part, reason }, index) => (
            <Fragment key={part}>
              {index ? ", " : ""}
              <RepairLink part={part} agentId={agentId} /> ({t(`partLoads.${reason}`)})
            </Fragment>
          ))}
          {". "}
          {t("partLoads.retry")}
        </>
      }
    />
  );
}
