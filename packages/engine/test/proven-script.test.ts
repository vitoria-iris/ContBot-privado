import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import { systemText } from "@contobot/providers";
import { drainOutbox, getRoutineView, setRoutineScript, updateRoutine } from "../src";
import { updateGuardrailPolicies } from "../src/guardrails";
import { addMember, type Fixture, setup } from "./fixtures";
import {
  agentRunRow,
  channelRoutine,
  fire,
  messagesIn,
  minutesFromNow,
  routineDeps,
  routineRunRow,
} from "./routine-fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as unknown as Fixture;
});

async function repeated(reports = false) {
  const record = "Sem pendências.";
  const message = reports ? "Tudo em dia." : "";
  const state = { data: "empty", fail: false, reads: 0, judges: 0, draft: { checks: [1], record, message } };
  f = await setup({
    handOff: true,
    toolsOnDemand: true,
    judge: () => {
      state.judges++;
      return 0;
    },
    toolSources: [
      {
        name: "boards",
        tools: async () => [
          {
            name: "list_boards",
            scope: "",
            description: "List boards",
            inputSchema: { type: "object", properties: {}, additionalProperties: false },
            execute: async () => {
              state.reads++;
              if (state.fail) throw new Error("read failed");
              return { content: state.data };
            },
          },
        ],
      },
    ],
    reply: (req) => {
      const system = systemText(req.system);
      if (system.includes("deterministic routine script")) return { chunks: [JSON.stringify(state.draft)] };
      if (!system.includes("# This is a routine run")) return { chunks: ["ok"] };
      const history = JSON.stringify(req.messages);
      if (!history.includes("list_boards") && !system.includes("# Routine script"))
        return { chunks: [], toolUses: [{ name: "list_boards", input: {} }] };
      if (reports && !history.includes('"name":"hand_off"'))
        return { chunks: [], toolUses: [{ name: "hand_off", input: { message } }] };
      return { chunks: [record] };
    },
  });
  const { id } = await channelRoutine(f, { report: reports ? "always" : "when_new" });
  const view = () => getRoutineView(f.db, f.owner.id, f.org.id, id);
  const run = async (minutes: number) => {
    const row = await fire(f, id, minutesFromNow(minutes), "schedule");
    await drainOutbox(f.db, f.handlers);
    return { slot: await routineRunRow(f, row.id), agent: await agentRunRow(f, row.agentRunId) };
  };
  const change = (action: Parameters<typeof setRoutineScript>[4], by = f.owner.id) =>
    setRoutineScript(routineDeps(f), by, f.org.id, id, action);
  const promote = (testRunId: string, by?: string) => change({ action: "promote", testRunId }, by);
  const train = async () => {
    const source = await run(-60);
    const test = await run(-50);
    const saved = await promote(test.slot.id);
    return { source, test, saved };
  };
  return { state, id, view, run, change, promote, train };
}

test("only two consecutive matching prompt runs offer promotion and the manager must prove the full result", async () => {
  const { run, view, state, promote } = await repeated();
  const first = await run(-60);
  expect((await view()).script).toBeUndefined();
  const before = f.provider.calls.length;
  await expect(promote(first.slot.id)).rejects.toMatchObject({ code: "routine.script_unproved" });
  expect(f.provider.calls).toHaveLength(before);
  state.data = "different";
  await run(-50);
  expect((await view()).script).toBeUndefined();
  const third = await run(-40);
  expect((await view()).script?.offer).toBe(third.slot.id);
  const other = await addMember(f.db, f.org.id, "member");
  await expect(promote(third.slot.id, other.id)).rejects.toMatchObject({ code: "routine.editor_only" });
  state.draft.record = "Não corresponde.";
  await expect(promote(third.slot.id)).rejects.toMatchObject({ code: "routine.script_unproved" });
  state.draft.checks = [];
  await expect(promote(third.slot.id)).rejects.toMatchObject({ code: "routine.script_unproved" });
  expect(await f.db.select().from(schema.routineScripts)).toHaveLength(0);
}, 60000);

