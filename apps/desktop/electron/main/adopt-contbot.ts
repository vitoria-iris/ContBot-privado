/**
 * What a computer that ran the app under its old spelling keeps: the server's folder, the runners' state and the app's
 * own settings are taken over once, before anything of the app writes (docs/adr/doug-0222-contobot-name.md).
 *
 * Each folder is renamed, never copied or deleted, and a link stays at the old path, so paths saved inside the data still
 * lead to it and the previous build still opens. Every check runs before the first rename: while the old app, its server
 * or a runner is running, or where both folders hold something, nothing moves. The server's `.env` is not touched.
 */
import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  symlinkSync,
} from "node:fs";
import { join } from "node:path";
import { appConfigDir, appDataDir, homeDir, runnerRoot, serverFolder } from "./paths";

const OLD_APP_ID = "app.contbot.desktop";
const OLD_SERVER_FOLDER = "contbot";
const OLD_RUNNER_FOLDER = ".contbot-runner";
const OLD_LAUNCHD_PREFIX = "app.contbot.runner.desktop.";
/** The app's files in its data folder whose names carried the old spelling. */
const APP_FILES = ["daily-update.json", "update-check.json", "update.json"] as const;

export interface AdoptDeps {
  platform: NodeJS.Platform;
  /** A live process's command line, or null when no process has this pid. */
  commandOf: (pid: number) => string | null;
  /** Unloads one of the old app's background runners; it would hold its folder open for as long as it stayed loaded. */
  unloadAgent: (label: string) => void;
  /** Waits a little between looks at a lock that is being let go. */
  wait: (ms: number) => void;
}

export type Adopted =
  | { kind: "none" }
  | { kind: "moved"; folders: string[] }
  /** The old app, its server or a runner is running. */
  | { kind: "running" }
  /** Both the old folder and the new one hold something. */
  | { kind: "both"; from: string; to: string }
  | { kind: "failed"; from: string; to: string; error: string };

interface Pair {
  from: string;
  to: string;
}

const realDeps = (): AdoptDeps => ({
  platform: process.platform,
  commandOf: (pid) => {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EPERM") return null;
    }
    // Windows would need PowerShell for the line: a live pid is taken for what the lock says it is.
    if (process.platform === "win32") return "native.js runner ContBot";
    try {
      return execFileSync("ps", ["-o", "command=", "-p", String(pid)], { encoding: "utf8" });
    } catch {
      return null;
    }
  },
  unloadAgent: (label) => {
    const uid = typeof process.getuid === "function" ? process.getuid() : 0;
    spawnSync("launchctl", ["bootout", `gui/${uid}/${label}`], { stdio: "ignore" });
  },
  wait: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
});

const names = (dir: string): string[] => {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
};

/** A real folder (not the link a previous run left behind). */
const isFolder = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};

/** `to` holds something of its own: anything there that is not an empty folder and not `from` under another name. */
function occupied(from: string, to: string): boolean {
  try {
    lstatSync(to);
  } catch {
    return false;
  }
  try {
    if (realpathSync(to) === realpathSync(from)) return false;
  } catch {
    return true;
  }
  return !(isFolder(to) && names(to).length === 0);
}

function pidIn(file: string): number | null {
  try {
    const pid = (JSON.parse(readFileSync(file, "utf8")) as { pid?: unknown }).pid;
    return typeof pid === "number" && Number.isInteger(pid) && pid > 0 && pid !== process.pid ? pid : null;
  } catch {
    return null;
  }
}

/** The lock names a live process whose command line is one of ours (a pid reused after a restart is not). */
function held(file: string, mark: RegExp, deps: AdoptDeps): boolean {
  const pid = pidIn(file);
  if (pid === null) return false;
  const line = deps.commandOf(pid);
  return line !== null && mark.test(line);
}

/** Electron's single-instance lock on a Mac and Linux: a link named `<host>-<pid>`. */
function appOpen(userData: string, deps: AdoptDeps): boolean {
  let target: string;
  try {
    target = readlinkSync(join(userData, "SingletonLock"));
  } catch {
    return false;
  }
  const pid = Number(target.slice(target.lastIndexOf("-") + 1));
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
  return /cont?bot|electron/i.test(deps.commandOf(pid) ?? "");
}

