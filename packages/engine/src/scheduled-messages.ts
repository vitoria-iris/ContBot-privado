import type { GifProvider, PubSub } from "@contobot/adapters";
import { and, asc, type Database, desc, type Executor, eq, isNull, schema, sql } from "@contobot/db";
import { postRefusal, requireChannelAccess } from "./channels";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";
import type { Judge } from "./judge";
import { getMessage, MAX_MESSAGE_LENGTH, postPersonMessage } from "./messages";
import { can } from "./organizations";
import { enqueue, type JobContext, type OutboxJob, PermanentJobError } from "./outbox";

export const SCHEDULED_MESSAGE_JOB = "scheduled_message.deliver";
export const MAX_SCHEDULED_MESSAGE_AHEAD_MS = 365 * 24 * 3600_000;
export const MAX_SCHEDULED_MESSAGE_BODY = MAX_MESSAGE_LENGTH;

export type ScheduledMessageStatus = "scheduled" | "sent" | "failed" | "canceled";

export interface ScheduledMessageView {
  id: string;
  channelId: string;
  threadId: string | null;
  authorUserId: string;
  body: string;
  scheduledAt: string;
  timezone: string;
  status: ScheduledMessageStatus;
  revision: number;
  sentMessageId: string | null;
  sentAt: string | null;
  failureCode: string | null;
  failureMessage: string | null;
  canceledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

type ScheduledMessageRow = typeof schema.scheduledMessages.$inferSelect;

const view = (row: ScheduledMessageRow): ScheduledMessageView => ({
  id: row.id,
  channelId: row.channelId,
  threadId: row.threadId,
  authorUserId: row.authorUserId,
  body: row.body,
  scheduledAt: row.scheduledAt.toISOString(),
  timezone: row.timezone,
  status: row.status as ScheduledMessageStatus,
  revision: row.revision,
  sentMessageId: row.sentMessageId,
  sentAt: row.sentAt?.toISOString() ?? null,
  failureCode: row.failureCode,
  failureMessage: row.failureMessage,
  canceledAt: row.canceledAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

const jobDedupeKey = (id: string, revision: number) => `scheduled_message:${id}:v${revision}`;

function validTimezone(timezone: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

async function resolveTimezone(db: Database, userId: string, orgId: string, chosen?: string | null) {
  if (chosen !== undefined && chosen !== null) {
    const timezone = chosen.trim();
    if (!timezone || timezone.length > 64 || !validTimezone(timezone)) {
      throw new ValidationError("Unknown time zone", "schedule.unknown_timezone", { timezone: chosen });
    }
    return timezone;
  }
  const [member] = await db
    .select({ timezone: schema.organizationMembers.timezone })
    .from(schema.organizationMembers)
    .where(and(eq(schema.organizationMembers.orgId, orgId), eq(schema.organizationMembers.userId, userId)));
  if (member?.timezone && validTimezone(member.timezone)) return member.timezone;
  const [settings] = await db
    .select({ timezone: schema.organizationSettings.timezone })
    .from(schema.organizationSettings)
    .where(eq(schema.organizationSettings.orgId, orgId));
  if (settings?.timezone && validTimezone(settings.timezone)) return settings.timezone;
  return "UTC";
}

function checkTime(at: Date, now: Date) {
  if (Number.isNaN(at.getTime()) || at.getTime() <= now.getTime()) {
    throw new ValidationError("That time has already passed.", "when.past");
  }
  if (at.getTime() - now.getTime() > MAX_SCHEDULED_MESSAGE_AHEAD_MS) {
    throw new ValidationError("At most a year ahead", "when.too_far");
  }
}

function checkBody(value: string) {
  const body = value.trim();
  if (!body) throw new ValidationError("Say what to send", "scheduled_message.body_required");
  if (body.length > MAX_SCHEDULED_MESSAGE_BODY) {
    throw new ValidationError(`Message is longer than ${MAX_SCHEDULED_MESSAGE_BODY} characters`, "message.too_long", {
      length: body.length,
      max: MAX_SCHEDULED_MESSAGE_BODY,
    });
  }
  return body;
}

async function checkThread(db: Database, orgId: string, channelId: string, threadId: string) {
  const root = await getMessage(db, orgId, threadId);
  if (!root || root.channelId !== channelId || root.deletedAt || root.threadId) {
    throw new NotFoundError("Thread not found");
  }
  const [archived] = await db
    .select({ id: schema.threads.id })
    .from(schema.threads)
    .where(
      and(
        eq(schema.threads.orgId, orgId),
        eq(schema.threads.rootMessageId, threadId),
        eq(schema.threads.state, "archived"),
      ),
    )
    .limit(1);
  if (archived) throw new ConflictError("This thread is archived: unarchive it to reply", "thread.archived");
}

/**
 * Schedules a person's message in a channel or thread. It is delivered by the outbox at `scheduledAt` through
 * `postPersonMessage`, under the author's identity and permissions, with a deterministic idempotency key.
 */
export async function createScheduledMessage(
  deps: { db: Database },
  requesterId: string,
  orgId: string,
  input: {
    channelId: string;
    threadId?: string | null;
    body: string;
    scheduledAt: Date;
    timezone?: string | null;
  },
  now = new Date(),
): Promise<ScheduledMessageView> {
  const { db } = deps;
  const { channel, workspace, membership } = await requireChannelAccess(db, requesterId, orgId, input.channelId);
  if (!can(membership, "post")) throw postRefusal(workspace);
  const body = checkBody(input.body);
  checkTime(input.scheduledAt, now);
  const timezone = await resolveTimezone(db, requesterId, orgId, input.timezone);
  if (input.threadId) await checkThread(db, orgId, channel.id, input.threadId);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(schema.scheduledMessages)
      .values({
        orgId,
        channelId: channel.id,
        threadId: input.threadId ?? null,
        authorUserId: requesterId,
        body,
        scheduledAt: input.scheduledAt,
        timezone,
      })
      .returning();
    if (!row) throw new Error("scheduled message insert returned nothing");
    await enqueue(tx, {
      orgId,
      kind: SCHEDULED_MESSAGE_JOB,
      payload: { scheduledMessageId: row.id, revision: row.revision },
      dedupeKey: jobDedupeKey(row.id, row.revision),
      runAt: row.scheduledAt,
    });
    return view(row);
  });
}

/** The requester's own scheduled messages in a channel, scheduled soonest first, then recent history. */
export async function listScheduledMessages(
  db: Database,
  requesterId: string,
  orgId: string,
  channelId: string,
  options: { threadId?: string | null; limit?: number } = {},
): Promise<ScheduledMessageView[]> {
  await requireChannelAccess(db, requesterId, orgId, channelId);
  const filters = [
    eq(schema.scheduledMessages.orgId, orgId),
    eq(schema.scheduledMessages.channelId, channelId),
    eq(schema.scheduledMessages.authorUserId, requesterId),
  ];
  if (options.threadId !== undefined) {
    filters.push(
      options.threadId
        ? eq(schema.scheduledMessages.threadId, options.threadId)
        : isNull(schema.scheduledMessages.threadId),
    );
  }
  const rows = await db
    .select()
    .from(schema.scheduledMessages)
    .where(and(...filters))
    .orderBy(
      sql`case when ${schema.scheduledMessages.status} = 'scheduled' then 0 else 1 end`,
      asc(schema.scheduledMessages.scheduledAt),
      desc(schema.scheduledMessages.createdAt),
    )
    .limit(Math.min(options.limit ?? 100, 200));
  return rows.map(view);
}

async function ownScheduledMessage(db: Executor, requesterId: string, orgId: string, channelId: string, id: string) {
  const [row] = await db
    .select()
    .from(schema.scheduledMessages)
    .where(
      and(
        eq(schema.scheduledMessages.id, id),
        eq(schema.scheduledMessages.orgId, orgId),
        eq(schema.scheduledMessages.channelId, channelId),
        eq(schema.scheduledMessages.authorUserId, requesterId),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError("Scheduled message not found");
  return row;
}

const notChangeable = () =>
  new ConflictError("This scheduled message can no longer be changed", "scheduled_message.not_scheduled");

/** Changes one of the requester's pending scheduled messages; only the author may edit it. */
export async function updateScheduledMessage(
  deps: { db: Database },
  requesterId: string,
  orgId: string,
  channelId: string,
  id: string,
  patch: { body?: string; scheduledAt?: Date; timezone?: string | null },
  now = new Date(),
): Promise<ScheduledMessageView> {
  const { db } = deps;
  const { workspace, membership } = await requireChannelAccess(db, requesterId, orgId, channelId);
  if (!can(membership, "post")) throw postRefusal(workspace);
  if (patch.body === undefined && patch.scheduledAt === undefined && patch.timezone === undefined) {
    throw new ValidationError("Say what to change", "scheduled_message.nothing_to_change");
  }
  const current = await ownScheduledMessage(db, requesterId, orgId, channelId, id);
  if (current.status !== "scheduled" || current.sendingAt) throw notChangeable();
  const body = patch.body === undefined ? current.body : checkBody(patch.body);
  if (patch.scheduledAt !== undefined) checkTime(patch.scheduledAt, now);
  const timezone =
    patch.timezone === undefined ? current.timezone : await resolveTimezone(db, requesterId, orgId, patch.timezone);
  const scheduledAt = patch.scheduledAt ?? current.scheduledAt;
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.scheduledMessages)
      .set({
        body,
        scheduledAt,
        timezone,
        revision: current.revision + 1,
        updatedAt: now,
      })
      .where(
        and(
          eq(schema.scheduledMessages.id, id),
          eq(schema.scheduledMessages.orgId, orgId),
          eq(schema.scheduledMessages.authorUserId, requesterId),
          eq(schema.scheduledMessages.status, "scheduled"),
          eq(schema.scheduledMessages.revision, current.revision),
          isNull(schema.scheduledMessages.sendingAt),
        ),
      )
      .returning();
    if (!row) {
      const latest = await ownScheduledMessage(tx, requesterId, orgId, channelId, id);
      if (latest.status !== "scheduled" || latest.sendingAt) throw notChangeable();
      throw new ConflictError("This scheduled message changed. Try again.", "scheduled_message.changed");
    }
    await tx
      .delete(schema.outbox)
      .where(and(eq(schema.outbox.dedupeKey, jobDedupeKey(id, current.revision)), eq(schema.outbox.status, "pending")));
    await enqueue(tx, {
      orgId,
      kind: SCHEDULED_MESSAGE_JOB,
      payload: { scheduledMessageId: row.id, revision: row.revision },
      dedupeKey: jobDedupeKey(row.id, row.revision),
      runAt: row.scheduledAt,
    });
    return view(row);
  });
}

/** Cancels one of the requester's pending scheduled messages. Already sent or failed ones can't be canceled. */
export async function cancelScheduledMessage(
  deps: { db: Database },
  requesterId: string,
  orgId: string,
  channelId: string,
  id: string,
  now = new Date(),
): Promise<ScheduledMessageView> {
  const { db } = deps;
  await requireChannelAccess(db, requesterId, orgId, channelId);
  const current = await ownScheduledMessage(db, requesterId, orgId, channelId, id);
  if (current.status !== "scheduled" || current.sendingAt) throw notChangeable();
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(schema.scheduledMessages)
      .set({ status: "canceled", canceledAt: now, updatedAt: now })
      .where(
        and(
          eq(schema.scheduledMessages.id, id),
          eq(schema.scheduledMessages.orgId, orgId),
          eq(schema.scheduledMessages.authorUserId, requesterId),
          eq(schema.scheduledMessages.status, "scheduled"),
          isNull(schema.scheduledMessages.sendingAt),
        ),
      )
      .returning();
    if (!row) {
      const latest = await ownScheduledMessage(tx, requesterId, orgId, channelId, id);
      if (latest.status !== "scheduled" || latest.sendingAt) throw notChangeable();
      throw new ConflictError("This scheduled message changed. Try again.", "scheduled_message.changed");
    }
    await tx
      .delete(schema.outbox)
      .where(and(eq(schema.outbox.dedupeKey, jobDedupeKey(id, current.revision)), eq(schema.outbox.status, "pending")));
    return view(row);
  });
}

