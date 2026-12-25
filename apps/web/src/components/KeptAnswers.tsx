import { type Message, useKeptAnswers } from "@contobot/client";
import { usePlanHold } from "@/components/ai/plan-hold";
import { useOrg } from "@/components/org-context";
import { useLive } from "@/realtime/context";

/** Nothing on screen: the open conversation asks for my messages a billing hold kept (`useKeptAnswers`). */
export function KeptAnswers({ messages }: { messages: readonly Message[] | undefined }) {
  const { org, me } = useOrg();
  const receipts = useLive((s) => s.receipts);
  useKeptAnswers({ orgId: org.id, meId: me.user.id, messages, receipts, held: usePlanHold() !== null });
  return null;
}
