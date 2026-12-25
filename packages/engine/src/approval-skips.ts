import type { PubSub } from "@contobot/adapters";
import { and, type Database, type Executor, eq, schema } from "@contobot/db";
import { decidesAgentApprovals } from "./approval-rules";
import { recordAudit } from "./audit";
import { actingFor } from "./audit-chain";
import { requireChannelAccess } from "./channels";
import { ForbiddenError, NotFoundError } from "./errors";
import { publishUserEvent } from "./events";
import { requirePermission } from "./organizations";
import { approvalsLevelOf } from "./tools/run-policy";

const { agents, approvalSkips, channels, organizationSettings, users } = schema;

/**
 * "Skip approvals" (docs/adr/doug-0223-skip-approvals-in-a-conversation.md): a person who decides an agent's approvals
 * turns it on in their own direct message with that agent, and the calls they ask for there run without a card, above a
 * floor that always asks (`approval-floor.ts`). Only that person's own runs in that conversation; never a routine's or
 * the agent's own work. A workspace for a team has it off until an administrator allows it.
 */

export type SkipUnavailable = "not_direct" | "off_by_admin" | "not_decider" | "asks_always" | "never_asks";

export interface SkipState {
  /** Calls of this conversation run without a card now. */
  on: boolean;
  /** Whether this person may turn it on here; `reason` says why not. */
  available: boolean;
  reason: SkipUnavailable | null;
  agentId: string | null;
}

/** Off by default in a team's workspace, on in a personal one; an administrator's choice wins either way. */
export async function skipAllowedIn(db: Executor, orgId: string): Promise<boolean> {
  const [s] = await db
    .select({ allowed: organizationSettings.skipApprovals, mode: organizationSettings.mode })
    .from(organizationSettings)
    .where(eq(organizationSettings.orgId, orgId));
  return s?.allowed ?? s?.mode === "personal";
}

/** The agent of `userId`'s direct message with it, when `channelId` is one. */
async function directAgentOf(db: Executor, orgId: string, channelId: string, userId: string): Promise<string | null> {
  const [channel] = await db
    .select({ kind: channels.kind, dmKey: channels.dmKey })
    .from(channels)
    .where(and(eq(channels.orgId, orgId), eq(channels.id, channelId)));
  if (channel?.kind !== "dm") return null;
  const participants = (channel.dmKey ?? "").split("|");
  const agent = participants.find((p) => p.startsWith("a:"));
  if (!agent || participants.length !== 2 || !participants.includes(`u:${userId}`)) return null;
  return agent.slice(2);
}

/** Why this person can't have it on with this agent; null when they can. */
async function refusalFor(
  db: Executor,
  orgId: string,
  agentId: string,
  userId: string,
): Promise<SkipUnavailable | null> {
  if (!(await skipAllowedIn(db, orgId))) return "off_by_admin";
  const [agent] = await db
    .select({ ownerUserId: agents.ownerUserId })
    .from(agents)
    .where(and(eq(agents.orgId, orgId), eq(agents.id, agentId)));
  if (!agent || !(await decidesAgentApprovals(db, orgId, userId, agent.ownerUserId))) return "not_decider";
  const level = await approvalsLevelOf(db, orgId, agentId);
  if (level === "always") return "asks_always";
  return level === "never" ? "never_asks" : null;
}

const rowAt = (orgId: string, channelId: string, userId: string) =>
  and(eq(approvalSkips.orgId, orgId), eq(approvalSkips.channelId, channelId), eq(approvalSkips.userId, userId));

/** What the person sees of the mode in a conversation they read. */
export async function getSkipState(db: Database, userId: string, orgId: string, channelId: string): Promise<SkipState> {
  await requireChannelAccess(db, userId, orgId, channelId);
  const agentId = await directAgentOf(db, orgId, channelId, userId);
  if (!agentId) return { on: false, available: false, reason: "not_direct", agentId: null };
  const reason = await refusalFor(db, orgId, agentId, userId);
  const [row] = await db
    .select({ id: approvalSkips.id })
    .from(approvalSkips)
    .where(rowAt(orgId, channelId, userId));
  return { on: Boolean(row) && reason === null, available: reason === null, reason, agentId };
}

