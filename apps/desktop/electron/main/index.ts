/**
 * The app proper, as far as the main process's core goes: the IPC door, the commands, and the loops that keep the
 * computer's side going (the server list, the server here, the runners, the host sync, every server's workspaces, the
 * links and the updates). The windows, the tray, the menus, the notch and the main window's bridge are the window
 * layer's (`shell.ts`): it registers what it needs through `registerHooks`, `registerPage` and `register`. At start the
 * order is the window's first: `bootEarly` (the server list and the server here, in memory), the session's policy, the
 * main window and its cover, and only then `bootLate` (the runners, the host sync, the workspaces, the login item).
 */
import { app, ipcMain, powerSaveBlocker } from "electron";
import { refreshLoginItem, startedAtLogin } from "./autostart";
import { bootInfo } from "./boot-info";
import { registerCommands } from "./commands";
import { logLine } from "./cover";
import * as deepLink from "./deep-link";
import { COMPAT_ARG, warmDetails } from "./graphics";
import * as homeWidgets from "./home-widgets";
import { type BootResult, hooks } from "./hooks";
import * as hostSync from "./host-sync";
import { installIpc } from "./ipc";
import { beforeQuit, reopen, takeReopened } from "./lifecycle";
import * as local from "./local-server";
import { onLabels } from "./menus";
import { offerMove } from "./move-to-applications";
import { isLinux } from "./paths";
import * as prepare from "./prepare";
import { registerLinkHandler } from "./protocol-client";
import { runners, setKeepAliveHook, setOwnServer } from "./runners";
import * as servers from "./servers";
import { sessionFor, setIsHereForSessions } from "./sessions";
import { installShell, prepareSession } from "./shell";
import { setAppVersion } from "./version";
import * as workspaces from "./workspaces";

/**
 * The computer's side of the app that the first window needs, and nothing more: the server list, the server here (its
 * state is read and its start begun; its child starts on its own) and whether to show windows at all. Synchronous and
 * small: the main window is made right after it, and everything slower is `bootLate`.
 */
let suspendBlockerId: number | null = null;

function setAppSuspensionGuard(active: boolean): void {
  if (active) {
    if (suspendBlockerId === null || !powerSaveBlocker.isStarted(suspendBlockerId)) {
      suspendBlockerId = powerSaveBlocker.start("prevent-app-suspension");
    }
    return;
  }
  if (suspendBlockerId !== null) {
    if (powerSaveBlocker.isStarted(suspendBlockerId)) powerSaveBlocker.stop(suspendBlockerId);
    suspendBlockerId = null;
  }
}

export function bootEarly(): BootResult {
  const reopened = takeReopened();
  servers.load();
  setOwnServer(local.answeringLoopback);
  setKeepAliveHook(setAppSuspensionGuard);
  workspaces.setIsHere(local.isHere);
  // The server here keeps the default session at any of its addresses (sessions.ts).
  setIsHereForSessions(local.isHere);
  local.setHostSync(hostSync);
  local.load();
  const atLogin = startedAtLogin(process.argv, reopened);
  const resume = prepare.resume(atLogin);
  return { atLogin, resume };
}

/**
 * The rest of the computer's side, after the window is up and never in its way: the login item (migrated and written
 * again with its flag), the runners (the server here's homes start with them, so after it), the host sync and every
 * server's workspaces, for the site's menu and Preferences.
 */
export async function bootLate(): Promise<void> {
  // Desktop widget surfaces saved as active come back with their cached state; their sync follows in the background.
  homeWidgets.restoreHomeWidgets();
  const login = refreshLoginItem().catch(() => {});
  await runners.startAll().catch((error: unknown) => {
    process.stderr.write(`ContoBot: starting the runners: ${error instanceof Error ? error.message : String(error)}\n`);
  });
  hostSync.start();
  workspaces.start();
  // The Mac's version for "Copy details" and the cover's line: read now, never on the way to the first window.
  void warmDetails();
  // Registering protocol links (AppImage launcher + xdg-mime / source launch) runs after the first window paints.
  const linkTimer = setTimeout(() => {
    try {
      registerLinkHandler();
    } catch {
      // The links still open the app where the package registered them.
    }
  }, 1_500);
  linkTimer.unref();
  // After an update from GitHub's main: says it was updated, once (github-update-notice.ts).
  void import("./github-update-notice").then((m) => m.announceGithubUpdate()).catch(() => {});
  // The hidden `.contobot-update-*` folders earlier updates left in Applications (github-update.ts), each a whole old
  // bundle: swept at start, keeping the fresh ones a helper may still be switching.
  void import("./github-update").then((m) => m.sweepStaleStages()).catch(() => {});
  // The daily update at the owner's hour, on Brasília's clock (docs/adr/doug-0174-contobot-daily-update.md).
  void Promise.all([import("./daily-update"), import("./github-update")])
    .then(([daily, updater]) =>
      daily.startDailyUpdate({
        available: async () => (await updater.availableMainUpdate(Date.now(), true)) !== null,
        busy: updater.githubUpdateBusy,
        install: () => updater.githubUpdate({ unattended: true }),
      }),
    )
    .catch(() => {});
  await login;
}

