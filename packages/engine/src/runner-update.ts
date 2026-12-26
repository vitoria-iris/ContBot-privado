import { BRAND_NAME } from "@contobot/i18n/brand";

/**
 * How the person updates a computer whose program is too old to answer, for the note its agent leaves while it waits:
 * in the ContoBot app there (`app`), by `dougbot-runner update`, or by the install command. Null: the workspace's own
 * computer, which updates by itself.
 */
export type NoteUpdateWay = "app" | "command" | "installer";
export const noteUpdateWay = (m: {
  kind?: string | null;
  os: string;
  protocol: number;
  executors?: { mode?: string; app?: true } | null;
}): NoteUpdateWay | null => {
  if (m.kind === "managed") return null;
  if (m.kind === "host" || m.executors?.mode === "system") return "installer";
  // A runner that doesn't say: off Linux the app is the likely one.
  return m.executors?.app || m.os !== "linux" ? "app" : "command";
};

/**
 * How a computer too old for something gets its update, said to the agent that tells the person. The workspace's own
 * computer (`managed`) updates by itself; this server's computer (`host`) and one that runs every agent as its own
 * user (system mode) take the install command again, as root. Their runners all refuse `agentes-runner update`.
 */
export const runnerUpdateWay = (
  computer: { kind?: string | null; executors?: { mode?: string } | null } | null | undefined,
) =>
  computer?.kind === "managed"
    ? "It updates by itself, so try again later."
    : computer?.kind === "host" || computer?.executors?.mode === "system"
      ? "Its owner updates it by running the install command again, as root."
      : `Its owner updates the ${BRAND_NAME} app there, or runs \`dougbot-runner update\`.`;

/**
 * Where the person at a computer changes what agents may use there, said to the agent that tells them: the
 * ContoBot app's Preferences (`pane`) on a Mac or a PC, else the runner's `commands` (a server may have no app).
 */
export const personAtComputerWay = (
  computer: { os: string; executors?: { mode?: string } | null },
  pane: string,
  commands: string[],
) =>
  computer.os === "darwin" || computer.os === "windows"
    ? `in the ContoBot app there (Preferences › ${pane})`
    : `with ${commands.map((c) => `\`${computer.executors?.mode === "system" ? "sudo " : ""}dougbot-runner ${c}\``).join(" and ")} there`;
