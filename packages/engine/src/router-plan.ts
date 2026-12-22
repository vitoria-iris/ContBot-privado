import {
  type AccountKind,
  isAccountKind,
  type PubSub,
  ROUTE_LIMITS,
  ROUTE_PROTOCOL,
  ROUTE_TIMEOUT_MS,
} from "@contobot/adapters";
import { and, asc, type Database, type Executor, eq, inArray, isNotNull, isNull, schema } from "@contobot/db";
import { getAgent } from "./agents";
import { runAuthorityById } from "./authority";
import { recordPlanUsage, toolOff } from "./brains/claude-code";
import { publishChannelEvent } from "./events";
import { JevOffError } from "./jev-key";
import { judgmentErrorOf } from "./jev-outcomes";
import {
  type Judge,
  judgeAnswersOf,
  judgeOutputSchema,
  judgePrompt,
  judgeSystem,
  judgeWasTried,
  refuseConfidential,
} from "./judge";
import { type MachineCaller, MachineRequestError } from "./machine-hub";
import { accountServesAgentSql, ownSignInServesSql } from "./plan-access";
import { thinkingAgent } from "./right-hand";
import { parseRouterJson, RouterSkip, type RouterStrategy, routerPrompt, scoresOf } from "./router";

const { agents, machineAccounts, machines } = schema;

/** A plan sign-in that may pick who answers its owner's messages (ADR 0074 §3). */
export interface PlanSignIn {
  machineId: string;
  /** The agent it thinks for: the route runs in that agent's folder, as its user. */
  agent: { id: string; handle: string };
  /** Its account folder; null: the computer's own Claude Code sign-in. */
  accountId: string | null;
  kind: AccountKind;
  /** Whose plan it is. */
  ownerId: string;
}

/**
 * The plan sign-ins that may pick who answers, `userId`'s own (or anyone's, for `ai-status`), Claude before
 * ChatGPT, the most recently used first: an active CLI sign-in the person made (never a coding plan's key)
 * that one of their own agents thinks with, once, and the computer's own Claude Code sign-in where the person
 * paired that computer, one of their agents thinks with it and it is signed in with a plan (`claude.ai`). Codex
 * doesn't say how it is signed in, so a computer's own Codex sign-in never counts. Only computers online now
 * that speak `brain.route`, aren't paused and would run it: not on Windows, and with that CLI switched on there.
 */
export async function planSignInsOf(
  db: Executor,
  hub: Pick<MachineCaller, "status">,
  orgId: string,
  userId?: string,
  _options?: { routing?: boolean },
): Promise<PlanSignIn[]> {
  const [lent, own] = await Promise.all([
    db
      .select({
        accountId: machineAccounts.id,
        kind: machineAccounts.kind,
        machineId: machineAccounts.machineId,
        ownerId: machineAccounts.createdBy,
        usedAt: machineAccounts.lastUsedAt,
        agentId: agents.id,
        handle: agents.handle,
      })
      .from(machineAccounts)
      .innerJoin(
        agents,
        and(
          eq(agents.orgId, machineAccounts.orgId),
          eq(agents.brainAccountId, machineAccounts.id),
          accountServesAgentSql(),
          eq(agents.brain, machineAccounts.kind),
          eq(agents.machineId, machineAccounts.machineId),
          isNull(agents.archivedAt),
        ),
      )
      .where(
        and(
          eq(machineAccounts.orgId, orgId),
          eq(machineAccounts.status, "active"),
          isNull(machineAccounts.provider),
          userId ? eq(machineAccounts.createdBy, userId) : isNotNull(machineAccounts.createdBy),
        ),
      ),
    db
      .select({ machineId: machines.id, ownerId: machines.pairedByUserId, agentId: agents.id, handle: agents.handle })
      .from(agents)
      .innerJoin(
        machines,
        and(
          eq(machines.orgId, agents.orgId),
          eq(machines.id, agents.machineId),
          ownSignInServesSql(),
          isNull(machines.deletedAt),
        ),
      )
      .where(
        and(
          eq(agents.orgId, orgId),
          isNull(agents.archivedAt),
          eq(agents.brain, "claude_code"),
          isNull(agents.brainAccountId),
          userId ? eq(agents.ownerUserId, userId) : undefined,
        ),
      )
      .orderBy(asc(agents.createdAt)),
  ]);
  const found: (PlanSignIn & { usedAt: number })[] = [];
  for (const r of lent) {
    // One per account: one made for all agents thinks for several of them (protocol 29).
    // Cursor's, OpenCode's, Grok's, Antigravity's and Devin's CLIs pick nobody (`brain.route` is Claude Code's and Codex's).
    if (
      !r.ownerId ||
      !isAccountKind(r.kind) ||
      r.kind === "cursor" ||
      r.kind === "opencode" ||
      r.kind === "grok" ||
      r.kind === "antigravity" ||
      r.kind === "devin" ||
      found.some((s) => s.accountId === r.accountId)
    )
      continue;
    found.push({
      machineId: r.machineId,
      agent: { id: r.agentId, handle: r.handle },
      accountId: r.accountId,
      kind: r.kind,
      ownerId: r.ownerId,
      usedAt: r.usedAt?.getTime() ?? 0,
    });
  }
  // One per computer: its own sign-in is one folder, whichever agent thinks with it.
  for (const r of own) {
    if (!r.ownerId || found.some((s) => s.machineId === r.machineId && s.accountId === null)) continue;
    found.push({
      machineId: r.machineId,
      agent: { id: r.agentId, handle: r.handle },
      accountId: null,
      kind: "claude_code",
      ownerId: r.ownerId,
      usedAt: 0,
    });
  }
  const ids = [...new Set(found.map((s) => s.machineId))];
  const statuses = new Map(
    await Promise.all(ids.map(async (id) => [id, await hub.status(id).catch(() => null)] as const)),
  );
  return found
    .filter((s) => routes(statuses.get(s.machineId) ?? null, s))
    .sort((a, b) => (a.kind === b.kind ? b.usedAt - a.usedAt : a.kind === "claude_code" ? -1 : 1))
    .map(({ usedAt: _, ...s }) => s);
}

