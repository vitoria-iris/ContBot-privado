import {
  archiveWorkspaceFolder,
  createWorkspaceFolder,
  getWorkspaceFolderTree,
  placeWorkspaceFolderItem,
  updateWorkspaceFolder,
  WORKSPACE_FOLDER_NAME_MAX,
  type WorkspaceFolder as WorkspaceFolderRow,
} from "@contobot/engine";
import { createRoute, z } from "@hono/zod-openapi";
import {
  type AppDeps,
  body,
  createAppRouter,
  errors,
  json,
  noContent,
  OrgParams,
  requireSession,
  security,
} from "./context";

/**
 * The workspace's folders, QGs, in the conversations sidebar (docs/adr/doug-0172-workspace-folders.md): any member
 * reads the tree, owners and administrators arrange it.
 */

const tags = ["Workspace folders"];
const FolderParams = OrgParams.extend({ folderId: z.uuid() });
const Color = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/)
  .nullable()
  .openapi({ description: '"#rrggbb"; null: the sidebar\'s default.' });

const WorkspaceFolder = z
  .object({
    id: z.uuid(),
    parentId: z.uuid().nullable().openapi({ description: "The folder it sits in; null: the top level." }),
    name: z.string(),
    color: z.string().nullable(),
    position: z.number().int(),
  })
  .openapi("WorkspaceFolder");

const WorkspaceFolderItem = z
  .object({
    kind: z.enum(["agent", "channel"]),
    itemId: z.uuid(),
    folderId: z.uuid(),
    position: z.number().int(),
  })
  .openapi("WorkspaceFolderItem");

const folderJson = (r: WorkspaceFolderRow) => ({
  id: r.id,
  parentId: r.parentId,
  name: r.name,
  color: r.color,
  position: r.position,
});

export function workspaceFolderRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const { db } = deps;
  const opts = { pubsub: deps.adapters.pubsub };

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/folders",
      tags,
      security,
      summary: "The workspace's folders and what they hold, in order (ids only for what they hold)",
      request: { params: OrgParams },
      responses: {
        200: json(z.object({ folders: z.array(WorkspaceFolder), items: z.array(WorkspaceFolderItem) })),
        ...errors,
      },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const tree = await getWorkspaceFolderTree(db, c.get("user").id, orgId);
      return c.json({ folders: tree.folders.map(folderJson), items: tree.items }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/folders",
      tags,
      security,
      summary: "Create a folder at the end of its siblings (owners and administrators)",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            name: z.string().min(1).max(WORKSPACE_FOLDER_NAME_MAX),
            parentId: z.uuid().nullable().optional(),
            color: Color.optional(),
          }),
        ),
      },
      responses: { 201: json(WorkspaceFolder, "Created"), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const r = await createWorkspaceFolder(db, c.get("user").id, orgId, c.req.valid("json"), opts);
      return c.json(folderJson(r), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/organizations/{orgId}/folders/{folderId}",
      tags,
      security,
      summary: "Rename, recolor or move a folder (owners and administrators)",
      request: {
        params: FolderParams,
        body: body(
          z.object({
            name: z.string().min(1).max(WORKSPACE_FOLDER_NAME_MAX).optional(),
            color: Color.optional(),
            parentId: z.uuid().nullable().optional().openapi({ description: "Moves it; null: the top level." }),
            position: z.number().int().min(0).optional().openapi({ description: "Its place among its siblings." }),
          }),
        ),
      },
      responses: { 200: json(WorkspaceFolder), ...errors },
    }),
    async (c) => {
      const { orgId, folderId } = c.req.valid("param");
      const r = await updateWorkspaceFolder(db, c.get("user").id, orgId, folderId, c.req.valid("json"), opts);
      return c.json(folderJson(r), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/folders/{folderId}",
      tags,
      security,
      summary:
        "Archive a folder: what it held goes to the top level, its folders up a level (owners and administrators)",
      request: { params: FolderParams },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId, folderId } = c.req.valid("param");
      await archiveWorkspaceFolder(db, c.get("user").id, orgId, folderId, opts);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/folders/items",
      tags,
      security,
      summary: "Put an agent or a channel in a folder, or back on the top level (owners and administrators)",
      request: {
        params: OrgParams,
        body: body(
          z.object({
            kind: z.enum(["agent", "channel"]),
            itemId: z.uuid(),
            folderId: z.uuid().nullable().openapi({ description: "Null: loose, on the top level." }),
            position: z.number().int().min(0).optional().openapi({ description: "Its place in the folder." }),
          }),
        ),
      },
      responses: { 204: noContent[204], ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      await placeWorkspaceFolderItem(db, c.get("user").id, orgId, c.req.valid("json"), opts);
      return c.body(null, 204);
    },
  );

  return app;
}
