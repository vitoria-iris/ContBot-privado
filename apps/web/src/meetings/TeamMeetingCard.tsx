import { useApi } from "@contobot/client";
import { canTalk } from "@contobot/client/lib/audience";
import { errorText } from "@contobot/client/lib/errors";
import { can } from "@contobot/client/lib/permissions";
import { isRightHand } from "@contobot/client/lib/right-hand";
import { Button, Checkbox } from "@contobot/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useLiveVoiceActions } from "@/live-voice/live-voice-context";

/** The most agents a call takes (the server's `LIVE_ROOM_MAX_AGENTS`). */
const MAX_AGENTS = 5;

/**
 * A voice meeting with the team from Reuniões: the agents picked and "Entrar agora". The call is the conversation's
 * own voice room (ADR doug-0006), in the person's DM with the agent that leads it, where its notes stay. The right
 * hand leads every call with agents (ADR 0137), so it can't be unpicked.
 */
export function TeamMeetingCard() {
  const { t } = useTranslation();
  const api = useApi();
  const { org } = useOrg();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const live = useLiveVoiceActions();
  const dir = useDirectory(org.id);
  const uid = useId();
  const [picked, setPicked] = useState<string[]>([]);
  const [noKey, setNoKey] = useState(false);

  const agents = dir.agents
    .filter((a) => canTalk(a))
    .sort((a, b) => Number(isRightHand(b)) - Number(isRightHand(a)) || a.name.localeCompare(b.name));
  const lead = agents.find(isRightHand);
  const ids = [...new Set([...(lead ? [lead.id] : []), ...picked.filter((id) => agents.some((a) => a.id === id))])];

  const enter = useMutation({
    mutationFn: async () => {
      const agentId = ids[0] as string;
      const res = await api.dms.open(org.id, { agentId });
      return { agentId, channelId: res.channelId };
    },
    onSuccess: ({ agentId, channelId }) => {
      live?.startRoom(channelId, ids, dir.agentById.get(agentId)?.name ?? "");
      void qc.invalidateQueries({ queryKey: ["org", org.id, "dms"] });
      void navigate({ to: "/org/$orgId/dm/agent/$agentId", params: { orgId: org.id, agentId } });
    },
  });

  if (!live || agents.length === 0) return null;
  return (
    <section className="mh-team" aria-labelledby={`${uid}-title`}>
      <div className="mh-team__head">
        <div>
          <h2 id={`${uid}-title`} className="mh-team__title">
            {t("meetings.hub.team.title")}
          </h2>
          <p className="mh-team__lead">{t("meetings.hub.team.lead", { max: MAX_AGENTS })}</p>
        </div>
        <Button
          variant="primary"
          disabled={ids.length === 0}
          loading={enter.isPending}
          onClick={() => {
            // Known to have no voice key: say so here, instead of opening a call that the server refuses.
            if (live.known && !live.available) setNoKey(true);
            else enter.mutate();
          }}
        >
          {t("meetings.hub.upcoming.joinNow")}
        </Button>
      </div>
      <ul className="mh-team__agents" aria-label={t("meetings.hub.team.agents")}>
        {agents.map((agent) => {
          const fixed = agent.id === lead?.id;
          const on = ids.includes(agent.id);
          return (
            <li key={agent.id}>
              <label className="mh-team__agent" htmlFor={`${uid}-${agent.id}`} data-on={on ? "" : undefined}>
                <Checkbox
                  id={`${uid}-${agent.id}`}
                  checked={on}
                  disabled={fixed || (!on && ids.length >= MAX_AGENTS)}
                  onCheckedChange={(next) =>
                    setPicked((p) => (next ? [...p, agent.id] : p.filter((id) => id !== agent.id)))
                  }
                />
                <AgentAvatar agentId={agent.id} name={agent.name} size="sm" />
                <span className="mh-team__name">{agent.name}</span>
              </label>
            </li>
          );
        })}
      </ul>
      {noKey && !live.available && (
        <p className="mh-error" role="alert">
          {t("liveVoice.call.keyWhere")}{" "}
          {can(org, "configure") ? (
            <Link className="ac-link" to="/org/$orgId/settings/$section" params={{ orgId: org.id, section: "voice" }}>
              {t("liveVoice.call.keyOpen")}
            </Link>
          ) : (
            t("liveVoice.call.keyAsk")
          )}
        </p>
      )}
      {enter.isError && (
        <p className="mh-error" role="alert">
          {errorText(t, enter.error)}
        </p>
      )}
    </section>
  );
}
