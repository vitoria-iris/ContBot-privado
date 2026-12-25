import { type Board, openBoards } from "@contobot/client";
import { Button } from "@contobot/ui";
import { useTranslation } from "react-i18next";
import { archiveBoard } from "../lib/boards";
import "./boards.css";

export function BoardsPage({ boards }: { boards: Board[] }) {
  const { t } = useTranslation();
  const open = openBoards(boards);
  return (
    <main className="boards">
      <h1>{t("boards.title")}</h1>
      {open.length === 0 && <p>{t("boards.empty")}</p>}
      {open.map((board) => (
        <article key={board.id} className="boards__row">
          <a href={`/boards/${board.id}`}>{board.name}</a>
          <span>{board.cardCount}</span>
          <div className="boards__actions">
            <Button size="sm" onClick={() => archiveBoard(board.id)}>
              {t("boards.archive")}
            </Button>
          </div>
        </article>
      ))}
    </main>
  );
}
