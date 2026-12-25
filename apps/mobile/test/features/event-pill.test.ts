import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { movedOnKey, stoppedRunsKey, stoppedRunsOf } from "../../src/features/chat/stopped-runs";
import { message } from "./fixtures";

const src = (path: string) => readFileSync(join(import.meta.dir, "../../src", path), "utf8");

const ada = { type: "agent" as const, id: "ada" };
const notice = (id: string, runId: string, reason: string | null = null) =>
  message({
    id,
    author: ada,
    meta: {
      notice: {
        kind: "run_stopped",
        text: "stopped",
        refs: { runId, byUserId: "me", byName: "Ana", label: "Fix the CI", was: "working", reason },
      },
    },
  });
const reply = (id: string, runId: string, meta: Record<string, unknown> = { canceled: { byUserId: "me" } }) =>
  message({ id, author: ada, agentRunId: runId, meta });

describe("one stop, one pill", () => {
  test("a stop notice whose stopped reply is here goes into that reply's pill", () => {
    const runs = stoppedRunsOf([reply("m1", "r1"), notice("n1", "r1", "wrong repo")]);
    expect([...runs.keys()]).toEqual(["r1"]);
    expect(runs.get("r1")?.notice).toMatchObject({ byUserId: "me", byName: "Ana", reason: "wrong repo" });
    expect(runs.get("r1")?.message.id).toBe("n1");
  });

  test("stopped while queued (no reply), or a reply that wasn't stopped: the notice keeps its own pill", () => {
    expect(stoppedRunsOf([notice("n1", "r1")]).size).toBe(0);
    expect(stoppedRunsOf([reply("m1", "r1", {}), notice("n1", "r1")]).size).toBe(0);
    // Media an agent posts after its reply carries the run too, but is never the reply.
    expect(stoppedRunsOf([reply("m2", "r1", { canceled: {}, mediaAfter: "m1" }), notice("n1", "r1")]).size).toBe(0);
    // A reply with no notice here has nothing to merge.
    expect(stoppedRunsOf([reply("m1", "r1")]).size).toBe(0);
  });

  test("the rows redraw when a reason is said, not on every message", () => {
    const before = stoppedRunsKey(stoppedRunsOf([reply("m1", "r1"), notice("n1", "r1")]));
    const person = message({ id: "x", author: { type: "person", id: "me" } });
    const more = stoppedRunsKey(stoppedRunsOf([reply("m1", "r1"), notice("n1", "r1"), person]));
    const said = stoppedRunsKey(stoppedRunsOf([reply("m1", "r1"), notice("n1", "r1", "why")]));
    expect(more).toBe(before);
    expect(said).not.toBe(before);
  });

  test("a stop whose agent went on offers no Continue: the list provides which, the row reads it", () => {
    expect(movedOnKey(new Set(["r2", "r1"]))).toBe(movedOnKey(new Set(["r1", "r2"])));
    expect(movedOnKey(new Set(["r1"]))).not.toBe(movedOnKey(new Set()));
    const screen = src("features/chat/ChatScreen.tsx");
    expect(screen).toContain("<StopsMovedOnContext.Provider value={stopsMoved}>");
    expect(screen).toContain("stopsMovedOn(");
    // Only a stop a person made (also through the right hand) or a run at its limit picks up again: never the system's.
    expect(src("features/chat/MessageRow.tsx")).toContain(
      "const open = Boolean(limit || by) && may && !continued && !busy && !movedOn;",
    );
  });

  test("the conversation's list provides the stops; the notice draws nothing while its reply has them", () => {
    expect(src("features/chat/ChatScreen.tsx")).toContain("<StoppedRunsContext.Provider value={stoppedRuns}>");
    const line = src("features/chat/StoppedLine.tsx");
    expect(line).toContain("const inReply = useStoppedRun(notice.runId);\n  if (inReply) return null;");
    expect(line).not.toContain("taskManager.stopped.told");
    const row = src("features/chat/MessageRow.tsx");
    expect(row).toContain("const stop = useStoppedRun(limit ? null : runId);");
    expect(row).toContain("<StopPill");
  });
});

describe("the event pill", () => {
  test("a decided approval keeps its card: who decided, its date in the time slot, Cancel as an action, the reason under it", () => {
    const cards = src("features/chat/cards.tsx");
    const answer = cards.slice(
      cards.indexOf("function useApprovalAnswer("),
      cards.indexOf("function ApprovalGroupAsk("),
    );
    expect(answer).toContain("words: decisionOutcome(t, a, meId, (id) => dir.memberById.get(id)?.name)");
    expect(answer).toContain("time: endedAt ? when.short(endedAt) : undefined");
    expect(answer).toContain('label={t("approval.ahead.cancel")}');
    expect(answer).toContain('t("approval.reasonLine", { reason: a.reason })');
    // The same card waiting and decided, alone or with others: no pill takes its place.
    expect(cards).not.toContain("<AskDone");
    expect(cards).toContain(
      "if (items.length > 1) return <ApprovalGroupAsk items={items} />;\n  return <ApprovalAsk approval={a} />;",
    );
    // Folded, the card shows AskResult in place of its body and buttons, and stops telling the conversation it waits.
    const asks = src("features/chat/asks.tsx");
    expect(asks).toContain("<AskResult answer={answer} />");
    expect(asks).toContain("if (!store || !card || ended) return;");
    expect(asks).toContain("layout={reduced ? undefined : LinearTransition.duration(220)}");
  });
});
