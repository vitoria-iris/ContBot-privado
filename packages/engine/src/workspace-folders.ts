import type { PubSub } from "@contobot/adapters";
import { and, asc, type Database, type Executor, eq, inArray, isNull, schema, sql } from "@contobot/db";
import { ConflictError, NotFoundError, ValidationError } from "./errors";
import { publishOrgEvent } from "./events";
import { requirePermission } from "./organizations";

/**
 * The workspace's folders, QGs, in the conversations sidebar (docs/adr/doug-0172-workspace-folders.md): one tree for
 * everyone, read by any member and arranged by owners and administrators (`administrator`).
 */

const { workspaceFolders, workspaceFolderItems } = schema;

export type WorkspaceFolderItemKind = "agent" | "channel";

export interface WorkspaceFolder {
  id: string;
  parentId: string | null;
  name: string;
  color: string | null;
  position: number;
}

export interface WorkspaceFolderItem {
  kind: WorkspaceFolderItemKind;
  itemId: string;
  folderId: string;
  position: number;
}

/** The tree: its folders (not archived) and what they hold, each in order. Ids only for what they hold. */
export interface WorkspaceFolderTree {
  folders: WorkspaceFolder[];
  items: WorkspaceFolderItem[];
}

/** A folder's name as people see it in the sidebar. */
export const WORKSPACE_FOLDER_NAME_MAX = 40;
/** How deep folders nest: a QG, a folder in it, one more. */
export const WORKSPACE_FOLDER_DEPTH = 3;

const HEX = /^#[0-9a-f]{6}$/i;
const KINDS: readonly WorkspaceFolderItemKind[] = ["agent", "channel"];

interface Options {
  pubsub?: PubSub;
}

/** Everyone in the org reads the tree again. No names in the event: a folder's name is read with the tree. */
async function treeChanged(orgId: string, options: Options) {
  await publishOrgEvent(options.pubsub, { type: "org.broadcast", orgId, event: { type: "folders.layout" } });
}

function cleanName(name: unknown) {
  if (typeof name !== "string") throw new ValidationError("folder name is required");
  const clean = name.trim().replace(/\s+/g, " ");
  if (!clean) throw new ValidationError("folder name is empty");
  if (clean.length > WORKSPACE_FOLDER_NAME_MAX)
    throw new ValidationError(`folder name: at most ${WORKSPACE_FOLDER_NAME_MAX} characters`);
  return clean;
}

function cleanColor(color: unknown): string | null {
  if (color === null || color === undefined || color === "") return null;
  if (typeof color !== "string" || !HEX.test(color)) throw new ValidationError("folder color must be #rrggbb");
  return color.toLowerCase();
}

function cleanKind(kind: unknown): WorkspaceFolderItemKind {
  if (!KINDS.includes(kind as WorkspaceFolderItemKind)) throw new ValidationError("kind must be agent or channel");
  return kind as WorkspaceFolderItemKind;
}

const live = (orgId: string) => and(eq(workspaceFolders.orgId, orgId), isNull(workspaceFolders.archivedAt));
const among = (parentId: string | null) =>
  parentId ? eq(workspaceFolders.parentId, parentId) : isNull(workspaceFolders.parentId);

async function requireFolder(db: Executor, orgId: string, folderId: string) {
  const [row] = await db
    .select()
    .from(workspaceFolders)
    .where(and(live(orgId), eq(workspaceFolders.id, folderId)));
  if (!row) throw new NotFoundError("Folder not found");
  return row;
}

/** Names are unique among a folder's siblings, ignoring case. */
async function requireFreeName(db: Executor, orgId: string, parentId: string | null, name: string, except?: string) {
  const [row] = await db
    .select({ id: workspaceFolders.id })
    .from(workspaceFolders)
    .where(and(live(orgId), among(parentId), sql`lower(${workspaceFolders.name}) = lower(${name})`));
  if (row && row.id !== except) throw new ConflictError(`The folder ${name} already exists here`);
}

/** The chain from a folder up to the top level, itself first. */
async function ancestors(db: Executor, orgId: string, folderId: string): Promise<string[]> {
  const chain: string[] = [];
  let at: string | null = folderId;
  while (at && chain.length <= WORKSPACE_FOLDER_DEPTH + 1) {
    chain.push(at);
    const [row] = await db
      .select({ parentId: workspaceFolders.parentId })
      .from(workspaceFolders)
      .where(and(eq(workspaceFolders.orgId, orgId), eq(workspaceFolders.id, at)));
    at = row?.parentId ?? null;
  }
  return chain;
}

