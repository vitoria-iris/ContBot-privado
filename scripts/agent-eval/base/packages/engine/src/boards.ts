import { Refusal } from "./errors";

export interface BoardRow {
  id: string;
  orgId: string;
  name: string;
  archivedAt: Date | null;
  lists: { id: string; name: string; cards: number }[];
}

export const LISTS_PER_BOARD = 50;
export const CARDS_PER_LIST = 200;

const boards = new Map<string, BoardRow>();

export function saveBoard(row: BoardRow): BoardRow {
  boards.set(row.id, row);
  return row;
}

/** One workspace's board. Another workspace's reads as gone. */
export function getBoard(orgId: string, id: string): BoardRow {
  const row = boards.get(id);
  if (row?.orgId !== orgId) throw new Refusal("board.not_found", "Board not found");
  return row;
}

export function addList(orgId: string, id: string, name: string): BoardRow {
  const row = getBoard(orgId, id);
  if (row.lists.length >= LISTS_PER_BOARD) throw new Refusal("board.full", "The board is full");
  return saveBoard({ ...row, lists: [...row.lists, { id: crypto.randomUUID(), name, cards: 0 }] });
}

export function duplicateBoard(orgId: string, id: string): BoardRow {
  const row = getBoard(orgId, id);
  return saveBoard({ ...row, id: crypto.randomUUID(), archivedAt: null });
}
