import { afterEach, beforeEach, expect, test } from "bun:test";
import { orgTopic } from "@contobot/adapters";
import {
  archiveWorkspaceFolder,
  ConflictError,
  createChannel,
  createWorkspaceFolder,
  ForbiddenError,
  getWorkspaceFolderTree,
  NotFoundError,
  placeWorkspaceFolderItem,
  updateWorkspaceFolder,
  ValidationError,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

// The workspace's folders, QGs (docs/adr/doug-0172-workspace-folders.md).

let f: Fixture;
beforeEach(async () => {
  f = await setup();
});
afterEach(() => f.close());

/** The tree as names: each folder with its parent's name and what it holds, as kind:id. */
async function shape(userId = f.owner.id) {
  const tree = await getWorkspaceFolderTree(f.db, userId, f.org.id);
  const name = new Map(tree.folders.map((x) => [x.id, x.name]));
  return tree.folders.map((x) => ({
    name: x.name,
    in: x.parentId ? (name.get(x.parentId) ?? "?") : null,
    holds: tree.items.filter((i) => i.folderId === x.id).map((i) => `${i.kind}:${i.itemId}`),
  }));
}

test("owners and administrators arrange the tree, every member reads it", async () => {
  const admin = await addMember(f.db, f.org.id, "admin");
  const member = await addMember(f.db, f.org.id, "member");
  await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "QG Design" });
  expect(await shape(member.id)).toEqual([{ name: "QG Design", in: null, holds: [] }]);
  await createWorkspaceFolder(f.db, admin.id, f.org.id, { name: "QG Código" });
  await expect(createWorkspaceFolder(f.db, member.id, f.org.id, { name: "Meu" })).rejects.toBeInstanceOf(
    ForbiddenError,
  );
  expect((await shape(member.id)).map((x) => x.name)).toEqual(["QG Design", "QG Código"]);
});

test("a folder holds agents and channels in order, each in one place, and goes back to the top when taken out", async () => {
  const design = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "QG Design" });
  const code = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "QG Código" });
  const room = await createChannel(f.db, f.owner.id, f.org.id, { name: "contobot-design" });
  const agent = { kind: "agent" as const, itemId: f.agent.id };
  const channel = { kind: "channel" as const, itemId: room.id };
  await placeWorkspaceFolderItem(f.db, f.owner.id, f.org.id, { ...channel, folderId: design.id });
  await placeWorkspaceFolderItem(f.db, f.owner.id, f.org.id, { ...agent, folderId: design.id, position: 0 });
  expect((await shape())[0]?.holds).toEqual([`agent:${f.agent.id}`, `channel:${room.id}`]);
  // Moved to another folder, it leaves the first one.
  await placeWorkspaceFolderItem(f.db, f.owner.id, f.org.id, { ...agent, folderId: code.id });
  expect((await shape()).map((x) => x.holds)).toEqual([[`channel:${room.id}`], [`agent:${f.agent.id}`]]);
  const tree = await getWorkspaceFolderTree(f.db, f.owner.id, f.org.id);
  expect(tree.items.find((i) => i.itemId === room.id)?.position).toBe(0);
  // Null: loose, on the top level.
  await placeWorkspaceFolderItem(f.db, f.owner.id, f.org.id, { ...agent, folderId: null });
  expect((await shape()).map((x) => x.holds)).toEqual([[`channel:${room.id}`], []]);
});

test("only the workspace's own agents and named channels go in, never a DM or a stranger", async () => {
  const design = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "QG Design" });
  await expect(
    placeWorkspaceFolderItem(f.db, f.owner.id, f.org.id, {
      kind: "agent",
      itemId: crypto.randomUUID(),
      folderId: design.id,
    }),
  ).rejects.toBeInstanceOf(NotFoundError);
  await expect(
    placeWorkspaceFolderItem(f.db, f.owner.id, f.org.id, {
      kind: "person" as never,
      itemId: f.agent.id,
      folderId: design.id,
    }),
  ).rejects.toBeInstanceOf(ValidationError);
});

test("names are clean and unique among siblings, ignoring case, and colors are #rrggbb", async () => {
  const design = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "  QG   Design ", color: "#7B49D6" });
  expect(design.name).toBe("QG Design");
  expect(design.color).toBe("#7b49d6");
  await expect(createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "qg design" })).rejects.toBeInstanceOf(
    ConflictError,
  );
  // The same name under another folder is fine.
  await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "QG Design", parentId: design.id });
  await expect(createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: " " })).rejects.toBeInstanceOf(
    ValidationError,
  );
  await expect(
    createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "Cor", color: "roxo" }),
  ).rejects.toBeInstanceOf(ValidationError);
  const renamed = await updateWorkspaceFolder(f.db, f.owner.id, f.org.id, design.id, { name: "Design", color: null });
  expect([renamed.name, renamed.color]).toEqual(["Design", null]);
});

test("folders nest three levels deep and never go inside themselves", async () => {
  const a = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "A" });
  const b = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "B", parentId: a.id });
  const c = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "C", parentId: b.id });
  await expect(createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "D", parentId: c.id })).rejects.toBeInstanceOf(
    ValidationError,
  );
  await expect(updateWorkspaceFolder(f.db, f.owner.id, f.org.id, a.id, { parentId: c.id })).rejects.toBeInstanceOf(
    ValidationError,
  );
  // B with C inside is two levels: it fits under a new top folder, but not under C's sibling one level down.
  const x = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "X" });
  await updateWorkspaceFolder(f.db, f.owner.id, f.org.id, b.id, { parentId: x.id });
  expect(await shape()).toEqual([
    { name: "A", in: null, holds: [] },
    { name: "B", in: "X", holds: [] },
    { name: "C", in: "B", holds: [] },
    { name: "X", in: null, holds: [] },
  ]);
  const y = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "Y", parentId: a.id });
  await expect(updateWorkspaceFolder(f.db, f.owner.id, f.org.id, b.id, { parentId: y.id })).rejects.toBeInstanceOf(
    ValidationError,
  );
});

test("a folder moves among its siblings to the place it is given", async () => {
  const one = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "Um" });
  await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "Dois" });
  await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "Três" });
  await updateWorkspaceFolder(f.db, f.owner.id, f.org.id, one.id, { position: 2 });
  expect((await shape()).map((x) => x.name)).toEqual(["Dois", "Três", "Um"]);
});

test("archiving deletes nothing: what it held goes to the top and its folders go up a level, renamed if taken", async () => {
  const qg = await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "QG" });
  await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "Arte" });
  await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "Arte", parentId: qg.id });
  await placeWorkspaceFolderItem(f.db, f.owner.id, f.org.id, { kind: "agent", itemId: f.agent.id, folderId: qg.id });
  await archiveWorkspaceFolder(f.db, f.owner.id, f.org.id, qg.id);
  expect(await shape()).toEqual([
    { name: "Arte", in: null, holds: [] },
    { name: "Arte (2)", in: null, holds: [] },
  ]);
  await expect(updateWorkspaceFolder(f.db, f.owner.id, f.org.id, qg.id, { name: "Volta" })).rejects.toBeInstanceOf(
    NotFoundError,
  );
});

test("every change tells the workspace, with no names in it", async () => {
  const events: unknown[] = [];
  await f.pubsub.subscribe(orgTopic(f.org.id), (e) => {
    events.push(e);
  });
  await createWorkspaceFolder(f.db, f.owner.id, f.org.id, { name: "Segredo" }, { pubsub: f.pubsub });
  expect(JSON.stringify(events)).toContain("folders.layout");
  expect(JSON.stringify(events)).not.toContain("Segredo");
});
