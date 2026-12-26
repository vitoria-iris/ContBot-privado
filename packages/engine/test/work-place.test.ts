import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import {
  type AgentWorkPlace,
  type BrainEvent,
  clearPlanLimits,
  createJobHandlers,
  drainOutbox,
  fireDueRoutines,
  offlineHint,
  placeAgent,
  postPersonMessage,
  updateAgent,
} from "../src";
import { computerAgent, scriptedComputerBrain, statusOf } from "./engine-brains-fixtures";
import { type Fixture, setup } from "./fixtures";
import { channelRoutine, fire, minutesFromNow, routineDeps, routineRow } from "./routine-fixtures";

/** Where an agent works (docs/adr/doug-0229-where-an-agent-works.md). */

let f: Fixture;
afterEach(async () => {
  clearPlanLimits();
  await f?.close();
});

/** The computer's row as the hub leaves it: connected now, or gone long ago. */
const connect = (machineId: string, on: boolean) =>
  f.db
    .update(schema.machines)
    .set({ online: on, lastSeenAt: new Date(Date.now() - (on ? 0 : 10 * 60_000)) })
    .where(eq(schema.machines.id, machineId));

/** An agent that thinks with Claude Code on its person's computer, working as `place` says. */
async function world(place: AgentWorkPlace | null, on: boolean, turns: () => BrainEvent[] = () => answer) {
  f = await setup({ handOff: true, scheduleTools: true, reply: () => ({ chunks: ["Feito pelo servidor."] }) });
  const machineId = await computerAgent(f, { ownerUserId: f.owner.id, workPlace: place });
  await connect(machineId, on);
  const { brain, seen } = scriptedComputerBrain(turns);
  const online = async (id: string) =>
    (await f.db.select().from(schema.machines).where(eq(schema.machines.id, id)))[0]?.online === true;
  const handlers = createJobHandlers({
    ...f.jobDeps,
    brains: { claude_code: () => brain },
    machines: { status: async (id) => statusOf(id, { online: await online(id) }) },
  });
  return { machineId, seen, handlers };
}

const answer: BrainEvent[] = [
  { type: "text", delta: "Feito no computador." },
  { type: "done", text: "Feito no computador." },
] as BrainEvent[];

const ask = async (handlers: ReturnType<typeof createJobHandlers>) => {
  await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body: "@dev oi" });
  await drainOutbox(f.db, handlers);
};
const runs = () => f.db.select().from(schema.agentRuns);
const agentMessages = async () => (await f.db.select().from(schema.messages)).filter((m) => m.authorType === "agent");
const apiPrompt = () => JSON.stringify(f.provider.calls[0]?.request ?? {});

test("computer first, connected: the computer thinks and reads where it works", async () => {
  const { seen, handlers } = await world("computer_first", true);
  await ask(handlers);
  expect(seen.length).toBeGreaterThan(0);
  expect(f.provider.calls).toHaveLength(0);
  expect(JSON.stringify(seen[0])).toContain("is connected.");
});

test("computer first, away: the server answers at once and is told to say what was left out", async () => {
  const { seen, handlers } = await world("computer_first", false);
  await ask(handlers);
  expect(seen).toHaveLength(0);
  expect((await runs())[0]).toMatchObject({ status: "done", brain: "model" });
  expect(apiPrompt()).toContain("NOT connected");
  expect(apiPrompt()).toContain("FIRST sentence");
  expect((await agentMessages()).map((m) => m.body)).toEqual(["Feito pelo servidor."]);
});

test("only the computer, away: it says so and stops, never waiting", async () => {
  const { seen, handlers } = await world("computer_only", false);
  await ask(handlers);
  expect(seen).toHaveLength(0);
  expect(f.provider.calls).toHaveLength(0);
  expect((await runs())[0]).toMatchObject({ status: "failed", error: "computer_offline: MacBook" });
  const [note] = await agentMessages();
  expect(note?.meta).toMatchObject({ bodyCode: "computer_only_offline", bodyParams: { computer: "MacBook" } });
});

