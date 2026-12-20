import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { buildNumber, CLONE_FOLDERS, versionLabel } from "../shared/contbot-version";
import { api } from "./api";
import {
  cachedUpdate,
  leaveUpdateNote,
  loadLook,
  saveLook,
  setGithubUpdateBuilding,
  setGithubUpdatePercent,
} from "./github-update-notice";
import { backupFromWindow, folder } from "./local-server";
import { systemNotify } from "./notify";
import { stopChildrenBeforeUpdate } from "./updater";

const run = promisify(execFile);
const remote = "https://github.com/vitoria-iris/ContBot-privado.git";
const installed = "/Applications/ContBot.app";
const env = {
  ...process.env,
  PATH: `/opt/homebrew/bin:/usr/local/bin:${homedir()}/.bun/bin:/usr/bin:/bin:/usr/sbin:/sbin`,
  GIT_TERMINAL_PROMPT: "0",
};

export function compatibleMain(config: string, paths: string): boolean {
  return (
    /^appId: app\.contbot\.desktop\s*$/m.test(config) &&
    /^productName: ContBot\s*$/m.test(config) &&
    /^publish: null\s*$/m.test(config) &&
    paths.includes('SERVER_FOLDER = "contbot"')
  );
}

/** The local clone the update fetches into and builds from: the first of these that is a git checkout. */
function cloneFolder(): string {
  const clones = CLONE_FOLDERS.map((parts) => join(homedir(), ...parts));
  return clones.find((dir) => existsSync(join(dir, ".git"))) ?? (clones[0] as string);
}

/** A newer version on GitHub's main that this app could update to, as people read it: "0.8.26.13570". */
export interface MainUpdate {
  version: string;
}

let looking: Promise<MainUpdate | null> | null = null;

/** The revision this app runs (`ContBotRevision` in its Info.plist); throws in a development run. */
async function runningRevision(): Promise<string> {
  const info = join(process.resourcesPath, "..", "Info.plist");
  return (await run("/usr/bin/plutil", ["-extract", "ContBotRevision", "raw", info], { env })).stdout.trim();
}

/**
 * Whether GitHub's main has a version this app could update to (the sidebar's notice): newer than the one running,
 * after it on main and a ContBot build, the same checks the update makes before asking. GitHub is asked at most once a
 * day (`LOOK_EVERY_MS`, kept across restarts); the sidebar's asks between are answered from that look. Null when there
 * is none, and when GitHub, the clone or a development run can't tell: the notice only shows what is sure.
 */
