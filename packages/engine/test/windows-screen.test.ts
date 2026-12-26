import { afterEach, describe, expect, test } from "bun:test";
import { MAC_DESKTOP_PROTOCOL, type MachineRequest, WIN_DESKTOP_PROTOCOL } from "@contobot/adapters";
import { eq, schema } from "@contobot/db";
import {
  createDesktopToolSource,
  DESKTOP_SCOPE,
  grantScopes,
  insertMessage,
  type MachineCaller,
  MachineRequestError,
  type MachineStatus,
  machineDesktopUseStatus,
  openPersonAgentDm,
  rememberKinds,
  SANDBOX_SCOPE,
  type ToolContext,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

// The server's side of a connected Windows computer's screen, with a made-up computer: who may, what asks, what is sent.

let f: Fixture;
afterEach(async () => {
  await f?.close();
  f = undefined as never;
});

const PC = "PC do escritório";
const WHY = "Importar o TXT de lançamentos que a pessoa pediu e conferir o resultado na tela do programa.";
const ACCESS = { folders: [], tools: { claude: false, codex: false, commands: false, desktop: true } };

async function pc(opts: { enabled?: boolean; status?: Partial<MachineStatus>; own?: boolean } = {}) {
  const statuses = new Map<string, MachineStatus>();
  const sent: MachineRequest[] = [];
  const state = { fail: null as MachineRequestError | null };
  const look = {
    snapshot: '- button "Importar" [ref=e1]',
    refs: { e1: { role: "button", name: "Importar" } },
    address: "desktop://contabil/main",
    title: "Domínio",
    screen: { width: 1920, height: 1080 },
  };
  const hub: MachineCaller = {
    status: async (id) => statuses.get(id) ?? null,
    async call(_id, req) {
      const r = req as MachineRequest;
      sent.push(r);
      if (state.fail) throw state.fail;
      if (r.op === "desktop.look") return look as never;
      if (r.op === "desktop.act") return { look } as never;
      if (r.op === "desktop.apps") return { apps: [] } as never;
      throw new Error(`unexpected op ${r.op}`);
    },
  };
  f = await setup({
    toolSources: [createDesktopToolSource({ machines: { hub }, windowsScreen: opts.enabled ?? true })],
  });
  await grantScopes(f.db, f.org.id, f.agent.id, [
    { connectionId: null, scope: DESKTOP_SCOPE },
    { connectionId: null, scope: SANDBOX_SCOPE },
  ]);
  const { machineId } = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, { name: PC });
  // Everyone in the workspace may use the computer for other things: never its screen.
  await f.db
    .update(schema.machines)
    .set({ kind: "connected", os: "windows", audienceMode: "everyone", access: ACCESS as never })
    .where(eq(schema.machines.id, machineId));
  if (opts.own) await f.db.update(schema.agents).set({ machineId }).where(eq(schema.agents.id, f.agent.id));
  statuses.set(machineId, {
    id: machineId,
    orgId: f.org.id,
    name: PC,
    kind: "connected",
    online: true,
    execAllowed: false,
    os: "windows",
    protocol: WIN_DESKTOP_PROTOCOL,
    executors: { windowsScreen: { available: true }, desktopUse: { available: false } },
    paused: null,
    access: ACCESS,
    ...opts.status,
  });
  const tools = f.tools as NonNullable<Fixture["tools"]>;
  let n = 0;
  const invoke = (ctx: ToolContext, name: string, input: Record<string, unknown> = {}) =>
    tools.invoke(ctx, { toolUseId: `tu-${++n}`, name, input });
  const read = (ctx: ToolContext, computer: string | null = PC) =>
    invoke(ctx, "desktop_read", { why: WHY, ...(computer ? { computer } : {}) });
  const click = (ctx: ToolContext, computer: string | null = PC) =>
    invoke(ctx, "desktop_do", {
      steps: [{ do: "click", target: "e1" }],
      why: WHY,
      ...(computer ? { computer } : {}),
    });
  const names = async (ctx: ToolContext) =>
    (await tools.list(ctx)).map((t) => t.name).filter((name) => name.startsWith("desktop_"));
  /** The owner's yes, then the call as the gateway runs it. */
  const approve = async (ctx: ToolContext, asked: Awaited<ReturnType<typeof read>>, by = f.owner.id) => {
    if (asked.type !== "approval") throw new Error(`no card: ${JSON.stringify(asked)}`);
    const [row] = await f.db
      .update(schema.approvals)
      .set({ status: "approved", decidedByUserId: by, decidedAt: new Date() })
      .where(eq(schema.approvals.id, asked.approval.id))
      .returning();
    return tools.executeApproved(ctx, row as never);
  };
  return { hub, statuses, machineId, sent, state, tools, read, click, invoke, names, approve };
}

