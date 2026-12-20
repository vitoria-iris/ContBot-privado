import { afterEach, describe, expect, test } from "bun:test";
import { ACCOUNTS_PROTOCOL } from "@contobot/adapters";
import { eq, schema } from "@contobot/db";
import { releaseAccountAgents } from "../src";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/*
 * An account's "Agentes" (docs/adr/doug-0175-ai-accounts-without-api-keys.md, decision 3): unchecking an agent takes
 * it off the account, to its computer's own sign-in or the API, after a preview that changes nothing.
 */
let f: Fixture | undefined;
afterEach(async () => {
  await f?.close();
  f = undefined;
});

const ANAS = "0193dddd-0000-4000-8000-0000000000a1";

async function world() {
  const fx = await setup();
  f = fx;
  const { machineId } = await pairMachine({ db: fx.db, pubsub: fx.pubsub }, fx.owner.id, fx.org.id, {
    name: "mac",
    protocol: ACCOUNTS_PROTOCOL,
    exec: true,
  });
  await fx.db.insert(schema.machineAccounts).values({
    id: ANAS,
    orgId: fx.org.id,
    machineId,
    kind: "claude_code",
    label: "Claude",
    status: "active",
    createdBy: fx.owner.id,
    shared: true,
  });
  await fx.db
    .update(schema.agents)
    .set({ machineId, brain: "claude_code", brainAccountId: ANAS })
    .where(eq(schema.agents.id, fx.agent.id));
  const row = async () => {
    const [r] = await fx.db.select().from(schema.agents).where(eq(schema.agents.id, fx.agent.id));
    if (!r) throw new Error("no agent");
    return r;
  };
  return { fx, deps: { db: fx.db }, row };
}

describe("releaseAccountAgents", () => {
  test("a preview says where the agent goes and changes nothing; the release moves it and is audited", async () => {
    const { fx, deps, row } = await world();
    const preview = await releaseAccountAgents(deps, fx.owner.id, fx.org.id, ANAS, {
      agentIds: [fx.agent.id],
      preview: true,
    });
    // The computer is its owner's: the agent goes back to the computer's own sign-in.
    expect(preview).toEqual([{ agentId: fx.agent.id, status: "moved", to: { kind: "own" } }]);
    expect(await row()).toMatchObject({ brainAccountId: ANAS, brain: "claude_code" });

    const done = await releaseAccountAgents(deps, fx.owner.id, fx.org.id, ANAS, { agentIds: [fx.agent.id] });
    expect(done).toEqual(preview);
    expect(await row()).toMatchObject({ brainAccountId: null, brain: "claude_code" });
    const audits = await fx.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "agent.brain"));
    expect(audits[0]).toMatchObject({
      targetId: fx.agent.id,
      details: { from: { account: ANAS }, to: { account: null }, via: "account" },
    });
  });

  test("someone who owns neither the account nor the agent changes nothing; an agent elsewhere is skipped", async () => {
    const { fx, deps, row } = await world();
    const bia = await addMember(fx.db, fx.org.id, "member", "bia");
    expect(await releaseAccountAgents(deps, bia.id, fx.org.id, ANAS, { agentIds: [fx.agent.id] })).toEqual([
      { agentId: fx.agent.id, status: "skipped", reason: "not_allowed" },
    ]);
    expect(await row()).toMatchObject({ brainAccountId: ANAS });

    await fx.db.update(schema.agents).set({ brainAccountId: null }).where(eq(schema.agents.id, fx.agent.id));
    expect(await releaseAccountAgents(deps, fx.owner.id, fx.org.id, ANAS, { agentIds: [fx.agent.id] })).toEqual([
      { agentId: fx.agent.id, status: "skipped", reason: "not_on_account" },
    ]);
  });

  test("an account that isn't listed is not found", async () => {
    const { fx, deps } = await world();
    await fx.db.update(schema.machineAccounts).set({ status: "removing" }).where(eq(schema.machineAccounts.id, ANAS));
    const error = await releaseAccountAgents(deps, fx.owner.id, fx.org.id, ANAS, { agentIds: [] }).catch((e) => e);
    expect(error.code).toBe("account.not_found");
  });
});
