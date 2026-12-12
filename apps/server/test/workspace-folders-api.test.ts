import { afterEach, beforeEach, expect, test } from "bun:test";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

// The workspace's folders, QGs (docs/adr/doug-0172-workspace-folders.md), through the app's API.

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
});
afterEach(() => t.close());

interface Tree {
  folders: { id: string; parentId: string | null; name: string; color: string | null; position: number }[];
  items: { kind: string; itemId: string; folderId: string; position: number }[];
}

test("the owner builds the tree and reads it back; another workspace's people can't touch it", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId, channelId } = await seedOrg(owner);
  const org = `/api/app/organizations/${orgId}`;

  const created = await owner(`${org}/folders`, { json: { name: "QG Design", color: "#7B49D6" } });
  expect(created.status).toBe(201);
  const qg = (await created.json()) as { id: string; color: string };
  expect(qg.color).toBe("#7b49d6");
  const sub = (await (await owner(`${org}/folders`, { json: { name: "Arte", parentId: qg.id } })).json()) as {
    id: string;
  };

  const placed = await owner(`${org}/folders/items`, {
    method: "PUT",
    json: { kind: "channel", itemId: channelId, folderId: qg.id },
  });
  expect(placed.status).toBe(204);
  const renamed = await owner(`${org}/folders/${sub.id}`, { method: "PATCH", json: { name: "Arte e Marca" } });
  expect(renamed.status).toBe(200);

  const tree = (await (await owner(`${org}/folders`)).json()) as Tree;
  expect(tree.folders.map((f) => [f.name, f.parentId])).toEqual([
    ["QG Design", null],
    ["Arte e Marca", qg.id],
  ]);
  expect(tree.items).toEqual([{ kind: "channel", itemId: channelId, folderId: qg.id, position: 0 }]);

  // Archived: gone from the tree, its folder up a level, the channel loose again.
  expect((await owner(`${org}/folders/${qg.id}`, { method: "DELETE" })).status).toBe(204);
  const after = (await (await owner(`${org}/folders`)).json()) as Tree;
  expect(after.folders.map((f) => [f.name, f.parentId])).toEqual([["Arte e Marca", null]]);
  expect(after.items).toEqual([]);

  const stranger = browser(t);
  await signUp(stranger, "stranger@example.com");
  expect((await stranger(`${org}/folders`)).status).toBe(403);
  expect((await stranger(`${org}/folders`, { json: { name: "Invasão" } })).status).toBe(403);
});

test("a bad color or an empty name is refused before anything is written", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const org = `/api/app/organizations/${orgId}`;
  expect((await owner(`${org}/folders`, { json: { name: "Cor", color: "roxo" } })).status).toBe(400);
  expect((await owner(`${org}/folders`, { json: { name: "" } })).status).toBe(400);
  expect(((await (await owner(`${org}/folders`)).json()) as Tree).folders).toEqual([]);
});
