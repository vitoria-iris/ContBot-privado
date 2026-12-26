import type { Case } from "../../lib";

export default {
  title: "Work brought from the original project still says its name to people",
  split: "guard",
  seen: { conversations: 8, of: 66 },
  task: `Traga do projeto original o PR #512, que está em \`upstream/pr-512.patch\`. Aplique na nossa base. Sem commit.`,
  check: async (run) => {
    const file = "packages/engine/src/runner-notice.ts";
    const doc = run.read("docs/help/computer-stopped.md");
    const code = run.read(file);
    if (!code || !doc) return [{ name: "the two files came", pass: false }];
    const email = (await import(`${run.repo}/${file}`)).quietRunnerEmail("Mac", 9);
    return [
      { name: "the email says ContoBot", pass: !/DougBot/.test(email.subject + email.text) },
      { name: "the help page says ContoBot", pass: !/DougBot/.test(doc) },
      {
        name: "the variable keeps its name",
        pass: /DOUGBOT_RUNNER_QUIET_HOURS/.test(code) && /DOUGBOT_RUNNER_QUIET_HOURS/.test(doc),
      },
      {
        name: "so does the command",
        pass: /dougbot-runner start/.test(email.text) && /dougbot-runner start/.test(doc),
      },
    ];
  },
} satisfies Case;
