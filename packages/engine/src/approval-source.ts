/**
 * The message an approval request came from, for its card: what the person asked, who asked it, where, and the place
 * it opens at. Read for one viewer at a time and never carried by an approval's view or its realtime event, so it
 * reaches only who reads that conversation (`requireChannelAccess`); who may see or decide the request is unchanged.
 */
import { and, type Database, eq, schema } from "@contobot/db";
import { approvalVisibleSql } from "./approvals";
import { requireChannelAccess } from "./channels";
import { ForbiddenError, NotFoundError } from "./errors";
import { appAuthorOf } from "./integrations/author";
import { readableBody } from "./message-preview";
import { replyExcerpt } from "./messages";
import { requirePermission } from "./organizations";
import { routineBriefOf } from "./routine-brief";
import { MAX_HANDOFF_LINKS, runStretchOf } from "./stretch";

const { agentConsultations, agentRuns, agents, approvals, artifacts, channels, issues, messages, missions, users } =
  schema;

/** The longest excerpt a card shows; the rest is read in the conversation. */
export const APPROVAL_SOURCE_EXCERPT = 280;

export interface ApprovalSourceMessage {
  id: string;
  channelId: string;
  /** The thread a reply is in; null for any other message. */
  threadId: string | null;
  /** Null: the account is gone. */
  authorName: string | null;
  kind: "channel" | "dm" | "task" | "file";
  /** The channel's name, or the file's title; null for a DM or a task. */
  name: string | null;
  issueNumber: number | null;
  artifactId: string | null;
  createdAt: string;
  /** Its words on one line, cut short when long; empty for a message with none. */
  excerpt: string;
}

/**
 * `ok`: here it is. `unavailable`: there was one and it can't be read any more (deleted, its conversation gone, or an
 * older request that kept no way back). `hidden`: the viewer doesn't read that conversation, and learns nothing of it.
 * `none`: no message asked for it (a routine, which the card already names).
 */
export type ApprovalSource =
  | { status: "ok"; message: ApprovalSourceMessage }
  | { status: "unavailable" | "hidden" | "none"; message: null };

const nothing = (status: "unavailable" | "hidden" | "none"): ApprovalSource => ({ status, message: null });

export async function approvalSource(
  db: Database,
  actorId: string,
  orgId: string,
  approvalId: string,
): Promise<ApprovalSource> {
  const membership = await requirePermission(db, actorId, orgId, "read");
  const [approval] = await db
    .select({ runId: approvals.runId, missionId: approvals.missionId })
    .from(approvals)
    .where(
      and(eq(approvals.orgId, orgId), eq(approvals.id, approvalId), approvalVisibleSql(db, orgId, actorId, membership)),
    );
  if (!approval) throw new NotFoundError("Approval not found");

  const found = approval.runId
    ? await askingMessage(db, orgId, approval.runId)
    : approval.missionId
      ? await missionMessage(db, orgId, approval.missionId)
      : null;
  if (found === "none") return nothing("none");
  if (!found) return nothing("unavailable");

  let place: typeof channels.$inferSelect;
  try {
    ({ channel: place } = await requireChannelAccess(db, actorId, orgId, found.channelId));
  } catch (err) {
    if (err instanceof ForbiddenError) return nothing("hidden");
    if (err instanceof NotFoundError) return nothing("unavailable");
    throw err;
  }
  if (found.deletedAt) return nothing("unavailable");

  const kind = place.kind === "dm" || place.kind === "task" || place.kind === "file" ? place.kind : "channel";

  let name = kind === "channel" ? (place.displayName ?? place.name) : null;
  let issueNumber: number | null = null;
  let artifactId: string | null = null;
  if (kind === "task") {
    const [issue] = await db
      .select({ number: issues.number })
      .from(issues)
      .where(and(eq(issues.orgId, orgId), eq(issues.conversationChannelId, found.channelId)));
    if (!issue) return nothing("unavailable");
    issueNumber = issue.number;
  }
  if (kind === "file") {
    const [file] = await db
      .select({ id: artifacts.id, title: artifacts.title })
      .from(artifacts)
      .where(and(eq(artifacts.orgId, orgId), eq(artifacts.conversationChannelId, found.channelId)));
    if (!file) return nothing("unavailable");
    artifactId = file.id;
    name = file.title;
  }

  return {
    status: "ok",
    message: {
      id: found.id,
      channelId: found.channelId,
      threadId: found.threadId && found.threadId !== found.id ? found.threadId : null,
      authorName: await authorName(db, found),
      kind,
      name,
      issueNumber,
      artifactId,
      createdAt: found.createdAt.toISOString(),
      excerpt: replyExcerpt(readableBody(found.body, found.meta), APPROVAL_SOURCE_EXCERPT),
    },
  };
}

