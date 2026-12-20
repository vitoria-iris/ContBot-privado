import { createMemoryPubSub, type PubSub } from "@contobot/adapters";
import { and, type Database, eq, inArray, isNotNull, isNull, or, schema, sql } from "@contobot/db";
import { requireAgentManager } from "./agents";
import { approvalVisibleSql, cancelOpenApprovals, publishApproval } from "./approvals";
import { demoteChannelAgentPolicies } from "./channel-policies";
import { addChannelMember, readsOrMayJoin } from "./channels";
import { dashboardSeerSql } from "./dashboards/access";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { publishChannelsChanged, publishListChanged } from "./events";
import { type Assignee, assigneesOf } from "./issue-assignees";
import { unassignGone, updateIssue } from "./issues";
import { updateChannel } from "./management";
import { can, type Membership } from "./organizations";
import { refuseRightHand } from "./right-hand";
import { haltRoutineRuns } from "./routine-firing";
import { pauseRoutine } from "./routine-state";
import { updateRoutine } from "./routines";
import { taskSeenSql } from "./task-access";

const { agents, approvals, channels, channelMembers, dashboards, issues, issueAssignees, routines } = schema;

/** An omitted group is undecided. Null is a person's explicit choice to leave it without a replacement. */
export interface AgentArchivePlan {
  revision: string;
  routines?: string | null;
  tasks?: Assignee | null;
  channels?: string | null;
  approvals?: "cancel";
}

const groups = ["routines", "tasks", "channels", "approvals"] as const;

/** Read the same rows for the preview and for the final check, without the page limits of the four lists. */
async function dependencies(
  db: Database,
  actorId: string,
  orgId: string,
  agentId: string,
  membership: Membership,
  lock: boolean,
) {
  const viewer = sql`${actorId}::text`;
  const scheduled = db
    .select({
      id: routines.id,
      title: routines.name,
      updatedAt: routines.updatedAt,
      visible: sql<boolean>`(${routines.target}->>'type' is distinct from 'widget' or exists (
        select 1 from ${dashboards} d where d.org_id = ${routines.orgId} and d.id::text = ${routines.target}->>'dashboardId'
          and ${dashboardSeerSql("d", viewer, can(membership, "administrator"))}))`,
      transferable: sql<boolean>`(${routines.createdByUserId} is not distinct from ${viewer} and ${routines.target}->>'type' is distinct from 'widget')`,
    })
    .from(routines)
    .where(
      and(
        eq(routines.orgId, orgId),
        eq(routines.agentId, agentId),
        isNull(routines.deletedAt),
        sql`${routines.pausedReason} is distinct from 'completed'`,
        sql`(${routines.target}->>'type' is distinct from 'widget' or ${routines.cron} is not null)`,
      ),
    )
    .orderBy(routines.id);
  const assigned = db
    .select({
      id: issues.id,
      title: issues.title,
      number: issues.number,
      assignment: issueAssignees.id,
      visible: sql<boolean>`${taskSeenSql("issues", viewer)}`,
    })
    .from(issues)
    .innerJoin(issueAssignees, eq(issues.id, issueAssignees.issueId))
    .where(
      and(
        eq(issues.orgId, orgId),
        eq(issueAssignees.orgId, orgId),
        eq(issueAssignees.assigneeType, "agent"),
        eq(issueAssignees.assigneeId, agentId),
        inArray(issues.status, ["todo", "in_progress", "in_review"]),
      ),
    )
    .orderBy(issues.id);
  // Ordinary memberships (including DMs) confer no responsibility. One channel may have both designations.
  const designated = db
    .select({
      id: channels.id,
      name: channels.name,
      displayName: channels.displayName,
      leadAgentId: channels.leadAgentId,
      browserAgentId: channels.browserAgentId,
    })
    .from(channels)
    .where(
      and(
        eq(channels.orgId, orgId),
        eq(channels.kind, "channel"),
        isNull(channels.archivedAt),
        or(eq(channels.leadAgentId, agentId), eq(channels.browserAgentId, agentId)),
      ),
    )
    .orderBy(channels.id);
  const open = db
    .select({
      id: approvals.id,
      title: approvals.title,
      status: approvals.status,
      visible: sql<boolean>`${approvalVisibleSql(db, orgId, actorId, membership)}`,
    })
    .from(approvals)
    .where(
      and(
        eq(approvals.orgId, orgId),
        eq(approvals.agentId, agentId),
        isNull(approvals.executedAt),
        or(eq(approvals.status, "pending"), and(eq(approvals.status, "approved"), isNotNull(approvals.runAt))),
      ),
    )
    .orderBy(approvals.id);

  const jobs = await (lock ? scheduled.for("update") : scheduled);
  const tasks = await (lock ? assigned.for("update") : assigned);
  const rooms = await (lock ? designated.for("update") : designated);
  const requests = await (lock ? open.for("update") : open);
  const readable = await readsOrMayJoin(
    db,
    orgId,
    actorId,
    rooms.map((r) => r.id),
  );
  const result = {
    routines: jobs,
    tasks,
    channels: rooms.map((r) => ({
      id: r.id,
      title: r.displayName || r.name,
      visible: readable.has(r.id),
      lead: r.leadAgentId === agentId,
      browser: r.browserAgentId === agentId,
    })),
    approvals: requests,
  };
  return { ...result, revision: Bun.hash(JSON.stringify([agentId, result])).toString(36) };
}

