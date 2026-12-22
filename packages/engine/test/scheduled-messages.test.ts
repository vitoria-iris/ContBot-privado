import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@contobot/db";
import {
  addChannelMember,
  cancelScheduledMessage,
  createScheduledMessage,
  deliverScheduledMessage,
  listScheduledMessages,
  postPersonMessage,
  processOutbox,
  SCHEDULED_MESSAGE_JOB,
  updateScheduledMessage,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

describe("scheduled messages", () => {
  let f: Fixture;
  beforeEach(async () => {
    f = await setup();
  });
  afterEach(() => f.close());

  const NOW = new Date("2026-06-01T12:00:00.000Z");
  const AT = new Date("2026-06-01T13:00:00.000Z");

  const create = (input: Partial<Parameters<typeof createScheduledMessage>[3]> = {}, userId = f.owner.id, at = AT) =>
    createScheduledMessage(
      { db: f.db },
      userId,
      f.org.id,
      {
        channelId: f.general.id,
        body: "Mensagem agendada",
        scheduledAt: at,
        timezone: "America/Sao_Paulo",
        ...input,
      },
      NOW,
    );

  const deliver = (row: { id: string; revision: number }, finalAttempt = false) =>
    deliverScheduledMessage(
      { db: f.db, pubsub: f.pubsub, judge: f.context.judge },
      { payload: { scheduledMessageId: row.id, revision: row.revision } },
      { finalAttempt },
    );

  const messages = () => f.db.select().from(schema.messages).where(eq(schema.messages.channelId, f.general.id));
  const outbox = () => f.db.select().from(schema.outbox);

  test("schedules a future message, enqueues its delivery and lists pending first", async () => {
    const first = await create({ body: "Primeira" });
    const second = await create({ body: "Segunda", scheduledAt: new Date("2026-06-01T14:00:00.000Z") });
    expect(first.status).toBe("scheduled");
    expect(first.body).toBe("Primeira");
    expect(first.scheduledAt).toBe(AT.toISOString());
    const jobs = (await outbox()).filter((j) => j.kind === SCHEDULED_MESSAGE_JOB);
    expect(jobs).toHaveLength(2);
    expect(jobs.find((j) => j.payload.scheduledMessageId === first.id)?.nextAttemptAt.toISOString()).toBe(
      AT.toISOString(),
    );
    const listed = await listScheduledMessages(f.db, f.owner.id, f.org.id, f.general.id);
    expect(listed.map((m) => m.id)).toEqual([first.id, second.id]);
  });

  test("delivers once as its author with a deterministic clientId, even when retried", async () => {
    const row = await create({ body: "Olá @dev" });
    const [full] = await f.db.select().from(schema.scheduledMessages).where(eq(schema.scheduledMessages.id, row.id));
    expect(full).toBeDefined();
    const job = { id: row.id, revision: row.revision };

    await deliver(job);
    await deliver(job);

    const sent = await messages();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toBe("Olá @dev");
    expect(sent[0]?.authorType).toBe("person");
    expect(sent[0]?.authorUserId).toBe(f.owner.id);
    const clientIds = await f.db.select().from(schema.messageClientIds);
    expect(clientIds).toHaveLength(1);
    expect(clientIds[0]?.clientId).toBe(`sched-${full?.deliveryToken}`);
    expect(clientIds[0]?.messageId).toBe(sent[0]?.id);
    expect((sent[0]?.meta as Record<string, unknown> | undefined)?.scheduledMessageId).toBe(row.id);

    const [updated] = await f.db.select().from(schema.scheduledMessages).where(eq(schema.scheduledMessages.id, row.id));
    expect(updated?.status).toBe("sent");
    expect(updated?.sentMessageId).toBe(sent[0]?.id);
    expect(updated?.sentAt).toBeTruthy();
  });

  test("only the author sees and changes a scheduled message", async () => {
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
    const row = await create();
    expect(await listScheduledMessages(f.db, bia.id, f.org.id, f.general.id)).toEqual([]);
    await expect(
      updateScheduledMessage({ db: f.db }, bia.id, f.org.id, f.general.id, row.id, { body: "x" }),
    ).rejects.toThrow();
    await expect(cancelScheduledMessage({ db: f.db }, bia.id, f.org.id, f.general.id, row.id)).rejects.toThrow();
  });

  test("editing moves the job to the new revision and leaves old jobs as no-ops", async () => {
    const row = await create({ body: "Original" });
    const updated = await updateScheduledMessage(
      { db: f.db },
      f.owner.id,
      f.org.id,
      f.general.id,
      row.id,
      { body: "Editada", scheduledAt: new Date("2026-06-01T15:00:00.000Z") },
      NOW,
    );
    expect(updated.revision).toBe(2);
    expect(updated.body).toBe("Editada");
    expect(updated.scheduledAt).toBe("2026-06-01T15:00:00.000Z");

    await deliver({ id: row.id, revision: 1 });
    expect(await messages()).toHaveLength(0);

    await deliver({ id: row.id, revision: updated.revision });
    await deliver({ id: row.id, revision: updated.revision });
    const sent = await messages();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toBe("Editada");
  });

  test("canceling marks it canceled and removes its pending job; changing it afterward fails", async () => {
    const row = await create();
    const canceled = await cancelScheduledMessage({ db: f.db }, f.owner.id, f.org.id, f.general.id, row.id, NOW);
    expect(canceled.status).toBe("canceled");
    expect(canceled.canceledAt).toBe(NOW.toISOString());
    const pending = (await outbox()).filter(
      (j) => j.kind === SCHEDULED_MESSAGE_JOB && j.payload.scheduledMessageId === row.id && j.status === "pending",
    );
    expect(pending).toHaveLength(0);
    await expect(
      cancelScheduledMessage({ db: f.db }, f.owner.id, f.org.id, f.general.id, row.id),
    ).rejects.toMatchObject({
      code: "scheduled_message.not_scheduled",
    });
    await expect(
      updateScheduledMessage({ db: f.db }, f.owner.id, f.org.id, f.general.id, row.id, { body: "x" }),
    ).rejects.toMatchObject({ code: "scheduled_message.not_scheduled" });
    await deliver({ id: row.id, revision: row.revision });
    expect(await messages()).toHaveLength(0);
  });

  test("rejects past, too far, invalid or empty input and unknown time zones", async () => {
    await expect(create({ scheduledAt: NOW })).rejects.toMatchObject({ code: "when.past" });
    await expect(create({ scheduledAt: new Date(NOW.getTime() + 366 * 86_400_000) })).rejects.toMatchObject({
      code: "when.too_far",
    });
    await expect(create({ body: "   " })).rejects.toMatchObject({ code: "scheduled_message.body_required" });
    await expect(create({ body: "x".repeat(100_001) })).rejects.toMatchObject({ code: "message.too_long" });
    await expect(create({ timezone: "Mars/Olympus" })).rejects.toMatchObject({ code: "schedule.unknown_timezone" });
  });

  test("defaults the time zone to the person, then the workspace, else UTC", async () => {
    const byPerson = await createScheduledMessage(
      { db: f.db },
      f.owner.id,
      f.org.id,
      { channelId: f.general.id, body: "sem fuso", scheduledAt: AT },
      NOW,
    );
    expect(byPerson.timezone).toBe("UTC");
    await f.db
      .insert(schema.organizationSettings)
      .values({ orgId: f.org.id, timezone: "America/Sao_Paulo" })
      .onConflictDoUpdate({ target: schema.organizationSettings.orgId, set: { timezone: "America/Sao_Paulo" } });
    const org = await createScheduledMessage(
      { db: f.db },
      f.owner.id,
      f.org.id,
      { channelId: f.general.id, body: "org", scheduledAt: AT },
      NOW,
    );
    expect(org.timezone).toBe("America/Sao_Paulo");
    await f.db
      .update(schema.organizationMembers)
      .set({ timezone: "Europe/Lisbon" })
      .where(and(eq(schema.organizationMembers.orgId, f.org.id), eq(schema.organizationMembers.userId, f.owner.id)));
    const person = await createScheduledMessage(
      { db: f.db },
      f.owner.id,
      f.org.id,
      { channelId: f.general.id, body: "pessoa", scheduledAt: AT },
      NOW,
    );
    expect(person.timezone).toBe("Europe/Lisbon");
  });

  test("requires posting permission in the channel", async () => {
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
    await f.db
      .insert(schema.channelPermissionOverrides)
      .values({ orgId: f.org.id, channelId: f.general.id, userId: bia.id, allow: [], deny: ["post"] });
    await expect(create({}, bia.id)).rejects.toThrow();
  });

  test("delivers into a thread and records a permanent refusal as failed", async () => {
    const root = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "raiz",
    });
    await f.db.insert(schema.threads).values({
      orgId: f.org.id,
      channelId: f.general.id,
      rootMessageId: root.id,
      createdBy: f.owner.id,
    });
    const inThread = await create({ body: "na thread", threadId: root.id });
    await deliver(inThread);
    const sent = (await messages()).find((m) => m.body === "na thread");
    expect(sent?.threadId).toBe(root.id);
    expect(
      (await listScheduledMessages(f.db, f.owner.id, f.org.id, f.general.id, { threadId: root.id })).map((m) => m.id),
    ).toEqual([inThread.id]);

    const [bad] = await f.db
      .insert(schema.scheduledMessages)
      .values({
        orgId: f.org.id,
        channelId: f.general.id,
        threadId: Bun.randomUUIDv7(),
        authorUserId: f.owner.id,
        body: "falha",
        scheduledAt: AT,
        timezone: "UTC",
      })
      .returning();
    expect(bad).toBeDefined();
    if (!bad) return;
    await expect(deliver(bad)).rejects.toThrow();
    const [failed] = await f.db.select().from(schema.scheduledMessages).where(eq(schema.scheduledMessages.id, bad.id));
    expect(failed?.status).toBe("failed");
    expect(failed?.failureCode).toBeTruthy();
  });

  test("outbox delivers at scheduledAt (surviving worker restart) and never before", async () => {
    const row = await create({
      body: "No horário exato",
      scheduledAt: new Date("2027-03-14T14:30:00.000Z"), // DST spring-forward day in America/New_York
      timezone: "America/New_York",
    });
    const makeHandlers = () => ({
      [SCHEDULED_MESSAGE_JOB]: async (
        job: Parameters<typeof deliverScheduledMessage>[1],
        ctx: Parameters<typeof deliverScheduledMessage>[2],
      ) => {
        await deliverScheduledMessage({ db: f.db, pubsub: f.pubsub, judge: f.context.judge }, job, ctx);
      },
    });

    // Before due time: nothing claimed, nothing sent.
    const beforeCount = await processOutbox(f.db, makeHandlers(), {
      workerId: "worker-before-restart",
      now: new Date("2027-03-14T14:29:59.000Z"),
    });
    expect(beforeCount).toBe(0);
    expect(await messages()).toHaveLength(0);

    // After restart (fresh worker & handlers) at due time: delivered once.
    const atCount = await processOutbox(f.db, makeHandlers(), {
      workerId: "worker-after-restart",
      now: new Date("2027-03-14T14:30:00.000Z"),
    });
    expect(atCount).toBe(1);
    const sent = await messages();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toBe("No horário exato");
    const [doneRow] = await f.db.select().from(schema.scheduledMessages).where(eq(schema.scheduledMessages.id, row.id));
    expect(doneRow?.status).toBe("sent");
    expect(doneRow?.timezone).toBe("America/New_York");
    expect(doneRow?.sentMessageId).toBe(sent[0]?.id);

    // The delivery job itself is done; no pending scheduled_message.deliver jobs remain.
    const deliveryJobs = (await outbox()).filter((j) => j.kind === SCHEDULED_MESSAGE_JOB);
    expect(deliveryJobs).toHaveLength(1);
    expect(deliveryJobs[0]?.status).toBe("done");
    expect(await messages()).toHaveLength(1);
  });

  test("permanent refusal at delivery fails immediately without retry loop", async () => {
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { userId: bia.id });
    const row = await create({ body: "Antes de perder permissão" }, bia.id);

    // Bia loses posting permission before delivery time.
    await f.db
      .insert(schema.channelPermissionOverrides)
      .values({ orgId: f.org.id, channelId: f.general.id, userId: bia.id, allow: [], deny: ["post"] });

    const handlers = {
      [SCHEDULED_MESSAGE_JOB]: async (
        job: Parameters<typeof deliverScheduledMessage>[1],
        ctx: Parameters<typeof deliverScheduledMessage>[2],
      ) => {
        await deliverScheduledMessage({ db: f.db, pubsub: f.pubsub, judge: f.context.judge }, job, ctx);
      },
    };
    const ran = await processOutbox(f.db, handlers, { workerId: "w-perm", now: AT });
    expect(ran).toBe(1);

    const [failedRow] = await f.db
      .select()
      .from(schema.scheduledMessages)
      .where(eq(schema.scheduledMessages.id, row.id));
    expect(failedRow?.status).toBe("failed");
    expect(failedRow?.failureCode).toBeTruthy();
    expect(failedRow?.failureMessage).toBeTruthy();
    expect(await messages()).toHaveLength(0);

    // Outbox job is permanently failed after 1 attempt: no retry loop.
    const [job] = (await outbox()).filter((j) => j.kind === SCHEDULED_MESSAGE_JOB);
    expect(job?.status).toBe("failed");
    expect(job?.attempts).toBe(1);
    const retryRan = await processOutbox(f.db, handlers, {
      workerId: "w-perm",
      now: new Date(AT.getTime() + 60 * 60_000),
    });
    expect(retryRan).toBe(0);
  });

  test("transient error retries up to finalAttempt and then marks failed without duplicating", async () => {
    const row = await create({ body: "Erro transitório" });
    // Attempt 1 writes the message, then simulates a transient crash before status is updated to sent.
    await expect(
      deliverScheduledMessage(
        {
          db: f.db,
          pubsub: f.pubsub,
          judge: f.context.judge,
          post: async (d, uid, oid, cid, input) => {
            await postPersonMessage(d, uid, oid, cid, input);
            throw new Error("temporary connection reset");
          },
        },
        { payload: { scheduledMessageId: row.id, revision: row.revision } },
        { finalAttempt: false },
      ),
    ).rejects.toThrow("temporary connection reset");

    // Still scheduled for retry, sendingAt prevents edits/cancellation mid-delivery, message written once.
    const [mid] = await f.db.select().from(schema.scheduledMessages).where(eq(schema.scheduledMessages.id, row.id));
    expect(mid?.status).toBe("scheduled");
    expect(mid?.sendingAt).toBeTruthy();
    await expect(
      cancelScheduledMessage({ db: f.db }, f.owner.id, f.org.id, f.general.id, row.id),
    ).rejects.toMatchObject({ code: "scheduled_message.not_scheduled" });

    // Retry succeeds: deterministic clientId reuses the existing message (no duplicate!).
    await deliver({ id: row.id, revision: row.revision }, true);
    const sent = await messages();
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toBe("Erro transitório");
    const [done] = await f.db.select().from(schema.scheduledMessages).where(eq(schema.scheduledMessages.id, row.id));
    expect(done?.status).toBe("sent");
    expect(done?.sentMessageId).toBe(sent[0]?.id);

    // A second scheduled message failing transiently on finalAttempt is marked failed with error recorded.
    const second = await create({ body: "Falha final" });
    await expect(
      deliverScheduledMessage(
        {
          db: f.db,
          pubsub: f.pubsub,
          judge: f.context.judge,
          post: async () => {
            throw new Error("temporary db unavailable");
          },
        },
        { payload: { scheduledMessageId: second.id, revision: second.revision } },
        { finalAttempt: true },
      ),
    ).rejects.toThrow("temporary db unavailable");
    const [failedFinal] = await f.db
      .select()
      .from(schema.scheduledMessages)
      .where(eq(schema.scheduledMessages.id, second.id));
    expect(failedFinal?.status).toBe("failed");
    expect(failedFinal?.failureMessage).toContain("temporary db unavailable");
  });
});