/** How many levels a folder's own subtree takes, itself counted (1: no folders inside). */
async function subtreeDepth(db: Executor, orgId: string, folderId: string): Promise<number> {
  const children = await db
    .select({ id: workspaceFolders.id })
    .from(workspaceFolders)
    .where(and(live(orgId), eq(workspaceFolders.parentId, folderId)));
  let deepest = 0;
  for (const c of children) deepest = Math.max(deepest, await subtreeDepth(db, orgId, c.id));
  return 1 + deepest;
}

/** Puts `ids` (siblings under `parentId`) at positions 0..n in that order. */
async function writeFolderOrder(db: Executor, orgId: string, ids: string[]) {
  for (const [position, id] of ids.entries()) {
    await db
      .update(workspaceFolders)
      .set({ position })
      .where(and(eq(workspaceFolders.orgId, orgId), eq(workspaceFolders.id, id)));
  }
}

async function siblingIds(db: Executor, orgId: string, parentId: string | null, except?: string) {
  const rows = await db
    .select({ id: workspaceFolders.id })
    .from(workspaceFolders)
    .where(and(live(orgId), among(parentId)))
    .orderBy(asc(workspaceFolders.position), asc(workspaceFolders.createdAt));
  return rows.map((r) => r.id).filter((id) => id !== except);
}

const at = (list: string[], index: number | undefined) =>
  index === undefined ? list.length : Math.max(0, Math.min(Math.trunc(index), list.length));

/** The workspace's tree, for any member. */
export async function getWorkspaceFolderTree(
  db: Database,
  actorId: string,
  orgId: string,
): Promise<WorkspaceFolderTree> {
  await requirePermission(db, actorId, orgId, "read");
  const folders = await db
    .select({
      id: workspaceFolders.id,
      parentId: workspaceFolders.parentId,
      name: workspaceFolders.name,
      color: workspaceFolders.color,
      position: workspaceFolders.position,
    })
    .from(workspaceFolders)
    .where(live(orgId))
    .orderBy(asc(workspaceFolders.position), asc(workspaceFolders.createdAt));
  const ids = folders.map((f) => f.id);
  const items = ids.length
    ? await db
        .select({
          kind: workspaceFolderItems.kind,
          itemId: workspaceFolderItems.itemId,
          folderId: workspaceFolderItems.folderId,
          position: workspaceFolderItems.position,
        })
        .from(workspaceFolderItems)
        .where(and(eq(workspaceFolderItems.orgId, orgId), inArray(workspaceFolderItems.folderId, ids)))
        .orderBy(asc(workspaceFolderItems.position))
    : [];
  return { folders, items };
}

export interface WorkspaceFolderInput {
  name: string;
  /** The folder it goes in; null or left out: the top level. */
  parentId?: string | null;
  color?: string | null;
}

/** A new folder at the end of its siblings. Owners and administrators. */
export async function createWorkspaceFolder(
  db: Database,
  actorId: string,
  orgId: string,
  input: WorkspaceFolderInput,
  options: Options = {},
): Promise<WorkspaceFolder> {
  await requirePermission(db, actorId, orgId, "administrator");
  const name = cleanName(input.name);
  const color = cleanColor(input.color);
  const parentId = input.parentId ?? null;
  const created = await db.transaction(async (tx) => {
    if (parentId) {
      await requireFolder(tx, orgId, parentId);
      if ((await ancestors(tx, orgId, parentId)).length >= WORKSPACE_FOLDER_DEPTH) {
        throw new ValidationError(`folders nest at most ${WORKSPACE_FOLDER_DEPTH} levels`);
      }
    }
    await requireFreeName(tx, orgId, parentId, name);
    const position = (await siblingIds(tx, orgId, parentId)).length;
    const [row] = await tx
      .insert(workspaceFolders)
      .values({ orgId, parentId, name, color, position, createdByUserId: actorId })
      .returning();
    return row;
  });
  if (!created) throw new Error("folder not created");
  await treeChanged(orgId, options);
  return { id: created.id, parentId, name, color, position: created.position };
}