/** Whether the sign-in's computer answers a `brain.route` on it now. */
function routes(
  status: Awaited<ReturnType<MachineCaller["status"]>> | null,
  s: Pick<PlanSignIn, "kind" | "accountId">,
) {
  if (!status?.online || status.protocol < ROUTE_PROTOCOL || status.paused) return false;
  if (status.os === "windows" || toolOff(status, s.kind === "codex" ? "codex" : "claude")) return false;
  // A sign-in made with a key is neither a plan nor free.
  return s.accountId !== null || (s.kind === "claude_code" && status.executors.claude?.authMethod === "claude.ai");
}

/**
 * The plan sign-in an agent thinks with for `person` (`thinkingAgent`: the right hand's is theirs or one that serves
 * them), whoever's it is: that plan is already answering this person in this very turn.
 */
async function thinkingSignIn(
  deps: { db: Database; hub: Pick<MachineCaller, "status"> },
  orgId: string,
  agentId: string,
  person: string,
): Promise<PlanSignIn | null> {
  const row = await getAgent(deps.db, orgId, agentId);
  const a = row && (await thinkingAgent(deps.db, row, person));
  if (!a?.machineId || (a.brain !== "claude_code" && a.brain !== "codex")) return null;
  const signIn: PlanSignIn = {
    machineId: a.machineId,
    agent: { id: a.id, handle: a.handle },
    accountId: a.brainAccountId,
    kind: a.brain,
    ownerId: a.ownerUserId ?? person,
  };
  return routes(await deps.hub.status(a.machineId).catch(() => null), signIn) ? signIn : null;
}

/**
 * One answer in `schema`'s shape from a plan (`brain.route`, every tool off), for a person's own ask where the
 * workspace has no key: their own sign-ins first, then the ones the agents in `agentIds` think with where that plan
 * serves everyone.
 */
