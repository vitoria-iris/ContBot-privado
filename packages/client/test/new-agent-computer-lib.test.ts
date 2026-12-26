import { describe, expect, test } from "bun:test";
import type { Machine } from "../src/api/types";
import { newAgentComputers } from "../src/lib/computer";

const machine = (id: string, pairedBy: string | null, kind = "connected") =>
  ({
    id,
    kind,
    name: id,
    agents: [],
    pairedBy: pairedBy ? { id: pairedBy, name: pairedBy } : null,
  }) as unknown as Machine;
const list = (over: Partial<Parameters<typeof newAgentComputers>[0]>) =>
  newAgentComputers({
    meId: "me",
    managesAgents: false,
    administrator: false,
    edition: "selfhost",
    machines: [],
    setup: null,
    ...over,
  }).map((c) => c.machineId);

/** docs/adr/doug-0228-new-agent-computer.md */
describe("the computers a new agent may work on", () => {
  test("none connected: none to choose", () => expect(list({})).toEqual([]));

  test("a member's own and the server's, never a colleague's", () => {
    const machines = [machine("mine", "me"), machine("theirs", "other"), machine("server", null, "host")];
    expect(list({ machines })).toEqual(["mine", "server"]);
    expect(list({ machines, managesAgents: true, administrator: true })).toEqual(["mine", "theirs", "server"]);
  });
});
