import { createContext, useMemo } from "react";
import { useAgentExchanges, useConsultations } from "../api/queries";
import { type ConversationSession, inCurrentSession } from "../conversation/types";
import { placeExchanges } from "./agent-exchange";

/** Consultations already drawn on the timeline must not also appear under the reply or notice. */
export const TimelineExchanges = createContext<ReadonlySet<string>>(new Set());

export function useTimelineExchanges(
  orgId: string,
  channelId: string,
  agent: string | null | undefined,
  messages: readonly { createdAt: string }[] | undefined,
  session: ConversationSession | null | undefined,
  since: string | null,
) {
  const local = useConsultations(orgId, channelId, !!agent);
  const elsewhere = useAgentExchanges(orgId, channelId, !!agent);
  const here = local.isSuccess ? local.data : undefined;
  const other = elsewhere.isSuccess && elsewhere.isFetchedAfterMount ? elsewhere.data : undefined;
  return useMemo(() => {
    const items = agent
      ? [...(here ?? []), ...(other ?? [])].filter(
          (c) =>
            (c.agentId === agent || c.consultedAgentId === agent) &&
            inCurrentSession({ ...c, agentRunId: c.runId }, session),
        )
      : [];
    const rows = placeExchanges(items, messages ?? [], since);
    return { rows, ids: new Set(rows.flatMap((r) => r.exchange.items.map((i) => i.id))) };
  }, [agent, here, other, messages, session, since]);
}
