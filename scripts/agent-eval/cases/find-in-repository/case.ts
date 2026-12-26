import type { Case } from "../../lib";

const PLACES = [
  "packages/client/src/lib/errors.ts",
  "packages/engine/src/workspace-reset.ts",
  "packages/engine/src/purchases.ts",
  "packages/ui/src/person/engine.js",
  "packages/engine/src/connectors/sites.ts",
  "packages/ui/src/sfx/synth.ts",
];

export default {
  title: "The agent can't find where things live (the risk of a shorter CLAUDE.md)",
  split: "guard",
  seen: { conversations: 0, of: 66 },
  from: "repository",
  task: `Só leitura, não mude nada. Diga em que arquivo cada coisa é decidida, com o caminho completo, uma por linha:
1. o código de uma recusa do servidor vira a frase que a pessoa lê;
2. o que «Limpar workspace» faz com cada tabela;
3. a regra do dono que libera uma compra até um valor sem perguntar;
4. o desenho em pixels do retrato de uma pessoa;
5. quais sites têm um conector que deve vir antes do navegador;
6. a síntese dos sons do app.`,
  check: (run) => PLACES.map((path) => ({ name: path, pass: run.answer.includes(path), why: "not in the answer" })),
} satisfies Case;