test("two independent runs prove version one, repeat without a model or judge, and deliver exactly once per slot", async () => {
  const { train, run, state, view, change, promote } = await repeated(true);
  const { source, test, saved } = await train();
  expect(saved.script?.latest).toMatchObject({
    enabled: true,
    version: 1,
    reads: ["list_boards"],
    reports: true,
    sourceRunId: source.slot.id,
    testRunId: test.slot.id,
  });
  const [version] = await f.db.select().from(schema.routineScripts);
  expect(version?.proof.expected).toHaveLength(64);
  expect(version?.proof.actual).toBe(version?.proof.expected);
  expect(state.reads).toBe(2);
  const calls = f.provider.calls.length;
  const judges = state.judges;
  for (const at of [-40, -35]) {
    const { slot, agent } = await run(at);
    expect(slot).toMatchObject({ status: "reported", script: { version: 1 }, summary: state.draft.record });
    expect(agent).toMatchObject({ status: "done", turns: 0 });
    expect(await f.db.select().from(schema.usageRecords).where(eq(schema.usageRecords.runId, agent.id))).toHaveLength(
      0,
    );
  }
  expect(f.provider.calls).toHaveLength(calls);
  expect(state.judges).toBe(judges);
  expect(state.reads).toBe(4);
  expect((await messagesIn(f, f.general.id)).map((m) => m.body).join("\n\n")).toBe(
    Array(4).fill(state.draft.message).join("\n\n"),
  );
  expect((await view()).lastRun?.script).toEqual({ version: 1 });
  const disabled = await change({ action: "disable", version: 1 });
  expect(disabled.script?.latest?.enabled).toBe(false);
  expect(disabled.active).toBe(true);
  expect((await run(-30)).agent.turns).toBeGreaterThan(0);
  const next = await run(-20);
  expect((await promote(next.slot.id)).script?.latest?.version).toBe(2);
  expect(await f.db.select().from(schema.routineScripts)).toHaveLength(2);
  await expect(change({ action: "disable", version: 1 })).rejects.toMatchObject({ code: "routine.script_unproved" });
}, 60000);

for (const reason of ["failed", "diverged", "changed"] as const) {
  test(`script ${reason} falls back to the normal prompt in the same slot and retires the version`, async () => {
    const { train, state, run, view, id } = await repeated();
    await train();
    const healthy = await run(-40);
    expect(healthy.agent.turns).toBe(0);
    expect(healthy.slot).toMatchObject({ status: "silent", summary: state.draft.record });
    if (reason === "failed") state.fail = true;
    if (reason === "diverged") state.data = "new work";
    if (reason === "changed") await updateRoutine(routineDeps(f), f.owner.id, f.org.id, id, { prompt: "Outra tarefa" });
    const { slot, agent } = await run(-30);
    expect(slot).toMatchObject({ status: "silent", script: { version: 1, fallback: reason } });
    expect(agent.turns).toBeGreaterThan(0);
    expect(agent.status).toBe("done");
    expect((await view()).script?.latest?.enabled).toBe(false);
    expect((await view()).lastRun?.script?.fallback).toBe(reason);
    expect(await f.db.select().from(schema.routineRuns)).toHaveLength(4);
  }, 60000);
}

test("a new approval rule blocks replay before any read and leaves decisions to the prompt", async () => {
  const { train, state, run } = await repeated();
  await train();
  await updateGuardrailPolicies(f.db, f.owner.id, f.org.id, { requireApproval: { tools: ["list_boards"] } });
  const { agent, slot } = await run(-40);
  expect(slot.script).toMatchObject({ version: 1, fallback: "failed" });
  expect(agent.turns).toBeGreaterThan(0);
  expect(state.reads).toBe(2);
  expect((await f.db.select().from(schema.approvals)).length).toBeLessThanOrEqual(1);
}, 60000);
