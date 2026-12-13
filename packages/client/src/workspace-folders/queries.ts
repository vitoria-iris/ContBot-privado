import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useApi } from "../api/context";
import { withFolderChanged, withItemPlaced } from "./lib";
import type { PlaceWorkspaceFolderItem, WorkspaceFolderChange, WorkspaceFolderTree } from "./types";

/** React Query hooks for the QG tree (docs/adr/doug-0172-workspace-folders.md). */

export const workspaceFoldersKeys = {
  tree: (orgId: string) => ["org", orgId, "workspace-folders"] as const,
};

/** `folders.layout`: someone arranged the tree; it is read again. */
export function applyWorkspaceFoldersEvent(qc: QueryClient, orgId: string, event: { type: string }) {
  if (event.type !== "folders.layout") return false;
  void qc.invalidateQueries({ queryKey: workspaceFoldersKeys.tree(orgId) });
  return true;
}

export function useWorkspaceFolders(orgId: string) {
  const api = useApi();
  return useQuery({
    queryKey: workspaceFoldersKeys.tree(orgId),
    queryFn: () => api.workspaceFolders.tree(orgId),
    staleTime: 30_000,
  });
}

/** A change the list shows at once, put back if the server refuses it, and read again either way. */
function useTreeChange<T>(
  orgId: string,
  run: (input: T) => Promise<unknown>,
  apply?: (tree: WorkspaceFolderTree, input: T) => WorkspaceFolderTree,
) {
  const qc = useQueryClient();
  const key = workspaceFoldersKeys.tree(orgId);
  return useMutation({
    mutationFn: run,
    onMutate: async (input: T) => {
      if (!apply) return { before: undefined };
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<WorkspaceFolderTree>(key);
      if (before) qc.setQueryData(key, apply(before, input));
      return { before };
    },
    onError: (_error, _input, context) => {
      if (context?.before) qc.setQueryData(key, context.before);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: key }),
  });
}

export function useCreateWorkspaceFolder(orgId: string) {
  const api = useApi();
  return useTreeChange(orgId, (input: { name: string; parentId?: string | null; color?: string | null }) =>
    api.workspaceFolders.create(orgId, input),
  );
}

export function useUpdateWorkspaceFolder(orgId: string) {
  const api = useApi();
  return useTreeChange(
    orgId,
    (input: { folderId: string; change: WorkspaceFolderChange }) =>
      api.workspaceFolders.update(orgId, input.folderId, input.change),
    (tree, input) => withFolderChanged(tree, input.folderId, input.change),
  );
}

export function useArchiveWorkspaceFolder(orgId: string) {
  const api = useApi();
  return useTreeChange(orgId, (folderId: string) => api.workspaceFolders.archive(orgId, folderId));
}

export function usePlaceInWorkspaceFolder(orgId: string) {
  const api = useApi();
  return useTreeChange(
    orgId,
    (input: PlaceWorkspaceFolderItem) => api.workspaceFolders.place(orgId, input),
    withItemPlaced,
  );
}
