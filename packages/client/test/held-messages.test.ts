import { expect, test } from "bun:test";
import { applySteerEvent, emptySteer, heldMessagesIn } from "../src/realtime/steer";

const base = { channelId: "c", runId: "r", agentId: "a" };

test("a message is held while its run hasn't read it, and no more once sent now or read", () => {
  let state = applySteerEvent(emptySteer, { type: "agent.run.steered", ...base, messageId: "m" });
  expect(heldMessagesIn(state, ["m", "other"])).toEqual(["m"]);
  const sent = applySteerEvent(state, { type: "agent.run.steered", ...base, messageId: "m", now: true });
  expect(heldMessagesIn(sent, ["m"])).toEqual([]);
  state = applySteerEvent(state, { type: "agent.run.read", ...base, messageIds: ["m"] });
  expect(heldMessagesIn(state, ["m"])).toEqual([]);
});
