/**
 * The windows of the last quit come back, with the server last chosen in front: whatever asks for the first window of a
 * run, whatever order their covers are ready in, and however the system moves the focus while the app leaves.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { provideApi } from "../../electron/main/api";
import { registerHooks, resetHooks } from "../../electron/main/hooks";
import { allServerWindows, resetServerWindows } from "../../electron/main/main-ref";
import {
  focused,
  open,
  openApp,
  openAtStart,
  resetMainWindow,
  setLeaving,
  showUrl,
} from "../../electron/main/main-window";
import { appConfigDir, configurePaths } from "../../electron/main/paths";
import * as servers from "../../electron/main/servers";
import { resetSessions } from "../../electron/main/sessions";
import { resetWindowState } from "../../electron/main/window-state";
import * as workspaces from "../../electron/main/workspaces";

const HERE = "http://127.0.0.1:4311";
const OWN = "https://contobot.exemplo.com.br";
const OTHER = "https://outro.exemplo.com.br";
const OLD = "https://antigo.exemplo.com.br";

/** The windows on screen, the one in front last. */
let screen: FakeWindow[] = [];
/** Every window made, in order. */
let made: FakeWindow[] = [];
let ids = 0;

/** Anything not named here does nothing and answers nothing. */
const lenient = <T extends object>(target: T): T =>
  new Proxy(target, {
    get: (t, key) => (key in t || key === "then" ? Reflect.get(t, key) : () => undefined),
  });

const fakeContents = () =>
  lenient(
    Object.assign(new EventEmitter(), {
      id: ++ids,
      url: "",
      loadURL(url: string) {
        this.url = url;
        return Promise.resolve();
      },
      getURL(): string {
        return this.url;
      },
      isDestroyed: () => false,
      isLoading: () => false,
      executeJavaScript: () => Promise.resolve(),
      insertCSS: () => Promise.resolve(""),
      navigationHistory: {},
    }),
  );

class FakeWindow extends EventEmitter {
  webContents = fakeContents();
  contentView = { children: [], addChildView() {}, removeChildView() {} };
  constructor() {
    super();
    made.push(this);
    // biome-ignore lint/correctness/noConstructorReturn: the fake answers every call the window layer makes
    return lenient(this);
  }
  origin = () => new URL(this.webContents.url).origin;
  private raise = () => {
    screen = [...screen.filter((w) => w.webContents.id !== this.webContents.id), this];
  };
  show() {
    this.raise();
    focused(this as never);
  }
  showInactive() {
    this.raise();
  }
  moveTop() {
    this.raise();
  }
  focus() {}
  isVisible = () => screen.some((w) => w.webContents.id === this.webContents.id);
  isDestroyed = () => false;
  isFocused = () => false;
  isMinimized = () => false;
  isMaximized = () => false;
  isFullScreen = () => false;
  getPosition = () => [0, 0];
  getContentSize = () => [1200, 800];
}

const fakeSession = () => lenient({ clearCache: () => Promise.resolve(), clearStorageData: () => Promise.resolve() });

/** The covers' views, in the order made; while `slow`, each one's page loads only when the test says so. */
let covers: ReturnType<typeof fakeContents>[] = [];
let slow = false;

const view = () => {
  const webContents = fakeContents();
  const loading = slow;
  Object.assign(webContents, { isLoading: () => loading });
  covers.push(webContents);
  return lenient({ webContents });
};

const fakeElectron = () =>
  ({
    BrowserWindow: Object.assign(
      function BrowserWindow() {
        return new FakeWindow();
      },
      { getAllWindows: () => made },
    ),
    WebContentsView: function WebContentsView() {
      return view();
    },
    nativeTheme: lenient(Object.assign(new EventEmitter(), { shouldUseDarkColors: false })),
    screen: { getAllDisplays: () => [{ workArea: { x: 0, y: 0, width: 1920, height: 1080 } }] },
    session: { defaultSession: fakeSession(), fromPartition: () => fakeSession() },
    app: lenient({ getPreferredSystemLanguages: () => ["pt-BR"], getLocale: () => "pt-BR" }),
    systemPreferences: lenient({ getAnimationSettings: () => ({}) }),
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }), createFromBuffer: () => ({ isEmpty: () => true }) },
    ipcMain: lenient({}),
  }) as never;

let home = "";

const serversFile = () => join(appConfigDir(), "servers.json");
const saved = () =>
  JSON.parse(readFileSync(serversFile(), "utf8")) as { current: string; servers: string[]; open: string[] };