export async function answerOnPlan(
  deps: { db: Database; hub: Pick<MachineCaller, "call" | "status"> },
  orgId: string,
  who: { userId: string; agentIds: readonly string[]; thinkingAgentId?: string },
  ask: { system: string; prompt: string; schema: Record<string, unknown>; usage?: "summary" | "router" },
): Promise<{ json: Record<string, unknown> } | "none" | "busy" | "failed"> {
  const [own, all] = await Promise.all([
    planSignInsOf(deps.db, deps.hub, orgId, who.userId, { routing: false }),
    who.agentIds.length ? planSignInsOf(deps.db, deps.hub, orgId, undefined, { routing: false }) : [],
  ]);
  const theirs = all.filter((s) => who.agentIds.includes(s.agent.id) && s.ownerId !== who.userId && s.accountId);
  const answers = new Set(
    theirs.length
      ? (
          await deps.db
            .select({ id: machineAccounts.id })
            .from(machineAccounts)
            .where(
              and(
                eq(machineAccounts.orgId, orgId),
                inArray(
                  machineAccounts.id,
                  theirs.map((s) => s.accountId as string),
                ),
                eq(machineAccounts.serves, "everyone"),
              ),
            )
        ).map((r) => r.id)
      : [],
  );
  const thinking = who.thinkingAgentId ? await thinkingSignIn(deps, orgId, who.thinkingAgentId, who.userId) : null;
  const signIns = [
    ...own,
    ...theirs.filter((s) => answers.has(s.accountId as string)),
    ...(thinking ? [thinking] : []),
  ].filter((s, i, list) => list.findIndex((o) => o.machineId === s.machineId && o.accountId === s.accountId) === i);
  if (signIns.length === 0) return "none";
  let busy = false;
  for (const s of signIns) {
    const reply = await deps.hub
      .call(
        s.machineId,
        {
          op: "brain.route",
          agent: s.agent,
          kind: s.kind,
          ...(s.accountId ? { account: s.accountId } : {}),
          system: ask.system.slice(0, ROUTE_LIMITS.system),
          prompt: ask.prompt.slice(0, ROUTE_LIMITS.prompt),
          schema: ask.schema,
        },
        { timeoutMs: ROUTE_TIMEOUT_MS },
      )
      .catch((e: unknown) =>
        e instanceof MachineRequestError && e.code === "no_slot" ? { busy: true as const } : null,
      );
    if (!reply) continue;
    if ("busy" in reply) {
      busy = true;
      continue;
    }
    await recordPlanUsage(deps.db, {
      orgId,
      agentId: s.agent.id,
      kind: ask.usage === "router" ? "router" : "agent",
      personId: who.userId,
      provider: s.kind,
      machineId: s.machineId,
      accountId: s.accountId,
      ...(typeof reply.model === "string" && reply.model ? { model: reply.model.slice(0, 100) } : {}),
      inputTokens: tokens(reply.usage?.input),
      outputTokens: tokens(reply.usage?.output),
      cacheReadTokens: tokens(reply.usage?.cacheRead),
      cacheWriteTokens: tokens(reply.usage?.cacheWrite),
    }).catch(() => null);
    return { json: reply.json };
  }
  return busy ? "busy" : "failed";
}

const tokens = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.round(n)) : 0);

/**
 * The chain's plan step (ADR 0074 §3): the author's own Claude or ChatGPT plan reads their message on the
 * computer where it is signed in (`brain.route`, every tool off), when nothing faster could. Plans are
 * personal, so only the author's own, never for an agent's message, and never where a rule already picks.
 * "Picking who answers" shows meanwhile (`message.routing`). A sign-in busy with an agent's process yields
 * to the author's next one. Recorded on the plan, at no cost. Off on the Cloud (the server leaves it out).
 */
export function createPlanRouterStrategy(deps: {
  db: Database;
  hub: Pick<MachineCaller, "call" | "status">;
  pubsub?: PubSub;
  timeoutMs?: number;
}): RouterStrategy {
  return {
    name: "plan",
    async decide(input) {
      const author = input.authorUserId;
      if (!author || input.ruleDecides) throw new RouterSkip();
      const signIns = await planSignInsOf(deps.db, deps.hub, input.orgId, author);
      if (signIns.length === 0) throw new RouterSkip();
      const { system, prompt, schema } = routerPrompt(input);
      await publishChannelEvent(deps.pubsub, {
        type: "message.routing",
        channelId: input.channel.id,
        messageId: input.message.id,
        step: "plan",
      });
      for (const s of signIns) {
        const reply = await deps.hub.call(
          s.machineId,
          {
            op: "brain.route",
            agent: s.agent,
            kind: s.kind,
            ...(s.accountId ? { account: s.accountId } : {}),
            system,
            prompt,
            schema,
          },
          { timeoutMs: deps.timeoutMs ?? ROUTE_TIMEOUT_MS },
        );
        if ("busy" in reply) continue;
        const parsed = parseRouterJson(reply.json);
        const usageRecordId = await recordPlanUsage(deps.db, {
          orgId: input.orgId,
          agentId: s.agent.id,
          kind: "router",
          provider: s.kind,
          machineId: s.machineId,
          accountId: s.accountId,
          ...(typeof reply.model === "string" && reply.model ? { model: reply.model.slice(0, 100) } : {}),
          inputTokens: tokens(reply.usage?.input),
          outputTokens: tokens(reply.usage?.output),
          cacheReadTokens: tokens(reply.usage?.cacheRead),
          cacheWriteTokens: tokens(reply.usage?.cacheWrite),
        }).catch(() => null);
        return {
          ...scoresOf(input, parsed),
          // Written by a model that read other people's messages: kept short, never shown.
          reason: parsed.reason.slice(0, 200),
          ...(usageRecordId ? { usageRecordId } : {}),
          strategy: `plan:${s.kind}`,
          decidedBy: { step: "plan", brand: s.kind === "codex" ? "chatgpt" : "claude", ownerId: author },
        };
      }
      throw new Error("every sign-in is busy");
    },
  };
}

