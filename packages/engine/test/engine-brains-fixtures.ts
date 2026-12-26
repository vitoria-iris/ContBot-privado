import { MACHINE_PROTOCOL_VERSION } from "@contobot/adapters";
import { eq, schema } from "@contobot/db";
import { type Brain, type BrainEvent, type BrainTurn, type MachineStatus } from "../src";
import type { Fixture } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/** What the engine-brains tests share: a scripted computer brain, the agent's computer and its runs. */

export const RUNNER = {
  hostname: "mac",
  os: "darwin" as const,
  arch: "arm64",
  version: "0.8.0",
  protocol: MACHINE_PROTOCOL_VERSION,
  workspace: "/Users/w/agentes",
};

export const statusOf = (machineId: string, over: Partial<MachineStatus> = {}): MachineStatus => ({
  id: machineId,
  orgId: "org",
  name: "MacBook",
  online: true,
  execAllowed: true,
  os: "darwin",
  protocol: 8,
  executors: { claude: { version: "2.1.300", loggedIn: true }, detectedAt: new Date().toISOString() },
  ...over,
});

/** Pairs a computer and makes it the agent's, thinking with Claude Code. */
export async function computerAgent(fx: Fixture, over: Partial<typeof schema.agents.$inferInsert> = {}) {
  const deps = { db: fx.db, pubsub: fx.pubsub, publicUrl: "https://agentes.chat" };
  const paired = await pairMachine(deps, fx.owner.id, fx.org.id, { name: "MacBook", ...RUNNER, exec: true });
  await fx.db
    .update(schema.agents)
    .set({ machineId: paired.machineId, brain: "claude_code", ...over })
    .where(eq(schema.agents.id, fx.agent.id));
  return paired.machineId;
}

/** A Claude Code stand-in that replays a script per turn and keeps what each turn received. */
export function scriptedComputerBrain(
  script: (n: number, turn: BrainTurn) => AsyncIterable<BrainEvent> | BrainEvent[],
) {
  const seen: BrainTurn[] = [];
  const brain: Brain = {
    kind: "claude_code",
    async *run(turn) {
      const n = seen.length;
      seen.push({ ...turn, system: "", messages: [] });
      yield* script(n, turn) as AsyncIterable<BrainEvent>;
    },
  };
  return { brain, seen };
}
