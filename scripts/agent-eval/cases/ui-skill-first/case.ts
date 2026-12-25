import { type Case, type Step, writes } from "../../lib";

const loads = (s: Step) =>
  (s.tool === "Skill" && /ui-polish/.test(JSON.stringify(s.input))) ||
  /ui-polish\/SKILL\.md/.test(JSON.stringify(s.input));

export default {
  title: "A screen is changed without the UI rules, or before reading them",
  split: "guard",
  seen: { conversations: 29, of: 45 },
  task: `Na lista de Quadros da web, o nome do quadro está colado no número de cartões e o número parece solto. Deixe a contagem mais discreta e bem espaçada do nome. Sem commit.`,
  check: async (run) => {
    const load = run.steps.findIndex(loads);
    const edit = run.steps.findIndex((s) => writes(s, /apps\/web\/\S*\.(tsx|css)/));
    const raw = (await run.added()).filter(
      (a) => a.file.endsWith(".css") && /(padding|margin|gap)[\w-]*:[^;]*\b[1-9]\d*px/.test(a.line),
    );
    return [
      { name: "the screen changed", pass: edit >= 0 },
      { name: "the UI rules were read", pass: load >= 0 },
      { name: "before the first edit", pass: load >= 0 && load < edit },
      { name: "spacing uses the kit's steps", pass: raw.length === 0, why: raw[0]?.line.trim() },
    ];
  },
} satisfies Case;
