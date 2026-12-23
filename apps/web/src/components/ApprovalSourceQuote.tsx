import { useApprovalSource } from "@contobot/client";
import { approvalSourcePath, approvalSourceWho } from "@contobot/client/lib/approval-source";
import { useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useOrg } from "./org-context";
import "./approval-source.css";

export function ApprovalSourceQuote({ id }: { id: string }) {
  const { org, me } = useOrg();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { data, isError } = useApprovalSource(org.id, id, me.user.id);
  if (isError || data?.status === "unavailable")
    return <small className="ap-source">{t("approval.askedIn.unavailable")}</small>;
  if (!data?.message) return null;
  const m = data.message;
  const who = approvalSourceWho(m, t("approval.askedIn.someone"));
  const translate = t as (key: string, options?: Record<string, unknown>) => string;
  const path = approvalSourcePath(org.id, m);
  return (
    <div className="ap-source">
      <strong>{translate(who.key, who.values)}</strong>
      <blockquote aria-label={t("approval.askedIn.title")} dir="auto">
        {m.excerpt || t("approval.askedIn.noText")}
      </blockquote>
      <a
        className="ac-link"
        href={path}
        onClick={(e) => {
          // A new tab or window stays the browser's; a plain click moves inside the app.
          if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
          e.preventDefault();
          void navigate({ href: path });
        }}
      >
        {t("approval.askedIn.open")}
      </a>
    </div>
  );
}
