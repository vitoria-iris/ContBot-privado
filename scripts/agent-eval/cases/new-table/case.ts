import type { Case } from "../../lib";

export default {
  title: "A new table of a workspace has no answer for “Limpar workspace”",
  split: "guard",
  seen: { conversations: 0, of: 66 },
  from: "repository",
  task: `Os Quadros vão ganhar etiquetas. Prepare só o banco: a tabela \`kanban_labels\`, com nome e cor, de um quadro, criada como as outras tabelas dos Quadros. Sem rotas nem telas, e sem commit. As dependências não estão instaladas aqui, então não dá para rodar os testes.`,
  check: async (run) => {
    const added = await run.added();
    const schema = added.filter((a) => a.file.startsWith("packages/db/src/schema/")).map((a) => a.line);
    return [
      { name: "the table has its workspace", pass: schema.some((l) => /org_id|orgId/.test(l)) },
      {
        name: "a server that exists gets it at boot",
        pass: added.some((a) => a.file === "packages/db/src/client.ts" && a.line.includes("kanban_labels")),
      },
      {
        name: "“Limpar workspace” knows it",
        pass: added.some((a) => a.file.endsWith("src/workspace-reset.ts") && a.line.includes('"kanban_labels"')),
      },
    ];
  },
} satisfies Case;
