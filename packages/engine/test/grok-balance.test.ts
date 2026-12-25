import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@contobot/adapters";
import { eq, schema } from "@contobot/db";
import {
  type Brain,
  type BrainEvent,
  type BrainTurn,
  clearPlanLimits,
  clearProviderFailures,
  createJobHandlers,
  createRoutine,
  drainOutbox,
  enableAccountStandIns,
  listMessages,
  type MachineStatus,
  postPersonMessage,
  runRoutineNow,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/**
 * Grok Build's spent weekly balance (`402 {"error":"Grok Build usage balance exhausted"}`) is the plan's limit: the
 * run waits or goes on with a reserve account, the note says the week's limit, and nothing asks Grok again in a loop.
 */

let f: Fixture;
afterEach(() => {
  clearPlanLimits();
  clearProviderFailures();
  enableAccountStandIns(false);
  const fx: Fixture | undefined = f;
  f = undefined as unknown as Fixture;
  return fx?.close();
});

const OWN = "0193eeee-0000-4000-8000-00000000a001";
const RESERVE = "0193eeee-0000-4000-8000-00000000a002";

const statusOf = (id: string): MachineStatus => ({
  id,
  orgId: "org",
  name: "MacBook",
  online: true,
  execAllowed: true,
  os: "darwin",
  protocol: MACHINE_PROTOCOL_VERSION,
  executors: { grok: { version: "grok 1.0.34" }, detectedAt: new Date().toISOString() },
});

const refused: BrainEvent[] = [
  { type: "limit" },
  {
    type: "error",
    code: "plan_limit",
    message: '402 {"error":"Grok Build usage balance exhausted"}',
    retryable: true,
    worked: false,
  },
];

/** The agent on Grok with its owner's account `OWN`, and `accounts` more of the same owner. */
async function world(accounts: string[], script: (turn: BrainTurn) => BrainEvent[]) {
  f = await setup();
  const fx = f;
  const { machineId } = await pairMachine(
    { db: fx.db, pubsub: fx.pubsub, publicUrl: "https://agentes.chat" },
    fx.owner.id,
    fx.org.id,
    {
      name: "MacBook",
      hostname: "mac",
      os: "darwin",
      arch: "arm64",
      version: "0.8.0",
      protocol: MACHINE_PROTOCOL_VERSION,
      workspace: "/Users/w/agentes",
      exec: true,
    },
  );
  for (const id of [OWN, ...accounts]) {
    await fx.db.insert(schema.machineAccounts).values({
      id,
      orgId: fx.org.id,
      machineId,
      kind: "grok",
      label: `Grok ${id.slice(-4)}`,
      status: "active",
      createdBy: fx.owner.id,
      shared: true,
    });
  }
  await fx.db
    .update(schema.agents)
    .set({ machineId, brain: "grok", brainAccountId: OWN })
    .where(eq(schema.agents.id, fx.agent.id));
  const seen: BrainTurn[] = [];
  const brain: Brain = {
    kind: "grok",
    async *run(turn) {
      seen.push({ ...turn, system: "", messages: [] });
      yield* script(turn);
    },
  };
  const handlers = createJobHandlers({
    ...fx.jobDeps,
    brains: { grok: () => brain },
    machines: { status: async (id) => statusOf(id) },
    planLimitGraceMs: 50,
  });
  const drain = () => drainOutbox(fx.db, handlers);
  const ask = async (body: string) => {
    await postPersonMessage({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, fx.general.id, { body });
    await drain();
  };
  const timeline = () => listMessages(fx.db, fx.owner.id, fx.org.id, fx.general.id);
  const runs = () => fx.db.select().from(schema.agentRuns).orderBy(schema.agentRuns.createdAt);
  return { fx, seen, ask, drain, timeline, runs };
}

test("the spent balance parks the run with the weekly note, and neither a message nor a routine asks Grok again", async () => {
  const { fx, seen, ask, drain, timeline, runs } = await world([], () => refused);
  await ask("@dev oi");
  expect(seen).toHaveLength(1);
  const [run] = await runs();
  expect(run?.status).toBe("waiting_input");
  expect((run?.transcript as { waitingForBrain?: { code: string } } | undefined)?.waitingForBrain?.code).toBe(
    "plan_limit",
  );
  const note = (await timeline()).find((m) => m.meta.bodyCode === "plan_limit_week_wait_unknown");
  expect(note?.body).toBe("Limite semanal do Grok atingido. Respondo assim que ele renovar.");

  await drain();
  await ask("@dev e agora?");
  const routine = await createRoutine({ db: fx.db, pubsub: fx.pubsub, context: fx.context }, fx.owner.id, fx.org.id, {
    name: "Avaliações",
    agentId: fx.agent.id,
    prompt: "Veja as avaliações novas.",
    target: { type: "channel", channelId: fx.general.id },
    trigger: { type: "schedule", phrase: "todo dia às 8h" },
  });
  for (let i = 0; i < 2; i++) {
    await runRoutineNow({ db: fx.db, pubsub: fx.pubsub, context: fx.context }, fx.owner.id, fx.org.id, routine.id);
    await drain();
  }
  expect(seen).toHaveLength(1);
  expect((await runs()).filter((r) => r.status === "failed")).toHaveLength(0);
});

test("with a reserve account standing in (AI_ACCOUNT_STAND_IN), the run goes on there at once", async () => {
  enableAccountStandIns();
  const { seen, ask, runs } = await world([RESERVE], (turn) =>
    turn.account?.id === OWN ? refused : [{ type: "done", text: "Feito." }],
  );
  await ask("@dev oi");
  expect(seen.map((t) => t.account?.id)).toEqual([OWN, RESERVE]);
  expect((await runs())[0]?.status).toBe("done");
});
