import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@contobot/adapters";
import { eq, queryTrace, schema, tracingLogger } from "@contobot/db";
import {
  enableCaches,
  handleMissionMcpCall,
  handleMissionMcpList,
  issueRunToolToken,
  revokeRunToolTokens,
  setAgentHold,
} from "@contobot/engine";
import { browser, createTestServer, pairComputer, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
const counts = tracingLogger.logQuery;
afterEach(async () => {
  tracingLogger.logQuery = counts;
  enableCaches(false);
  await t.close();
});

/** A run of an agent on its paired computer (or of the right hand, on the workspace's), its two bridge frames, and warm caches. */
async function bridgedRun(as: "agent" | "rightHand" = "agent") {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" }, embeddings: true });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId, ...seeded } = await seedOrg(owner);
  const [rightHand] = await t.db
    .select({ id: schema.agents.id })
    .from(schema.agents)
    .where(eq(schema.agents.builtin, "right_hand"));
  const agentId = as === "agent" ? seeded.agentId : (rightHand?.id as string);
  await t.db
    .insert(schema.agentScopes)
    .values(["*", "browser:use"].map((scope) => ({ orgId, agentId, scope })))
    .onConflictDoNothing();
  const { machineId } = await pairComputer(t, (path, init) => owner(`/api/app/organizations/${orgId}${path}`, init), {
    os: "linux",
    arch: "x64",
    runnerVersion: "1.0.0",
    protocol: MACHINE_PROTOCOL_VERSION,
  });
  if (as === "agent") await t.db.update(schema.agents).set({ machineId }).where(eq(schema.agents.id, agentId));
  // The right hand is on no computer of its own: its tools act on the workspace's.
  else await t.db.update(schema.machines).set({ kind: "host" }).where(eq(schema.machines.id, machineId));
  const [person] = await t.db.select({ id: schema.users.id }).from(schema.users);
  // Written straight to its table: posted, it would start a run of its own.
  const [message] = await t.db
    .insert(schema.messages)
    .values({ orgId, channelId, authorType: "person", authorUserId: person?.id, body: "hi" })
    .returning();
  if (!message) throw new Error("no message");
  const [run] = await t.db
    .insert(schema.agentRuns)
    .values({
      orgId,
      agentId,
      channelId,
      threadRootId: message.id,
      triggerMessageId: message.id,
      trigger: "mention",
      hop: 1,
      status: "running",
      brain: "claude_code",
      transcript: { messages: [] },
      startedAt: new Date(),
    })
    .returning();
  if (!run) throw new Error("no run");
  const token = await issueRunToolToken(t.db, { orgId, agentId, machineId, runId: run.id });
  const deps = { db: t.db, pubsub: t.adapters.pubsub, tools: t.engine.tools } as Parameters<
    typeof handleMissionMcpList
  >[0];
  const list = () => handleMissionMcpList(deps, machineId, { type: "mcp.list", callId: "list", taskId: "run", token });
  let calls = 0;
  const call = (tool: string) =>
    handleMissionMcpCall(deps, machineId, {
      type: "mcp.call",
      callId: `call-${++calls}`,
      taskId: "run",
      tool,
      args: {},
      token,
    });
  enableCaches();
  await list();
  await call("no_such_tool");
  return { orgId, agentId, runId: run.id, list, call };
}

/** How many of the statements ran before in the same frame, with the same values. */
const repeated = (statements: string[]) => statements.filter((s, i) => statements.indexOf(s) !== i).length;

/** What `work` returned and every statement it ran, with its values. */
async function traced<T>(work: () => Promise<T>) {
  const store = { count: 0 };
  const statements: string[] = [];
  tracingLogger.logQuery = (query = "", params: unknown[] = []) => {
    if (queryTrace.getStore() === store) statements.push(`${query} ${JSON.stringify(params)}`);
    counts();
  };
  const out = await queryTrace.run(store, work);
  tracingLogger.logQuery = counts;
  return { out, statements };
}

test("a run's list and call through the bridge on warm caches, with every tool source of the server: few statements", async () => {
  const { runId, list, call } = await bridgedRun();
  const listed = await traced(list);
  expect(listed.out.ok).toBe(true);
  // What still repeats: the computer's row, the trigger message and the WhatsApp numbers, read by more than one source.
  expect(listed.statements.length).toBeLessThanOrEqual(27);
  expect(repeated(listed.statements)).toBeLessThanOrEqual(8);

  const called = await traced(() => call("no_such_tool"));
  expect(called.out).toMatchObject({ ok: false, error: { code: "tool.unknown" } });
  expect(called.statements.length).toBeLessThanOrEqual(32);
  expect(repeated(called.statements)).toBeLessThanOrEqual(8);
  // Counted on the run without its transcript being read or rewritten.
  const [row] = await t.db
    .select({ transcript: schema.agentRuns.transcript })
    .from(schema.agentRuns)
    .where(eq(schema.agentRuns.id, runId));
  expect(row?.transcript).toEqual({ messages: [], bridgeCalls: 2 });
});

test("the right hand's list and call through the bridge on warm caches: few statements, its computer found once a listing", async () => {
  const { list, call } = await bridgedRun("rightHand");
  const listed = await traced(list);
  expect(listed.out.ok).toBe(true);
  expect(listed.statements.length).toBeLessThanOrEqual(29);
  const homes = listed.statements.filter((s) => s.includes('from "machines"') && s.includes('"managed"'));
  expect(homes.length).toBeLessThanOrEqual(1);
  const called = await traced(() => call("no_such_tool"));
  expect(called.out).toMatchObject({ ok: false, error: { code: "tool.unknown" } });
  expect(called.statements.length).toBeLessThanOrEqual(34);
});

test("on warm caches, the bridge's next frame follows a change to what the run may do", async () => {
  const { orgId, agentId, runId, list, call } = await bridgedRun();
  const names = async () => {
    const out = await list();
    return out.ok ? out.tools.map((tool) => tool.name) : [];
  };
  const steered = (transcript: Record<string, unknown>) =>
    t.db.update(schema.agentRuns).set({ transcript }).where(eq(schema.agentRuns.id, runId));
  expect(await names()).toContain("ask_choices");

  // Nobody behind it, then a person who wrote into it: `ask_choices` is for a run a person is behind.
  const [routed] = await t.db
    .insert(schema.messages)
    .values({
      orgId,
      channelId: (await t.db.select().from(schema.agentRuns))[0]?.channelId as string,
      authorType: "agent",
      authorAgentId: agentId,
      body: "on it",
    })
    .returning();
  await t.db
    .update(schema.agentRuns)
    .set({ triggerMessageId: routed?.id as string })
    .where(eq(schema.agentRuns.id, runId));
  expect(await names()).not.toContain("ask_choices");
  const [person] = await t.db.select({ id: schema.users.id }).from(schema.users);
  await steered({ messages: [], steeredBy: person?.id });
  expect(await names()).toContain("ask_choices");

  await setAgentHold(t.db, orgId, agentId, { held: true, reason: "network.test" });
  expect(await list()).toMatchObject({ ok: false, error: { code: "agent.paused" } });
  expect(await call("list_issues")).toMatchObject({ ok: false, error: { code: "agent.paused" } });
  await setAgentHold(t.db, orgId, agentId, { held: false, reason: null });
  expect((await list()).ok).toBe(true);

  await t.db.update(schema.agentRuns).set({ status: "done" }).where(eq(schema.agentRuns.id, runId));
  expect(await list()).toMatchObject({ ok: false, error: { code: "bridge.run_ended" } });
  expect(await call("list_issues")).toMatchObject({ ok: false, error: { code: "bridge.run_ended" } });

  await t.db.update(schema.agentRuns).set({ status: "running" }).where(eq(schema.agentRuns.id, runId));
  expect((await list()).ok).toBe(true);
  await revokeRunToolTokens(t.db, { runId });
  expect(await list()).toMatchObject({ ok: false, error: { code: "bridge.invalid_token" } });
});