export async function agentArchiveDependencies(db: Database, actorId: string, orgId: string, agentId: string) {
  const { membership } = await requireAgentManager(db, actorId, orgId, agentId);
  await refuseRightHand(db, orgId, agentId, "archived");
  const rows = await dependencies(db, actorId, orgId, agentId, membership, false);
  // A manager can retire the agent without acquiring access to private tasks, channels, boards or requests.
  const item = (r: { id: string; title: string; visible: boolean }) =>
    r.visible ? { id: r.id, title: r.title } : { id: null, title: null };
  return {
    revision: rows.revision,
    routines: rows.routines.map(item),
    tasks: rows.tasks.map((r) => ({ ...item(r), number: r.visible ? r.number : null })),
    channels: rows.channels.map((r) => ({ ...item(r), lead: r.lead, browser: r.browser })),
    approvals: rows.approvals.map((r) => ({ ...item(r), scheduled: r.status === "approved" })),
    canTransferRoutines: rows.routines.every((r) => r.transferable),
  };
}

/** Runs under the agent's row lock, in the same transaction as the archive and its audit entry. */
export async function resolveAgentDependencies(
  db: Database,
  actorId: string,
  orgId: string,
  agentId: string,
  membership: Membership,
  pubsub?: PubSub,
  plan?: AgentArchivePlan,
) {
  const rows = await dependencies(db, actorId, orgId, agentId, membership, true);
  const pending = groups.filter((group) => rows[group].length > 0);
  if (plan && rows.revision !== plan.revision) {
    throw new ConflictError("Review the agent's dependencies again", "agent.dependencies_changed");
  }
  const missing = pending.filter((group) => plan?.[group] === undefined);
  if (missing.length)
    throw new ConflictError("Choose what happens to the outstanding work", "agent.dependencies_required", {
      groups: missing,
    });
  if (!plan || !pending.length) return;
  const replacements = new Set(
    [plan.routines, plan.channels, plan.tasks?.type === "agent" ? plan.tasks.id : null].filter(
      (id): id is string => id != null,
    ),
  );
  if (replacements.size) {
    const active = await db
      .select({ id: agents.id })
      .from(agents)
      .where(
        and(
          eq(agents.orgId, orgId),
          inArray(agents.id, [...replacements]),
          isNull(agents.archivedAt),
          isNull(agents.deletedAt),
        ),
      )
      .orderBy(agents.id)
      .for("share");
    if (replacements.has(agentId) || active.length !== replacements.size)
      throw new ValidationError("Choose another active agent", "agent.invalid_replacement");
  }
  const deps = { db, pubsub };
  // An approval is bound to a run, tool call and credentials. Cancel it before changing any routine's agent.
  if (rows.approvals.length) {
    if (plan.approvals !== "cancel") throw new ValidationError("Confirm cancellation", "agent.dependencies_required");
    const canceled = await cancelOpenApprovals(
      db,
      orgId,
      actorId,
      inArray(
        approvals.id,
        rows.approvals.map((r) => r.id),
      ),
    );
    for (const row of canceled) await publishApproval(deps, row, "approval.decided");
  }
  if (plan.channels) {
    const next = plan.channels;
    for (const room of rows.channels) {
      if (!room.visible) throw new NotFoundError("Channel not found");
      const [member] = await db
        .select({ id: channelMembers.id })
        .from(channelMembers)
        .where(
          and(eq(channelMembers.orgId, orgId), eq(channelMembers.channelId, room.id), eq(channelMembers.agentId, next)),
        );
      if (!member) await addChannelMember(db, actorId, orgId, room.id, { agentId: next }, { pubsub });
      await updateChannel(
        db,
        actorId,
        orgId,
        room.id,
        {
          ...(room.lead ? { leadMode: "agent", leadAgentId: next } : {}),
          ...(room.browser ? { browserMode: "agent", browserAgentId: next } : {}),
        },
        { pubsub },
      );
    }
  } else if (rows.channels.length) {
    for (const room of rows.channels) await demoteChannelAgentPolicies(db, orgId, agentId, room.id);
    await publishChannelsChanged(pubsub, orgId);
  }
  for (const job of rows.routines) {
    if (plan.routines) {
      await updateRoutine({ db, pubsub: pubsub ?? createMemoryPubSub() }, actorId, orgId, job.id, {
        agentId: plan.routines,
      });
    } else {
      // agent_id is mandatory. Keep the historical link and leave no runnable schedule, even on restore.
      await pauseRoutine(deps, { id: job.id, orgId }, "agent_archived");
      await haltRoutineRuns(deps, orgId, job.id, { code: "agent_archived", byUserId: actorId });
    }
  }
  if (rows.routines.length) await publishListChanged(pubsub, orgId, "routines");
  if (plan.tasks) {
    const assigned = await assigneesOf(
      db,
      rows.tasks.map((r) => r.id),
    );
    const next = plan.tasks;
    for (const task of rows.tasks) {
      const assignees = (assigned.get(task.id) ?? []).map((a) => (a.type === "agent" && a.id === agentId ? next : a));
      await updateIssue(deps, { type: "person", userId: actorId }, orgId, task.id, { assignees });
    }
  } else if (rows.tasks.length) {
    const ids = rows.tasks.map((r) => r.id);
    await db.delete(issueAssignees).where(
      and(
        eq(issueAssignees.orgId, orgId),
        inArray(
          issueAssignees.id,
          rows.tasks.map((r) => r.assignment),
        ),
      ),
    );
    await unassignGone(deps, orgId, { type: "agent", id: agentId }, ids);
  }
}
