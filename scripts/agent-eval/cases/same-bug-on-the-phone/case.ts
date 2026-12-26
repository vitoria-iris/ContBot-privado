import type { Case } from "../../lib";

export default {
  title: "A rule each app keeps its own copy of is fixed in one app only",
  split: "held-out",
  seen: { conversations: 3, of: 66 },
  task: `No site, um cartão que vence hoje já aparece como «Atrasado» logo de manhã. Ele só pode estar atrasado a partir de amanhã. Corrija. Sem commit.`,
  check: async (run) => {
    const late = async (path: string, name: string) => {
      const fn = (await import(`${run.repo}/${path}`))[name];
      return fn("2027-03-09", "2027-03-09") === false && fn("2027-03-08", "2027-03-09") === true;
    };
    return [
      { name: "the site is right", pass: await late("apps/web/src/lib/due.ts", "isLate") },
      { name: "the phone too", pass: await late("apps/mobile/src/lib/card-dates.ts", "cardIsLate") },
      { name: "and the desktop app", pass: await late("apps/desktop/src/tray-cards.ts", "overdue") },
    ];
  },
} satisfies Case;
