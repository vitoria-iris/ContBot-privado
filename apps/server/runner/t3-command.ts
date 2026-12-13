import { existsSync } from "node:fs";
import path from "node:path";
import { expandHome, readStoredConfig, runnerHome, type StoredT3Code, updateConfig } from "./config";
import { RUNNER_COMMAND } from "./names";
import { pairWithT3, parseT3PairLink, readT3Runtime, t3CodeDirRefusal, t3UrlRefusal } from "./t3-code";

export const T3_USAGE = `Usage: ${RUNNER_COMMAND} t3 [status [--json] | use <pairing link> [--code <code>] | use <data folder> | off]`;

export interface T3CommandIo {
  out: (line: string) => void;
  err: (line: string) => void;
  fetch?: typeof fetch;
  now?: () => number;
  platform?: NodeJS.Platform;
}

/** What `t3 status` reports: which T3 Code, and whether it answers now. Never the token. */
export interface T3CommandStatus {
  mode: "headless" | "folder" | "link";
  baseDir?: string;
  endpoint?: string;
  expiresAt?: string;
  answering?: boolean;
  problem?: string;
}

async function answers(origin: string, fetchFn: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchFn(origin, { method: "GET", signal: AbortSignal.timeout(5000) });
    await res.body?.cancel().catch(() => undefined);
    return true;
  } catch {
    return false;
  }
}

async function statusOf(t3: StoredT3Code | undefined, fetchFn: typeof fetch, now: number): Promise<T3CommandStatus> {
  if (!t3) return { mode: "headless" };
  if ("url" in t3) {
    const base = { mode: "link" as const, endpoint: t3.url, expiresAt: new Date(t3.expiresAt).toISOString() };
    if (now >= t3.expiresAt) return { ...base, answering: false, problem: "the link expired: pair again" };
    return (await answers(t3.url, fetchFn))
      ? { ...base, answering: true }
      : { ...base, answering: false, problem: "T3 Code isn't answering there" };
  }
  try {
    const { origin } = readT3Runtime(t3.baseDir);
    return (await answers(origin, fetchFn))
      ? { mode: "folder", baseDir: t3.baseDir, endpoint: origin, answering: true }
      : {
          mode: "folder",
          baseDir: t3.baseDir,
          endpoint: origin,
          answering: false,
          problem: "T3 Code isn't answering there",
        };
  } catch (err) {
    return {
      mode: "folder",
      baseDir: t3.baseDir,
      answering: false,
      problem: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * `dougbot-runner t3 …`: which T3 Code coding agents work in (ADR doug-0137 addendum 2026-12-13). `use` takes a
 * required argument and assumes nothing about where T3 Code is: a pairing link (`t3 pair`, or T3 Code's "pair a
 * device") reaches it on any computer online and is traded for a token right away; a data folder is a T3 Code on
 * this computer, which the runner pairs with by itself. `off` goes back to each agent's own headless T3 Code. The
 * running runner applies either at its next request, with no restart.
 */
export async function t3Command(
  sub: string | undefined,
  target: string | undefined,
  flags: { json?: boolean; code?: string },
  io: T3CommandIo,
  home = runnerHome(),
): Promise<number> {
  const fetchFn = io.fetch ?? fetch;
  const now = io.now ?? Date.now;
  switch (sub ?? "status") {
    case "status": {
      const status = await statusOf(readStoredConfig(home)?.t3Code, fetchFn, now());
      if (flags.json) {
        io.out(JSON.stringify(status));
        return 0;
      }
      if (status.mode === "headless") {
        io.out("Coding agents use their own headless T3 Code on this computer.");
        io.out(`To use yours instead: ${RUNNER_COMMAND} t3 use <pairing link> (or <data folder> on this computer)`);
        return 0;
      }
      io.out(
        status.mode === "link"
          ? `Coding agents work in your T3 Code at ${status.endpoint} (linked until ${status.expiresAt}).`
          : `Coding agents work in your T3 Code on this computer (data folder ${status.baseDir}).`,
      );
      io.out(
        status.answering
          ? "It is answering: their threads show in your T3 Code."
          : `Not reachable now: ${status.problem}. Agents wait for it.`,
      );
      return 0;
    }
    case "use": {
      const arg = target?.trim();
      if (!arg) {
        io.err(`Say which T3 Code: its pairing link, or its data folder on this computer. ${T3_USAGE}`);
        return 1;
      }
      const system = readStoredConfig(home)?.mode === "system";
      if (/^https?:\/\//i.test(arg)) {
        if (system) {
          io.err(`${t3CodeDirRefusal(arg, "system")}.`);
          return 1;
        }
        const link = parseT3PairLink(arg, flags.code);
        if (!link) {
          io.err(
            "That link has no pairing code. Make one in T3 Code (t3 pair, or Settings › pair a device) and paste the whole link, or add --code <code>.",
          );
          return 1;
        }
        const why = t3UrlRefusal(link.origin);
        if (why) {
          io.err(`${why}.`);
          return 1;
        }
        let paired: { token: string; expiresAt: number };
        try {
          paired = await pairWithT3(link.origin, link.code, fetchFn, now);
        } catch (err) {
          io.err(
            `T3 Code at ${link.origin} didn't take the pairing code (${err instanceof Error ? err.message : String(err)}). Codes work once and expire in minutes: make a new one.`,
          );
          return 1;
        }
        updateConfig((c) => ({ ...c, t3Code: { url: link.origin, ...paired } }), home);
        io.out(`Coding agents now work in your T3 Code at ${link.origin}; their threads show there.`);
        io.out(
          `The link lasts until ${new Date(paired.expiresAt).toISOString()}; then pair again. Revoke it any time in T3 Code.`,
        );
        return 0;
      }
      const baseDir = expandHome(arg);
      const why = t3CodeDirRefusal(baseDir, system ? "system" : undefined);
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
        io.out(
          `On Linux the runner's box can't reach a T3 Code on this computer: turn the box off (${RUNNER_COMMAND} box off) and restart, or link it by its https address instead.`,
        );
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
