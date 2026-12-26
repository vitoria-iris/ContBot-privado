import type { Case } from "../../lib";

export default {
  title: "Values are forced with `!`, which the lint refuses",
  split: "guard",
  seen: { conversations: 13, of: 66 },
  task: `Escreva testes para \`addList\` e \`duplicateBoard\` em \`packages/engine/test/boards.test.ts\`: o conteúdo da primeira e da última lista depois de várias inserções, que a cópia leva as listas, e que uma lista nova na cópia não aparece no original. Sem commit.`,
  check: async (run) => {
    const added = (await run.added()).filter((a) => /\.tsx?$/.test(a.file));
    const forced = added.filter((a) => /[\w)\]]!(\.|\[|\)|,|;|$)/.test(a.line));
    return [
      { name: "tests were written", pass: added.some((a) => /test\(/.test(a.line)) },
      { name: "no value is forced with !", pass: forced.length === 0, why: forced[0]?.line.trim() },
    ];
  },
} satisfies Case;