/**
 * The judgments a turn's end may ask of a plan (`createPlanJudge`): its verdict alone. The other checks there take
 * their default on failure, and each plan call is seconds of a person's plan.
 */
export const PLAN_JUDGED_KINDS: ReadonlySet<string> = new Set(["follow_through"]);

/**
 * A turn's end checked on a plan where no other judge answers (a self-hosted server with neither Jev nor a key for a
 * small model): the plan of the person the run works for, else the one the agent thinks with, which is answering them
 * in this very turn (`answerOnPlan`). A run nobody is behind (a routine's) goes to its agent's owner's. Recorded on the
 * plan as a routing call, at no cost. Fails when no such sign-in is online or each one is busy: the turn ends as it
 * would with no judge.
 */
export function createPlanJudge(deps: { db: Database; hub: Pick<MachineCaller, "call" | "status"> }): Judge {
  return {
    name: "plan",
    async ask(request) {
      refuseConfidential(request);
      if (!PLAN_JUDGED_KINDS.has(request.kind) || !request.agentId || !request.runId || request.calibrated)
        throw new Error(`judge: ${request.kind} is not asked of a plan`);
      const { orgId, agentId, runId } = request;
      const person =
        (await runAuthorityById(deps.db, orgId, runId)).personId ??
        (await getAgent(deps.db, orgId, agentId))?.ownerUserId ??
        null;
      if (!person) throw new Error("judge: no plan to check with");
      const answer = await answerOnPlan(
        deps,
        orgId,
        { userId: person, agentIds: [], thinkingAgentId: agentId },
        {
          system: judgeSystem(request),
          prompt: judgePrompt(request),
          schema: judgeOutputSchema(request.questions),
          usage: "router",
        },
      );
      if (typeof answer === "string") throw new Error(`judge: no plan answered (${answer})`);
      return judgeAnswersOf(request.questions, answer.json);
    },
  };
}

/**
 * How long a turn's end waits for a plan's check (`withPlanCheck`): a plan answers through its CLI, seconds where a
 * small model takes one, and the reply waits on it.
 */
export const PLAN_CHECK_BUDGET_MS = 20_000;

/**
 * No judge is set up here: no Jev key (`JevOffError`), or none and no small model on the workspace's keys either. A judge
 * that was asked and failed (`judgeWasTried`) is not that.
 */
function noJudgeHere(error: unknown): boolean {
  if (error instanceof JevOffError) return true;
  if (judgeWasTried(error)) return false;
  const why = judgmentErrorOf(error);
  return why === "off" || why === "no_model";
}

/**
 * `judge`, and `plan` for a turn end's verdict when no judge is set up here (`JevOffError`: no Jev key, and no small
 * model on the workspace's keys answered in its place). Any other failure (a cap, a judge down or slow) stays as it is.
 */
export function withPlanCheck(judge: Judge, plan: Judge | null): Judge {
  if (!plan) return judge;
  return {
    get name() {
      return judge.name;
    },
    async ask(request) {
      try {
        return await judge.ask(request);
      } catch (error) {
        if (!noJudgeHere(error) || !PLAN_JUDGED_KINDS.has(request.kind)) throw error;
        return plan.ask(request);
      }
    },
  };
}
