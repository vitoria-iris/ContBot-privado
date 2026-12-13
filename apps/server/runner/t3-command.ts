import { existsSync } from "node:fs";
import path from "node:path";
import { expandHome, readStoredConfig, runnerHome, updateConfig } from "./config";
import { RUNNER_COMMAND } from "./names";
import { readT3Runtime, t3CodeDirRefusal } from "./t3-code";

export const T3_USAGE = `Usage: ${RUNNER_COMMAND} t3 [status [--json] | use <T3 Code's data folder> | off]`;

export interface T3CommandIo {
  out: (line: string) => void;
  err: (line: string) => void;
  fetch?: typeof fetch;
  platform?: NodeJS.Platform;
}

/** What `t3 status` reports: the folder, and whether a T3 Code answers from it now. */
export interface T3CommandStatus {
  mode: "own" | "headless";
  baseDir?: string;
  endpoint?: string;
  answering?: boolean;
  problem?: string;
}

async function statusOf(baseDir: string | undefined, fetchFn: typeof fetch): Promise<T3CommandStatus> {
  if (!baseDir) return { mode: "headless" };
  try {
    const { origin } = readT3Runtime(baseDir);
    try {
      const res = await fetchFn(origin, { method: "GET", signal: AbortSignal.timeout(3000) });
      await res.body?.cancel().catch(() => undefined);
      return { mode: "own", baseDir, endpoint: origin, answering: true };
    } catch {
      return { mode: "own", baseDir, endpoint: origin, answering: false, problem: "T3 Code isn't answering there" };
    }
  } catch (err) {
    return { mode: "own", baseDir, answering: false, problem: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * `dougbot-runner t3 …`: which T3 Code coding agents work in on this computer (ADR doug-0137 addendum 2026-12-13).
 * `use` names the person's own T3 Code by its data folder, which is required: nothing is assumed about where a
 * computer keeps it. `off` goes back to each agent's own headless T3 Code. The running runner applies either at
 * its next request, with no restart.
 */
export async function t3Command(
  sub: string | undefined,
  target: string | undefined,
  flags: { json?: boolean },
  io: T3CommandIo,
  home = runnerHome(),
): Promise<number> {
  const fetchFn = io.fetch ?? fetch;
  switch (sub ?? "status") {
    case "status": {
      const status = await statusOf(readStoredConfig(home)?.t3Code?.baseDir, fetchFn);
      if (flags.json) {
        io.out(JSON.stringify(status));
        return 0;
      }
      if (status.mode === "headless") {
        io.out("Coding agents use their own headless T3 Code on this computer.");
        io.out(`To use yours instead: ${RUNNER_COMMAND} t3 use <T3 Code's data folder>`);
        return 0;
      }
      io.out(`Coding agents work in your T3 Code (data folder ${status.baseDir}).`);
      io.out(
        status.answering
          ? `It is answering at ${status.endpoint}: their threads show in your T3 Code.`
          : `Not reachable now: ${status.problem}. Open T3 Code; agents wait for it.`,
      );
      return 0;
    }
    case "use": {
      if (!target?.trim()) {
        io.err(`T3 Code's data folder is required (where T3 Code keeps userdata/). ${T3_USAGE}`);
        return 1;
      }
      const baseDir = expandHome(target.trim());
      const why = t3CodeDirRefusal(baseDir, readStoredConfig(home)?.mode);
      if (why) {
        io.err(`${why}.`);
        return 1;
      }
      updateConfig((c) => ({ ...c, t3Code: { baseDir } }), home);
      io.out(`Coding agents now work in your T3 Code (${baseDir}); their threads show there.`);
      if (!existsSync(path.join(baseDir, "userdata", "server-runtime.json"))) {
        io.out(
          "T3 Code hasn't run from that folder yet (no userdata/server-runtime.json): check it's the folder T3 Code uses.",
        );
      }
      if ((io.platform ?? process.platform) === "linux") {
        io.out(`On Linux the runner's box can't reach it: turn the box off (${RUNNER_COMMAND} box off) and restart.`);
      }
      return 0;
    }
    case "off":
      updateConfig((c) => {
        const { t3Code: _dropped, ...rest } = c;
        return rest;
      }, home);
      io.out("Coding agents go back to their own headless T3 Code on this computer.");
      return 0;
    default:
      io.err(T3_USAGE);
      return 1;
  }
}