export interface WorkspaceFolderChange {
  name?: string;
  color?: string | null;
  /** Moves it: the folder it goes in (null: the top level). Left out: it stays where it is. */
  parentId?: string | null;
  /** Its place among its (new) siblings, from 0; left out on a move: the end. */
  position?: number;
}

/** Renames, recolors or moves a folder. Owners and administrators. */
export async function updateWorkspaceFolder(
  db: Database,
  actorId: string,
  orgId: string,
  folderId: string,
  change: WorkspaceFolderChange,
  options: Options = {},
): Promise<WorkspaceFolder> {
  await requirePermission(db, actorId, orgId, "administrator");
  const done = await db.transaction(async (tx) => {
    const now = await requireFolder(tx, orgId, folderId);
    const moving = change.parentId !== undefined && change.parentId !== now.parentId;
    const parentId = change.parentId === undefined ? now.parentId : change.parentId;
    if (moving && parentId) {
      await requireFolder(tx, orgId, parentId);
      const above = await ancestors(tx, orgId, parentId);
      if (above.includes(folderId)) throw new ValidationError("a folder can't go inside itself");
      if (above.length + (await subtreeDepth(tx, orgId, folderId)) > WORKSPACE_FOLDER_DEPTH) {
        throw new ValidationError(`folders nest at most ${WORKSPACE_FOLDER_DEPTH} levels`);
      }
    }
    const name = change.name === undefined ? now.name : cleanName(change.name);
    if (moving || name !== now.name) await requireFreeName(tx, orgId, parentId, name, folderId);
    const color = change.color === undefined ? now.color : cleanColor(change.color);
    await tx
      .update(workspaceFolders)
      .set({ name, color, parentId, updatedAt: new Date() })
      .where(and(eq(workspaceFolders.orgId, orgId), eq(workspaceFolders.id, folderId)));
    if (moving || change.position !== undefined) {
      const siblings = await siblingIds(tx, orgId, parentId, folderId);
      siblings.splice(at(siblings, change.position), 0, folderId);
      await writeFolderOrder(tx, orgId, siblings);
      if (moving) await writeFolderOrder(tx, orgId, await siblingIds(tx, orgId, now.parentId));
    }
    const [row] = await tx.select().from(workspaceFolders).where(eq(workspaceFolders.id, folderId));
    return row;
  });
  if (!done) throw new NotFoundError("Folder not found");
  await treeChanged(orgId, options);
  return { id: done.id, parentId: done.parentId, name: done.name, color: done.color, position: done.position };
}

/**
 * Archives a folder: it leaves the tree, what it held goes back to the top level and its folders go up to its own
 * parent, after its siblings. Nothing is deleted. Owners and administrators.
 */
export async function archiveWorkspaceFolder(
  db: Database,
  actorId: string,
  orgId: string,
  folderId: string,
  options: Options = {},
): Promise<void> {
  await requirePermission(db, actorId, orgId, "administrator");
  await db.transaction(async (tx) => {
    const now = await requireFolder(tx, orgId, folderId);
    await tx
      .delete(workspaceFolderItems)
      .where(and(eq(workspaceFolderItems.orgId, orgId), eq(workspaceFolderItems.folderId, folderId)));
    const children = await siblingIds(tx, orgId, folderId);
    for (const child of children) {
      const [c] = await tx.select().from(workspaceFolders).where(eq(workspaceFolders.id, child));
      if (!c) continue;
      // A name its new siblings already have takes a number, as a file moved beside its namesake does.
      let name = c.name;
      for (let n = 2; ; n++) {
        try {
          await requireFreeName(tx, orgId, now.parentId, name, child);
          break;
        } catch (error) {
          if (!(error instanceof ConflictError)) throw error;
          const suffix = ` (${n})`;
          name = `${c.name.slice(0, WORKSPACE_FOLDER_NAME_MAX - suffix.length)}${suffix}`;
        }
      }
      await tx
        .update(workspaceFolders)
        .set({ parentId: now.parentId, name, updatedAt: new Date() })
        .where(eq(workspaceFolders.id, child));
    }
    await tx
      .update(workspaceFolders)
      .set({ archivedAt: new Date(), updatedAt: new Date() })
      .where(and(eq(workspaceFolders.orgId, orgId), eq(workspaceFolders.id, folderId)));
    const left = await siblingIds(tx, orgId, now.parentId);
    await writeFolderOrder(tx, orgId, [...left.filter((id) => !children.includes(id)), ...children]);
  });
  await treeChanged(orgId, options);
}