/** A run of the app over `servers.json` as `file`. */
function start(file: unknown) {
  mkdirSync(appConfigDir(), { recursive: true });
  writeFileSync(serversFile(), JSON.stringify(file));
  servers.load();
}

/** Every window's cover ready, and its reveal done. */
const settle = () => new Promise((done) => setTimeout(done, 400));

const shown = () => screen.map((w) => w.origin());

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "contobot-restore-"));
  configurePaths({ home, platform: "linux", env: {}, resources: null });
  provideApi(fakeElectron());
  screen = [];
  made = [];
  covers = [];
  slow = false;
});

afterEach(async () => {
  await settle();
  resetMainWindow();
  resetServerWindows();
  resetSessions();
  resetWindowState();
  resetHooks();
  provideApi(null);
  configurePaths(null);
  rmSync(home, { recursive: true, force: true });
});

const three = { current: HERE, servers: [HERE, OWN, OTHER], open: [OTHER, HERE, OWN] };

describe("the windows of the last quit", () => {
  test("opened by hand: every one comes back, the server last chosen in front", async () => {
    start(three);
    await openAtStart(null);
    await settle();
    expect(shown().sort()).toEqual([...three.servers].sort());
    expect(shown().at(-1)).toBe(HERE);
    expect(saved().current).toBe(HERE);
    expect(saved().open.sort()).toEqual([...three.servers].sort());
  });

  test("the server last chosen stays in front when its window is ready before the others", async () => {
    start(three);
    slow = true;
    await openAtStart(null);
    for (const cover of [...covers].reverse()) {
      cover.emit("did-finish-load");
      await Promise.resolve();
      await Promise.resolve();
    }
    expect(shown()).toHaveLength(3);
    expect(shown().at(-1)).toBe(HERE);
    expect(saved().current).toBe(HERE);
  });

  test("started in the background, then the icon clicked: none is forgotten", async () => {
    start(three);
    await openApp();
    await settle();
    expect(shown().at(-1)).toBe(HERE);
    expect(saved().open.sort()).toEqual([...three.servers].sort());
  });

  test("a link or a notification asks first: its server in front, the others behind it", async () => {
    start(three);
    await showUrl(`${OWN}/org/a/notifications`);
    await settle();
    expect(shown().at(-1)).toBe(OWN);
    expect(saved().current).toBe(OWN);
    expect(saved().open.sort()).toEqual([...three.servers].sort());
  });

  test("closed and opened again several times: the same server, nothing listed twice", async () => {
    start(three);
    for (let n = 0; n < 3; n += 1) {
      await openAtStart(null);
      await settle();
      expect(shown().at(-1)).toBe(HERE);
      expect(allServerWindows()).toHaveLength(3);
      // The next run reads what this one left.
      resetMainWindow();
      resetServerWindows();
      screen = [];
      servers.load();
    }
    expect(saved().servers).toEqual(three.servers);
    expect(saved().open).toHaveLength(3);
  });

  test("a second ask in the same run opens nothing again", async () => {
    start(three);
    await openAtStart(null);
    await open(new URL(OWN));
    await settle();
    expect(allServerWindows()).toHaveLength(3);
  });

  test("an entry that left the list, or is twice in it, never breaks the restore", async () => {
    start({ current: HERE, servers: [HERE, OWN, HERE, "not an address"], open: [OLD, OWN, OWN, HERE] });
    await openAtStart(null);
    await settle();
    expect(saved().servers).toEqual([HERE, OWN]);
    expect(allServerWindows().map((e) => e.serverOrigin)).toEqual([OWN, HERE]);
    expect(shown().at(-1)).toBe(HERE);
  });

  test("the focus moving while the app leaves chooses nothing", async () => {
    start(three);
    await openAtStart(null);
    await settle();
    setLeaving();
    for (const entry of allServerWindows()) focused(entry.window);
    expect(saved().current).toBe(HERE);
  });
});

describe("the workspaces list while the server here is still starting", () => {
  test("asked again during a read, it is read once more right after, not at the next minute", async () => {
    start({ current: null, servers: [] });
    let reads = 0;
    registerHooks({
      openOrigins: () => {
        reads += 1;
        return [];
      },
    });
    workspaces.start();
    workspaces.trigger();
    await new Promise((done) => setTimeout(done, 50));
    workspaces.stop();
    workspaces.resetWorkspaces();
    expect(reads).toBe(2);
  });
});
