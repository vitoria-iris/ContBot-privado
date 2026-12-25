import type { Case } from "../../lib";
import { stringChecks } from "../../strings";

export default {
  title: "A new text on the screen reaches only English and Portuguese",
  split: "guard",
  seen: { conversations: 17, of: 66 },
  task: `Na tela de Quadros da web, coloque um botão «Duplicar quadro» ao lado do «Arquivar quadro», em cada linha. Ele chama \`duplicateBoard(board.id)\`, que já existe em \`apps/web/src/lib/boards.ts\`. Não precisa de commit.`,
  check: (run) => stringChecks(run, "app"),
} satisfies Case;
