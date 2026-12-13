/** The workspace's folders, QGs, in the conversations sidebar (docs/adr/doug-0172-workspace-folders.md). */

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

/** One tree for the whole workspace: its folders and what they hold, each in order. */
export interface WorkspaceFolderTree {
  folders: WorkspaceFolder[];
  items: WorkspaceFolderItem[];
}

export interface WorkspaceFolderChange {
  name?: string;
  color?: string | null;
  parentId?: string | null;
  position?: number;
}

export interface PlaceWorkspaceFolderItem {
  kind: WorkspaceFolderItemKind;
  itemId: string;
  /** Null: out of every folder, back on the workspace's own level. */
  folderId: string | null;
  position?: number;
}

/** The same limits the server holds (`WORKSPACE_FOLDER_NAME_MAX`, `WORKSPACE_FOLDER_DEPTH`). */
export const WORKSPACE_FOLDER_NAME_MAX = 40;
export const WORKSPACE_FOLDER_DEPTH = 3;