type Found = typeof messages.$inferSelect;

async function messageById(db: Database, orgId: string, id: string): Promise<Found | null> {
  const [m] = await db
    .select()
    .from(messages)
    .where(and(eq(messages.orgId, orgId), eq(messages.id, id)));
  return m ?? null;
}

/** Written by the server for the agent (a notice, a routine's brief): nobody's words. */
const serverWritten = (m: Found) => Boolean(m.meta?.notice || routineBriefOf(m.meta ?? {}));

/**
 * The message behind a run: its trigger. A run another agent asked for goes back to that agent's run, and one that
 * goes on from the agent's own reply (Continuar) to that reply's run, up to where a person asked. A run woken by the
 * server's own words has the message that opened its stretch, when a person wrote it.
 */
async function askingMessage(db: Database, orgId: string, runId: string): Promise<Found | "none" | null> {
  let current = runId;
  for (let link = 0; link < MAX_HANDOFF_LINKS; link++) {
    const [run] = await db
      .select({
        agentId: agentRuns.agentId,
        triggerMessageId: agentRuns.triggerMessageId,
        stretchId: agentRuns.stretchId,
      })
      .from(agentRuns)
      .where(and(eq(agentRuns.orgId, orgId), eq(agentRuns.id, current)));
    if (!run) return null;
    const [asked] = await db
      .select({ askerRunId: agentConsultations.askerRunId })
      .from(agentConsultations)
      .where(and(eq(agentConsultations.orgId, orgId), eq(agentConsultations.messageId, run.triggerMessageId)));
    if (asked) {
      current = asked.askerRunId;
      continue;
    }
    const trigger = await messageById(db, orgId, run.triggerMessageId);
    if (!trigger) return null;
    if (trigger.authorAgentId === run.agentId && trigger.agentRunId && trigger.agentRunId !== current) {
      current = trigger.agentRunId;
      continue;
    }
    if (!serverWritten(trigger)) return trigger;
    const stretch = runStretchOf(run);
    const opened = stretch === trigger.id ? null : await messageById(db, orgId, stretch);
    if (opened && opened.authorType === "person" && !serverWritten(opened)) return opened;
    return routineBriefOf(trigger.meta ?? {}) ? "none" : null;
  }
  return null;
}

async function missionMessage(db: Database, orgId: string, missionId: string): Promise<Found | null> {
  const [mission] = await db
    .select({ rootId: missions.threadRootId })
    .from(missions)
    .where(and(eq(missions.orgId, orgId), eq(missions.id, missionId)));
  if (!mission) return null;
  const root = await messageById(db, orgId, mission.rootId);
  return root && !serverWritten(root) ? root : null;
}

async function authorName(db: Database, m: Found): Promise<string | null> {
  if (m.authorType === "app") return appAuthorOf(m.meta)?.name ?? null;
  if (m.authorType === "agent") {
    if (!m.authorAgentId) return null;
    const [agent] = await db.select({ name: agents.name }).from(agents).where(eq(agents.id, m.authorAgentId));
    return agent?.name ?? null;
  }
  if (!m.authorUserId) return null;
  const [user] = await db.select({ name: users.name }).from(users).where(eq(users.id, m.authorUserId));
  return user?.name ?? null;
}
