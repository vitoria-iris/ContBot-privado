import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema, sql } from "@contobot/db";
import {
  addChannelMember,
  agentArchiveDependencies,
  archiveAgent,
  createAgent,
  createIssue,
  createRoutine,
  getIssue,
} from "../src";
import { type Fixture, setup } from "./fixtures";

// Archiving an agent with its outstanding work decided (docs/adr/doug-0209-archive-agent-dependencies.md).
let f: Fixture;
afterEach(() => f?.close());

const addAgent = (name: string, handle: string) =>
  createAgent(
    f.db,
    f.owner.id,
    f.org.id,
    { name, handle, role: "Ajuda", instructions: "", credentialId: f.credential.id },
    { model: "claude-sonnet-5-5" },
  );

const archivedAt = async (id: string) =>
  (await f.db.select({ at: schema.agents.archivedAt }).from(schema.agents).where(eq(schema.agents.id, id)))[0]?.at ??
  null;

/** One of each: a routine, an open task, a channel it leads and a pending approval. */
async function busyAgent() {
  const lia = await addAgent("Lia", "lia");
  await addChannelMember(f.db, f.owner.id, f.org.id, f.general.id, { agentId: lia.id });
  const routine = await createRoutine({ db: f.db, pubsub: f.pubsub, context: f.context }, f.owner.id, f.org.id, {
    agentId: lia.id,
    prompt: "Resuma o dia.",
    target: { type: "channel", channelId: f.general.id },
    trigger: { type: "schedule", phrase: "dias úteis às 9h" },
  });
  const task = await createIssue({ db: f.db, pubsub: f.pubsub }, { type: "person", userId: f.owner.id }, f.org.id, {
    title: "Fechar o mês",
    assignees: [{ type: "agent", id: lia.id }],
  });
  await f.db
    .update(schema.channels)
    .set({ leadMode: "agent", leadAgentId: lia.id })
    .where(eq(schema.channels.id, f.general.id));
  const [approval] = await f.db
    .insert(schema.approvals)
    .values({
      orgId: f.org.id,
      agentId: lia.id,
      channelId: f.general.id,
      threadRootId: crypto.randomUUID(),
      toolUseId: "tu_1",
      tool: "send_mail",
      scope: "mail:send",
      params: {},
      actionHash: "h",
      title: "Enviar o relatório",
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    .returning();
  if (!approval) throw new Error("no approval");
  return { lia, routine, task, approval };
}

describe("archiving an agent with its dependencies", () => {
  test("with nothing outstanding it archives at once", async () => {
    f = await setup();
    const lia = await addAgent("Lia", "lia");
    const deps = await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id);
    expect([deps.routines, deps.tasks, deps.channels, deps.approvals]).toEqual([[], [], [], []]);
    await archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub);
    expect(await archivedAt(lia.id)).not.toBeNull();
  });

  test("lists the four groups with their counts and links", async () => {
    f = await setup();
    const { lia, routine, task, approval } = await busyAgent();
    const deps = await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id);
    expect(deps.routines.map((r) => r.id)).toEqual([routine.id]);
    expect(deps.tasks).toEqual([{ id: task.id, title: "Fechar o mês", number: task.number }]);
    expect(deps.channels).toMatchObject([{ id: f.general.id, lead: true, browser: false }]);
    expect(deps.approvals).toEqual([{ id: approval.id, title: "Enviar o relatório", scheduled: false }]);
  });

  test("refuses without a decision for every group, archiving nothing", async () => {
    f = await setup();
    const { lia } = await busyAgent();
    const { revision } = await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id);
    await expect(archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub)).rejects.toMatchObject({
      code: "agent.dependencies_required",
      params: { groups: ["routines", "tasks", "channels", "approvals"] },
    });
    await expect(
      archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub, false, { plan: { revision, routines: null } }),
    ).rejects.toMatchObject({
      code: "agent.dependencies_required",
      params: { groups: ["tasks", "channels", "approvals"] },
    });
    expect(await archivedAt(lia.id)).toBeNull();
  });

  test("a creation undo with permission already checked cannot orphan new work", async () => {
    f = await setup();
    const { lia } = await busyAgent();
    await expect(archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub, true)).rejects.toMatchObject({
      code: "agent.dependencies_required",
      params: { groups: ["routines", "tasks", "channels", "approvals"] },
    });
    expect(await archivedAt(lia.id)).toBeNull();
  });

  test("if a dependency query fails even an empty archive stops", async () => {
    f = await setup();
    const lia = await addAgent("Lia", "lia");
    const plan = await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id);
    await f.db.execute(sql`alter table approvals rename to unavailable_approvals`);
    await expect(agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id)).rejects.toThrow();
    await expect(
      archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub, false, {
        plan: { revision: plan.revision },
      }),
    ).rejects.toThrow();
    expect(await archivedAt(lia.id)).toBeNull();
  });

  test("a failed last transfer rolls everything back without publishing the earlier changes", async () => {
    f = await setup();
    const { lia } = await busyAgent();
    const rui = await addAgent("Rui", "rui");
    const before = await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id);
    const events: string[] = [];
    const pubsub = {
      ...f.pubsub,
      publish: async (topic: string) => {
        events.push(topic);
      },
    };
    await expect(
      archiveAgent(f.db, f.owner.id, f.org.id, lia.id, pubsub, false, {
        plan: {
          revision: before.revision,
          routines: rui.id,
          channels: rui.id,
          approvals: "cancel",
          tasks: { type: "person", id: "no-such-member" },
        },
      }),
    ).rejects.toThrow();
    expect(await archivedAt(lia.id)).toBeNull();
    expect(await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id)).toEqual(before);
    expect(events).toEqual([]);
  });

  test("a list that changed since it was read refuses", async () => {
    f = await setup();
    const { lia } = await busyAgent();
    const plan = { revision: "outra", routines: null, tasks: null, channels: null, approvals: "cancel" as const };
    await expect(archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub, false, { plan })).rejects.toMatchObject({
      code: "agent.dependencies_changed",
    });
    expect(await archivedAt(lia.id)).toBeNull();
  });

  test("hands every group to who takes it and cancels the open approvals", async () => {
    f = await setup();
    const { lia, routine, task, approval } = await busyAgent();
    const rui = await addAgent("Rui", "rui");
    const { revision } = await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id);
    await archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub, false, {
      plan: {
        revision,
        routines: rui.id,
        tasks: { type: "person", id: f.owner.id },
        channels: rui.id,
        approvals: "cancel",
      },
    });
    expect(await archivedAt(lia.id)).not.toBeNull();
    const [audit] = await f.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "agent.archived"));
    expect(audit?.details).toMatchObject({
      decisions: {
        revision,
        routines: rui.id,
        tasks: { type: "person", id: f.owner.id },
        channels: rui.id,
        approvals: "cancel",
      },
    });
    const [job] = await f.db.select().from(schema.routines).where(eq(schema.routines.id, routine.id));
    expect(job?.agentId).toBe(rui.id);
    const view = await getIssue(f.db, { type: "person", userId: f.owner.id }, f.org.id, { id: task.id });
    expect(view.assignees.map((a) => [a.type, a.id])).toEqual([["person", f.owner.id]]);
    const [room] = await f.db.select().from(schema.channels).where(eq(schema.channels.id, f.general.id));
    expect([room?.leadMode, room?.leadAgentId]).toEqual(["agent", rui.id]);
    const member = await f.db
      .select()
      .from(schema.channelMembers)
      .where(and(eq(schema.channelMembers.channelId, f.general.id), eq(schema.channelMembers.agentId, rui.id)));
    expect(member).toHaveLength(1);
    const [asked] = await f.db.select().from(schema.approvals).where(eq(schema.approvals.id, approval.id));
    expect(asked?.status).toBe("canceled");
  });

  test("a scheduled approval ends only on confirmation and both channel roles move together", async () => {
    f = await setup();
    const { lia, approval } = await busyAgent();
    await f.db
      .update(schema.approvals)
      .set({ status: "approved", runAt: new Date(Date.now() + 60_000) })
      .where(eq(schema.approvals.id, approval.id));
    await f.db
      .update(schema.channels)
      .set({ browserMode: "agent", browserAgentId: lia.id })
      .where(eq(schema.channels.id, f.general.id));
    const deps = await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id);
    expect(deps.channels).toMatchObject([{ lead: true, browser: true }]);
    expect(deps.approvals).toMatchObject([{ id: approval.id, scheduled: true }]);
    const plan = { revision: deps.revision, channels: f.agent.id, routines: null, tasks: null };
    await expect(archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub, false, { plan })).rejects.toMatchObject({
      code: "agent.dependencies_required",
      params: { groups: ["approvals"] },
    });
    expect(await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id)).toEqual(deps);
    await archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub, false, { plan: { ...plan, approvals: "cancel" } });
    const [room] = await f.db.select().from(schema.channels).where(eq(schema.channels.id, f.general.id));
    expect([room?.browserAgentId, room?.leadAgentId]).toEqual([f.agent.id, f.agent.id]);
    const [asked] = await f.db.select().from(schema.approvals).where(eq(schema.approvals.id, approval.id));
    expect(asked?.status).toBe("canceled");
  });

  test("left without anyone on purpose: the routine pauses, the task and the channel let go", async () => {
    f = await setup();
    const { lia, routine, task } = await busyAgent();
    const { revision } = await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id);
    await archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub, false, {
      plan: { revision, routines: null, tasks: null, channels: null, approvals: "cancel" },
    });
    const [job] = await f.db.select().from(schema.routines).where(eq(schema.routines.id, routine.id));
    expect([job?.active, job?.pausedReason]).toEqual([false, "agent_archived"]);
    expect((await getIssue(f.db, { type: "person", userId: f.owner.id }, f.org.id, { id: task.id })).assignees).toEqual(
      [],
    );
    const [room] = await f.db.select().from(schema.channels).where(eq(schema.channels.id, f.general.id));
    expect(room?.leadAgentId).toBeNull();
  });

  test("the archived agent itself or an archived one can't take the work", async () => {
    f = await setup();
    const { lia } = await busyAgent();
    const { revision } = await agentArchiveDependencies(f.db, f.owner.id, f.org.id, lia.id);
    const plan = { revision, routines: lia.id, tasks: null, channels: null, approvals: "cancel" as const };
    await expect(archiveAgent(f.db, f.owner.id, f.org.id, lia.id, f.pubsub, false, { plan })).rejects.toMatchObject({
      code: "agent.invalid_replacement",
    });
    expect(await archivedAt(lia.id)).toBeNull();
  });
});
