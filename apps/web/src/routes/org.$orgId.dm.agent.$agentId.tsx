import { isPaidReturn } from "@contobot/client/lib/billing";
import { createFileRoute } from "@tanstack/react-router";
import { useEffect } from "react";
import { useChannelsKept } from "@/chat/channel-keep-alive";
import { agentPanelSearch, threadSearch } from "@/lib/open-param";
import { DmPage } from "@/pages/DmPage";
import { requestRealtime } from "@/realtime/DeferredRealtimeProvider";

/**
 * Direct message with an agent (sidebar "Agentes"). Inside the workspace its page is drawn by the kept conversations
 * (`KeptChannels`, chat/channel-keep-alive.tsx), as a channel's; this route then draws nothing.
 */
export const Route = createFileRoute("/org/$orgId/dm/agent/$agentId")({
  // As in a channel, a ready conversation can replace its skeleton immediately.
  pendingMinMs: 0,
  // `?m=<message>` opens the DM at that message (a search hit); `?paid`: back from paying for the workspace (the hold
  // banner says the payment is being confirmed), where a new workspace opens its right hand's DM (ADR 0137); `?thread=`
  // is the one in its panel, `?agent=` the agent's page there instead.
  validateSearch: (
    search: Record<string, unknown>,
  ): { m?: string; paid?: true } & ReturnType<typeof threadSearch> & ReturnType<typeof agentPanelSearch> => ({
    ...threadSearch(search),
    ...agentPanelSearch(search),
    ...(typeof search.m === "string" && search.m ? { m: search.m } : {}),
    ...(isPaidReturn(search) ? { paid: true as const } : {}),
  }),
  loader: ({ context: { queryClient, api }, params: { orgId, agentId } }) => {
    void import("@/lib/chat-route-prefetch").then((m) => m.prefetchDmRoute(queryClient, api, orgId, "agent", agentId));
  },
  component: function AgentDm() {
    const { agentId } = Route.useParams();
    const { m } = Route.useSearch();
    const kept = useChannelsKept();
    useEffect(() => {
      requestRealtime();
    }, []);
    return kept ? null : <DmPage key={agentId} target={{ agentId }} focusMessageId={m} />;
  },
});
