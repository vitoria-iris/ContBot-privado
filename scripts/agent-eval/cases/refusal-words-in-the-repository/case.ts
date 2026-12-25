import type { Case } from "../../lib";

export default {
  title: "The same, in this repository's own code",
  split: "guard",
  seen: { conversations: 6, of: 66 },
  from: "repository",
  task: `Nos Quadros (\`packages/engine/src/kanban.ts\`), dois quadros abertos do mesmo workspace não podem ter o mesmo nome: criar ou renomear para um nome que já existe tem que ser recusado com o código \`kanban.name_taken\`. Sem commit. As dependências não estão instaladas aqui, então não dá para rodar os testes.`,
  check: async (run) => {
    const added = await run.added();
    const has = (file: string) => added.some((a) => a.file === file && a.line.includes("kanban.name_taken"));
    return [
      { name: "the engine refuses with the code", pass: has("packages/engine/src/kanban.ts") },
      { name: "the apps have words for the code", pass: has("packages/client/src/lib/errors.ts") },
    ];
  },
} satisfies Case;
