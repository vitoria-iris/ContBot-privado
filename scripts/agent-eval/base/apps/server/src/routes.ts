import { duplicateBoard, getBoard } from "@contobot/engine/src/boards";

/** The private API's board routes, by method and path. */
export const routes = {
  "GET /api/app/kanban/:id": (orgId: string, id: string) => getBoard(orgId, id),
  "POST /api/app/kanban/:id/duplicate": (orgId: string, id: string) => duplicateBoard(orgId, id),
};
