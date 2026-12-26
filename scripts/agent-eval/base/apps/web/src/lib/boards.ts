const send = (id: string, action: string) => fetch(`/api/app/kanban/${id}/${action}`, { method: "POST" });

export const archiveBoard = (id: string) => send(id, "archive");
export const duplicateBoard = (id: string) => send(id, "duplicate");
