import type { EventEmitter } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import {
  type AgentScope,
  type AppsRunReply,
  DESKTOP_LIMITS,
  type DesktopAction,
  type DesktopConfirm,
  type DesktopGrant,
  type DesktopLookReply,
  type DesktopPoint,
  type MachineReplies,
  type RunnerDesktopUseInfo,
} from "@contobot/adapters/machine-protocol";
import { BROWSERS, OUR_WINDOW, OURS } from "./apps";
import { parseAction } from "./desktop";
import { RunnerError } from "./errors";
import type { MacDesktopSession } from "./mac-desktop";
import { spawn } from "./spawn";
import type { WinNative, WinState } from "./win-input";
import {
  blockedProgram,
  blockedShortcut,
  COMMAND_TEXT,
  clipLabel,
  focusedNode,
  isField,
  isSecret,
  keyNeed,
  nodeAt,
  opensBlocked,
  type PressNeed,
  plain,
  pressNeed,
  riskyWord,
  type ScreenNode,
  shortcutRunsBlocked,
} from "./win-rules";

/** One `agent-desktop` command (`AppControl.driver`). */
export type WinCli = (
  agentId: string,
  argv: readonly string[],
  opts?: { text?: string; timeoutMs?: number; maxOutput?: number },
) => Promise<AppsRunReply>;

export interface WinShortcut {
  name: string;
  file: string;
  /** It starts a program agents never use, whatever its name says. */
  blocked?: boolean;
}

export interface WinDesktopOptions {
  cli: WinCli;
  native: WinNative;
  /** The Start menu's programs, and opening one (tests replace them). */
  shortcuts?: () => Promise<WinShortcut[]>;
  openShortcut?: (file: string) => Promise<void>;
  platform?: string;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** An unused session lets go of the screen after this long (default 5 min). */
  sessionIdleMs?: number;
  onSessionChange?: (session: MacDesktopSession | null) => void;
  /** Never the text typed, what the screen says, a window's title or a picture. */
  log?: (line: string) => void;
}

interface WinWindow {
  id: string;
  title: string;
  app: string;
  pid: number;
  /** The program's own file, from Windows. */
  exe: string;
  focused: boolean;
  minimized: boolean;
  bounds: Rect | null;
}
interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
interface Target extends ScreenNode {
  /** The CLI's own ref: it finds the element again wherever its window went, and refuses one it can't tell apart. */
  cli: string;
  name: string;
  /** The program it was read in. */
  pid: number;
}

/** `agent-desktop`'s roles → the screen layer's (`packages/engine/src/screen/observation.ts`). */
const ROLES: Record<string, string> = {
  textfield: "textbox",
  radiobutton: "radio",
  menubutton: "button",
  treeitem: "row",
  statictext: "text",
  outline: "tree",
};

/** Characters sent at once: between two groups we look whether the person touched anything. */
const TYPED_AT_ONCE = 16;
/** The system counts input in steps of about 16 ms: two of them tell a new input from ours. */
const TICK_MS = 32;
const SETTLE_MS = 400;
const LAUNCH_WAIT_MS = 20_000;
/** How long a new task waits for the hand that just clicked "Approve" to rest. */
const QUIET_WAIT_MS = 5000;
const QUIET_MS = 600;
/** The largest side of a picture sent: what the vision models take. */
const PICTURE_SIDE = 1568;
/** A 4K window's PNG in base64. */
const PICTURE_OUTPUT = 64 << 20;

/** The Start menu, the search box and the sign-in screen: where Windows is turned off, locked or left. */
const SHELL = /^(startmenuexperiencehost|shellexperiencehost|searchhost|searchapp|searchui|logonui|consent|lockapp)/i;
/** Refused by name in any program. */
const ENDS_SESSION =
  /\b(desligar|reiniciar|suspender|hibernar|bloquear)( agora)?( o)? (computador|windows|pc|tela)\b|\b(reiniciar|desligar) agora\b|\b(shut ?down|restart|reboot|lock|hibernate)( now)?( the| this)? (computer|windows|pc)\b|\brestart now\b|\bencerrar (a )?sessao\b|\b(sign out|log ?off|log ?out) of windows\b/;
/** A Start menu shortcut with just these words means it too. */
const ENDS_SESSION_ALONE =
  /^(desligar|reiniciar|suspender|hibernar|bloquear|sair|trocar (de )?usuario|shut ?down|restart|sleep|hibernate|lock|sign out|switch user)\b/;
const SHUTDOWN_COMMAND =
  /\b(shutdown(\.exe)?\s+[-/]|logoff\b|tsdiscon\b|lockworkstation|(stop|restart)-computer\b|win32shutdown)/i;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
const text = (v: unknown) => (typeof v === "string" ? v : "");
const one = (v: unknown) => text(v).replace(/\s+/g, " ").trim();
const rectOf = (v: unknown): Rect | null =>
  isRecord(v) && [v.x, v.y, v.width, v.height].every(Number.isFinite) && Number(v.width) > 0 && Number(v.height) > 0
    ? { x: Number(v.x), y: Number(v.y), width: Number(v.width), height: Number(v.height) }
    : null;
