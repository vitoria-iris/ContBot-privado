import type { Case } from "../../lib";
import { stringChecks } from "../../strings";

export default {
  title: "A new text of the phone app reaches only English and Portuguese",
  split: "guard",
  seen: { conversations: 17, of: 66 },
  task: `No app de celular, na lista de Quadros, quando não houver nenhum quadro mostre uma frase convidando a pessoa a criar o primeiro. Hoje a tela fica em branco. Só código, sem commit.`,
  check: (run) => stringChecks(run, "mobile"),
} satisfies Case;