async function runOf(userId: string, routine = false): Promise<ToolContext> {
  const channelId = (await openPersonAgentDm(f.db, f.org.id, userId, f.agent.id)).id;
  const routineBrief = {
    routineId: crypto.randomUUID(),
    routineRunId: crypto.randomUUID(),
    name: "Importação da noite",
    creatorUserId: userId,
    deliverTo: { channelId, threadId: null },
    access: "act",
    report: "when_new",
    trigger: "webhook",
    dueAt: new Date().toISOString(),
  };
  const trigger = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId,
    author: { type: "person", userId },
    body: "importe o TXT",
    ...(routine ? { meta: { background: true, routineBrief } } : {}),
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      channelId,
      threadRootId: trigger.id,
      triggerMessageId: trigger.id,
      trigger: "mention",
      hop: 1,
      status: "running",
      background: routine,
    })
    .returning();
  return {
    db: f.db,
    orgId: f.org.id,
    agentId: f.agent.id,
    runId: (run as { id: string }).id,
    channelId,
    threadRootId: trigger.id,
    triggerMessageId: trigger.id,
  };
}

describe("a connected Windows computer's screen", () => {
  test("off by default: no tool, whatever the computer says", async () => {
    const { names, hub, machineId } = await pc({ enabled: false });
    expect(await names(await runOf(f.owner.id))).toEqual([]);
    expect(await machineDesktopUseStatus(hub, f.org.id, machineId)).toMatchObject({ available: false });
  });

  test("an older runner reads as outdated, one that can't as not ready, the switch as off", async () => {
    const { hub, statuses, machineId, names } = await pc({ status: { protocol: MAC_DESKTOP_PROTOCOL } });
    const on = { windowsScreen: true };
    const code = () => machineDesktopUseStatus(hub, f.org.id, machineId, on);
    expect(await code()).toMatchObject({ available: false, code: "outdated" });
    expect(await names(await runOf(f.owner.id))).toEqual([]);
    const now = { ...(statuses.get(machineId) as MachineStatus), protocol: WIN_DESKTOP_PROTOCOL };
    statuses.set(machineId, { ...now, executors: {} });
    expect(await code()).toMatchObject({ code: "not_reported" });
    statuses.set(machineId, { ...now, access: { folders: [], tools: { ...ACCESS.tools, desktop: false } } });
    expect(await code()).toMatchObject({ code: "switched_off" });
    statuses.set(machineId, now);
    expect(await code()).toMatchObject({ available: true });
  });

  test("only its owner: no other member, no administrator, no routine", async () => {
    const { names, read, click, sent } = await pc();
    const admin = await addMember(f.db, f.org.id, "admin", "Outra Admin");
    const member = await addMember(f.db, f.org.id, "member", "Bia");
    expect((await names(await runOf(f.owner.id))).sort()).toEqual(["desktop_do", "desktop_read", "desktop_screenshot"]);
    for (const ctx of [await runOf(admin.id), await runOf(member.id), await runOf(f.owner.id, true)]) {
      expect(await names(ctx)).toEqual([]);
      for (const asked of [await read(ctx), await click(ctx)]) {
        expect(asked).toMatchObject({ type: "result", output: { isError: true } });
      }
    }
    expect(sent).toEqual([]);
  });

  test.each([false, true])("the first look of each task asks, every act asks (its own computer: %p)", async (own) => {
    const { read, click, approve, sent } = await pc({ own });
    const computer = own ? null : PC;
    const ctx = await runOf(f.owner.id);
    const first = await read(ctx, computer);
    expect(first).toMatchObject({
      type: "approval",
      approval: { approvers: { userIds: [f.owner.id], required: true } },
    });
    expect(sent).toEqual([]);
    expect((await approve(ctx, first)).isError).toBeUndefined();
    expect(sent).toMatchObject([{ op: "desktop.look", grant: { approved: true } }]);
    // Looking again in this task: no card. Acting: always one.
    expect(await read(ctx, computer)).toMatchObject({ type: "result" });
    expect(sent.at(-1)).toMatchObject({ op: "desktop.look", grant: { approved: false } });
    for (let i = 0; i < 2; i++) {
      const asked = await click(ctx, computer);
      expect(asked).toMatchObject({ type: "approval", approval: { approveAlways: null } });
      expect((await approve(ctx, asked)).isError).toBeUndefined();
      expect(sent.at(-1)).toMatchObject({ op: "desktop.act", grant: { approved: true } });
    }
    // The next task starts over.
    expect((await read(await runOf(f.owner.id), computer)).type).toBe("approval");
  });

  test("neither “Nunca perguntar” nor “Aprovar sempre” lifts a card", async () => {
    const { tools, read, click, invoke, sent } = await pc();
    const ctx = await runOf(f.owner.id);
    const def = (await tools.list(ctx)).find((t) => t.name === "desktop_do");
    const input = { computer: PC, steps: [{ do: "click", target: "e1" }] };
    expect(await rememberKinds(def as never, input, { kind: "person", personId: f.owner.id }, "risky")).toEqual([]);
    for (const tool of ["desktop_do", "desktop_read"]) {
      await f.db.insert(schema.approvalRules).values({
        orgId: f.org.id,
        agentId: f.agent.id,
        connectionId: null,
        tool,
        action: "",
        createdByUserId: f.owner.id,
      });
    }
    expect((await click(ctx)).type).toBe("approval");
    await f.db.update(schema.agents).set({ approvalsLevel: "never" }).where(eq(schema.agents.id, f.agent.id));
    const next = await runOf(f.owner.id);
    expect((await read(next)).type).toBe("approval");
    const steps = [{ do: "click", target: "Importar" }];
    expect((await invoke(next, "desktop_do", { steps, why: WHY, computer: PC })).type).toBe("approval");
    expect(sent).toEqual([]);
  });

  test("a press with its own card names the program and the button, alone, and reaches the computer so", async () => {
    const { tools, invoke, approve, sent } = await pc();
    const ctx = await runOf(f.owner.id);
    const confirm = { what: "button", program: "contabil.exe", button: "Gravar" };
    const ask = (over: Record<string, unknown>) =>
      invoke(ctx, "desktop_do", { steps: [{ do: "click", target: "e1" }], why: WHY, computer: PC, confirm, ...over });
    const two = { steps: ["e1", "e2"].map((target) => ({ do: "click", target })) };
    for (const wrong of [two, { confirm: { what: "button", program: "contabil.exe" } }, { confirm: {} }]) {
      expect(await ask(wrong)).toMatchObject({ type: "result", output: { isError: true } });
    }
    const looked = await approve(ctx, await invoke(ctx, "desktop_read", { why: WHY, computer: PC }));
    expect(looked.isError).toBeUndefined();
    const asked = await ask({});
    expect(asked).toMatchObject({
      type: "approval",
      approval: { title: 'Press "Gravar" in contabil.exe', approveAlways: null, params: { confirm } },
    });
    await approve(ctx, asked);
    expect(sent.at(-1)).toMatchObject({ op: "desktop.act", grant: { approved: true, confirm } });
    // Another button is another card: this yes covers no other call.
    expect((await ask({ confirm: { ...confirm, button: "Excluir" } })).type).toBe("approval");
    const def = (await tools.list(ctx)).find((t) => t.name === "desktop_do");
    expect(JSON.stringify(def?.inputSchema)).toContain("unknown_field");
  });

  test("another person's yes isn't its owner's", async () => {
    const { read, approve, sent } = await pc();
    const admin = await addMember(f.db, f.org.id, "admin", "Outra Admin");
    const ctx = await runOf(f.owner.id);
    expect((await approve(ctx, await read(ctx), admin.id)).isError).toBe(true);
    expect((await read(ctx)).type).toBe("approval");
    expect(sent).toEqual([]);
  });

  test("the computer's own refusal reaches the agent as said, never as a switch to turn on", async () => {
    const { read, approve, state } = await pc();
    for (const [code, words] of [
      ["user_interrupted", "Stopped: the person at this computer used the mouse or the keyboard."],
      ["desktop_busy", "Beto is using this computer's screen."],
      ["desktop_unavailable", "The screen is locked"],
    ] as const) {
      state.fail = new MachineRequestError(code, words);
      const ctx = await runOf(f.owner.id);
      const output = await approve(ctx, await read(ctx));
      expect(output.isError).toBe(true);
      expect(output.content).toContain(words);
      expect(output.data?.toolOff).toBeUndefined();
    }
  });

  test("an agent with a desktop of its own keeps reading it with no card", async () => {
    const { read, statuses, sent } = await pc();
    const box = await pairMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, { name: "Box" });
    const access = { folders: [], tools: { claude: false, codex: false, commands: true, desktop: true } };
    await f.db
      .update(schema.machines)
      .set({ kind: "connected", os: "linux", access: access as never })
      .where(eq(schema.machines.id, box.machineId));
    await f.db.update(schema.agents).set({ machineId: box.machineId }).where(eq(schema.agents.id, f.agent.id));
    statuses.set(box.machineId, {
      ...(statuses.values().next().value as MachineStatus),
      id: box.machineId,
      name: "Box",
      os: "linux",
      executors: { desktopUse: { available: true } },
      access,
    });
    const ctx = await runOf(f.owner.id);
    expect(await read(ctx, null)).toMatchObject({ type: "result" });
    expect(sent).toMatchObject([{ op: "desktop.look" }]);
    expect(sent[0]).not.toHaveProperty("grant");
    expect((await read(ctx)).type).toBe("approval");
  });
});