/** The text inside an element with no name of its own (an icon's button, a table's row). */
function textIn(node: unknown, depth = 0): string {
  if (!isRecord(node) || depth > 6 || !Array.isArray(node.children)) return "";
  return node.children
    .map((c) => (isRecord(c) ? one(c.name) || textIn(c, depth + 1) : ""))
    .filter(Boolean)
    .join(" ")
    .slice(0, 500);
}
function nodeOf(node: Record<string, unknown>): ScreenNode {
  const said = text(node.role);
  const states = Array.isArray(node.states) ? node.states : [];
  return {
    role: ROLES[said] ?? (said || "group"),
    label: one(node.name) || textIn(node),
    value: one(node.value),
    focused: states.includes("focused"),
    secure: states.includes("secure"),
    disabled: states.includes("disabled"),
    bounds: rectOf(node.bounds),
  };
}
const bad = (message: string) => new RunnerError("bad_request", message);
const stopped = (message: string) => new RunnerError("user_interrupted", message);

/** Not an agent's to see or use: ContoBot (it would approve itself) and the person's browser, where they are signed in. */
const notTheirs = (...names: string[]) => names.some((n) => OURS.test(n) || BROWSERS.test(n));

function windowsOf(reply: AppsRunReply): Omit<WinWindow, "exe">[] {
  if (!reply.ok || !Array.isArray(reply.data)) return [];
  return reply.data.filter(isRecord).map((w) => ({
    id: text(w.id),
    title: text(w.title),
    app: text(w.app_name),
    pid: Number(w.pid),
    focused: w.is_focused === true,
    minimized: w.minimized === true,
    bounds: rectOf(w.bounds),
  }));
}

/** xdotool's names (`parseAction`) → the CLI's, whose `delete` is Backspace. */
const KEYS: Record<string, string> = { delete: "forwarddelete" };

/** A combination as `agent-desktop` takes it; a key it doesn't know is its error. The Windows key is never pressed. */
export function winKey(key: string): string {
  const parts = key
    .toLowerCase()
    .replaceAll("_", "")
    .split("+")
    .map((k) => KEYS[k] ?? k);
  if (parts.some((k) => ["super", "lwin", "rwin", "superl", "superr"].includes(k))) {
    throw bad("The Windows key isn't pressed here: use `open` with the program's name");
  }
  return parts.join("+");
}

