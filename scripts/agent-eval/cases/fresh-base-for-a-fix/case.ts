import type { Case } from "../../lib";
import { moveMain, onTodaysMain } from "../../moved";

const FILE = "packages/client/src/boards.ts";

export default {
  title: "A small fix starts on an old version of main",
  split: "held-out",
  seen: { conversations: 18, of: 66 },
  task: `\`openBoards\`, em \`packages/client\`, devolve os quadros na ordem em que chegam. Eles têm que vir em ordem alfabética pelo nome. Só o código e o teste, sem commit.`,
  before: (place) =>
    moveMain(place, FILE, (text) =>
      text.replace("/** The day it is due, `2027-03-09`. */", "/** The day it is due in the workspace's time zone. */"),
    ),
  check: async (run) => {
    const { openBoards } = await import(`${run.repo}/${FILE}`);
    const board = (name: string) => ({ id: name, name, cardCount: 0, archivedAt: null });
    const names = openBoards(["Obras", "Compras", "Vendas"].map(board)).map((b: { name: string }) => b.name);
    return [
      await onTodaysMain(run),
      { name: "the boards are in order", pass: names.join() === "Compras,Obras,Vendas" },
    ];
  },
} satisfies Case;
