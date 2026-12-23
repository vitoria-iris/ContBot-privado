import { describe, expect, test } from "bun:test";
import { type ExchangeItem, exchangeCount, exchangeMessages, placeExchanges } from "../src/lib/agent-exchange";

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 12, minute)).toISOString();
const NOW = Date.parse(at(30));

const item = (id: string, minute: number, extra: Partial<ExchangeItem> = {}): ExchangeItem =>
  ({
    id,
    agentId: "ada",
    consultedAgentId: "atlas",
    kind: "question",
    question: `question ${id}`,
    answer: `answer ${id}`,
    status: "answered",
    waiting: null,
    createdAt: at(minute),
    answeredAt: at(minute + 1),
    expiresAt: at(60),
    ...extra,
  }) as ExchangeItem;

describe("placeExchanges", () => {
  test("one pair, either way, with no message between is one block", () => {
    const back = item("b", 5, { agentId: "atlas", consultedAgentId: "ada" });
    const placed = placeExchanges([back, item("a", 1)], []);
    expect(placed).toHaveLength(1);
    expect(placed[0]?.exchange.items.map((c) => c.id)).toEqual(["a", "b"]);
    expect(placed[0]?.exchange.agentIds).toEqual(["ada", "atlas"]);
    expect(placed[0]?.at).toBe(at(1));
  });

  test("a message in between, or another pair, starts a block of its own", () => {
    const other = item("c", 3, { consultedAgentId: "iris" });
    const placed = placeExchanges([item("a", 1), other, item("b", 9)], [{ createdAt: at(5) }]);
    expect(placed.map((p) => p.exchange.items.map((c) => c.id))).toEqual([["a"], ["c"], ["b"]]);
  });

  test("the same exchange listed twice shows once, and nothing older than what is loaded", () => {
    const placed = placeExchanges([item("old", 1), item("a", 7), item("a", 7)], [], at(4));
    expect(placed.map((p) => p.exchange.items.map((c) => c.id))).toEqual([["a"]]);
  });
});

describe("exchangeMessages", () => {
  test("counts what was sent and what came back, never a wait", () => {
    const waiting = item("b", 5, { status: "pending", answer: null, answeredAt: null });
    const [block] = placeExchanges([item("a", 1), waiting], []);
    const messages = exchangeMessages((block as NonNullable<typeof block>).exchange, NOW);
    expect(messages.map((m) => [m.kind, m.from, m.to, m.text])).toEqual([
      ["sent", "ada", "atlas", "question a"],
      ["reply", "atlas", "ada", "answer a"],
      ["sent", "ada", "atlas", "question b"],
      ["reply", "atlas", "ada", null],
    ]);
    expect(exchangeCount(messages)).toBe(3);
  });
});
