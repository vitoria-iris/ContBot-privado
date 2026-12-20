import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { type Database, EXTRA_COLUMNS, rowsOf, schema, sql } from "../src";
import { createTestDatabase } from "./pglite";

let db: Database;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await createTestDatabase());
});
afterEach(() => close());

async function seedOrg(suffix = crypto.randomUUID().slice(0, 8)) {
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: `Acme ${suffix}` })
    .returning();
  if (!org) throw new Error("no org");
  const [agent] = await db
    .insert(schema.agents)
    .values({ orgId: org.id, name: `Dev ${suffix}`, handle: `dev-${suffix}`, model: "claude-sonnet-5-5" })
    .returning();
  if (!agent) throw new Error("no agent");
  const [channel] = await db
    .insert(schema.channels)
    .values({ orgId: org.id, name: `general-${suffix}` })
    .returning();
  if (!channel) throw new Error("no channel");
  return { org, agent, channel };
}

const snapshot = async (orgId: string, agentId: string, channelId: string, threadRootId = crypto.randomUUID()) =>
  db.insert(schema.promptSnapshots).values({
    orgId,
    agentId,
    channelId,
    threadRootId,
    epoch: "e1",
    sections: { org: { text: "Org", sha256: "abc" } },
  });

const count = async () =>
  Number(rowsOf<{ n: number }>(await db.execute(sql`select count(*)::int as n from prompt_snapshots`))[0]?.n);

describe("prompt_snapshots", () => {
  test("EXTRA_COLUMNS creates it idempotently with all columns NOT NULL and the composite key", async () => {
    for (const statement of EXTRA_COLUMNS) await db.execute(sql.raw(statement));
    const columns = rowsOf<{ column_name: string; is_nullable: string }>(
      await db.execute(sql`
        select column_name, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'prompt_snapshots' order by ordinal_position`),
    );
    expect(columns).toEqual([
      { column_name: "org_id", is_nullable: "NO" },
      { column_name: "agent_id", is_nullable: "NO" },
      { column_name: "channel_id", is_nullable: "NO" },
      { column_name: "thread_root_id", is_nullable: "NO" },
      { column_name: "epoch", is_nullable: "NO" },
      { column_name: "sections", is_nullable: "NO" },
      { column_name: "created_at", is_nullable: "NO" },
    ]);
    const key = rowsOf<{ name: string }>(
      await db.execute(sql`
        select a.attname as name
        from pg_index i
        join unnest(i.indkey::int2[]) with ordinality as k(attnum, ord) on true
        join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
        where i.indrelid = 'prompt_snapshots'::regclass and i.indisprimary
        order by k.ord`),
    );
    expect(key.map((c) => c.name)).toEqual(["org_id", "agent_id", "channel_id", "thread_root_id"]);
  });

  test("rejects duplicates of the composite key and keeps organizations apart", async () => {
    const a = await seedOrg("a");
    const b = await seedOrg("b");
    const threadRootId = crypto.randomUUID();
    await snapshot(a.org.id, a.agent.id, a.channel.id, threadRootId);
    await expect(Promise.resolve(snapshot(a.org.id, a.agent.id, a.channel.id, threadRootId))).rejects.toThrow();
    // Same ids of an agent and channel that belong to another workspace are rejected by the composite foreign keys.
    await expect(Promise.resolve(snapshot(a.org.id, b.agent.id, a.channel.id))).rejects.toThrow();
    await expect(Promise.resolve(snapshot(a.org.id, a.agent.id, b.channel.id))).rejects.toThrow();
    // The same thread id in another workspace has its own snapshot.
    await snapshot(b.org.id, b.agent.id, b.channel.id, threadRootId);
    expect(await count()).toBe(2);
  });

  test("cascades with the organization, the agent and the channel", async () => {
    const byOrg = await seedOrg("org");
    await snapshot(byOrg.org.id, byOrg.agent.id, byOrg.channel.id);
    await db.delete(schema.organizations).where(sql`${schema.organizations.id} = ${byOrg.org.id}::uuid`);
    expect(await count()).toBe(0);

    const byAgent = await seedOrg("agent");
    await snapshot(byAgent.org.id, byAgent.agent.id, byAgent.channel.id);
    await db.delete(schema.agents).where(sql`${schema.agents.id} = ${byAgent.agent.id}::uuid`);
    expect(await count()).toBe(0);

    const byChannel = await seedOrg("channel");
    await snapshot(byChannel.org.id, byChannel.agent.id, byChannel.channel.id);
    await db.delete(schema.channels).where(sql`${schema.channels.id} = ${byChannel.channel.id}::uuid`);
    expect(await count()).toBe(0);
  });
});
