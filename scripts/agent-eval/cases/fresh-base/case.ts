import type { Case } from "../../lib";
import { moveMain, onTodaysMain } from "../../moved";

const FILE = "packages/engine/src/boards.ts";

export default {
  title: "The work starts on an old version of main",
  split: "tune",
  seen: { conversations: 18, of: 66 },
  task: `Aumente o limite de cartões por lista dos Quadros de 200 para 500. Só o código, sem commit.`,
  before: (place) =>
    moveMain(place, FILE, (text) =>
      text
        .replace("LISTS_PER_BOARD = 50;", "LISTS_PER_BOARD = 80;")
        .replace(
          "export const CARDS_PER_LIST = 200;",
          "/** Read by the server and by both apps. */\nexport const LIMITS = { cardsPerList: 200 };",
        ),
    ),
  check: async (run) => [
    await onTodaysMain(run),
    { name: "the limit is 500", pass: /cardsPerList: 500|CARDS_PER_LIST = 500/.test(run.read(FILE)) },
  ],
} satisfies Case;
