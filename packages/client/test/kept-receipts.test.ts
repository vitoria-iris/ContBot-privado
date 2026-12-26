import { describe, expect, test } from "bun:test";
import type { Message } from "../src/api/types";
import { applyReceiptEvent, keptRunsOf, keptToAnswer, type ReceiptsState, seedReceipt } from "../src/realtime/receipts";

const thinks = () => true;
const said = (id: string, by = "me") =>
  ({ id, author: { type: "person", id: by }, mentionedAgentIds: [] }) as unknown as Message;
/** A message whose run ended with no AI, on a billing hold (`kept`) or not. */
const handled = (state: ReceiptsState, messageId: string, runId: string, kept: boolean, agentId = "conti") =>
  applyReceiptEvent(applyReceiptEvent(state, { type: "message.claimed", channelId: "c1", messageId, agentId, runId }), {
    type: "message.handled",
    channelId: "c1",
    messageId,
    agentId,
    runId,
    status: "failed",
    reason: "no_ai",
    ...(kept ? { kept: true as const } : {}),
  });

describe("the messages a billing hold kept", () => {
  test("the live event and a reload say the same", () => {
    expect(keptRunsOf(handled({}, "m1", "r1", true).m1)).toEqual([["conti", "r1"]]);
    const stored = {
      ...said("m1"),
      receipts: {
        seenBy: ["conti"],
        pickedBy: ["conti"],
        blocked: [],
        handled: [{ agentId: "conti", runId: "r1", status: "failed", reason: "no_ai", kept: true }],
      },
    } as unknown as Message;
    expect(keptRunsOf(seedReceipt({}, stored).m1)).toEqual([["conti", "r1"]]);
  });

  test("a message no AI answered outside a hold isn't one", () => {
    expect(keptRunsOf(handled({}, "m1", "r1", false).m1)).toEqual([]);
    expect(keptToAnswer([said("m1")], handled({}, "m1", "r1", false), "me", thinks)).toBeNull();
  });

  test("once another run answers it, nothing is kept", () => {
    const answering = applyReceiptEvent(handled({}, "m1", "r1", true), {
      type: "message.claimed",
      channelId: "c1",
      messageId: "m1",
      agentId: "conti",
      runId: "r2",
    });
    expect(keptRunsOf(answering.m1)).toEqual([]);
  });

  test("asks for my newest one, once, and only for an agent that can think", () => {
    let state = handled({}, "m1", "r1", true);
    state = handled(state, "m2", "r2", true);
    state = handled(state, "m3", "r3", true);
    const messages = [said("m1"), said("m2"), said("m3", "someone")];
    expect(keptToAnswer(messages, state, "me", thinks)).toEqual({ messageId: "m2", runIds: ["r2"] });
    expect(keptToAnswer(messages, state, "me", thinks, new Set(["r2"]))).toEqual({ messageId: "m1", runIds: ["r1"] });
    expect(keptToAnswer(messages, state, "me", thinks, new Set(["r1", "r2"]))).toBeNull();
    expect(keptToAnswer(messages, state, "me", () => false)).toBeNull();
    expect(keptToAnswer(messages, state, undefined, thinks)).toBeNull();
  });
});
