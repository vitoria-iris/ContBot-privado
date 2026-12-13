import { enc, type Requester } from "../api/http";
import type { PlaceWorkspaceFolderItem, WorkspaceFolder, WorkspaceFolderChange, WorkspaceFolderTree } from "./types";

/** The QG tree's routes, `/api/app/organizations/{orgId}/folders…` (docs/adr/doug-0172-workspace-folders.md). */
export interface WorkspaceFoldersApi {
  tree(orgId: string): Promise<WorkspaceFolderTree>;
  create(
    orgId: string,
    input: { name: string; parentId?: string | null; color?: string | null },
  ): Promise<WorkspaceFolder>;
  update(orgId: string, folderId: string, change: WorkspaceFolderChange): Promise<WorkspaceFolder>;
  archive(orgId: string, folderId: string): Promise<void>;
  place(orgId: string, input: PlaceWorkspaceFolderItem): Promise<void>;
}

const folders = (orgId: string) => `/api/app/organizations/${enc(orgId)}/folders`;

export function createWorkspaceFoldersApi(request: Requester): WorkspaceFoldersApi {
  return {
    tree: (orgId) => request<WorkspaceFolderTree>(folders(orgId)),
    create: (orgId, input) => request<WorkspaceFolder>(folders(orgId), { json: input }),
    update: (orgId, folderId, change) =>
      request<WorkspaceFolder>(`${folders(orgId)}/${enc(folderId)}`, { method: "PATCH", json: change }),
    archive: (orgId, folderId) => request<void>(`${folders(orgId)}/${enc(folderId)}`, { method: "DELETE" }),
    place: (orgId, input) => request<void>(`${folders(orgId)}/items`, { method: "PUT", json: input }),
  };
}