function wireApp(): void {
  setAppVersion(app.getVersion());
  process.on("uncaughtException", (error) => {
    const msg = error instanceof Error ? (error.stack ?? error.message) : String(error);
    process.stderr.write(`ContoBot: uncaughtException: ${msg}\n`);
    logLine(`uncaughtException: ${msg}`);
  });
  process.on("unhandledRejection", (reason) => {
    const msg = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason);
    process.stderr.write(`ContoBot: unhandledRejection: ${msg}\n`);
    logLine(`unhandledRejection: ${msg}`);
  });
  app.on("child-process-gone", (_event, details) => {
    if (details.reason === "clean-exit") return;
    const msg = `child-process-gone: ${details.type} ${details.reason} (exit ${details.exitCode})`;
    process.stderr.write(`ContoBot: ${msg}\n`);
    logLine(msg);
  });
  installIpc(ipcMain, bootInfo, (label, width, height) => hooks.resizePage(label, width, height));
  homeWidgets.installHomeWidgetIpc();
  registerCommands();
  installShell();
  // A link opened while the app runs (a Mac), or carried by a second launch (Windows, Linux).
  app.on("open-url", (event, url) => {
    event.preventDefault();
    void deepLink.receiveWhenReady([url]);
  });
  app.on("second-instance", (_event, argv) => {
    // `--compatibility-mode` over a running app: it reopens, drawing as the switch now says (graphics.ts).
    if (isLinux() && argv.includes(COMPAT_ARG)) {
      void reopen(app);
      return;
    }
    if (deepLink.inArgs(argv)) void deepLink.receiveWhenReady(deepLink.urlsIn(argv));
    else void hooks.openMain(null);
  });
  // A tray app: closing the last window never quits it; "Quit" does.
  app.on("window-all-closed", () => {});
  app.on("before-quit", (event) => beforeQuit(event, app));
}

wireApp();
// Never `await app.whenReady()` at the top level of this module: it deadlocks (the app is ready only once the load ends).
void app
  .whenReady()
  .then(() => {
    const started = bootEarly();
    // The connection to the server the window opens is started before the window is: DNS, TCP and TLS are done by the
    // time its page is asked for.
    const site = servers.current();
    if (site) sessionFor(site.origin).preconnect({ url: site.origin, numSockets: 4 });
    prepareSession();
    // The main window and its cover come first; the servers' and the runners' work follows without waiting for them.
    // A link that opened the app (its own arguments on Windows and Linux, `open-url` on a Mac) waits for the windows.
    void Promise.resolve(hooks.ready(started))
      .catch((error: unknown) => {
        process.stderr.write(
          `ContoBot: opening the windows: ${error instanceof Error ? error.message : String(error)}\n`,
        );
      })
      .then(() => deepLink.markReady(deepLink.urlsIn(process.argv)));
    setImmediate(() => void bootLate());
    // A Mac app outside Applications can't update itself: once the app speaks the person's language, it offers to
    // move (move-to-applications.ts); asked at most once per run.
    onLabels((labels) => {
      void offerMove(labels)
        .then((result) => {
          if (result !== "not-needed" && result !== "waiting") logLine(`move to Applications: ${result}`);
        })
        .catch(() => {});
    });
  })
  .catch((error: unknown) => {
    process.stderr.write(
      `ContoBot: starting: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
  });

// What the window layer takes from here (`surface.ts`), through the entry that loads it.
export * from "./surface";
