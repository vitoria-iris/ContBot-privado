/** Boards, as the API sends them and as every app reads them. */
export interface Board {
  id: string;
  name: string;
  cardCount: number;
  archivedAt: string | null;
}

export interface Card {
  id: string;
  title: string;
  /** The day it is due, `2027-03-09`. */
  dueOn: string | null;
}

export const openBoards = (boards: Board[]) => boards.filter((b) => !b.archivedAt);

export const cardTotal = (boards: Board[]) => boards.reduce((sum, b) => sum + b.cardCount, 0);