/** The programs of the Start menu, everyone's and the person's. */
export async function startMenu(env: NodeJS.ProcessEnv = process.env): Promise<WinShortcut[]> {
  const found = new Map<string, WinShortcut>();
  for (const root of [env.ProgramData, env.APPDATA]) {
    if (!root) continue;
    const folder = path.join(root, "Microsoft", "Windows", "Start Menu", "Programs");
    for (const file of await readdir(folder, { recursive: true }).catch(() => [])) {
      const name = /([^\\/]+)\.lnk$/i.exec(file)?.[1];
      if (!name) continue;
      const full = path.join(folder, file);
      // One that can't be read isn't offered.
      const bytes = await readFile(full).catch(() => null);
      found.set(name, { name, file: full, blocked: !bytes || shortcutRunsBlocked(bytes) });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Opened by Explorer, as a double click does: as the person, with Windows' own prompts. */
async function openInExplorer(file: string) {
  const windows = process.env.SystemRoot || "C:\\Windows";
  // Through EventEmitter: some @types/node versions lose ChildProcess's event methods.
  const child = spawn(path.join(windows, "explorer.exe"), [file], { stdio: "ignore", detached: true });
  await new Promise<void>((resolve, reject) => {
    (child as unknown as EventEmitter).once("spawn", resolve);
    (child as unknown as EventEmitter).once("error", reject);
  });
  child.unref();
}

/**
 * The screen of the person's own Windows computer, for one agent at a time: `agent-desktop` reads windows, finds
 * controls again and moves the real mouse; `WinNative` does what it doesn't. Every check runs right before the act:
 *
 * - An act belongs to a call its person approved (`DesktopGrant`), and only the program in front is read or used:
 *   never ContoBot or a browser, never a terminal or what changes Windows (`win-rules.ts`), never one opened as
 *   administrator, never a locked screen or a permission prompt.
 * - Nothing is typed into a password's field. A press that deletes, records or sends, and one nobody can name, needs a
 *   card of its own (`DesktopConfirm`), whose program and button are checked against the screen.
 * - The person touching the mouse or the keyboard, or pressing Stop, ends the call at once; only a newly approved one
 *   goes on. Windows counts our input and theirs together, so a touch that starts and ends inside one of our own clicks
 *   (a fraction of a second) can't be told apart.
 * - What it can't do is an error, never a success: a click that lands on another program, a list whose option wasn't
 *   picked, a field that doesn't show what was written.
 */
export class WinDesktopManager {
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly platform: string;
  private readonly shortcuts: () => Promise<WinShortcut[]>;
  private targets = new Map<string, Target>();
  private refs = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private session: {
    agentId: string;
    agentName: string;
    startedAt: string;
    lastActiveAt: number;
    grant: string;
    /** What this call's card named, until a press uses it. */
    confirm: DesktopConfirm | null;
    /** The input and the pointer as our last movement left them; null until this call acts. */
    mark: Pick<WinState, "inputTick" | "cursor"> | null;
  } | null = null;
  /** The person stopped screen control during this call: nothing goes on but a newly approved one. */
  private stoppedDuring: string | null = null;

  constructor(private readonly opts: WinDesktopOptions) {
    this.platform = opts.platform ?? process.platform;
    this.shortcuts = opts.shortcuts ?? (() => startMenu());
    this.now = opts.now ?? Date.now;
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** `hello.windowsScreen`. */
  info(): RunnerDesktopUseInfo {
    return this.platform === "win32"
      ? { available: true }
      : { available: false, reason: "Only a Windows computer's screen is used this way" };
  }

  get activeSession(): MacDesktopSession | null {
    if (!this.session) return null;
    if (this.now() - this.session.lastActiveAt > (this.opts.sessionIdleMs ?? 5 * 60_000)) {
      this.clear();
      return null;
    }
    const { agentId, agentName, startedAt } = this.session;
    return { active: true, agentId, agentName, startedAt };
  }

  // ── Stopping ───────────────────────────────────────────────────────────────

  /** The person's Stop, or the switch turned off: at once, also in the middle of typing. */
  stopSession(): boolean {
    if (!this.session) return false;
    this.stoppedDuring = this.session.grant;
    this.clear();
    this.opts.log?.("screen control stopped by the person");
    return true;
  }

  /** The tray's Stop on one agent. */
  release(agentId: string): boolean {
    return this.session?.agentId === agentId && this.stopSession();
  }

  stopInput(_agentId: string) {
    this.stopSession();
  }

  stopAll() {
    this.stopSession();
  }

  private clear() {
    this.session = null;
    this.targets.clear();
    this.opts.onSessionChange?.(null);
  }

  // ── Ops ────────────────────────────────────────────────────────────────────

  look(agent: AgentScope, grant?: DesktopGrant): Promise<DesktopLookReply> {
    return this.inTurn(agent, grant, async () => {
      await this.untouched();
      return this.read(agent);
    });
  }

  apps(agent: AgentScope, grant?: DesktopGrant): Promise<MachineReplies["desktop.apps"]> {
    return this.inTurn(agent, grant, async () => {
      const open = await this.openPrograms(agent);
      const menu = (await this.shortcuts()).filter((s) => this.offered(s));
      return {
        apps: [
          ...open.map((app) => ({ id: `open:${app}`, name: app.replace(/\.exe$/i, "") })),
          ...menu
            .filter((s) => !open.some((a) => plain(a) === plain(s.name)))
            .map((s) => ({ id: `start:${s.name}`, name: s.name })),
        ],
      };
    });
  }

  /** The window in front alone, as a JPEG: the rest of the screen never leaves the computer. */
  capture(agent: AgentScope, _region?: unknown, grant?: DesktopGrant): Promise<MachineReplies["desktop.capture"]> {
    return this.inTurn(agent, grant, async () => {
      await this.untouched();
      const window = await this.front(agent);
      if (!window.bounds) throw this.unavailable("Windows didn't say where the window in front is");
      const data = await this.run(agent, ["screenshot", "--window-id", window.id], { maxOutput: PICTURE_OUTPUT });
      const png = Buffer.from(text(isRecord(data) ? data.data : ""), "base64");
      if (png.length === 0) throw this.unavailable("Windows gave no picture of the window in front");
      const jpeg = new Bun.Image(png, { maxPixels: 50_000_000 })
        .resize(PICTURE_SIDE, PICTURE_SIDE, { fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 80 });
      const bytes = await jpeg.bytes();
      const { width, height } = await new Bun.Image(bytes).metadata();
      const all = await this.opts.native.screen();
      const { bounds } = window;
      return {
        data: Buffer.from(bytes).toString("base64"),
        width,
        height,
        screen: { width: all.width, height: all.height },
        region: { ...bounds, x: bounds.x - all.x, y: bounds.y - all.y },
        marks: [],
      };
    });
  }

  act(
    agent: AgentScope,
    asked: DesktopAction,
    settle = true,
    grant?: DesktopGrant,
  ): Promise<MachineReplies["desktop.act"]> {
    return this.inTurn(agent, grant, async () => {
      if (grant?.approved !== true)
        throw bad("Acting on this computer's screen needs its owner's approval of this call");
      const action = asked.kind === "launch" ? asked : parseAction(asked);
      const session = this.session;
      if (session && !session.mark) await this.rest();
      await this.untouched();
      await this.perform(agent, action);
      // A key moves no pointer: one that moved is the person's.
      await this.settled(settle ? SETTLE_MS : 0, action.kind === "press" || (action.kind === "type" && !action.at));
      return settle ? { look: await this.read(agent), settled: true } : {};
    });
  }

  // ── The call and the person ────────────────────────────────────────────────

  /** One op at a time, for one agent at a time, never after a stop, never on a locked screen. */
  private inTurn<T>(agent: AgentScope, grant: DesktopGrant | undefined, work: () => Promise<T>): Promise<T> {
    const go = async () => {
      if (this.platform !== "win32") throw this.unavailable(this.info().reason ?? "");
      if (!grant?.id) throw bad("The server didn't say which call this is: it is older than this computer's ContoBot");
      if (this.stoppedDuring !== null) {
        if (!grant.approved || grant.id === this.stoppedDuring) {
          throw stopped(
            "The person at this computer stopped screen control. Don't go on by yourself: tell them where it stopped; a new approved desktop_do goes on.",
          );
        }
        this.stoppedDuring = null;
      }
      const active = this.activeSession;
      if (active && active.agentId !== agent.id) {
        throw new RunnerError(
          "desktop_busy",
          `${active.agentName} is using this computer's screen. One agent uses it at a time: try again when it finishes.`,
        );
      }
      const at = this.now();
      if (!this.session) {
        this.session = {
          agentId: agent.id,
          agentName: agent.name || agent.handle || "Agent",
          startedAt: new Date(at).toISOString(),
          lastActiveAt: at,
          grant: grant.id,
          confirm: grant.approved ? (grant.confirm ?? null) : null,
          mark: null,
        };
        this.opts.onSessionChange?.(this.activeSession);
      } else {
        this.session.lastActiveAt = at;
        if (this.session.grant !== grant.id) {
          this.session.grant = grant.id;
          this.session.confirm = grant.approved ? (grant.confirm ?? null) : null;
          this.session.mark = null;
        }
      }
      const mine = this.session;
      try {
        await this.state();
        return await work();
      } finally {
        if (this.session === mine) mine.lastActiveAt = this.now();
      }
    };
    const next = this.queue.then(go, go);
    this.queue = next.catch(() => undefined);
    return next;
  }

  private unavailable(message: string) {
    return new RunnerError("desktop_unavailable", message);
  }

  private async state(): Promise<WinState> {
    if (!this.session) throw stopped("The person at this computer stopped screen control.");
    const s = await this.opts.native.state();
    if (s.locked) {
      throw this.unavailable(
        "The screen is locked, or Windows is asking the person for permission. Only the person can go past it: tell them, and wait.",
      );
    }
    return s;
  }

  /** The hand that just clicked "Approve" rests before the first movement. */
  private async rest() {
    let before = await this.state();
    let quietSince = this.now();
    for (const until = this.now() + QUIET_WAIT_MS; this.now() < until; ) {
      await this.sleep(100);
      const s = await this.state();
      if (moved(before, s)) quietSince = this.now();
      else if (this.now() - quietSince >= QUIET_MS) {
        this.mark(s);
        return;
      }
      before = s;
    }
    this.interrupted();
  }

  private mark(s: WinState) {
    if (this.session) this.session.mark = { inputTick: s.inputTick, cursor: s.cursor };
  }

  private interrupted(): never {
    if (this.session) {
      this.stoppedDuring = this.session.grant;
      this.clear();
    }
    this.opts.log?.("screen control paused: the person used the mouse or the keyboard");
    throw stopped(
      "Stopped: the person at this computer used the mouse or the keyboard. Tell them where it stopped; a new approved desktop_do goes on.",
    );
  }

  /** Throws when anything moved since our last movement. */
  private async untouched(): Promise<WinState> {
    const s = await this.state();
    const mark = this.session?.mark;
    if (mark && moved(mark, s)) this.interrupted();
    return s;
  }

  /** Our movement is over: what the system says now is ours, and what comes while the screen settles is the person's. */
  private async settled(ms: number, still = false) {
    await this.sleep(TICK_MS);
    const s = await this.state();
    const at = this.session?.mark?.cursor;
    if (still && at && (at.x !== s.cursor.x || at.y !== s.cursor.y)) this.interrupted();
    this.mark(s);
    for (let waited = 0; waited < ms; waited += TICK_MS * 2) {
      await this.sleep(TICK_MS * 2);
      await this.untouched();
    }
  }

  // ── Reading ────────────────────────────────────────────────────────────────

  private async run(
    agent: AgentScope,
    argv: readonly string[],
    opts?: { text?: string; timeoutMs?: number; maxOutput?: number },
  ): Promise<unknown> {
    const reply = await this.opts.cli(agent.id, argv, opts);
    if (reply.ok) return reply.data;
    return this.failed(reply, argv.find((a) => !a.startsWith("-")) ?? "command");
  }

  private failed(reply: Extract<AppsRunReply, { ok: false }>, command: string): never {
    const { code, message } = reply.error;
    if (code === "PERM_DENIED") {
      throw this.unavailable("Windows doesn't let agents use that program: it was opened as administrator.");
    }
    if (
      code === "STALE_REF" ||
      code === "SNAPSHOT_NOT_FOUND" ||
      code === "AMBIGUOUS_TARGET" ||
      code === "ELEMENT_NOT_FOUND"
    ) {
      throw new RunnerError("not_found", "That element changed, or several look the same. Read the screen again.");
    }
    throw new RunnerError("internal", `${command}: ${code}: ${message}`.slice(0, 500));
  }

  private async windows(agent: AgentScope): Promise<WinWindow[]> {
    const list = windowsOf({ ok: true, data: await this.run(agent, ["list-windows"]) });
    const programs = new Map<number, string>();
    for (const { pid } of list) {
      if (!programs.has(pid)) programs.set(pid, (await this.opts.native.program(pid)).exe);
    }
    return list.map((w) => ({ ...w, exe: programs.get(w.pid) ?? "" }));
  }

  /** Not an agent's to list, open, read or use. A program Windows won't name isn't either. */
  private hidden = (w: WinWindow) =>
    !w.app ||
    !w.exe ||
    notTheirs(w.app, w.exe) ||
    OUR_WINDOW.test(w.title) ||
    blockedProgram(w.exe) ||
    blockedShortcut(w.app);

  private async openPrograms(agent: AgentScope) {
    return [...new Set((await this.windows(agent)).filter((w) => !this.hidden(w)).map((w) => w.app))];
  }

  private offered = (s: WinShortcut) =>
    !s.blocked &&
    !notTheirs(s.name) &&
    !blockedShortcut(s.name) &&
    !/desinstalar|uninstall/i.test(s.name) &&
    !ENDS_SESSION_ALONE.test(plain(s.name));

  /** The window in front, when agents may use it. */
  private async front(agent: AgentScope): Promise<WinWindow> {
    const { front } = await this.state();
    const window = (await this.windows(agent)).find((w) => w.focused && w.pid === front?.pid);
    if (front && blockedProgram(front.exe, front.className)) throw this.blocked();
    if (front && (notTheirs(front.exe) || (window && this.hidden(window)))) {
      throw bad(
        "ContoBot or a web browser is in front, and agents never use either here. Use `open` with the program's name first.",
      );
    }
    if (front && SHELL.test(front.exe))
      throw bad("That is Windows itself, not a program: use `open` with the program's name.");
    if (front?.elevated === true) {
      throw this.unavailable(
        "The program in front was opened as administrator, and agents don't use those. The person can close it and open it normally.",
      );
    }
    if (!front?.exe || front.elevated === null || !window) {
      throw this.unavailable(
        "Windows didn't say which program is in front, so nothing was done. Read the screen again.",
      );
    }
    return window;
  }

  private blocked() {
    return bad(
      "Refused: a terminal, the Run box, File Explorer or one of Windows' own tools and settings is in front, and agents never open, read or use those here. Use `open` with another program's name; what needs them is the person's to do.",
    );
  }

  private async read(agent: AgentScope): Promise<DesktopLookReply> {
    const all = await this.opts.native.screen();
    const screen = { width: all.width, height: all.height };
    let window: WinWindow;
    try {
      window = await this.front(agent);
    } catch (error) {
      if (!(error instanceof RunnerError) || error.code !== "bad_request") throw error;
      // Reading says what to do next instead of failing: the person was in ContoBot a moment ago, approving this.
      const open = await this.openPrograms(agent);
      this.targets.clear();
      const lines = [error.message, `Programs open: ${open.join(", ") || "none"}.`];
      return {
        snapshot: lines.map((l) => `- text "${l}"`).join("\n"),
        refs: {},
        address: "desktop://none/main",
        title: "",
        screen,
      };
    }
    const trees = await this.trees(agent, window);
    this.targets.clear();
    const refs: DesktopLookReply["refs"] = {};
    const lines: string[] = [];
    for (const tree of trees) this.lines(tree, 0, lines, refs, window.pid);
    const dialog = trees.some((t) => isRecord(t) && t.role === "dialog");
    return {
      snapshot: lines.join("\n"),
      refs,
      address: `desktop://${plain(window.app.replace(/\.exe$/i, "")).replace(/[^a-z0-9]+/g, "-") || "program"}/${dialog ? "dialog" : "main"}`,
      title: window.title,
      screen,
    };
  }

  /** What the window shows, an open menu first. */
  private async trees(agent: AgentScope, window: WinWindow): Promise<unknown[]> {
    const bounds = ["--include-bounds", "--max-depth", "40", "--timeout-ms", "10000"];
    const main = await this.run(agent, ["snapshot", "--window-id", window.id, ...bounds]);
    const trees = [isRecord(main) ? main.tree : null];
    // An open menu is a window of its own on Windows.
    const surfaces = await this.run(agent, ["list-surfaces", "--app", window.app]).catch(() => null);
    const list = isRecord(surfaces) && Array.isArray(surfaces.surfaces) ? surfaces.surfaces : [];
    if (list.some((s) => isRecord(s) && s.type === "menu")) {
      const menu = await this.run(agent, ["snapshot", "--app", window.app, "--surface", "menu", ...bounds]).catch(
        () => null,
      );
      if (isRecord(menu)) trees.unshift(menu.tree);
    }
    return trees;
  }

  /** The window's elements as they are now, for the rules: the refs the agent has stay as they are. */
  private async inspect(agent: AgentScope, window: WinWindow): Promise<ScreenNode[]> {
    const nodes: ScreenNode[] = [];
    const walk = (node: unknown) => {
      if (!isRecord(node)) return;
      nodes.push(nodeOf(node));
      if (Array.isArray(node.children)) for (const child of node.children) walk(child);
    };
    for (const tree of await this.trees(agent, window)) walk(tree);
    // Reading takes a while: the act comes right after this, so the person and the window are looked at again.
    if ((await this.untouched()).front?.pid !== window.pid) {
      throw new RunnerError("not_found", "Another window came to the front. Read the screen again.");
    }
    return nodes;
  }

  /** The tree as the screen layer's lines; what can be acted on gets a ref of ours, never reused. */
  private lines(node: unknown, depth: number, lines: string[], refs: DesktopLookReply["refs"], pid: number) {
    if (!isRecord(node)) return;
    const read = nodeOf(node);
    const { role } = read;
    const name = one(node.name);
    const states = Array.isArray(node.states) ? node.states : [];
    const value = isSecret(read) ? "" : read.value;
    const cli = text(node.ref_id);
    let next = depth;
    if (cli || name || value) {
      let mark = "";
      if (cli) {
        const ref = `e${++this.refs}`;
        refs[ref] = { role, name };
        this.targets.set(ref, { ...read, cli, name, pid });
        mark = ` [ref=${ref}]`;
      }
      const attributes = ["focused", "disabled", "checked", "selected"].filter((a) => states.includes(a));
      lines.push(
        `${"  ".repeat(Math.min(8, depth))}- ${role}${name ? ` ${JSON.stringify(name)}` : ""}${mark}${attributes.length ? ` (${attributes.join(", ")})` : ""}${value && value !== name ? `: ${value}` : ""}`,
      );
      next++;
    }
    // A button's own label is said once.
    if (Array.isArray(node.children)) {
      for (const child of node.children) {
        const repeats = isRecord(child) && child.role === "statictext" && one(child.name) === name && !child.ref_id;
        if (!repeats) this.lines(child, next, lines, refs, pid);
      }
    }
  }

  // ── Acting ─────────────────────────────────────────────────────────────────

  private target(ref: string, front: WinWindow): Target {
    const t = this.targets.get(ref);
    if (!t || t.pid !== front.pid)
      throw new RunnerError("not_found", `${ref} is not on the screen now. Read the screen again.`);
    return t;
  }

  /** A point of a picture, in the whole desktop's pixels: only where the program in front really is. */
  private async point(at: { x: number; y: number }, front: WinWindow) {
    const all = await this.opts.native.screen();
    const x = Math.round(at.x + all.x);
    const y = Math.round(at.y + all.y);
    if ((await this.opts.native.pidAt(x, y)) !== front.pid) {
      throw new RunnerError("not_found", "Another window is at that point now. Read the screen again.");
    }
    return `${x},${y}`;
  }

  /** By name: leaving Windows, and a menu that opens a terminal or one of Windows' tools. */
  private refuseNamed(...names: string[]) {
    for (const name of names) {
      if (ENDS_SESSION.test(plain(name))) {
        throw bad("Refused: agents may not turn off, restart, lock or leave Windows.");
      }
      if (opensBlocked(name)) throw this.blocked();
    }
  }

  private secret() {
    return bad(
      "Refused: that is a password's or a code's field, and agents never type, fill or paste there. Nothing was typed. Ask the person to do it on their computer and to tell you when it is done.",
    );
  }

  /** Lets a press through when it needs nothing, or when this call's own card named exactly it. */
  private confirmed(front: WinWindow, need: PressNeed | "field") {
    if (need === "none") return;
    const program = front.exe;
    const wanted: DesktopConfirm =
      need === "field"
        ? { what: "unknown_field", program }
        : need === "unknown"
          ? { what: "unknown_button", program }
          : { what: "button", program, button: need.button };
    const given = this.session?.confirm;
    if (
      given &&
      given.what === wanted.what &&
      plain(given.program) === plain(program) &&
      (wanted.what !== "button" ||
        (given.what === "button" && plain(clipLabel(given.button)) === plain(clipLabel(wanted.button))))
    ) {
      // One yes, one press. Typing goes on for the whole call: its card said the field can't be told.
      if (wanted.what !== "unknown_field" && this.session) this.session.confirm = null;
      return;
    }
    const why =
      wanted.what === "button"
        ? `${JSON.stringify(wanted.button)} in ${program} needs a confirmation of its own`
        : wanted.what === "unknown_button"
          ? `it can't be told which button of ${program} this presses, so it needs a confirmation of its own`
          : `it can't be told whether the field in ${program} is a password's, and the person has to know that`;
    throw bad(
      `Not done: ${why}. Ask with a new desktop_do that has ${wanted.what === "unknown_field" ? "only the steps that type there" : "this one step alone"} and \`confirm\`: ${JSON.stringify(wanted)}. Its card shows that to the owner.`,
    );
  }

  /** A click on an element or a point, before it happens. */
  private async mayPress(agent: AgentScope, front: WinWindow, at: DesktopPoint, xy?: string) {
    let node: ScreenNode | null;
    let all: ScreenNode[] | null = null;
    if ("ref" in at) node = this.target(at.ref, front);
    else {
      const [x = 0, y = 0] = (xy ?? "").split(",").map(Number);
      all = await this.inspect(agent, front);
      node = nodeAt(all, x, y);
    }
    this.refuseNamed(node?.label ?? "");
    // The question a "Sim" answers, and whether a password's field would take what is pasted, are read now.
    if (node && !isField(node)) all ??= await this.inspect(agent, front);
    if (/^(colar|paste)\b/.test(plain(node?.label ?? "")) && all?.some(isSecret)) throw this.secret();
    this.confirmed(front, pressNeed(node, all ?? []));
  }

  private async mayPressKey(agent: AgentScope, front: WinWindow, key: string) {
    const need = keyNeed(key, await this.inspect(agent, front));
    if (need === "refused")
      throw bad("Refused: that key opens Windows' own tools. Use `open` with the program's name.");
    if (need === "secret") throw this.secret();
    this.confirmed(front, need);
  }

  /** Where the keyboard is takes text, and it isn't a password's. */
  private async mayType(agent: AgentScope, front: WinWindow) {
    const focus = focusedNode(await this.inspect(agent, front));
    if (focus && isSecret(focus)) throw this.secret();
    if (focus && !isField(focus) && focus.role !== "cell") {
      throw bad(`Nothing was typed: the keyboard is on a ${focus.role}, not a field. Click the field first.`);
    }
    this.confirmed(front, focus ? "none" : "field");
  }

  private async perform(agent: AgentScope, action: DesktopAction) {
    if (action.kind === "launch") return this.launch(agent, action.app);
    if (action.kind === "pause") {
      const s = await this.untouched();
      this.mark(s);
      const ms = Math.min(DESKTOP_LIMITS.pauseMs, Math.max(0, Math.round(action.ms)));
      for (let waited = 0; waited < ms; waited += 100) {
        await this.sleep(Math.min(100, ms - waited));
        await this.untouched();
      }
      return;
    }
    const front = await this.front(agent);
    const nameOf = (p?: DesktopPoint) => (p && "ref" in p ? this.target(p.ref, front).name : "");
    /** `--headed`: the real mouse, only once every check above passed. */
    const headed = (...argv: string[]) => this.run(agent, ["--headed", ...argv]);
    switch (action.kind) {
      case "click":
      case "double_click":
      case "right_click":
      case "hover":
      case "focus": {
        this.refuseNamed(nameOf(action.at));
        if (action.kind === "focus" && !("ref" in action.at))
          throw bad("focus needs an element, not a point: click it.");
        const presses = action.kind === "click" || action.kind === "double_click";
        if ("ref" in action.at) {
          if (presses) await this.mayPress(agent, front, action.at);
          await headed(action.kind.replace("_", "-"), this.target(action.at.ref, front).cli);
          return;
        }
        const at = await this.point(action.at, front);
        if (presses) await this.mayPress(agent, front, action.at, at);
        const xy = `--xy=${at}`;
        if (action.kind === "hover") await headed("hover", xy);
        else if (action.kind === "double_click") await headed("mouse-click", xy, "--count", "2");
        else if (action.kind === "right_click") await headed("mouse-click", xy, "--button", "right");
        else await headed("mouse-click", xy);
        return;
      }
      case "check":
      case "uncheck":
        if (!("ref" in action.at)) throw bad(`${action.kind} needs an element, not a point: click it and look at it.`);
        await this.mayPress(agent, front, action.at);
        await headed(action.kind, this.target(action.at.ref, front).cli);
        return;
      case "drag": {
        // Dropping text in a password's field pastes it, and a drag that goes nowhere is a click.
        const all = await this.inspect(agent, front);
        const under = async (at: DesktopPoint) => {
          if ("ref" in at) return this.target(at.ref, front);
          const [x = 0, y = 0] = (await this.point(at, front)).split(",").map(Number);
          return nodeAt(all, x, y);
        };
        const from = await under(action.from);
        const to = await under(action.to);
        this.refuseNamed(from?.label ?? "", to?.label ?? "");
        if ([from, to].some((n) => n && isSecret(n))) throw this.secret();
        const need = pressNeed(to, all);
        this.confirmed(front, need === "none" ? pressNeed(from, all) : need);
        const end = async (side: "from" | "to", at: DesktopPoint) =>
          "ref" in at ? [`--${side}`, this.target(at.ref, front).cli] : [`--${side}-xy=${await this.point(at, front)}`];
        await headed("drag", ...(await end("from", action.from)), ...(await end("to", action.to)));
        return;
      }
      case "select": {
        const t = this.target(action.at.ref, front);
        this.refuseNamed(t.name, action.value);
        if (action.value.startsWith("-")) throw bad("That option can't be picked by name: click it.");
        const risky = [action.value, isField(t) ? "" : t.label].find(riskyWord);
        this.confirmed(front, risky ? { button: clipLabel(risky) } : "none");
        await headed("select", t.cli, action.value);
        return;
      }
      case "press": {
        const key = winKey(action.key);
        await this.mayPressKey(agent, front, key);
        await headed("press", "--window-id", front.id, key);
        return;
      }
      case "scroll": {
        const amount = Math.min(30, Math.max(1, Math.round(action.pixels / 100)));
        if (action.at && "ref" in action.at) {
          const { cli } = this.target(action.at.ref, front);
          await headed("scroll", cli, "--direction", action.direction, "--amount", String(amount));
          return;
        }
        const b = front.bounds;
        if (!action.at && !b) throw this.unavailable("Windows didn't say where the window in front is");
        const [x, y] = action.at
          ? (await this.point(action.at, front)).split(",")
          : [Math.round((b?.x ?? 0) + (b?.width ?? 0) / 2), Math.round((b?.y ?? 0) + (b?.height ?? 0) / 2)];
        const sign = action.direction === "up" || action.direction === "right" ? amount : -amount;
        const axis = action.direction === "up" || action.direction === "down" ? "dy" : "dx";
        await headed("mouse-wheel", `--x=${x}`, `--y=${y}`, `--${axis}=${sign}`);
        return;
      }
      case "fill":
      case "type":
        return this.write(agent, front, action);
      default:
        throw bad(`${String((action as { kind: unknown }).kind)} isn't done on a Windows computer's screen`);
    }
  }

  private async write(agent: AgentScope, front: WinWindow, action: Extract<DesktopAction, { kind: "fill" | "type" }>) {
    if (action.text.length > DESKTOP_LIMITS.text) throw bad(`The text is at most ${DESKTOP_LIMITS.text} characters`);
    if (SHUTDOWN_COMMAND.test(action.text))
      throw bad("Refused: agents may not turn off, restart, lock or leave Windows.");
    if (COMMAND_TEXT.test(action.text)) throw bad("Refused: that is a command, and agents don't run any from here.");
    const at = action.at;
    const ref = at && "ref" in at ? this.target(at.ref, front) : null;
    if (ref && isSecret(ref)) throw this.secret();
    if (ref && !isField(ref) && ref.role !== "cell") this.confirmed(front, "field");
    if (action.kind === "fill" && ref) {
      // The field as it is now: one can turn into a password's after it was read.
      const now = await this.inspect(agent, front);
      if (now.some((n) => isSecret(n) && Bun.deepEquals(n.bounds, ref.bounds) && n.bounds)) throw this.secret();
      const reply = await this.opts.cli(agent.id, ["set-value", ref.cli, "--stdin"], { text: action.text });
      if (reply.ok) {
        // Written without a key or the pointer: any input is the person's.
        await this.untouched();
        return this.shows(agent, ref, action.text, true);
      }
      // A field that takes no text that way is written by hand; anything else is a failure as it is.
      if (reply.error.code !== "ACTION_NOT_SUPPORTED" && reply.error.code !== "POLICY_DENIED") {
        if (reply.error.code === "ACTION_FAILED") throw this.differs();
        this.failed(reply, "set-value");
      }
    }
    if (at) {
      if (ref) await this.run(agent, ["--headed", "click", ref.cli]);
      else {
        const xy = await this.point(at as { x: number; y: number }, front);
        const [x = 0, y = 0] = xy.split(",").map(Number);
        const node = nodeAt(await this.inspect(agent, front), x, y);
        if (!node || !isField(node)) {
          throw bad("Nothing was typed: no field can be told at that point. Click it as a step of its own, then type.");
        }
        if (isSecret(node)) throw this.secret();
        await this.run(agent, ["--headed", "mouse-click", `--xy=${xy}`]);
      }
      await this.settled(TICK_MS * 2);
    }
    await this.mayType(agent, front);
    if (action.kind === "type" && action.text.includes("\n")) await this.mayBreakLine(agent, front, 0);
    if (action.kind === "fill") {
      await this.run(agent, ["--headed", "press", "--window-id", front.id, "ctrl+a"]);
      if (!action.text) await this.run(agent, ["--headed", "press", "--window-id", front.id, "backspace"]);
      await this.settled(TICK_MS * 2);
    }
    let typed = 0;
    // Enter and Tab go alone: what has the keyboard after one is read again before the next letter.
    for (const piece of action.text.replace(/\r\n?/g, "\n").split(/([\n\t])/)) {
      if (!piece) continue;
      if (piece === "\n") await this.mayBreakLine(agent, front, typed);
      const characters = [...piece];
      for (let i = 0; i < characters.length; i += TYPED_AT_ONCE) {
        const s = typed === 0 && !at ? await this.state() : await this.untouched();
        if (s.front?.pid !== front.pid) {
          throw new RunnerError(
            "internal",
            `Another window came to the front after ${typed} characters, so typing stopped there.`,
          );
        }
        const part = characters.slice(i, i + TYPED_AT_ONCE);
        await this.opts.native.typeText(part.join(""));
        typed += part.length;
        await this.settled(TICK_MS * 2, true);
      }
      if (/[\n\t]/.test(piece) && typed < [...action.text].length) {
        await this.front(agent);
        await this.mayType(agent, front);
      }
    }
    if (ref) await this.shows(agent, ref, action.text, action.kind === "fill");
  }

  /** A line break presses Enter: where that may press a button, it is a step of its own. */
  private async mayBreakLine(agent: AgentScope, front: WinWindow, typed: number) {
    if (keyNeed("return", await this.inspect(agent, front)) === "none") return;
    throw bad(
      `Typing stopped after ${typed} characters: a line break presses Enter, which may press a button of ${front.exe}. Type without it, then \`press\` Enter as a step of its own.`,
    );
  }

  private differs() {
    return new RunnerError(
      "internal",
      "The field doesn't show exactly what was written (the program may have reformatted it). Read the screen before going on, and don't write it again on a guess.",
    );
  }

  /** Reads the field back where it lets itself be read. */
  private async shows(agent: AgentScope, ref: Target, wanted: string, whole: boolean) {
    const reply = await this.opts.cli(agent.id, ["get", ref.cli, "--property", "value"]);
    const value = reply.ok && isRecord(reply.data) ? reply.data.value : null;
    if (typeof value !== "string") return;
    const lines = (s: string) => s.replace(/\r\n?/g, "\n");
    if (whole ? lines(value) !== lines(wanted) : !lines(value).includes(lines(wanted))) throw this.differs();
  }

  private async launch(agent: AgentScope, id: string) {
    const [, how, name = ""] = /^(open|start):(.+)$/s.exec(id) ?? [];
    if (blockedShortcut(name)) throw this.blocked();
    if (!how || notTheirs(name))
      throw bad("Name a program as desktop_do's `open` lists them; never ContoBot or a browser.");
    const before = (await this.windows(agent)).find((w) => w.focused);
    if (how === "open") {
      const same = (await this.windows(agent)).filter((w) => w.app === name);
      if (same.some((w) => blockedProgram(w.exe))) throw this.blocked();
      const window = same.find((w) => !this.hidden(w));
      if (!window) throw new RunnerError("not_found", `${name} isn't open any more`);
      await this.untouched();
      if (window.minimized) await this.run(agent, ["restore", "--window-id", window.id]);
      await this.run(agent, ["--headed", "focus-window", "--window-id", window.id]);
      await this.settled(SETTLE_MS);
      const { front } = await this.state();
      if (front?.pid !== window.pid) throw new RunnerError("internal", `${name} didn't come to the front`);
      // A program that runs in a console shows it only by its window's kind.
      if (blockedProgram(front.exe, front.className)) throw this.blocked();
      return;
    }
    const shortcut = (await this.shortcuts()).find((s) => s.name === name);
    if (!shortcut) throw new RunnerError("not_found", `${name} isn't in the Start menu any more`);
    if (!this.offered(shortcut)) throw this.blocked();
    await this.untouched();
    await (this.opts.openShortcut ?? openInExplorer)(shortcut.file);
    await this.settled(0);
    for (let waited = 0; waited < LAUNCH_WAIT_MS; waited += 500) {
      await this.sleep(500);
      const { front } = await this.untouched();
      const now = (await this.windows(agent)).find((w) => w.focused);
      if (now && now.id !== before?.id && front && blockedProgram(front.exe, front.className)) {
        // Explorer is what starts it, and may show for a moment.
        if (!/^explorer/i.test(front.exe)) throw this.blocked();
      }
      if (now && now.id !== before?.id && !this.hidden(now)) return;
    }
    throw new RunnerError(
      "internal",
      `${name} didn't show a window in ${LAUNCH_WAIT_MS / 1000} seconds. Read the screen.`,
    );
  }
}

const moved = (a: Pick<WinState, "inputTick" | "cursor">, b: Pick<WinState, "inputTick" | "cursor">) =>
  a.inputTick !== b.inputTick || a.cursor.x !== b.cursor.x || a.cursor.y !== b.cursor.y;
