import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import {
  type ConnectorDeps,
  connectCustomServer,
  connectorGrantValidator,
  createApiKeyConnection,
  createConnectorToolSource,
  pendingConnectors,
  saveCustomTools,
  setAgentScopes,
  type ToolContext,
  type UnlistedWhy,
} from "../src";
import { fakeGithubMcp } from "./fake-mcp";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  await f?.close();
});

const ctxOf = (fx: Fixture): ToolContext => ({
  db: fx.db,
  orgId: fx.org.id,
  agentId: fx.agent.id,
  runId: "",
  channelId: fx.general.id,
  threadRootId: "",
  triggerMessageId: "",
});

/** The run's listing through the real connector source, then what the prompt says of each connection it lacks. */
async function heldReasons(deps: ConnectorDeps) {
  const unlisted = new Map<string, UnlistedWhy>();
  const ctx = { ...ctxOf(f), unlistedConnection: (id: string, why: UnlistedWhy) => unlisted.set(id, why) };
  const tools = await createConnectorToolSource(deps).tools(ctx);
  const pending = await pendingConnectors(f.db, f.org.id, new Set(tools.map((t) => t.name)), f.agent.id, {
    unlisted,
  });
  return { tools, unlisted, pending };
}

describe("a granted connection whose tools never reach the run says which switch is missing", () => {
  test("GitHub through the App with no installation: the App, not the agent's access", async () => {
    f = await setup();
    const mcp = fakeGithubMcp();
    const deps: ConnectorDeps = {
      db: f.db,
      keyWrappers: [f.keyWrapper],
      publicUrl: "https://chat.example.com",
      connect: mcp.connect,
    };
    const c = await createApiKeyConnection(deps, f.owner.id, f.org.id, {
      connector: "github",
      apiKey: "ghp_fake_000000",
    });
    await setAgentScopes(
      f.db,
      f.owner.id,
      f.org.id,
      f.agent.id,
      [{ connectionId: c.id, scope: "github:pr.read" }],
      connectorGrantValidator,
    );
    expect((await heldReasons(deps)).pending).toEqual([]);
    // Now through the App, which this server has no installation (nor App) to list with.
    await f.db
      .update(schema.connectorConnections)
      .set({ authType: "github_app", updatedAt: new Date() })
      .where(eq(schema.connectorConnections.id, c.id));
    const { tools, unlisted, pending } = await heldReasons(deps);
    expect(tools).toEqual([]);
    expect(unlisted.get(c.id)).toBe("github_app");
    expect(pending).toHaveLength(1);
    expect(pending[0]?.reason).toContain(
      "connected and yours, but the workspace's GitHub App has no working installation",
    );
    expect(pending[0]?.reason).not.toContain("not enabled");
  });

  test("an MCP server by address that fails to list: the server, not the agent's access", async () => {
    f = await setup();
    const mcp = fakeGithubMcp();
    const deps: ConnectorDeps = {
      db: f.db,
      keyWrappers: [f.keyWrapper],
      publicUrl: "https://chat.example.com",
      resolveHost: async () => ["93.184.216.34"],
      connect: mcp.connect,
    };
    const started = await connectCustomServer(deps, f.owner.id, f.org.id, {
      serverUrl: "https://mcp.example.com/mcp",
      apiKey: "fake_key_000000",
      label: "tickets",
    });
    if (started.status !== "connected") throw new Error(`expected connected, got ${started.status}`);
    const connection = started.server;
    // A server by address offers nothing until an admin says what each tool does.
    await saveCustomTools(deps, f.owner.id, f.org.id, connection.id, {
      label: "tickets",
      tools: connection.tools.map((t) => ({ name: t.name, access: "approval" as const, label: t.name })),
    });
    const listed = await heldReasons(deps);
    expect(listed.pending).toEqual([]);
    // Listed, but the run's policy refused them (a routine's run): that, not access.
    const [ruled] = await pendingConnectors(f.db, f.org.id, new Set(), f.agent.id, {
      heldBack: listed.tools.map((t) => t.name),
    });
    expect(ruled?.reason).toContain("connected and yours, but this run may not use them");
    const down: ConnectorDeps = {
      ...deps,
      connect: async () => {
        throw new Error("connection refused");
      },
    };
    const { tools, unlisted, pending } = await heldReasons(down);
    expect(tools).toEqual([]);
    expect(unlisted.has(connection.id)).toBe(false);
    expect(pending.map((p) => p.label)).toEqual(["tickets"]);
    expect(pending[0]?.reason).toContain("its server isn't answering");
    // Taken off the agent, the same failure reads as access, which is what its page shows then.
    await f.db.delete(schema.agentScopes).where(eq(schema.agentScopes.connectionId, connection.id));
    expect((await heldReasons(down)).pending[0]?.reason).toContain("the tools were not enabled for you");
  });
});
