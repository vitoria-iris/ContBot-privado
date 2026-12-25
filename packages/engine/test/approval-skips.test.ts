import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@contobot/db";
import {
  floorCategory,
  getOrgSettings,
  getSkipState,
  grantScopes,
  insertMessage,
  openDm,
  setSkip,
  setSkipAllowed,
  setWorkspaceApprovalsLevel,
  type ToolContext,
  type ToolDefinition,
  type ToolSource,
  updateAgent,
} from "../src";
import { updateGuardrailPolicies } from "../src/guardrails";
import { addMember, type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

/** A card still waiting answers a repeat of its exact call, so a test that expects a second card changes its arguments. */
const WHY = "The customer asked for this twice today and the order is already closed on our side.";
const CONNECTION = "00000000-0000-4000-8000-0000000000aa";

const tool = (name: string, extra: Partial<ToolDefinition> = {}): ToolDefinition => ({
  name,
  description: name,
  inputSchema: { type: "object", properties: { id: { type: "string" }, slugs: { type: "array" } } },
  scope: "shop:things.write",
  connectionId: CONNECTION,
  connectorLabel: "Shop",
  sensitive: true,
  execute: async () => ({ content: "done" }),
  ...extra,
});

const SEND = tool("shop_send_message");
const DELETE = tool("shop_delete_customer");
const PAY = tool("shop_pay_invoice");
const LOGIN = tool("shop_reset_password");
const SECURITY = tool("shop_invite_member");
const MERGE = tool("shop_merge_branch");
const MARKED = tool("shop_send_notice", { alwaysAsk: true });
const EXECUTOR = tool("shop_execute", {
  actions: (input) => (Array.isArray(input.slugs) ? input.slugs.map(String) : null),
});

const shop: ToolSource = {
  name: "shop",
  tools: async () => [SEND, DELETE, PAY, LOGIN, SECURITY, MERGE, MARKED, EXECUTOR],
};

async function world() {
  f = await setup({ toolSources: [shop] });
  await grantScopes(f.db, f.org.id, f.agent.id, [{ connectionId: null, scope: "*" }]);
  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  return { dm };
}

/** A person's run in `channelId`. */
async function runIn(channelId: string, userId = f.owner.id): Promise<ToolContext> {
  const trigger = await insertMessage(f.db, {
    orgId: f.org.id,
    channelId,
    author: { type: "person", userId },
    body: "hi",
  });
  const [run] = await f.db
    .insert(schema.agentRuns)
    .values({
      orgId: f.org.id,
      agentId: f.agent.id,
      channelId,
      threadRootId: trigger.id,
      triggerMessageId: trigger.id,
      trigger: "dm",
      hop: 1,
    })
    .returning();
  if (!run) throw new Error("no run");
  return {
    db: f.db,
    orgId: f.org.id,
    agentId: f.agent.id,
    runId: run.id,
    channelId,
    threadRootId: run.threadRootId,
    triggerMessageId: run.triggerMessageId,
  };
}

async function outcome(ctx: ToolContext, t: ToolDefinition, input: Record<string, unknown> = { id: "1", why: WHY }) {
  if (!f.tools) throw new Error("no tools");
  const result = await f.tools.invoke(ctx, { toolUseId: `tu_${crypto.randomUUID()}`, name: t.name, input });
  if (result.type === "approval") return "asked";
  if (result.type !== "result") return result.type;
  return result.output.isError ? result.output.content : "ran";
}

const turnOn = async (channelId: string) => {
  await setSkipAllowed(f.db, f.owner.id, f.org.id, true);
  await setSkip(f.db, f.owner.id, f.org.id, channelId, true);
};

describe("the floor", () => {
  test("by the names of what runs", () => {
    expect(floorCategory(["GMAIL_DELETE_MESSAGE"], {})).toBe("delete");
    expect(floorCategory(["STRIPE_CREATE_REFUND"], {})).toBe("pay");
    expect(floorCategory(["GITHUB_CREATE_SECRET"], {})).toBe("credentials");
    expect(floorCategory(["GOOGLEDRIVE_ADD_FILE_SHARING_PREFERENCE"], {})).toBe("security");
    expect(floorCategory(["desktop_do"], {})).toBe("opaque");
    expect(floorCategory(["manage_thing"], { action: "delete" })).toBe("delete");
    expect(floorCategory(["GMAIL_SEND_EMAIL", "shop:things.write"], {})).toBeNull();
    expect(floorCategory(["GITHUB_CREATE_ISSUE"], {})).toBeNull();
  });
});

describe("skipping approvals", () => {
  test("off by default in a team's workspace, and only an administrator turns it on", async () => {
    const { dm } = await world();
    expect((await getOrgSettings(f.db, f.owner.id, f.org.id)).skipApprovals).toBe(false);
    expect(await getSkipState(f.db, f.owner.id, f.org.id, dm.id)).toMatchObject({
      available: false,
      reason: "off_by_admin",
    });
    expect(await setSkip(f.db, f.owner.id, f.org.id, dm.id, true).catch((e) => e.code)).toBe(
      "approvals.skip_off_by_admin",
    );
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    expect(await setSkipAllowed(f.db, bia.id, f.org.id, true).catch((e) => e.code)).toBe("forbidden");
  });

  test("what was asked passes, the floor still asks, and the step and the audit say it was skipped", async () => {
    const { dm } = await world();
    const ctx = await runIn(dm.id);
    expect(await outcome(ctx, SEND)).toBe("asked");
    await turnOn(dm.id);
    expect(await outcome(await runIn(dm.id), SEND, { id: "1" })).toBe("ran");
    const again = await runIn(dm.id);
    for (const t of [DELETE, PAY, LOGIN, SECURITY, MERGE, MARKED]) {
      expect({ name: t.name, got: await outcome(again, t) }).toEqual({ name: t.name, got: "asked" });
    }
    expect(await outcome(again, EXECUTOR, { slugs: ["GMAIL_SEND_EMAIL"], why: WHY })).toBe("ran");
    expect(await outcome(again, EXECUTOR, { slugs: ["GMAIL_DELETE_MESSAGE"], why: WHY })).toBe("asked");
    // A credential in the arguments keeps the card, whatever the tool.
    expect(await outcome(again, SEND, { id: `ghp_${"abcdefghijklmnopqrstuvwxyz0123456789"}`, why: WHY })).toBe("asked");

    const [step] = await f.db
      .select({ data: schema.agentRunSteps.data })
      .from(schema.agentRunSteps)
      .where(and(eq(schema.agentRunSteps.runId, again.runId), eq(schema.agentRunSteps.kind, "tool_result")));
    expect(step?.data).toMatchObject({ autoApproved: { skipped: true } });
    const rows = await f.db
      .select({ details: schema.auditLog.details })
      .from(schema.auditLog)
      .where(and(eq(schema.auditLog.action, "tool.call"), eq(schema.auditLog.targetId, SEND.name)));
    expect(rows.some((r) => (r.details as { approvalsSkipped?: boolean }).approvalsSkipped)).toBe(true);
  });

  test("turning it off, the admin's switch and an agent set to always ask bring the card back", async () => {
    const { dm } = await world();
    await turnOn(dm.id);
    await setSkip(f.db, f.owner.id, f.org.id, dm.id, false);
    expect(await outcome(await runIn(dm.id), SEND)).toBe("asked");

    await setSkip(f.db, f.owner.id, f.org.id, dm.id, true);
    await setSkipAllowed(f.db, f.owner.id, f.org.id, false);
    expect(await f.db.select().from(schema.approvalSkips)).toEqual([]);
    await setSkipAllowed(f.db, f.owner.id, f.org.id, true);
    // Turning the switch back on brings no conversation back.
    expect((await getSkipState(f.db, f.owner.id, f.org.id, dm.id)).on).toBe(false);

    await setSkip(f.db, f.owner.id, f.org.id, dm.id, true);
    await updateAgent(f.db, f.owner.id, f.org.id, f.agent.id, { approvalsLevel: "always" });
    expect(await outcome(await runIn(dm.id), SEND, { id: "2", why: WHY })).toBe("asked");
    expect(await getSkipState(f.db, f.owner.id, f.org.id, dm.id)).toMatchObject({ on: false, reason: "asks_always" });
  });

  test("only in that conversation, only for who decides the agent's approvals", async () => {
    const { dm } = await world();
    await turnOn(dm.id);
    expect(await outcome(await runIn(f.general.id), SEND)).toBe("asked");
    const bia = await addMember(f.db, f.org.id, "member", "bia");
    const theirs = await openDm(f.db, bia.id, f.org.id, { agentId: f.agent.id });
    expect(await getSkipState(f.db, bia.id, f.org.id, theirs.id)).toMatchObject({ reason: "not_decider" });
    expect(await outcome(await runIn(theirs.id, bia.id), SEND, { id: "2", why: WHY })).toBe("asked");
    expect(await setSkip(f.db, f.owner.id, f.org.id, f.general.id, true).catch((e) => e.name)).toBe("NotFoundError");
  });

  test("the workspace's own rules still ask", async () => {
    const { dm } = await world();
    await turnOn(dm.id);
    await updateGuardrailPolicies(f.db, f.owner.id, f.org.id, {
      dlp: { mode: "approve", customTerms: ["projeto-x"] },
    });
    expect(await outcome(await runIn(dm.id), SEND, { id: "projeto-x", why: WHY })).toBe("asked");
  });

  test("on by default in a personal workspace", async () => {
    const { dm } = await world();
    await f.db
      .insert(schema.organizationSettings)
      .values({ orgId: f.org.id, mode: "personal" })
      .onConflictDoUpdate({ target: schema.organizationSettings.orgId, set: { mode: "personal" } });
    await setWorkspaceApprovalsLevel(f.db, f.owner.id, f.org.id, "risky");
    expect((await getSkipState(f.db, f.owner.id, f.org.id, dm.id)).available).toBe(true);
  });
});