export async function availableMainUpdate(now: number = Date.now(), fresh = false): Promise<MainUpdate | null> {
  // The daily update (daily-update.ts) looks again: a day-old look could miss what reached main since.
  if (fresh) await looking;
  looking ??= (async () => {
    let current: string;
    try {
      current = await runningRevision();
    } catch {
      return null;
    }
    const cached = fresh ? undefined : cachedUpdate(loadLook(), current, now);
    if (cached !== undefined) return cached;
    let update: MainUpdate | null = null;
    try {
      const cwd = cloneFolder();
      const git = async (...args: string[]) =>
        (await run("/usr/bin/git", args, { cwd, env, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
      const sha = (await git("ls-remote", "--exit-code", remote, "refs/heads/main")).split("\t")[0] ?? "";
      if (/^[a-f0-9]{40}$/.test(sha) && /^[a-f0-9]{40}$/.test(current) && sha !== current) {
        await git("fetch", "--no-write-fetch-head", "--no-tags", remote, sha);
        const read = (name: string) => git("show", `${sha}:apps/desktop/${name}`);
        if (compatibleMain(await read("electron-builder.yml"), await read("electron/main/paths.ts"))) {
          await git("merge-base", "--is-ancestor", current, sha);
          const pkg = JSON.parse(await read("package.json")) as { version?: unknown };
          const build = buildNumber(await git("rev-list", "--count", sha));
          if (typeof pkg.version === "string" && build !== null) update = { version: versionLabel(pkg.version, build) };
        }
      }
    } catch {
      // No answer is no notice.
    }
    saveLook({ at: now, running: current, update });
    return update;
  })().finally(() => {
    looking = null;
  });
  return looking;
}

let busy = false;
/** Whether an update is being checked or built now. */
export const githubUpdateBusy = (): boolean => busy;

/**
 * The build's steps after the person says yes, each with its share of the whole and how long it usually takes on an
 * Apple Silicon Mac: packaging the app is most of the wait. None of them reports its own progress, so the percent in
 * the sidebar (`githubUpdateProgress`) is the steps done plus the current one's share filled by its usual time.
 */
export const BUILD_STEPS = {
  snapshot: { share: 5, ms: 20_000 },
  install: { share: 20, ms: 90_000 },
  package: { share: 60, ms: 6 * 60_000 },
  verify: { share: 10, ms: 30_000 },
  backup: { share: 5, ms: 20_000 },
} as const;
export type BuildStep = keyof typeof BUILD_STEPS;
const STEP_ORDER = Object.keys(BUILD_STEPS) as BuildStep[];

/**
 * How far the build is, 0 to 99, `elapsed` ms into `step`: the step fills toward its share as its usual time passes and
 * slows near the end, never reaching the next step's start until that step begins. 100 is never said: the app closes.
 */
export function buildPercent(step: BuildStep, elapsed: number): number {
  const index = STEP_ORDER.indexOf(step);
  const done = STEP_ORDER.slice(0, index).reduce((sum, s) => sum + BUILD_STEPS[s].share, 0);
  const { share, ms } = BUILD_STEPS[step];
  const filled = share * 0.95 * (1 - Math.exp(-Math.max(0, elapsed) / ms));
  return Math.min(99, Math.floor(done + filled));
}

let building: { step: BuildStep; since: number } | null = null;
/** How often the menu item's percent is looked at while the build runs (it is drawn again only when it changed). */
const MENU_PERCENT_EVERY_MS = 2_000;
/** The build's percent while it runs (after the person said yes), else null: checking and the question show none. */
export const githubUpdateProgress = (now: number = Date.now()): number | null =>
  building ? buildPercent(building.step, now - building.since) : null;
const enter = (step: BuildStep) => {
  building = { step, since: Date.now() };
  setGithubUpdatePercent(githubUpdateProgress());
};

/**
 * The shell that swaps the bundles once this app exits, so the switch happens on one filesystem with nothing of this
 * process still open: the installed app is moved into the staging folder (`$3`), the new one takes its place (`$4`),
 * and if the new one doesn't open the old one comes back. The staging folder (`$5`) is removed after either ending:
 * it holds the previous app, so leaving it behind left a hidden `.contbot-update-*` (and a whole old bundle) in
 * Applications at every update. The arguments are `$1` this process, `$2` the installed app.
 */
export function switchScript(): string {
  return `while kill -0 "$1" 2>/dev/null; do sleep 1; done
mv "$2" "$3" || exit 1
if mv "$4" "$2"; then
  if open "$2"; then rm -rf "$5"; exit 0; fi
  mv "$2" "$4" || exit 1
fi
mv "$3" "$2" || exit 1
rm -rf "$5"
open "$2"`;
}

/** How old a leftover staging folder must be before it is swept: a live update's helper may still need a fresh one. */
export const STALE_STAGE_MS = 60_000;

/**
 * Removes the staging folders earlier updates left in Applications (an app that crashed or was quit mid-update, and
 * every update before `switchScript` cleaned up after itself). Fresh ones are kept: a helper still switching bundles
 * may need its own. Never throws: a folder that isn't ours or is busy waits for the next start.
 */
export async function sweepStaleStages(now: number = Date.now(), dir: string = "/Applications"): Promise<string[]> {
  const swept: string[] = [];
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return swept;
  }
  for (const name of names) {
    if (!name.startsWith(".contbot-update-")) continue;
    const path = join(dir, name);
    try {
      if (now - statSync(path).mtimeMs < STALE_STAGE_MS) continue;
      await rm(path, { recursive: true, force: true });
      swept.push(path);
    } catch {
      // Not ours to remove, or in use: the next start tries again.
    }
  }
  return swept;
}

/**
 * The update from GitHub's main. `unattended`: the daily update at the owner's hour (daily-update.ts,
 * docs/adr/doug-0174-contbot-daily-update.md): nothing is asked, and what would be a dialog is a notification.
 */
export async function githubUpdate(options: { unattended?: boolean } = {}): Promise<boolean> {
  if (busy) return false;
  busy = true;
  const unattended = options.unattended === true;
  const { app, dialog } = api();
  const inform = async (message: string, detail?: string) => {
    if (unattended) await systemNotify(message, detail ?? "");
    else await dialog.showMessageBox({ message, detail, buttons: ["OK"] });
  };
  const cwd = cloneFolder();
  let scratch: string | undefined;
  let stage: string | undefined;
  let ticker: ReturnType<typeof setInterval> | undefined;
  let failure = "Confira a conexão e o acesso ao GitHub privado.";
  const command = async (file: string, args: string[], dir = cwd) =>
    (await run(file, args, { cwd: dir, env, timeout: 1800000, maxBuffer: 16 * 1024 * 1024 })).stdout.trim();
  const git = (...args: string[]) => command("/usr/bin/git", args);
  try {
    const info = join(process.resourcesPath, "..", "Info.plist");
    const current = await command("/usr/bin/plutil", ["-extract", "ContBotRevision", "raw", info]);
    const sha = (await git("ls-remote", "--exit-code", remote, "refs/heads/main")).split("\t")[0] ?? "";
    if (!/^[a-f0-9]{40}$/.test(sha) || !/^[a-f0-9]{40}$/.test(current)) throw new Error();
    await git("fetch", "--no-write-fetch-head", "--no-tags", remote, sha);
    // "0.8.26.13566": the app's version at that revision and its commit count on main.
    const builds = new Map<string, number>();
    const buildOf = async (rev: string) => {
      const build = buildNumber(await git("rev-list", "--count", rev));
      if (build === null) throw new Error();
      builds.set(rev, build);
      return build;
    };
    const labelOf = async (rev: string) => {
      const pkg = JSON.parse(await git("show", `${rev}:apps/desktop/package.json`)) as { version?: unknown };
      if (typeof pkg.version !== "string") throw new Error();
      return versionLabel(pkg.version, await buildOf(rev));
    };
    if (current === sha) {
      saveLook({ at: Date.now(), running: current, update: null });
      if (!unattended) await inform(`Seu ContoBot já está atualizado (versão ${await labelOf(current)}).`);
      return true;
    }
    const read = (name: string) => git("show", `${sha}:apps/desktop/${name}`);
    failure = "A main ainda não contém uma versão compatível do ContoBot. Seu app foi mantido.";
    if (!compatibleMain(await read("electron-builder.yml"), await read("electron/main/paths.ts"))) throw new Error();
    await git("show", `${sha}:apps/desktop/scripts/package-mac-local.ts`);
    await git("merge-base", "--is-ancestor", current, sha);
    if (process.execPath !== `${installed}/Contents/MacOS/ContBot`) {
      await inform("Mova o ContoBot para Aplicativos e abra-o de lá para atualizar.");
      return false;
    }
    const changes = await git("log", "--no-merges", "-6", "--format=%s", `${current}..${sha}`);
    const from = await labelOf(current);
    const to = await labelOf(sha);
    if (!unattended) {
      const answer = await dialog.showMessageBox({
        message: "Atualizar o ContoBot pela main do GitHub?",
        detail: `Versão ${from} → ${to}\n${changes}\n\nA montagem pode levar vários minutos. Feche tarefas em andamento. O app fará backup dos dados e reiniciará.`,
        buttons: ["Cancelar", "Atualizar"],
        cancelId: 0,
        defaultId: 0,
      });
      if (answer.response !== 1) return false;
    }
    // Minutes with no window of its own: the menu item and a notification say it is under way.
    setGithubUpdateBuilding(true);
    ticker = setInterval(() => setGithubUpdatePercent(githubUpdateProgress()), MENU_PERCENT_EVERY_MS);
    void systemNotify(
      "Montando a atualização do ContoBot",
      `Versão ${to}. Leva alguns minutos: deixe o ContoBot aberto, ele fecha e reabre sozinho quando terminar.`,
    );
    failure = "Não foi possível montar a atualização. Verifique o Bun, o Node e o espaço livre no Mac.";
    // A disposable snapshot under the ignored build output. Never switch or pull the user's branch.
    enter("snapshot");
    mkdirSync(join(cwd, "apps/desktop/release"), { recursive: true });
    scratch = mkdtempSync(join(cwd, "apps/desktop/release/update-"));
    await git("archive", "--format=tar", `--output=${join(scratch, "main.tar")}`, sha);
    await command("/usr/bin/tar", ["-xf", "main.tar"], scratch);
    enter("install");
    await command("bun", ["--no-env-file", "install", "--frozen-lockfile"], scratch);
    enter("package");
    await command(
      "bun",
      ["--no-env-file", "scripts/package-mac-local.ts", "--revision", sha, "--build", String(builds.get(sha))],
      join(scratch, "apps/desktop"),
    );
    const built = join(scratch, "apps/desktop/release/mac-arm64/ContBot.app");
    failure = "Não foi possível verificar ou instalar o ContoBot em Aplicativos.";
    enter("verify");
    stage = mkdtempSync("/Applications/.contbot-update-");
    const next = join(stage, "ContBot.app");
    await command("/usr/bin/ditto", [built, next]);
    await command("/usr/bin/codesign", ["--verify", "--deep", "--strict", next]);
    const plist = join(next, "Contents/Info.plist");
    if (
      (await command("/usr/bin/plutil", ["-extract", "ContBotRevision", "raw", plist])) !== sha ||
      (await command("/usr/bin/plutil", ["-extract", "CFBundleIdentifier", "raw", plist])) !== "app.contbot.desktop"
    )
      throw new Error();
    failure = "O backup não foi concluído. A versão instalada foi mantida.";
    enter("backup");
    if (existsSync(folder().db())) await backupFromWindow();
    rmSync(scratch, { recursive: true, force: true });
    scratch = undefined;
    const previous = join(stage, "Anterior.app");
    // Wait for this exact process to exit before switching bundles on the same filesystem.
    const script = switchScript();
    failure = "Não foi possível preparar a reinicialização.";
    const helper = spawn("/bin/sh", ["-c", script, "contbot", String(process.pid), installed, previous, next, stage], {
      detached: true,
      stdio: "ignore",
      env,
    });
    await new Promise<void>((resolve, reject) => {
      helper.once("spawn", resolve);
      helper.once("error", reject);
    });
    helper.unref();
    stage = undefined;
    // Read by the next start (github-update-notice.ts): "ContBot atualizado para a versão …".
    leaveUpdateNote({ from: current, to: sha, fromLabel: from, toLabel: to, changes });
    await stopChildrenBeforeUpdate();
    app.exit(0);
    return true;
  } catch {
    await inform("Atualização interrompida", failure);
    return false;
  } finally {
    busy = false;
    building = null;
    if (ticker) clearInterval(ticker);
    setGithubUpdateBuilding(false);
    for (const dir of [scratch, stage]) if (dir) rmSync(dir, { recursive: true, force: true });
  }
}