const runnerLocks = (root: string): string[] =>
  [join(root, "orgs"), join(root, "host", "orgs")].flatMap((orgs) =>
    names(orgs).map((id) => join(orgs, id, "runner.lock")),
  );

/** The old app's background runners: unloaded and their files removed; the app writes its own again when asked to. */
function retireAgents(deps: AdoptDeps): void {
  if (deps.platform !== "darwin") return;
  const dir = join(homeDir(), "Library", "LaunchAgents");
  for (const name of names(dir)) {
    if (!name.startsWith(OLD_LAUNCHD_PREFIX) || !name.endsWith(".plist")) continue;
    deps.unloadAgent(name.slice(0, -".plist".length));
    rmSync(join(dir, name), { force: true });
  }
}

function pairs(): Pair[] {
  const sibling = (path: string, name: string): string => join(path, "..", name);
  const all = [
    { from: join(homeDir(), OLD_SERVER_FOLDER), to: serverFolder() },
    { from: join(homeDir(), OLD_RUNNER_FOLDER), to: runnerRoot() },
    { from: sibling(appDataDir(), OLD_APP_ID), to: appDataDir() },
    { from: sibling(appConfigDir(), OLD_APP_ID), to: appConfigDir() },
  ];
  return all.filter((pair, i) => all.findIndex((other) => other.to === pair.to) === i);
}

export function adoptContbot(deps: AdoptDeps = realDeps()): Adopted {
  const todo = pairs().filter((pair) => isFolder(pair.from));
  if (todo.length === 0) {
    renameAppFiles();
    return { kind: "none" };
  }
  const both = todo.find((pair) => occupied(pair.from, pair.to));
  if (both) return { kind: "both", ...both };

  const oldUserData = join(appDataDir(), "..", OLD_APP_ID);
  if (appOpen(oldUserData, deps)) return { kind: "running" };
  retireAgents(deps);
  const locks = runnerLocks(join(homeDir(), OLD_RUNNER_FOLDER));
  const runnerHeld = () => locks.some((lock) => held(lock, /runner/i, deps));
  for (let tries = 0; tries < 50 && runnerHeld(); tries += 1) deps.wait(200);
  if (runnerHeld() || held(join(homeDir(), OLD_SERVER_FOLDER, "server.lock"), /native\.js/, deps))
    return { kind: "running" };

  const folders: string[] = [];
  for (const { from, to } of todo) {
    try {
      if (isFolder(to)) rmdirSync(to);
      renameSync(from, to);
      symlinkSync(to, from, deps.platform === "win32" ? "junction" : "dir");
      folders.push(to);
    } catch (error) {
      // A link that couldn't be made leaves the data whole in its new place, where this app reads it.
      if (existsSync(to) && !existsSync(from)) {
        folders.push(to);
        continue;
      }
      return { kind: "failed", from, to, error: error instanceof Error ? error.message : String(error) };
    }
  }
  renameAppFiles();
  return { kind: "moved", folders };
}

/** Copies, not renames: the previous build, if opened again, still finds its own. */
function renameAppFiles(): void {
  for (const name of APP_FILES) {
    const from = join(appDataDir(), `contbot-${name}`);
    const to = join(appDataDir(), `contobot-${name}`);
    try {
      if (existsSync(from) && !existsSync(to)) copyFileSync(from, to);
    } catch {
      // A note about updates: the app makes it again.
    }
  }
}

/** What the person is told when the app must not open; null when it may. */
export function adoptProblem(result: Adopted): string | null {
  if (result.kind === "running")
    return "Feche o ContBot antigo (menu ContBot › Sair) e abra o ContoBot de novo. Nada foi movido.";
  if (result.kind === "both")
    return `Há dados em duas pastas e o ContoBot não escolhe por você. Nada foi movido.\n\nAntiga: ${result.from}\nNova: ${result.to}`;
  if (result.kind === "failed")
    return `Não foi possível mudar a pasta de nome.\n\nDe: ${result.from}\nPara: ${result.to}\n${result.error}\n\nNada foi apagado.`;
  return null;
}
