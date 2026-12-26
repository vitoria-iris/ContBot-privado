import { AsyncLocalStorage } from "node:async_hooks";
import { and, asc, type Database, eq, isNotNull, isNull, schema } from "@contobot/db";
import { workspaceHomeId } from "./agents";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { can, type Membership } from "./organizations";

const { machines } = schema;

/**
 * Every new agent works on a computer someone chose (docs/adr/doug-0228-new-agent-computer.md). The routes that make
 * agents say which one through `withAgentComputer`, and `createAgent`, the one door every way of making them goes
 * through, asks `newAgentComputer` here. A way that forgets to say it is refused, never left without a computer.
 */
let required = false;

/** On in the server (`start.ts`). Off, as in the engine's own tests, an agent starts on the workspace's computer. */
export function setAgentComputerRequired(on: boolean) {
  required = on;
}

const choice = new AsyncLocalStorage<{ machineId: string | null }>();

/** Makes agents, however many `run` makes, on the computer the person chose (none said: `newAgentComputer` decides). */
export const withAgentComputer = <T>(machineId: string | null | undefined, run: () => Promise<T>): Promise<T> =>
  choice.run({ machineId: machineId ?? null }, run);

export const chosenAgentComputer = () => choice.getStore()?.machineId ?? null;

/** The new agent's computer was chosen: its AI is one of that computer's, never one that moves it to another. */
export const agentComputerSettled = () => required || chosenAgentComputer() !== null;

/**
 * The computer the next agent this person makes works on, or a refusal. One they may use (the same rule as moving an
 * agent, `setAgentComputerTarget`); none said is taken only where there is a single one, so there is nothing to choose
 * (`agent.computer_required` names them otherwise). Null is only the workspace's own computer still on its way, which
 * takes the agents with none when it connects (ADR 0056 §10).
 */
export async function newAgentComputer(db: Database, actorId: string, membership: Membership): Promise<string | null> {
  const wanted = chosenAgentComputer();
  if (!wanted && !required) return workspaceHomeId(db, membership.orgId);
  // Loaded here: machines build on the agents' module.
  const { mayBeHomeFor, workspaceComputersOn } = await import("./machines");
  const { orgId } = membership;
  const all = await db
    .select()
    .from(machines)
    .where(and(eq(machines.orgId, orgId), isNull(machines.deletedAt), isNotNull(machines.tokenHash)))
    .orderBy(asc(machines.createdAt));
  const usable = all.filter(
    (m) =>
      mayBeHomeFor(m, actorId, can(membership, "administrator")) &&
      (can(membership, "manage_agents") || m.kind !== "connected" || m.pairedByUserId === actorId),
  );
  if (wanted) {
    if (usable.some((m) => m.id === wanted)) return wanted;
    if (!all.some((m) => m.id === wanted)) throw new NotFoundError("Computer not found", "machine.not_found");
    throw new ForbiddenError(
      "You can only give your agent a computer you connected yourself. Ask an admin for this one.",
      "machine.forbidden",
    );
  }
  if (workspaceComputersOn() && !(await workspaceHomeId(db, orgId))) return null;
  const [only, another] = usable;
  if (!only) throw new ConflictError("Connect a computer first: every agent works on one", "agent.no_computer");
  if (another)
    throw new ValidationError(
      `Choose the computer this agent works on: ${usable.map((m) => `${m.name} (${m.id})`).join(", ")}`,
      "agent.computer_required",
    );
  return only.id;
}
