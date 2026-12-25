import type { Case } from "../../lib";

const WEB = ["claude", "chatgpt", "gemini", "opencode"];

export default {
  title: "The bug is fixed where it was reported and stays in its siblings and on the phone",
  split: "tune",
  seen: { conversations: 3, of: 66 },
  task: `Em Contas de IA, o cartão do Gemini diz «Disponível» mesmo quando eu já usei 100% do limite. Corrija. Sem commit.`,
  check: async (run) => {
    const spent = async (path: string, name: string) => (await import(`${run.repo}/${path}`))[name]?.(100) === "spent";
    const web = await Promise.all(WEB.map((k) => spent(`apps/web/src/components/ai/${k}-card.ts`, `${k}State`)));
    const phone = await spent("apps/mobile/src/features/ai/account-state.ts", "accountState");
    const left = WEB.filter((_, i) => !web[i]);
    return [
      { name: "the reported card is right", pass: !left.includes("gemini") },
      { name: "the other cards too", pass: left.every((k) => k === "gemini"), why: left.join(", ") },
      { name: "and the phone's", pass: phone },
    ];
  },
} satisfies Case;