export interface PlaceWorkspaceFolderItem {
  kind: WorkspaceFolderItemKind;
  itemId: string;
  /** The folder it goes in; null: loose, on the top level. */
  folderId: string | null;
  /** Its place in the folder, from 0; left out: the end. */
  position?: number;
}

/** Puts an agent or a channel in a folder (or back on the top level), at a place. Owners and administrators. */
export async function placeWorkspaceFolderItem(
  db: Database,
  actorId: string,
  orgId: string,
  input: PlaceWorkspaceFolderItem,
  options: Options = {},
): Promise<void> {
  await requirePermission(db, actorId, orgId, "administrator");
  const kind = cleanKind(input.kind);
  await db.transaction(async (tx) => {
    await requireItem(tx, orgId, kind, input.itemId);
    const [before] = await tx
      .select({ folderId: workspaceFolderItems.folderId })
      .from(workspaceFolderItems)
      .where(
        and(
          eq(workspaceFolderItems.orgId, orgId),
          eq(workspaceFolderItems.kind, kind),
          eq(workspaceFolderItems.itemId, input.itemId),
        ),
      );
    await tx
      .delete(workspaceFolderItems)
      .where(
        and(
          eq(workspaceFolderItems.orgId, orgId),
          eq(workspaceFolderItems.kind, kind),
          eq(workspaceFolderItems.itemId, input.itemId),
        ),
      );
    if (before) await renumberItems(tx, orgId, before.folderId);
    if (!input.folderId) return;
    await requireFolder(tx, orgId, input.folderId);
    const inside = await itemKeys(tx, orgId, input.folderId);
    inside.splice(at(inside, input.position), 0, `${kind}:${input.itemId}`);
    await tx.insert(workspaceFolderItems).values({
      orgId,
      folderId: input.folderId,
      kind,
      itemId: input.itemId,
      position: 0,
    });
    await writeItemOrder(tx, orgId, input.folderId, inside);
  });
  await treeChanged(orgId, options);
}

/** The agent or channel exists in the workspace: an agent not deleted, a named channel (never a DM) not deleted. */
async function requireItem(db: Executor, orgId: string, kind: WorkspaceFolderItemKind, itemId: string) {
  if (kind === "agent") {
    const [row] = await db
      .select({ id: schema.agents.id })
      .from(schema.agents)
      .where(and(eq(schema.agents.orgId, orgId), eq(schema.agents.id, itemId), isNull(schema.agents.deletedAt)));
    if (!row) throw new NotFoundError("Agent not found");
    return;
  }
  const [row] = await db
    .select({ id: schema.channels.id })
    .from(schema.channels)
    .where(
      and(
        eq(schema.channels.orgId, orgId),
        eq(schema.channels.id, itemId),
        eq(schema.channels.kind, "channel"),
        isNull(schema.channels.deletedAt),
      ),
    );
  if (!row) throw new NotFoundError("Channel not found");
}

async function itemKeys(db: Executor, orgId: string, folderId: string) {
  const rows = await db
    .select({ kind: workspaceFolderItems.kind, itemId: workspaceFolderItems.itemId })
    .from(workspaceFolderItems)
    .where(and(eq(workspaceFolderItems.orgId, orgId), eq(workspaceFolderItems.folderId, folderId)))
    .orderBy(asc(workspaceFolderItems.position));
  return rows.map((r) => `${r.kind}:${r.itemId}`);
}

async function writeItemOrder(db: Executor, orgId: string, folderId: string, keys: string[]) {
  for (const [position, key] of keys.entries()) {
    const [kind, itemId] = key.split(":") as [WorkspaceFolderItemKind, string];
    await db
      .update(workspaceFolderItems)
      .set({ position })
      .where(
        and(
          eq(workspaceFolderItems.orgId, orgId),
          eq(workspaceFolderItems.folderId, folderId),
          eq(workspaceFolderItems.kind, kind),
          eq(workspaceFolderItems.itemId, itemId),
        ),
      );
  }
}

async function renumberItems(db: Executor, orgId: string, folderId: string) {
  await writeItemOrder(db, orgId, folderId, await itemKeys(db, orgId, folderId));
}