const errorCodeOf = (error: unknown) => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && code ? code : "delivery_failed";
};

const errorStatusOf = (error: unknown) => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
};

const errorMessageOf = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 1000);

const isPermanent = (error: unknown) =>
  error instanceof ValidationError ||
  error instanceof ForbiddenError ||
  error instanceof NotFoundError ||
  error instanceof ConflictError ||
  (error as { retryable?: unknown } | null)?.retryable === false;

async function markFailed(db: Database, row: ScheduledMessageRow, error: unknown, now: Date) {
  await db
    .update(schema.scheduledMessages)
    .set({
      status: "failed",
      failureCode: errorCodeOf(error),
      failureMessage: errorMessageOf(error),
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.scheduledMessages.id, row.id),
        eq(schema.scheduledMessages.orgId, row.orgId),
        eq(schema.scheduledMessages.status, "scheduled"),
      ),
    );
}

/**
 * Delivers one pending scheduled message. Safe to retry: the message's deterministic `clientId` makes
 * `postPersonMessage` return the already-written message instead of writing another one. Permanent refusals
 * (permissions, archived thread, deleted channel) are recorded as `failed`; transient errors keep the row
 * `scheduled` for the outbox to retry, and the last attempt records `failed`.
 */
export async function deliverScheduledMessage(
  deps: {
    db: Database;
    pubsub: PubSub;
    judge?: Judge | null;
    gifs?: GifProvider | null;
    post?: typeof postPersonMessage;
  },
  job: Pick<OutboxJob, "payload">,
  ctx: Pick<JobContext, "finalAttempt">,
  now = new Date(),
): Promise<void> {
  const { db } = deps;
  const id = typeof job.payload.scheduledMessageId === "string" ? job.payload.scheduledMessageId : "";
  const revision = typeof job.payload.revision === "number" ? job.payload.revision : Number(job.payload.revision);
  if (!id || !Number.isInteger(revision)) return;
  const [claimed] = await db
    .update(schema.scheduledMessages)
    .set({ sendingAt: sql`coalesce(${schema.scheduledMessages.sendingAt}, now())` })
    .where(
      and(
        eq(schema.scheduledMessages.id, id),
        eq(schema.scheduledMessages.status, "scheduled"),
        eq(schema.scheduledMessages.revision, revision),
      ),
    )
    .returning();
  if (!claimed) return;
  let sentMessageId: string;
  try {
    const post = deps.post ?? postPersonMessage;
    const message = await post(
      { db, pubsub: deps.pubsub, judge: deps.judge ?? undefined, gifs: deps.gifs ?? null },
      claimed.authorUserId,
      claimed.orgId,
      claimed.channelId,
      {
        body: claimed.body,
        threadId: claimed.threadId,
        clientId: `sched-${claimed.deliveryToken}`,
        meta: { scheduledMessageId: claimed.id },
      },
    );
    sentMessageId = message.id;
  } catch (error) {
    if (isPermanent(error) || ctx.finalAttempt) {
      await markFailed(db, claimed, error, now).catch(() => undefined);
      if (isPermanent(error)) {
        const wrapped = new PermanentJobError(errorMessageOf(error), errorStatusOf(error));
        (wrapped as { code?: string }).code = errorCodeOf(error);
        throw wrapped;
      }
    }
    throw error;
  }
  await db
    .update(schema.scheduledMessages)
    .set({
      status: "sent",
      sentMessageId,
      sentAt: now,
      failureCode: null,
      failureMessage: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.scheduledMessages.id, claimed.id),
        eq(schema.scheduledMessages.orgId, claimed.orgId),
        eq(schema.scheduledMessages.status, "scheduled"),
      ),
    );
}
