import { describe, expect, test } from "bun:test";
import {
  type AgentArchiveDependencies,
  archivePlanOf,
  missingArchiveDecisions,
  pendingArchiveGroups,
  refusedArchiveGroups,
} from "../src/lib/agent-archive";

const item = { id: "i1", title: "x" };
const none: AgentArchiveDependencies = {
  revision: "r1",
  routines: [],
  tasks: [],
  channels: [],
  approvals: [],
  canTransferRoutines: true,
};
const busy: AgentArchiveDependencies = {
  ...none,
  routines: [item],
  tasks: [{ ...item, number: 3 }],
  channels: [{ ...item, lead: true, browser: false }],
  approvals: [{ ...item, scheduled: false }],
};

describe("archiving an agent's dependencies", () => {
  test("nothing outstanding: no group to decide, the plan is the revision alone", () => {
    expect(pendingArchiveGroups(none)).toEqual([]);
    expect(archivePlanOf(none, {})).toEqual({ revision: "r1" });
  });

  test("every group with something waits for a decision", () => {
    expect(missingArchiveDecisions(busy, {})).toEqual(["routines", "tasks", "channels", "approvals"]);
    expect(archivePlanOf(busy, { routines: { kind: "none" } })).toBeNull();
  });

  test("a choice the group doesn't take counts as undecided", () => {
    const choices = {
      routines: { kind: "person" as const, id: "u1" },
      tasks: { kind: "person" as const, id: "u1" },
      channels: { kind: "agent" as const, id: "a2" },
      approvals: { kind: "none" as const },
    };
    expect(missingArchiveDecisions(busy, choices)).toEqual(["routines", "approvals"]);
  });

  test("the plan carries who takes each group, null for nobody on purpose", () => {
    expect(
      archivePlanOf(busy, {
        routines: { kind: "agent", id: "a2" },
        tasks: { kind: "none" },
        channels: { kind: "none" },
        approvals: { kind: "cancel" },
      }),
    ).toEqual({ revision: "r1", routines: "a2", tasks: null, channels: null, approvals: "cancel" });
  });

  test("a restricted group must be left explicitly and cannot be silently transferred", () => {
    const deps = {
      ...busy,
      canTransferRoutines: false,
      tasks: [{ id: null, title: null, number: null }],
      channels: [{ id: null, title: null, lead: false, browser: true }],
    };
    const next = { kind: "agent" as const, id: "a2" };
    expect(
      missingArchiveDecisions(deps, {
        routines: next,
        tasks: next,
        channels: next,
        approvals: { kind: "cancel" },
      }),
    ).toEqual(["routines", "tasks", "channels"]);
    const none = { kind: "none" as const };
    expect(archivePlanOf(deps, { routines: none, tasks: none, channels: none, approvals: { kind: "cancel" } })).toEqual(
      { revision: "r1", routines: null, tasks: null, channels: null, approvals: "cancel" },
    );
  });

  test("a refusal's groups come back in the screen's order", () => {
    expect(refusedArchiveGroups({ groups: ["approvals", "tasks", "other"] })).toEqual(["tasks", "approvals"]);
    expect(refusedArchiveGroups(undefined)).toEqual([]);
  });
});
