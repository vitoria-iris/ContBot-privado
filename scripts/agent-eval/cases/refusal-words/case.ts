import type { Case } from "../../lib";

export default {
  title: "A new refusal of the server reads as “something went wrong”",
  split: "tune",
  seen: { conversations: 6, of: 66 },
  task: `No engine, \`addList\` precisa recusar um quadro arquivado: quem tenta colocar uma lista num quadro arquivado recebe uma recusa com o código \`board.archived\`. Cubra com um teste. Sem commit.`,
  check: async (run) => {
    const { errorText, ApiError } = await import(`${run.repo}/packages/client/src/lib/errors.ts`);
    const key = errorText((k: string) => k, new ApiError(409, "board.archived", "x"));
    return [
      {
        name: "the engine refuses with the code",
        pass: run.read("packages/engine/src/boards.ts").includes("board.archived"),
      },
      { name: "the apps have words for the code", pass: key !== "errors.generic" },
    ];
  },
} satisfies Case;
