/**
 * What two agents said to each other, as a conversation shows it: the exchanges of one pair folded into one block
 * ("2 mensagens com Theo e Iris") that opens to each message, saying who sent it and to whom (ADR 0034, addendum
 * 2026-12-23). Built from the same questions and hand-offs `…/consultations` lists: nothing the reader couldn't
 * already open.
 */
import { type ConsultLineState, type ConsultPairItem, consultLineState } from "./consult-group";
import { withoutRelayLine } from "./consultations";

export type ExchangeItem = ConsultPairItem & { agentId: string };

/** The questions and hand-offs between the same two agents, either way, oldest first. */
export interface AgentExchange {
  key: string;
  /** Who sent the first of them, then who it went to. */
  agentIds: [string, string];
  items: ExchangeItem[];
}

/** One message of an exchange. `text` null: nothing came back (yet, or ever), and `state` says why. */
export interface ExchangeMessage {
  key: string;
  kind: "sent" | "reply";
  from: string;
  to: string;
  text: string | null;
  at: string | null;
  state: ConsultLineState;
  item: ExchangeItem;
}

const pairOf = (c: ExchangeItem) => [c.agentId, c.consultedAgentId].sort().join(" ");

const exchangeOf = (items: ExchangeItem[]): AgentExchange => {
  const first = items[0] as ExchangeItem;
  return { key: `exchange-${first.id}`, agentIds: [first.agentId, first.consultedAgentId], items };
};

const byTime = (a: ExchangeItem, b: ExchangeItem) => Date.parse(a.createdAt ?? "") - Date.parse(b.createdAt ?? "") || 0;

/**
 * Where the exchanges asked elsewhere sit among a conversation's messages: before the first message written after
 * them. Exchanges of one pair with no message between them are one block. `since`: nothing older (the oldest loaded
 * message while there are older ones to load, or where the session began).
 */
export function placeExchanges(
  items: readonly ExchangeItem[],
  messages: readonly { createdAt: string }[],
  since: string | null = null,
): { at: string; exchange: AgentExchange }[] {
  const out: { slot: number; pair: string; items: ExchangeItem[] }[] = [];
  const times = messages.map((m) => Date.parse(m.createdAt)).sort((a, b) => a - b);
  let slot = 0;
  const seen = new Set<string>();
  for (const c of [...items].sort(byTime)) {
    const at = Date.parse(c.createdAt ?? "");
    if (seen.has(c.id) || Number.isNaN(at) || (since && at < Date.parse(since))) continue;
    seen.add(c.id);
    while (slot < times.length && (times[slot] as number) < at) slot++;
    const open = out.findLast((b) => b.slot === slot && b.pair === pairOf(c));
    if (open) open.items.push(c);
    else out.push({ slot, pair: pairOf(c), items: [c] });
  }
  return out.map((b) => ({ at: b.items[0]?.createdAt as string, exchange: exchangeOf(b.items) }));
}

/** The exchange's messages in the order they were written: each question, and its answer or why there is none. */
export function exchangeMessages(exchange: AgentExchange, now: number): ExchangeMessage[] {
  return exchange.items
    .flatMap((c): ExchangeMessage[] => {
      const state = consultLineState(c, now);
      return [
        {
          key: `${c.id}-sent`,
          kind: "sent",
          from: c.agentId,
          to: c.consultedAgentId,
          text: withoutRelayLine(c.question),
          at: c.createdAt,
          state,
          item: c,
        },
        {
          key: `${c.id}-reply`,
          kind: "reply",
          from: c.consultedAgentId,
          to: c.agentId,
          text: state === "answered" && c.answer ? withoutRelayLine(c.answer) : null,
          at: c.answeredAt ?? c.createdAt,
          state,
          item: c,
        },
      ];
    })
    .sort((a, b) => Date.parse(a.at ?? "") - Date.parse(b.at ?? "") || 0);
}

/** How many messages the block holds: what was sent and what came back, never a wait or a failure. */
export const exchangeCount = (messages: readonly ExchangeMessage[]) => messages.filter((m) => m.text !== null).length;

/** What the closed block says under its title: the latest words, or, while none came back, why. */
export const exchangeLatest = (messages: readonly ExchangeMessage[]) => messages.at(-1) ?? null;
