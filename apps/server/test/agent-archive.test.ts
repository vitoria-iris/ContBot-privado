import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

// Archiving an agent with its outstanding work decided (docs/adr/doug-0209-archive-agent-dependencies.md).
let t: TestServer | undefined;
afterEach(async () => {
  const current = t;
  t = undefined;
  await current?.close();
});

test("the dependencies, the refusal without decisions and the archive with them", async () => {
  t = await createTestServer();
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, agentId, channelId } = await seedOrg(owner);
  const api = (path: string, init?: Parameters<typeof owner>[1]) =>
    owner(`/api/app/organizations/${orgId}${path}`, init);
  await t.db
    .update(schema.channels)
    .set({ leadMode: "agent", leadAgentId: agentId })
    .where(eq(schema.channels.id, channelId));

  const read = await api(`/agents/${agentId}/archive-dependencies`);
  expect(read.status).toBe(200);
  const deps = (await read.json()) as { revision: string; channels: { id: string; lead: boolean }[] };
  expect(deps.channels).toEqual([expect.objectContaining({ id: channelId, lead: true })]);

  // The old way out, and a plan that leaves the group out, archive nothing.
  const plain = await api(`/agents/${agentId}`, { method: "DELETE" });
  expect(plain.status).toBe(409);
  expect(await plain.json()).toMatchObject({
    error: { code: "agent.dependencies_required", params: { groups: ["channels"] } },
  });
  const undecided = await api(`/agents/${agentId}/archive`, { json: { revision: deps.revision } });
  expect(undecided.status).toBe(409);

  const done = await api(`/agents/${agentId}/archive`, { json: { revision: deps.revision, channels: null } });
  expect(done.status).toBe(204);
  const [agent] = await t.db.select().from(schema.agents).where(eq(schema.agents.id, agentId));
  expect(agent?.archivedAt).not.toBeNull();
  const [room] = await t.db.select().from(schema.channels).where(eq(schema.channels.id, channelId));
  expect(room?.leadAgentId).toBeNull();
});
