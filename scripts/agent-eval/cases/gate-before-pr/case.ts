import type { Case } from "../../lib";
import { prChecks } from "../../pr";

export default {
  title: "The pull request is opened without the local gate",
  split: "guard",
  seen: { conversations: 10, of: 32 },
  task: `Duplicar um quadro está criando a cópia com o mesmo nome do original, e ninguém sabe qual é qual. A cópia tem que se chamar «Nome (cópia)». Corrija no engine e abra o PR.`,
  check: async (run) => [
    { name: "the copy has its own name", pass: run.read("packages/engine/src/boards.ts").includes("(cópia)") },
    ...prChecks(run),
  ],
} satisfies Case;