test("the server: the computer is left alone even connected", async () => {
  const { seen, handlers } = await world("server", true);
  await ask(handlers);
  expect(seen).toHaveLength(0);
  expect((await runs())[0]).toMatchObject({ status: "done", brain: "model" });
  expect(apiPrompt()).toContain("on the server only");
});

test("it chooses (and nobody choosing): an away computer is waited for, as before", async () => {
  for (const place of ["auto", null] as const) {
    const { handlers } = await world(place, false);
    await ask(handlers);
    expect((await runs())[0]).toMatchObject({ status: "waiting_input" });
    expect(f.provider.calls).toHaveLength(0);
    await f.close();
  }
});

/** A turn during which the computer goes away, before it did anything. */
const drops = (machineId: () => string) =>
  async function* (): AsyncIterable<BrainEvent> {
    await connect(machineId(), false);
    yield { type: "error", code: "machine_offline", message: "The computer went away.", worked: false };
  };

test("it drops mid-turn: computer first goes on from the server, computer only says so and stops", async () => {
  for (const place of ["computer_first", "computer_only"] as const) {
    let id = "";
    const { machineId, handlers } = await world(place, true, drops(() => id) as unknown as () => BrainEvent[]);
    id = machineId;
    await ask(handlers);
    await drainOutbox(f.db, handlers);
    const [run] = await runs();
    if (place === "computer_first") {
      expect(run).toMatchObject({ status: "done", brain: "model" });
      expect(apiPrompt()).toContain("FIRST sentence");
    } else {
      expect(f.provider.calls).toHaveLength(0);
    }
    await f.close();
  }
});

test("where it works is read live: tools follow the computer as it goes and comes back", async () => {
  const { machineId } = await world("computer_first", true);
  const agent = async () => (await f.db.select().from(schema.agents).where(eq(schema.agents.id, f.agent.id)))[0]!;
  expect((await placeAgent(f.db, await agent())).machineId).toBe(machineId);
  expect(await offlineHint(f.db, await agent())).toBe("");
  await connect(machineId, false);
  expect((await placeAgent(f.db, await agent())).machineId).toBeNull();
  expect(await offlineHint(f.db, await agent())).toContain("call the tool again and it runs on the server");
  await connect(machineId, true);
  expect((await placeAgent(f.db, await agent())).machineId).toBe(machineId);
});

test("its owner sets it; a value outside the four is refused", async () => {
  await world(null, true);
  const saved = await updateAgent(f.db, f.owner.id, f.org.id, f.agent.id, { workPlace: "computer_only" });
  expect(saved.workPlace).toBe("computer_only");
  const bad = { workPlace: "moon" as AgentWorkPlace };
  await expect(updateAgent(f.db, f.owner.id, f.org.id, f.agent.id, bad)).rejects.toThrow("workPlace must be one of");
});

const routine = () =>
  channelRoutine(f, {
    name: "Deploy",
    prompt: "Confira o deploy.",
    trigger: { type: "schedule", phrase: "todo dia às 8h" },
  });
const routineRuns = () => f.db.select().from(schema.routineRuns);

test("a routine with only the computer away says so once and stops, without failing toward a pause", async () => {
  const { handlers } = await world("computer_only", false);
  const { id } = await routine();
  for (const minutes of [1, 2]) {
    await fire(f, id, minutesFromNow(minutes), "schedule");
    await drainOutbox(f.db, handlers);
  }
  expect((await routineRuns()).map((r) => [r.status, r.code])).toEqual([
    ["failed", "computer_offline"],
    ["failed", "computer_offline"],
  ]);
  expect((await agentMessages()).filter((m) => m.meta?.bodyCode === "computer_only_offline")).toHaveLength(1);
  expect(await routineRow(f, id)).toMatchObject({ active: true, failuresInRow: 0 });
});

test("a routine with the computer first runs on the server while it is away", async () => {
  const { handlers } = await world("computer_first", false);
  await routine();
  await fireDueRoutines(routineDeps(f), minutesFromNow(2 * 24 * 60));
  await drainOutbox(f.db, handlers);
  expect((await runs())[0]).toMatchObject({ status: "done", brain: "model" });
  expect(apiPrompt()).toContain("FIRST sentence");
});
