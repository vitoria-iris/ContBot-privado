import { afterEach, expect, test } from "bun:test";
import { MACHINE_PROTOCOL_VERSION } from "@contobot/adapters";
import { eq, schema } from "@contobot/db";
import {
  type Brain,
  type BrainEvent,
  type BrainTurn,
  clearPlanLimits,
  clearProviderFailures,
  createJobHandlers,
  drainOutbox,
  type MachineStatus,
  notePlanLimit,
  planLimitOf,
  postPersonMessage,
  RESUME_GAP_MS,
  setAgentBrain,
  setStandInOrder,
  usageWaitKey,
  wakeOnRoom,
} from "../src";
import { type AccountReturn, accountReturns, failoverAccountIds, firstReturn } from "../src/spill";
import { type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/**
 * A run at its plan's limit waits for the first of its accounts to have room again, each account with its own reset:
 * never for the reserve it happened to be on last (a Claude account back at 00:20 read as the reserve's 03:00).
 */

let f: Fixture;
afterEach(() => {
  clearPlanLimits();
  clearProviderFailures();
  const fx: Fixture | undefined = f;
  f = undefined as unknown as Fixture;
  return fx?.close();
});

const MACHINE = "0193eeee-0000-4000-8000-00000000c001";
const later = (ms: number) => new Date(Date.now() + ms);
const iso = (ms: number) => later(ms).toISOString();

test("a refusal with no time never erases the reset already seen for that account", () => {
  const now = Date.now();
  const back = now + 3600_000;
  notePlanLimit(MACHINE, "claude_code", new Date(back).toISOString(), now, "a");
  // A failover notes the same limit again with no time.
  notePlanLimit(MACHINE, "claude_code", undefined, now + 1000, "a");
  expect(planLimitOf(MACHINE, "claude_code", "a", null, now + 2000)).toEqual({ until: back });
  // A later refusal that says a time replaces it.
  const sooner = now + 600_000;
  notePlanLimit(MACHINE, "claude_code", new Date(sooner).toISOString(), now + 3000, "a");
  expect(planLimitOf(MACHINE, "claude_code", "a", null, now + 4000)).toEqual({ until: sooner });
  // Once that reset passed, a refusal with no time is an unknown reset again, never the old time.
  notePlanLimit(MACHINE, "claude_code", undefined, sooner + 1000, "a");
  expect(planLimitOf(MACHINE, "claude_code", "a", null, sooner + 2000)).toEqual({ until: null });
});

test("a short refusal cannot override a weekly window that is still full", () => {
  const now = Date.now();
  const weekly = now + 3 * 86400_000;
  const short = now + 3600_000;
  notePlanLimit(MACHINE, "claude_code", new Date(short).toISOString(), now, "a");
  expect(
    planLimitOf(
      MACHINE,
      "claude_code",
      "a",
      {
        source: "turn",
        at: new Date(now).toISOString(),
        limited: true,
        windows: [
          { kind: "five_hour", usedPercent: 67, resetsAt: new Date(short).toISOString() },
          { kind: "seven_day", usedPercent: 100, resetsAt: new Date(weekly).toISOString() },
        ],
      },
      now,
    ),
  ).toEqual({ until: weekly });
});

test("the account that resets first is chosen with its own label, never another's time", () => {
  const now = Date.parse("2026-12-11T23:00:00.000Z");
  const returns: AccountReturn[] = [
    { accountId: "a", kind: "claude_code", label: "Claude", limited: true, resetsAt: "2026-12-12T00:20:00.000Z" },
    {
      accountId: "b",
      kind: "opencode",
      label: "OpenCode Go",
      provider: "opencode",
      limited: true,
      resetsAt: "2026-12-12T03:10:00.000Z",
    },
    // Room now, or a reset already past: neither is a return to wait for.
    { accountId: "c", kind: "codex", label: "ChatGPT", limited: false, resetsAt: null },
    { accountId: "d", kind: "codex", label: "ChatGPT 2", limited: true, resetsAt: "2026-12-11T22:00:00.000Z" },
  ];
  expect(firstReturn(returns, now)).toMatchObject({
    accountId: "a",
    label: "Claude",
    resetsAt: "2026-12-12T00:20:00.000Z",
  });
  expect(firstReturn(returns.slice(1), now)).toMatchObject({ accountId: "b", label: "OpenCode Go" });
  expect(firstReturn([], now)).toBeNull();
});

test("the accounts a run's failovers tried are read back from their keys, on that computer only", () => {
  expect(
    failoverAccountIds(
      [
        `account:${MACHINE}:claude_code:a`,
        `account:${MACHINE}:opencode:b`,
        `account:${MACHINE}:claude_code:own`,
        "account:other-machine:codex:c",
        "api:org:platform:sonnet",
      ],
      MACHINE,
    ),
  ).toEqual(["a", "b"]);
  expect(failoverAccountIds(undefined, MACHINE)).toEqual([]);
});

const statusOf = (id: string): MachineStatus => ({
  id,
  orgId: "org",
  name: "MacBook",
  online: true,
  execAllowed: true,
  os: "darwin",
  protocol: MACHINE_PROTOCOL_VERSION,
  executors: {
    claude: { version: "2.1.318", loggedIn: true },
    codex: { version: "9.9.9" },
    detectedAt: new Date().toISOString(),
  },
});

const full = (resetsAt: string) => ({
  windows: [{ kind: "five_hour", usedPercent: 100, resetsAt }],
  source: "turn",
  at: new Date().toISOString(),
});

/** The agent on its owner's Claude account, with a ChatGPT account and an OpenCode Go key in the same order. */
async function world() {
  f = await setup();
  const fx = f;
  const deps = { db: fx.db, pubsub: fx.pubsub, publicUrl: "https://agentes.chat" };
  const { machineId } = await pairMachine(deps, fx.owner.id, fx.org.id, {
    name: "MacBook",
    hostname: "mac",
    os: "darwin",
    arch: "arm64",
    version: "0.8.0",
    protocol: MACHINE_PROTOCOL_VERSION,
    workspace: "/Users/w/agentes",
    exec: true,
  });
  const ids = { claude: crypto.randomUUID(), gpt: crypto.randomUUID(), go: crypto.randomUUID() };
  const row = { orgId: fx.org.id, machineId, createdBy: fx.owner.id, status: "active" as const, shared: true };
  await fx.db.insert(schema.machineAccounts).values([
    { ...row, id: ids.claude, kind: "claude_code", label: "Claude", createdAt: new Date(1000) },
    { ...row, id: ids.gpt, kind: "codex", label: "ChatGPT", createdAt: new Date(2000) },
    {
      ...row,
      id: ids.go,
      kind: "opencode",
      label: "OpenCode Go",
      provider: "opencode",
      authMethod: "api_key",
      createdAt: new Date(3000),
    },
  ]);
  await fx.db
    .update(schema.agents)
    .set({ machineId, brain: "claude_code", brainModel: "sonnet", brainAccountId: ids.claude })
    .where(eq(schema.agents.id, fx.agent.id));
  await setStandInOrder(fx, fx.owner.id, fx.org.id, [ids.claude, ids.gpt]);
  return { fx, machineId, ids };
}

test("each account's reset is read under its own name: a coding plan's beside the Claude account's", async () => {
  const { fx, machineId, ids } = await world();
  const claudeBack = iso(3600_000);
  const goBack = iso(4 * 3600_000);
  await fx.db
    .update(schema.machineAccounts)
    .set({ usage: full(claudeBack) as never })
    .where(eq(schema.machineAccounts.id, ids.claude));
  await fx.db
    .update(schema.machineAccounts)
    .set({ usage: full(goBack) as never })
    .where(eq(schema.machineAccounts.id, ids.go));
  const returns = await accountReturns(fx.db, fx.org.id, machineId, [ids.claude, ids.go, ids.gpt, ids.claude]);
  expect(returns).toEqual([
    { accountId: ids.claude, kind: "claude_code", label: "Claude", limited: true, resetsAt: claudeBack },
    {
      accountId: ids.go,
      kind: "opencode",
      label: "OpenCode Go",
      provider: "opencode",
      limited: true,
      resetsAt: goBack,
    },
    { accountId: ids.gpt, kind: "codex", label: "ChatGPT", limited: false, resetsAt: null },
  ]);
  expect(firstReturn(returns)?.label).toBe("Claude");
});

type Wait = {
  waitKey?: string;
  resetsAt?: string;
  wakeKeys?: string[];
  returnsFirst?: { label: string; kind: string; resetsAt: string };
  plan?: string;
};

test("the weekly ContoBot ceiling parks the run until the week resets, even below the provider limit", async () => {
  const { fx, ids, machineId } = await world();
  const weekly = iso(3 * 86400_000);
  await setStandInOrder(fx, fx.owner.id, fx.org.id, [ids.claude]);
  await fx.db
    .update(schema.machineAccounts)
    .set({
      policy: { maxWindowPercent: 80 },
      usage: {
        source: "turn",
        at: iso(-4 * 3600_000),
        windows: [
          { kind: "five_hour", usedPercent: 67, resetsAt: iso(3600_000) },
          { kind: "seven_day", usedPercent: 90, resetsAt: weekly },
        ],
      },
    })
    .where(eq(schema.machineAccounts.id, ids.claude));
  const handlers = createJobHandlers({ ...fx.jobDeps, machines: { status: async (id) => statusOf(id) } });
  await postPersonMessage(fx, fx.owner.id, fx.org.id, fx.general.id, { body: "@dev oi" });
  await drainOutbox(fx.db, handlers);
  const [run] = await fx.db.select().from(schema.agentRuns);
  expect(run?.status).toBe("waiting_input");
  expect(run?.transcript).toMatchObject({ waitingForBrain: { resetsAt: weekly } });
  const messages = await fx.db.select({ meta: schema.messages.meta }).from(schema.messages);
  expect(messages.some((m) => m.meta?.bodyCode === "plan_ceiling_wait")).toBe(true);
  expect(planLimitOf(machineId, "claude_code", ids.claude, null)).toBeNull();
});

test("a reserve already over its own cap can reset first even when no turn could run there", async () => {
  const { fx, ids, machineId } = await world();
  const weekly = iso(3 * 86400_000);
  const reserveBack = iso(3600_000);
  for (const [id, resetsAt] of [
    [ids.claude, weekly],
    [ids.gpt, reserveBack],
  ] as const) {
    await fx.db
      .update(schema.machineAccounts)
      .set({
        policy: { maxWindowPercent: 80 },
        usage: { source: "turn", at: iso(-3600_000), windows: [{ kind: "seven_day", usedPercent: 85, resetsAt }] },
      })
      .where(eq(schema.machineAccounts.id, id));
  }
  const handlers = createJobHandlers({ ...fx.jobDeps, machines: { status: async (id) => statusOf(id) } });
  await postPersonMessage(fx, fx.owner.id, fx.org.id, fx.general.id, { body: "@dev oi" });
  await drainOutbox(fx.db, handlers);
  const [run] = await fx.db.select().from(schema.agentRuns);
  expect(run?.transcript).toMatchObject({
    waitingForBrain: {
      resetsAt: reserveBack,
      plan: "ChatGPT",
      returnsFirst: { kind: "codex", label: "ChatGPT", resetsAt: reserveBack },
    },
  });
  expect(planLimitOf(machineId, "claude_code", ids.claude, null)).toBeNull();
  const messages = await fx.db.select({ meta: schema.messages.meta }).from(schema.messages);
  expect(messages.find((m) => m.meta.bodyCode === "plan_ceiling_wait")?.meta.bodyParams).toMatchObject({
    plan: "ChatGPT",
    percent: "80",
    window: "seven_day",
  });
});

test("its own account back first: the run leaves the reserve it moved to, waits for its own reset and wakes on it", async () => {
  const { fx, machineId, ids } = await world();
  const claudeBack = iso(3600_000);
  const reserveBack = iso(4 * 3600_000);
  const seen: BrainTurn[] = [];
  const refuses = (resetsAt: string): BrainEvent[] => [
    { type: "limit", resetsAt },
    { type: "error", code: "plan_limit", message: "You've hit your limit", worked: false },
  ];
  const claude: Brain = {
    kind: "claude_code",
    async *run(turn) {
      seen.push({ ...turn, system: "", messages: [] });
      yield* refuses(claudeBack);
    },
  };
  const codex: Brain = {
    kind: "codex",
    async *run(turn) {
      seen.push({ ...turn, system: "", messages: [] });
      yield* refuses(reserveBack);
    },
  };
  const handlers = createJobHandlers({
    ...fx.jobDeps,
    brains: { claude_code: () => claude, codex: () => codex },
    machines: { status: async (id) => statusOf(id) },
    planLimitGraceMs: 50,
  });
  await postPersonMessage({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, fx.general.id, {
    body: "@dev oi",
  });
  await drainOutbox(fx.db, handlers);

  // Claude refused, the ChatGPT reserve took the turn and refused too.
  expect(seen.map((t) => t.account?.id)).toEqual([ids.claude, ids.gpt]);
  const [run] = await fx.db.select().from(schema.agentRuns);
  expect(run?.status).toBe("waiting_input");
  const t = (run?.transcript ?? {}) as { accountMove?: unknown; waitingForBrain?: Wait };
  // Left the reserve: its next claim starts on its own account.
  expect(t.accountMove).toBeUndefined();
  const wait = t.waitingForBrain;
  // The Claude account's reset, under its own name, never the reserve's later one.
  expect(wait?.resetsAt).toBe(claudeBack);
  expect(wait?.returnsFirst).toEqual({ label: "Claude", kind: "claude_code", resetsAt: claudeBack });
  expect(wait?.plan).toBe("Claude");
  const claudeKey = usageWaitKey({ code: "plan_limit", machineId, kind: "claude_code", accountId: ids.claude });
  const reserveKey = usageWaitKey({ code: "plan_limit", machineId, kind: "codex", accountId: ids.gpt });
  expect(wait?.waitKey).toBe(claudeKey);
  expect(wait?.wakeKeys).toContain(reserveKey);

  // The Claude account reads room again: the run is woken on it.
  const room = {
    windows: [{ kind: "five_hour", usedPercent: 3, resetsAt: iso(5 * 3600_000) }],
    source: "turn",
    at: iso(1000),
  };
  expect(await wakeOnRoom(fx.db, fx.org.id, machineId, "claude_code", ids.claude, room as never)).toEqual([
    run?.id as string,
  ]);
});

test("the reserve's renewal wakes the run too, though it waits in its own account's line", async () => {
  const { fx, machineId, ids } = await world();
  const seen: BrainTurn[] = [];
  const refuses = (resetsAt: string): BrainEvent[] => [
    { type: "limit", resetsAt },
    { type: "error", code: "plan_limit", message: "You've hit your limit", worked: false },
  ];
  const claude: Brain = {
    kind: "claude_code",
    async *run(turn) {
      seen.push({ ...turn, system: "", messages: [] });
      yield* refuses(iso(4 * 3600_000));
    },
  };
  const codex: Brain = {
    kind: "codex",
    async *run(turn) {
      seen.push({ ...turn, system: "", messages: [] });
      yield* refuses(iso(3600_000));
    },
  };
  const handlers = createJobHandlers({
    ...fx.jobDeps,
    brains: { claude_code: () => claude, codex: () => codex },
    machines: { status: async (id) => statusOf(id) },
    planLimitGraceMs: 50,
  });
  await postPersonMessage({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, fx.general.id, {
    body: "@dev oi",
  });
  await drainOutbox(fx.db, handlers);
  const [run] = await fx.db.select().from(schema.agentRuns);
  const wait = (run?.transcript as { waitingForBrain?: Wait } | undefined)?.waitingForBrain;
  // The reserve comes back first this time: its time, under its name.
  expect(wait?.returnsFirst).toMatchObject({ label: "ChatGPT", kind: "codex" });
  const room = {
    windows: [{ kind: "five_hour", usedPercent: 3, resetsAt: iso(5 * 3600_000) }],
    source: "turn",
    at: iso(1000),
  };
  expect(await wakeOnRoom(fx.db, fx.org.id, machineId, "codex", ids.gpt, room as never)).toEqual([run?.id as string]);
});

/** The same agent with a backup order of its own (docs/adr/doug-0171): its Claude account, then `backups`. */
async function ownOrder(
  { fx, machineId }: Pick<Awaited<ReturnType<typeof world>>, "fx" | "machineId">,
  backups: Array<{ kind: "codex" | "antigravity"; machineAccountId: string | null; model?: string }>,
) {
  await setAgentBrain({ db: fx.db }, fx.owner.id, fx.org.id, fx.agent.id, {
    fallbackMode: "custom",
    fallbacks: backups.map((b) => ({ ...b, machineId })),
  });
}

const reading = (used: number, at = 1000) =>
  ({
    windows: [{ kind: "five_hour", usedPercent: used, resetsAt: iso(5 * 3600_000) }],
    source: "turn",
    at: iso(at),
  }) as never;

test("an agent with its own backup order goes on as soon as a backup has room again", async () => {
  const w = await world();
  const { fx, machineId, ids } = w;
  await ownOrder(w, [{ kind: "codex", machineAccountId: ids.gpt }]);
  const seen: string[] = [];
  const answers = (kind: "claude_code" | "codex"): Brain => ({
    kind,
    async *run(turn) {
      seen.push(turn.account?.id ?? "own");
      yield { type: "done", text: "Pronto pela reserva" };
    },
  });
  const handlers = createJobHandlers({
    ...fx.jobDeps,
    brains: { claude_code: () => answers("claude_code"), codex: () => answers("codex") },
    machines: { status: async (id) => statusOf(id) },
    planLimitGraceMs: 50,
  });
  // Both plans are at their limits: the run waits in its own account's line, for a day.
  notePlanLimit(machineId, "claude_code", iso(24 * 3600_000), Date.now(), ids.claude);
  notePlanLimit(machineId, "codex", iso(24 * 3600_000), Date.now(), ids.gpt);
  await postPersonMessage(fx, fx.owner.id, fx.org.id, fx.general.id, { body: "@dev oi" });
  await drainOutbox(fx.db, handlers);
  const [run] = await fx.db.select().from(schema.agentRuns);
  expect(run?.status).toBe("waiting_input");
  expect((run?.transcript as { waitingForBrain?: Wait } | undefined)?.waitingForBrain?.waitKey).toBe(
    usageWaitKey({ code: "plan_limit", machineId, kind: "claude_code", accountId: ids.claude }),
  );
  expect(seen).toEqual([]);

  // Back, but about to hand over again: a turn wouldn't start there, so nobody is woken.
  expect(await wakeOnRoom(fx.db, fx.org.id, machineId, "codex", ids.gpt, reading(97))).toEqual([]);
  // Another account of the same plan says nothing about this one, nor does the computer's own sign-in.
  expect(await wakeOnRoom(fx.db, fx.org.id, machineId, "codex", crypto.randomUUID(), reading(3))).toEqual([]);
  expect(await wakeOnRoom(fx.db, fx.org.id, machineId, "codex", undefined, reading(3))).toEqual([]);

  expect(await wakeOnRoom(fx.db, fx.org.id, machineId, "codex", ids.gpt, reading(3))).toEqual([run?.id as string]);
  await drainOutbox(fx.db, handlers);
  expect(seen).toEqual([ids.gpt]);
  const [after] = await fx.db.select().from(schema.agentRuns);
  expect(after?.status).toBe("done");
});

/** Runs parked on the Claude account's limit, written as `waitForUsage` leaves them. */
async function parkRuns(
  { fx, machineId, ids }: Awaited<ReturnType<typeof world>>,
  waits: Array<{ since: number; background?: boolean; wait?: Record<string, unknown>; parkedAt?: number }>,
) {
  const now = Date.now();
  const rows = await fx.db
    .insert(schema.agentRuns)
    .values(
      waits.map((w, i) => {
        const trigger = crypto.randomUUID();
        return {
          orgId: fx.org.id,
          agentId: fx.agent.id,
          channelId: fx.general.id,
          threadRootId: trigger,
          triggerMessageId: trigger,
          trigger: "mention" as const,
          hop: 1,
          status: "waiting_input" as const,
          background: w.background ?? false,
          createdAt: new Date(now - 7200_000 + i),
          transcript: {
            waitingForBrain: {
              kind: "claude_code",
              machineId: "",
              code: "plan_limit",
              waitId: crypto.randomUUID(),
              waitKey: usageWaitKey({ code: "plan_limit", machineId, kind: "claude_code", accountId: ids.claude }),
              until: iso(24 * 3600_000),
              model: "sonnet",
              since: now - w.since,
              ...w.wait,
            },
            usageWait: { since: now - w.since, step: 0, parkedAt: now - (w.parkedAt ?? 3600_000) },
          } as never,
        };
      }),
    )
    .returning({ id: schema.agentRuns.id });
  return rows.map((r) => r.id);
}

test("a backup's room wakes its waits in line order, a minute apart, and leaves the ones that just tried or wait on a budget", async () => {
  const w = await world();
  const { fx, machineId, ids } = w;
  await ownOrder(w, [{ kind: "codex", machineAccountId: ids.gpt }]);
  const [routine, second, first] = await parkRuns(w, [
    { since: 9 * 3600_000, background: true },
    { since: 2 * 3600_000 },
    { since: 3 * 3600_000 },
    // Woken into the same limit a minute ago; about to resume by itself; paused on its agent's budget.
    { since: 4 * 3600_000, wait: { steady: true }, parkedAt: 60_000 },
    { since: 4 * 3600_000, wait: { until: iso(10_000) } },
    { since: 4 * 3600_000, wait: { code: "usage_pause", source: "budget" } },
  ]);
  const now = Date.now();
  const woken = await wakeOnRoom(fx.db, fx.org.id, machineId, "codex", ids.gpt, reading(3), now);
  expect(woken).toEqual([first, second, routine] as string[]);
  const jobs = await fx.db
    .select({ payload: schema.outbox.payload, at: schema.outbox.nextAttemptAt })
    .from(schema.outbox)
    .where(eq(schema.outbox.kind, "agent_run.execute"));
  const at = new Map(jobs.map((j) => [(j.payload as { runId: string }).runId, j.at.getTime()]));
  expect(woken.map((id) => at.get(id))).toEqual([now, now + RESUME_GAP_MS, now + 2 * RESUME_GAP_MS]);
});

test("a backup on Antigravity's other pool goes on while the Gemini group is full; one on Gemini waits", async () => {
  const w = await world();
  const { fx, machineId } = w;
  const agy = crypto.randomUUID();
  await fx.db.insert(schema.machineAccounts).values({
    id: agy,
    orgId: fx.org.id,
    machineId,
    createdBy: fx.owner.id,
    status: "active",
    shared: true,
    kind: "antigravity",
    label: "Google",
  });
  const [run] = await parkRuns(w, [{ since: 3600_000 }]);
  const usage = {
    windows: [
      { kind: "other", label: "Gemini Models · 7d", usedPercent: 100, resetsAt: iso(5 * 3600_000) },
      { kind: "other", label: "Claude and GPT models · 7d", usedPercent: 3, resetsAt: iso(5 * 3600_000) },
    ],
    source: "turn",
    at: iso(1000),
  } as never;
  await ownOrder(w, [{ kind: "antigravity", machineAccountId: agy, model: "gemini-3.5-flash" }]);
  expect(await wakeOnRoom(fx.db, fx.org.id, machineId, "antigravity", agy, usage)).toEqual([]);
  await ownOrder(w, [{ kind: "antigravity", machineAccountId: agy, model: "claude-opus-4-6-thinking" }]);
  expect(await wakeOnRoom(fx.db, fx.org.id, machineId, "antigravity", agy, usage)).toEqual([run as string]);
});
