import type { Agent, AgentWorkPlace } from "@contobot/client";
import { useUpdateAgent } from "@contobot/client";
import { WORK_PLACE_CHOICES } from "@contobot/client/lib/work-place";
import { OptionList } from "@contobot/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";

/**
 * Where the agent works (docs/adr/doug-0229-where-an-agent-works.md). A choice saves at once, outside the page's save
 * bar.
 */
export function WorkPlaceChoice({ agent }: { agent: Agent }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const update = useUpdateAgent(org.id, agent.id);
  const value: AgentWorkPlace = (update.isPending ? update.variables?.workPlace : agent.workPlace) ?? "auto";
  return (
    <div className="stack-4" style={{ gap: 6 }}>
      <span className="newag__label">{t("workPlace.title")}</span>
      <OptionList
        aria-label={t("workPlace.title")}
        value={value}
        disabled={update.isPending}
        onValueChange={(workPlace) => update.mutate({ workPlace })}
        options={WORK_PLACE_CHOICES.map((v) => ({
          value: v,
          title: t(`workPlace.${v}.title`),
          description: t(`workPlace.${v}.text`),
        }))}
      />
    </div>
  );
}
