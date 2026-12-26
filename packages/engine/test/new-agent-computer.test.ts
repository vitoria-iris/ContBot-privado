import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { and, eq, schema } from "@contobot/db";
import {
  BUSINESS_TEMPLATES,
  createAgent,
  deleteMachine,
  NEW_AGENT_DEFAULTS,
  setAgentComputerRequired,
  useTeamTemplate,
  withAgentComputer,
} from "../src";
import { setWorkspaceComputers } from "../src/machines";
import { addMember, type Fixture, setup } from "./fixtures";
import { pairMachine } from "./machine-fixtures";

/** Every new agent works on a computer someone chose (docs/adr/doug-0228-new-agent-computer.md). */
let f: Fixture;
beforeEach(async () => {
  f = await setup({ rightHand: true });
  setAgentComputerRequired(true);
});
afterEach(async () => {
  setAgentComputerRequired(false);
  setWorkspaceComputers(false);
  await f.close();
});

const make = async (handle: string, userId = f.owner.id) =>
  createAgent(f.db, userId, f.org.id, { name: handle.toUpperCase(), handle, ownerUserId: userId }, NEW_AGENT_DEFAULTS);
const pair = async (name: string, userId = f.owner.id) =>
  (await pairMachine({ db: f.db, pubsub: f.pubsub }, userId, f.org.id, { name, hostname: name })).machineId;
const homeOf = async (id: string) =>
  (await f.db.select().from(schema.agents).where(eq(schema.agents.id, id)))[0]?.machineId;
const agentCount = async () =>
  (await f.db.select({ id: schema.agents.id }).from(schema.agents).where(eq(schema.agents.orgId, f.org.id))).length;

describe("creating an agent", () => {
  test("with no computer: refused, nothing is made", async () => {
    const before = await agentCount();
    await expect(make("ana")).rejects.toMatchObject({ code: "agent.no_computer" });
    expect(await agentCount()).toBe(before);
  });

  test("with a single one: it is taken, said or not (an app from before this)", async () => {
    const pc = await pair("pc");
    expect(await homeOf((await make("ana")).id)).toBe(pc);
    expect(await homeOf((await withAgentComputer(pc, () => make("bia"))).id)).toBe(pc);
  });

  test("with several: one has to be chosen, and the agent works on it", async () => {
    await pair("pc");
    const other = await pair("notebook");
    await expect(make("ana")).rejects.toMatchObject({ code: "agent.computer_required" });
    expect(await homeOf((await withAgentComputer(other, () => make("ana"))).id)).toBe(other);
  });

  test("one that was disconnected, or isn't there, is refused", async () => {
    const pc = await pair("pc");
    await pair("notebook");
    await deleteMachine({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, pc);
    await expect(withAgentComputer(pc, () => make("ana"))).rejects.toMatchObject({ code: "machine.not_found" });
  });

  test("a member takes only a computer of their own", async () => {
    const owners = await pair("pc");
    const member = await addMember(f.db, f.org.id, "member");
    await expect(withAgentComputer(owners, () => make("ana", member.id))).rejects.toMatchObject({
      code: "machine.forbidden",
    });
    await expect(make("ana", member.id)).rejects.toMatchObject({ code: "agent.no_computer" });
  });

  test("the workspace's own computer still on its way takes it when it connects", async () => {
    setWorkspaceComputers(true);
    expect(await homeOf((await make("ana")).id)).toBeNull();
  });
});

describe("a ready-made team", () => {
  test("with no computer: refused before anything is made", async () => {
    const before = await agentCount();
    await expect(
      useTeamTemplate({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, BUSINESS_TEMPLATES[0], "pt-BR", {
        basic: true,
      }),
    ).rejects.toMatchObject({ code: "agent.no_computer" });
    expect(await agentCount()).toBe(before);
  });

  test("every agent of it works on the computer chosen", async () => {
    await pair("pc");
    const other = await pair("notebook");
    await withAgentComputer(other, () =>
      useTeamTemplate({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, BUSINESS_TEMPLATES[0], "pt-BR", {
        basic: true,
      }),
    );
    const made = await f.db
      .select()
      .from(schema.agents)
      .where(and(eq(schema.agents.orgId, f.org.id), eq(schema.agents.machineId, other)));
    expect(made.length).toBeGreaterThan(1);
  });
});