const changed = (pubsub: PubSub | undefined, orgId: string, userId: string, channelId: string) =>
  publishUserEvent(pubsub, orgId, userId, { type: "approvals.skip", channelId });

/** Turns it on or off for this person in this conversation. Turning it off always works. */
export async function setSkip(
  db: Database,
  userId: string,
  orgId: string,
  channelId: string,
  on: boolean,
  options: { pubsub?: PubSub } = {},
): Promise<SkipState> {
  await requireChannelAccess(db, userId, orgId, channelId);
  const agentId = await directAgentOf(db, orgId, channelId, userId);
  if (!agentId) {
    throw new NotFoundError("Approvals can only be skipped in your direct message with an agent");
  }
  if (on) {
    const reason = await refusalFor(db, orgId, agentId, userId);
    if (reason) throw new ForbiddenError("Approvals can't be skipped here", `approvals.skip_${reason}`);
  }
  await db.transaction(async (tx) => {
    const rows = on
      ? await tx
          .insert(approvalSkips)
          .values({ orgId, agentId, channelId, userId })
          .onConflictDoNothing()
          .returning({ id: approvalSkips.id })
      : await tx
          .delete(approvalSkips)
          .where(rowAt(orgId, channelId, userId))
          .returning({ id: approvalSkips.id });
    if (rows.length === 0) return;
    await recordAudit(tx, {
      orgId,
      ...actingFor(userId),
      action: on ? "approvals.skip_on" : "approvals.skip_off",
      target: { type: "agent", id: agentId },
      details: { channelId },
      channelId,
    });
  });
  await changed(options.pubsub, orgId, userId, channelId);
  return getSkipState(db, userId, orgId, channelId);
}

/**
 * The administrator's switch. Turning it off stops every conversation at once and forgets them, so turning it on again
 * brings none back.
 */
export async function setSkipAllowed(
  db: Database,
  actorId: string,
  orgId: string,
  allowed: boolean,
  options: { pubsub?: PubSub } = {},
): Promise<{ allowed: boolean }> {
  await requirePermission(db, actorId, orgId, "administrator");
  const stopped = await db.transaction(async (tx) => {
    const before = await skipAllowedIn(tx, orgId);
    await tx
      .insert(organizationSettings)
      .values({ orgId, skipApprovals: allowed })
      .onConflictDoUpdate({ target: organizationSettings.orgId, set: { skipApprovals: allowed } });
    if (before !== allowed) {
      await recordAudit(tx, {
        orgId,
        ...actingFor(actorId),
        action: "approvals.skip_setting_changed",
        target: { type: "organization", id: orgId },
        details: { before, after: allowed },
      });
    }
    if (allowed) return [];
    return tx
      .delete(approvalSkips)
      .where(eq(approvalSkips.orgId, orgId))
      .returning({ userId: approvalSkips.userId, channelId: approvalSkips.channelId });
  });
  for (const row of stopped) await changed(options.pubsub, orgId, row.userId, row.channelId);
  return { allowed };
}

/**
 * The name of the person whose "skip approvals" covers a run of `personId` in this conversation, or null. Read fresh on
 * every call that would ask: turning it off, the administrator's switch, the person no longer deciding the agent's
 * approvals or the agent asking more asks at once.
 */
export async function skipCovering(
  db: Executor,
  at: { orgId: string; agentId: string; channelId: string; personId: string },
): Promise<{ by: string | null } | null> {
  if (!at.channelId) return null;
  const [row] = await db
    .select({ id: approvalSkips.id, by: users.name })
    .from(approvalSkips)
    .innerJoin(users, eq(users.id, approvalSkips.userId))
    .where(and(rowAt(at.orgId, at.channelId, at.personId), eq(approvalSkips.agentId, at.agentId)));
  if (!row) return null;
  if ((await directAgentOf(db, at.orgId, at.channelId, at.personId)) !== at.agentId) return null;
  return (await refusalFor(db, at.orgId, at.agentId, at.personId)) === null ? { by: row.by } : null;
}
