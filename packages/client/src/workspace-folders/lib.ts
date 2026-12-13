import {
  type PlaceWorkspaceFolderItem,
  WORKSPACE_FOLDER_DEPTH,
  type WorkspaceFolder,
  type WorkspaceFolderChange,
  type WorkspaceFolderItem,
  type WorkspaceFolderItemKind,
  type WorkspaceFolderTree,
} from "./types";

/** The tree's pure rules, the same the server holds (docs/adr/doug-0172-workspace-folders.md). */

const byPosition = <T extends { position: number }>(a: T, b: T) => a.position - b.position;

/** A folder's subfolders, in order (null: the workspace's own level). */
export function subfoldersOf(tree: WorkspaceFolderTree, parentId: string | null): WorkspaceFolder[] {
  return tree.folders.filter((f) => f.parentId === parentId).sort(byPosition);
}

/** What a folder holds, in order. */
export function itemsOf(tree: WorkspaceFolderTree, folderId: string): WorkspaceFolderItem[] {
  return tree.items.filter((i) => i.folderId === folderId).sort(byPosition);
}

/** The folder an agent or a channel is in, or null. */
export function folderOfItem(tree: WorkspaceFolderTree, kind: WorkspaceFolderItemKind, itemId: string) {
  const item = tree.items.find((i) => i.kind === kind && i.itemId === itemId);
  return item ? (tree.folders.find((f) => f.id === item.folderId) ?? null) : null;
}

/** How deep a folder stands: 1 on the workspace's own level. */
export function folderDepth(tree: WorkspaceFolderTree, folderId: string): number {
  let depth = 0;
  let at: string | null = folderId;
  const seen = new Set<string>();
  while (at && !seen.has(at)) {
    seen.add(at);
    depth += 1;
    at = tree.folders.find((f) => f.id === at)?.parentId ?? null;
  }
  return depth;
}

/** How many levels a folder's own subtree takes, itself included. */
function subtreeHeight(tree: WorkspaceFolderTree, folderId: string): number {
  const kids = subfoldersOf(tree, folderId);
  return 1 + Math.max(0, ...kids.map((k) => subtreeHeight(tree, k.id)));
}

/** A folder and every folder under it. */
export function folderAndBelow(tree: WorkspaceFolderTree, folderId: string): Set<string> {
  const out = new Set<string>([folderId]);
  for (const k of subfoldersOf(tree, folderId)) for (const id of folderAndBelow(tree, k.id)) out.add(id);
  return out;
}

/** May a new folder go under this one (null: the top)? */
export function holdsSubfolder(tree: WorkspaceFolderTree, parentId: string | null) {
  return parentId === null || folderDepth(tree, parentId) < WORKSPACE_FOLDER_DEPTH;
}

/** May this folder move under that one (null: the top)? Never into itself or below, never past the depth. */
export function movesUnder(tree: WorkspaceFolderTree, folderId: string, parentId: string | null) {
  if (parentId === null) return true;
  if (folderAndBelow(tree, folderId).has(parentId)) return false;
  return folderDepth(tree, parentId) + subtreeHeight(tree, folderId) <= WORKSPACE_FOLDER_DEPTH;
}

/** Puts a list's ids in order 0, 1, 2… and writes those positions on the rows. */
function renumber<T extends { position: number }>(rows: T[], ordered: T[]): T[] {
  const at = new Map(ordered.map((row, i) => [row, i]));
  return rows.map((row) => (at.has(row) ? { ...row, position: at.get(row) as number } : row));
}

/** The tree with an agent or a channel placed as the server will place it, for the list to move at once. */
export function withItemPlaced(tree: WorkspaceFolderTree, input: PlaceWorkspaceFolderItem): WorkspaceFolderTree {
  const others = tree.items.filter((i) => !(i.kind === input.kind && i.itemId === input.itemId));
  if (!input.folderId) return { ...tree, items: others };
  const siblings = others.filter((i) => i.folderId === input.folderId).sort(byPosition);
  const moved: WorkspaceFolderItem = { kind: input.kind, itemId: input.itemId, folderId: input.folderId, position: 0 };
  const at = Math.max(0, Math.min(input.position ?? siblings.length, siblings.length));
  const ordered = [...siblings.slice(0, at), moved, ...siblings.slice(at)];
  return { ...tree, items: renumber([...others, moved], ordered) };
}

/** The tree with a folder changed as the server will change it (a new name, color, parent or place). */
export function withFolderChanged(
  tree: WorkspaceFolderTree,
  folderId: string,
  change: WorkspaceFolderChange,
): WorkspaceFolderTree {
  const folder = tree.folders.find((f) => f.id === folderId);
  if (!folder) return tree;
  const parentId = change.parentId === undefined ? folder.parentId : change.parentId;
  const changed: WorkspaceFolder = {
    ...folder,
    ...(change.name !== undefined ? { name: change.name } : {}),
    ...(change.color !== undefined ? { color: change.color } : {}),
    parentId,
  };
  const others = tree.folders.filter((f) => f.id !== folderId);
  if (change.parentId === undefined && change.position === undefined) return { ...tree, folders: [...others, changed] };
  const siblings = others.filter((f) => f.parentId === parentId).sort(byPosition);
  const at = Math.max(0, Math.min(change.position ?? siblings.length, siblings.length));
  const ordered = [...siblings.slice(0, at), changed, ...siblings.slice(at)];
  return { ...tree, folders: renumber([...others, changed], ordered) };
}
