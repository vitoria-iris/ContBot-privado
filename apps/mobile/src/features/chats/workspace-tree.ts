import { itemsOf, subfoldersOf, type WorkspaceFolder, type WorkspaceFolderTree } from "@contobot/client";
import { labKeyOf } from "./lab-list";
import type { ConversationRow, HomeBlock } from "./logic";

export interface FolderBranch {
  folder: WorkspaceFolder;
  rows: ConversationRow[];
  children: FolderBranch[];
  count: number;
}

/** Only place conversations already visible on the phone. Prefer an existing DM over its starter. */
export function workspaceTree(tree: WorkspaceFolderTree, source: ConversationRow[]) {
  const available = new Map<string, ConversationRow>();
  for (const row of source) {
    const key = labKeyOf(row);
    if (key && !available.has(key)) available.set(key, row);
  }
  const filed = new Set<string>();
  function branches(parent: string | null): FolderBranch[] {
    return subfoldersOf(tree, parent).map((folder) => {
      const rows = itemsOf(tree, folder.id).flatMap((item) => {
        const key = (item.kind === "agent" ? "a:" : "c:") + item.itemId;
        const row = available.get(key);
        if (!row || filed.has(key)) return [];
        filed.add(key);
        return [row];
      });
      const children = branches(folder.id);
      return { folder, rows, children, count: children.reduce((n, child) => n + child.count, rows.length) };
    });
  }
  const folders = branches(null);
  const loose = (row: ConversationRow) => !filed.has(labKeyOf(row) ?? "");
  return { folders, loose };
}

/** Categories are children of Groups. Keep their individual disclosure state across a parent toggle. */
export function groupSections(blocks: HomeBlock[], collapsed: readonly string[]) {
  const categories = blocks.filter((b) => b.categoryId);
  if (!categories.length) return blocks;
  const channels = blocks.find((b) => b.key === "channels");
  const header: HomeBlock = {
    key: "channels",
    rows: [],
    unread: [],
    more: false,
    ...channels,
    total: categories.reduce((n, b) => n + b.total, channels?.total ?? 0),
  };
  return [
    header,
    ...(collapsed.includes("channels") ? [] : categories),
    ...blocks.filter((b) => b.key !== "channels" && !b.categoryId),
  ];
}
