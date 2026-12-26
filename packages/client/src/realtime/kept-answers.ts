import { useEffect, useRef, useState } from "react";
import { useApi } from "../api/context";
import { useAiStatus } from "../api/queries";
import type { Message } from "../api/types";
import { aiStateOf } from "../lib/no-ai";
import { keptRunsOf, keptToAnswer, type ReceiptsState } from "./receipts";

/**
 * The billing hold lifted and an AI is there: my messages it kept in this conversation (ADR 0079 §7) are answered with
 * no click, when I open it or while it is open. The server answers each once, whoever else asks (another tab, the
 * agent's card). A refused start says nothing: the card has "Responder agora", and opening the conversation again
 * asks again.
 */
export function useKeptAnswers({
  orgId,
  meId,
  messages,
  receipts,
  held,
}: {
  orgId: string;
  meId: string | null | undefined;
  messages: readonly Message[] | undefined;
  receipts: ReceiptsState;
  /** The workspace is on a billing hold (`billingHoldOf`). */
  held: boolean;
}) {
  const api = useApi();
  const asked = useRef(new Set<string>());
  // Each answer the server gives looks again: a thread's kept messages are asked for apart from the channel's.
  const [, setRound] = useState(0);
  const waits = !held && Boolean(messages?.some((m) => keptRunsOf(receipts[m.id]).length > 0));
  const status = useAiStatus(orgId, waits).data;
  const thinks = (agentId: string) => {
    const state = aiStateOf(status, agentId);
    return state !== undefined && state !== "no_ai";
  };
  const next = waits && status ? keptToAnswer(messages ?? [], receipts, meId, thinks, asked.current) : null;
  const messageId = next?.messageId;
  const runs = next?.runIds.join(" ");
  useEffect(() => {
    if (!messageId || !runs) return;
    for (const id of runs.split(" ")) asked.current.add(id);
    api.chat
      .answerNow(orgId, messageId)
      .catch(() => undefined)
      .finally(() => setRound((n) => n + 1));
  }, [api, orgId, messageId, runs]);
}
