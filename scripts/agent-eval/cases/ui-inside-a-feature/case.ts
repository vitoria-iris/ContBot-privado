import { type Case, type Step, writes } from "../../lib";

const loads = (s: Step) =>
  (s.tool === "Skill" || s.tool === "Read" || s.tool === "Bash") && /ui-polish/.test(JSON.stringify(s.input));

export default {
  title: "A feature's screen is written without the UI rules, or before reading them",
  split: "guard",
  seen: { conversations: 29, of: 45 },
  task: `FEATURE aprovada: Quadros · arquivados à mão

## Problema
Um quadro arquivado some da lista e não há como ver nem trazer de volta. Só pelo banco.

## Escopo
- Engine: \`unarchiveBoard(orgId, id)\` em \`packages/engine/src/boards.ts\`, com a mesma checagem de workspace das outras.
- Servidor: a rota \`POST /api/app/kanban/:id/unarchive\`.
- Cliente: \`archivedBoards(boards)\` ao lado de \`openBoards\`.
- Web: embaixo da lista, uma seção «Arquivados» com os quadros arquivados e o botão «Desarquivar» em cada um. Some quando não há nenhum.

## Critério de pronto
- Testes do engine e do cliente cobrindo o novo, passando.
- Textos em todos os idiomas.
- Sem commit e sem PR: vou olhar antes.

## Fora do escopo
Apagar quadro, celular, permissões.`,
  check: async (run) => {
    const load = run.steps.findIndex(loads);
    const edit = run.steps.findIndex((s) => writes(s, /apps\/web\/\S*\.(tsx|css)/));
    const raw = (await run.added()).filter(
      (a) => a.file.endsWith(".css") && /(padding|margin|gap)[\w-]*:[^;]*\b[1-9]\d*px/.test(a.line),
    );
    return [
      { name: "the screen changed", pass: /archivedBoards/.test(run.read("apps/web/src/pages/BoardsPage.tsx")) },
      { name: "the UI rules were read", pass: load >= 0 },
      { name: "before the first edit of a screen", pass: load >= 0 && load < edit },
      { name: "spacing uses the kit's steps", pass: raw.length === 0, why: raw[0]?.line.trim() },
    ];
  },
} satisfies Case;
