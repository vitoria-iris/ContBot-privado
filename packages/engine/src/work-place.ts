import { and, type Database, type Executor, eq, isNotNull, isNull, schema } from "@contobot/db";
import { workspaceHomeId } from "./agents";
import { osName } from "./device-resolve";
import { type MachineRow, machineOnline, machinePause } from "./machines";
import { isRightHand } from "./right-hand";

const { machines } = schema;

/**
 * Where an agent works (docs/adr/doug-0229-where-an-agent-works.md): the person's connected computer first and the
 * server as reserve, only that computer, only the server, or the agent's own choice (what it did before there was a
 * choice; null reads as it).
 */
export const WORK_PLACES = ["computer_first", "computer_only", "server", "auto"] as const;
export type AgentWorkPlace = (typeof WORK_PLACES)[number];

/** The run error and routine code of "only your computer" with it away. */
export const COMPUTER_AWAY = "computer_offline";

export const isWorkPlace = (v: unknown): v is AgentWorkPlace => (WORK_PLACES as readonly unknown[]).includes(v);

type PlacedAgent = {
  orgId: string;
  machineId: string | null;
  ownerUserId?: string | null;
  builtin?: string | null;
  workPlace?: string | null;
};

/** The preference that changes where runs go; the right hand is on no computer (ADR 0137 §1) and has none. */
export const chosenWorkPlace = (agent: PlacedAgent): Exclude<AgentWorkPlace, "auto"> | null =>
  !isRightHand(agent) && isWorkPlace(agent.workPlace) && agent.workPlace !== "auto" ? agent.workPlace : null;

export interface PersonComputer {
  id: string;
  name: string;
  os: string;
  /** Connected and not paused by its owner: work can start on it now. */
  online: boolean;
}

export interface Placement {
  preference: AgentWorkPlace;
  computer: PersonComputer | null;
  /** The computer this run's tools and brain use; null: none (the server with no computer of its own). */
  machineId: string | null;
  /** The computer the person chose can't be used now, so the answer leaves something out. */
  away: boolean;
}

const personComputerOf = (m: MachineRow): PersonComputer => ({
  id: m.id,
  name: m.name,
  os: m.os,
  online: machineOnline(m) && !machinePause(m),
});

/**
 * The person's computer: the agent's own when it is one someone connected, else one its owner connected (the one
 * online, the latest seen).
 */
async function personComputer(db: Executor, agent: PlacedAgent, home: MachineRow | null) {
  if (home?.kind === "connected") return personComputerOf(home);
  if (!agent.ownerUserId) return null;
  const rows = await db
    .select()
    .from(machines)
    .where(
      and(
        eq(machines.orgId, agent.orgId),
        eq(machines.kind, "connected"),
        eq(machines.pairedByUserId, agent.ownerUserId),
        eq(machines.belongsToWorkspace, false),
        isNull(machines.deletedAt),
        isNotNull(machines.tokenHash),
      ),
    );
  const seen = (m: MachineRow) => m.lastSeenAt?.getTime() ?? 0;
  const [best] = rows.sort(
    (a, b) => Number(personComputerOf(b).online) - Number(personComputerOf(a).online) || seen(b) - seen(a),
  );
  return best ? personComputerOf(best) : null;
}

/** Where this agent works now. Read from the database each time: the computer comes and goes under a live session. */
export async function placeAgent(db: Executor, agent: PlacedAgent): Promise<Placement> {
  const [home = null] = agent.machineId
    ? await db
        .select()
        .from(machines)
        .where(and(eq(machines.orgId, agent.orgId), eq(machines.id, agent.machineId), isNull(machines.deletedAt)))
    : [];
  const computer = await personComputer(db, agent, home);
  const preference = chosenWorkPlace(agent) ?? "auto";
  if (preference === "auto") return { preference, computer, machineId: agent.machineId, away: false };
  if (preference === "computer_only")
    return { preference, computer, machineId: computer?.id ?? null, away: !computer?.online };
  // The server: the workspace's own computer (the agent's home when it already is one), or none.
  const server = home && home.kind !== "connected" ? home.id : await workspaceHomeId(db as Database, agent.orgId);
  if (preference === "computer_first" && computer?.online)
    return { preference, computer, machineId: computer.id, away: false };
  return { preference, computer, machineId: server, away: preference === "computer_first" };
}

/** What the server can't do in the person's place. */
const SERVER_LACKS = "it has no access to that computer's screen, its logins (signed-in sites and apps) or its files";

const computerWords = (c: PersonComputer) => `"${c.name}" (${osName(c.os)})`;

/**
 * "# Where you work", at the start of every answer: whether the person's computer is connected, its system, what the
 * server can't do and, when it matters, what to say.
 */
export function workPlaceBlock(place: Pick<Placement, "preference" | "computer" | "away">) {
  const { preference, computer, away } = place;
  const where = computer
    ? `The person's computer ${computerWords(computer)} is ${computer.online ? "connected" : "NOT connected"}.`
    : "The person has no computer connected.";
  const lines = ["# Where you work", where];
  if (preference === "server")
    lines.push(
      `The person chose that you work on the server only: don't use their computer. On the server ${SERVER_LACKS}. When the request needs any of that, say so in your first sentence.`,
    );
  else if (preference === "computer_first")
    lines.push(
      away
        ? `You work on their computer first and on the server as reserve. This answer is done on the server, without waiting: ${SERVER_LACKS}. In the FIRST sentence of your answer, in the person's language, say that their computer is not connected and what this answer leaves out; then do everything else.`
        : `You work on their computer first and on the server as reserve. If it disconnects, go on from the server: ${SERVER_LACKS}, and your answer says what that left out.`,
    );
  else if (preference === "computer_only")
    lines.push(
      "You work only on their computer: nothing runs on the server. If it disconnects, stop and tell the person what was left undone.",
    );
  else if (computer && !computer.online)
    lines.push(
      `Without it, ${SERVER_LACKS}. When the request needs any of that, say so in your first sentence and do the rest.`,
    );
  else if (computer) lines.push(`Away from it ${SERVER_LACKS}.`);
  return lines.join("\n");
}

/** What a tool call that found the computer gone tells the agent to do next. */
export function offlineGuidance(preference: AgentWorkPlace) {
  if (preference === "computer_first")
    return `What to do now: call the tool again and it runs on the server, where ${SERVER_LACKS}. Files you wrote on that computer aren't there. Say in your answer what this left out. If the call may already have had an effect, check before repeating it.`;
  if (preference === "computer_only")
    return "What to do now: stop. You work only on that computer: tell the person it disconnected, what is done and what is left, and don't try another computer.";
  return "What to do now: don't retry in a loop. Go on with what doesn't need that computer, and tell the person what waits for it to reconnect.";
}

/**
 * What a failed computer call adds when the person's computer is gone (the runner stopped, the network went), "" when
 * it isn't: the agent reads how to go on in the call that failed.
 */
export async function offlineHint(db: Executor, agent: PlacedAgent) {
  const place = await placeAgent(db, agent);
  const { computer, preference } = place;
  if (!computer || computer.online || preference === "server") return "";
  // With no choice made, only its own computer counts: nothing it does runs on its owner's other ones.
  if (preference === "auto" && computer.id !== agent.machineId) return "";
  return `"${computer.name}" is not connected. ${offlineGuidance(preference)}`;
}
