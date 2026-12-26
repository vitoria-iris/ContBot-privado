import { describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AppsRunReply, DesktopAction, DesktopConfirm } from "@contobot/adapters/machine-protocol";
import { startMenu, type WinCli, WinDesktopManager, type WinShortcut, winKey } from "../../runner/win-desktop";
import { keyInputs, type WinNative, type WinState } from "../../runner/win-input";
import { blockedProgram, blockedShortcut, COMMAND_TEXT, riskyWord, shortcutRunsBlocked } from "../../runner/win-rules";
import { tempDir } from "./helpers";

// A made-up Windows: `agent-desktop`'s answers in the shape version 1.3.1 really gives, and the system calls as plain
// state. What only a Windows computer can prove (the real calls, the real programs) is not proved here.

const ANA = { id: "agent-ana", handle: "ana", name: "Ana" };
const BETO = { id: "agent-beto", handle: "beto", name: "Beto" };
const ok = (data: unknown): AppsRunReply => ({ ok: true, data }) as AppsRunReply;
const fail = (code: string): AppsRunReply => ({ ok: false, error: { code, message: code } }) as AppsRunReply;

interface Win {
  id: string;
  app_name: string;
  title: string;
  pid: number;
  exe: string;
  elevated?: boolean | null;
  className?: string;
}
const DOMINIO: Win = {
  id: "w-1",
  app_name: "contabil.exe",
  title: "Domínio Contabilidade",
  pid: 10,
  exe: "contabil.exe",
};
const NOTEPAD: Win = { id: "w-2", app_name: "notepad.exe", title: "notas", pid: 20, exe: "notepad.exe" };
const CONTOBOT: Win = { id: "w-3", app_name: "ContoBot.exe", title: "ContoBot", pid: 30, exe: "ContoBot.exe" };
const EDGE: Win = { id: "w-4", app_name: "msedge.exe", title: "Geral · Acme", pid: 40, exe: "msedge.exe" };

const tree = (field = "") => ({
  role: "window",
  name: "Domínio Contabilidade",
  children: [
    { role: "button", name: "Pesquisar", ref_id: "@s1:e1", children: [{ role: "statictext", name: "Pesquisar" }] },
    { role: "textfield", name: "Histórico", ref_id: "@s1:e2", value: field, states: ["focused"] },
    { role: "textfield", name: "Senha", ref_id: "@s1:e3", value: "segredo", states: ["secure"] },
    { role: "button", name: "Desligar o computador", ref_id: "@s1:e4" },
    { role: "combobox", name: "Empresa", ref_id: "@s1:e5" },
  ],
});

function setup(front: Win = DOMINIO, open: Win[] = [DOMINIO, NOTEPAD, CONTOBOT, EDGE]) {
  const pc = {
    now: 0,
    front,
    tick: 1000,
    cursor: { x: 5, y: 5 },
    locked: false,
    field: "",
    typed: "",
    tree: null as unknown,
    /** What each CLI command does besides being written down. */
    on: {} as Record<string, () => AppsRunReply | undefined>,
    calls: [] as string[],
    logs: [] as string[],
    menu: [] as WinShortcut[],
    started: [] as string[],
    onStart: null as (() => void) | null,
    onSleep: null as (() => void) | null,
    /** Every command that uses the real mouse or keyboard moves the system's count of input. */
    pointAt: DOMINIO.pid as number | null,
    touch() {
      pc.tick += 500;
      pc.cursor = { x: pc.cursor.x + 40, y: 9 };
    },
  };
  const native: WinNative = {
    state: async (): Promise<WinState> => ({
      inputTick: pc.tick,
      cursor: { ...pc.cursor },
      locked: pc.locked,
      front: pc.locked
        ? null
        : {
            pid: pc.front.pid,
            exe: pc.front.exe,
            className: pc.front.className ?? "#32770",
            elevated: pc.front.elevated === undefined ? false : pc.front.elevated,
          },
    }),
    typeText: async (text) => {
      pc.tick += 10;
      pc.typed += text;
      pc.field += text;
    },
    program: async (pid) => {
      const w = [pc.front, ...open].find((o) => o.pid === pid);
      return { exe: w?.exe ?? "", elevated: w?.elevated === undefined ? false : w.elevated };
    },
    pidAt: async () => pc.pointAt,
    screen: async () => ({ x: -1920, y: 0, width: 3840, height: 1080 }),
  };
  const cli: WinCli = async (_agent, argv, opts) => {
    const headed = argv[0] === "--headed";
    const [command, ...rest] = headed ? argv.slice(1) : argv;
    pc.calls.push([command, ...rest].join(" "));
    const special = pc.on[command ?? ""]?.();
    if (special) return special;
    if (headed) pc.tick += 10;
    switch (command) {
      case "list-windows":
        return ok(
          open.map((w) => ({
            ...w,
            is_focused: w.id === pc.front.id,
            minimized: false,
            bounds: { x: 100, y: 50, width: 800, height: 600 },
          })),
        );
      case "snapshot":
        return ok({ tree: pc.tree ?? tree(pc.field), window: { id: pc.front.id, title: pc.front.title } });
      case "list-surfaces":
        return ok({ surfaces: [] });
      case "set-value":
        pc.field = opts?.text ?? "";
        return ok({});
      case "get":
        return ok({ value: pc.field });
      case "focus-window":
        pc.front = open.find((w) => rest.includes(w.id)) ?? pc.front;
        return ok({});
      case "press":
        if (rest.includes("ctrl+a")) pc.field = "";
        return ok({});
      default:
        return ok({});
    }
  };
  const manager = new WinDesktopManager({
    cli,
    native,
    platform: "win32",
    now: () => pc.now,
    sleep: async (ms) => {
      pc.now += ms;
      pc.onSleep?.();
    },
    shortcuts: async () => [
      { name: "Folha", file: "folha.lnk" },
      { name: "Google Chrome", file: "chrome.lnk" },
      { name: "Desinstalar Domínio", file: "un.lnk" },
      ...pc.menu,
    ],
    openShortcut: async (file) => {
      pc.started.push(file);
      pc.onStart?.();
    },
    log: (line) => pc.logs.push(line),
  });
  let grants = 0;
  const grant = (approved = true, confirm?: DesktopConfirm) => ({
    id: `call-${++grants}`,
    approved,
    ...(confirm ? { confirm } : {}),
  });
  /** One act on the element of that name, as the screen is read now. */
  const on = async (kind: string, name: string, confirm?: DesktopConfirm, rest: Record<string, unknown> = {}) => {
    const g = grant(true, confirm);
    const { refs } = await manager.look(ANA, g);
    const ref = Object.entries(refs).find(([, v]) => v.name === name)?.[0] ?? "none";
    return manager.act(ANA, { kind, at: { ref }, ...rest } as DesktopAction, true, g);
  };
  /** The screen read, then one act on it, in one approved call. */
  const act = async (action: DesktopAction, g = grant(), agent = ANA) => {
    await manager.look(agent, g);
    return manager.act(agent, action, true, g);
  };
  const acted = () => pc.calls.filter((c) => !/^(list-|snapshot|get )/.test(c));
  return { pc, manager, grant, act, on, acted };
}
const code = (code: string) => expect.objectContaining({ code });

describe("reading", () => {
  test("the program in front, its controls numbered, a password never read", async () => {
    const { manager, grant } = setup();
    const look = await manager.look(ANA, grant());
    expect(look.title).toBe("Domínio Contabilidade");
    expect(look.address).toBe("desktop://contabil/main");
    expect(look.snapshot).toContain('- button "Pesquisar" [ref=e1]');
    expect(look.snapshot).toContain('- textbox "Histórico" [ref=e2] (focused)');
    expect(look.snapshot).not.toContain("segredo");
    expect(look.snapshot.match(/Pesquisar/g)).toHaveLength(1);
  });

  test.each([CONTOBOT, EDGE])("never $app_name: it says which programs are open instead", async (front) => {
    const { manager, grant, act, acted } = setup(front);
    const look = await manager.look(ANA, grant());
    expect(look.snapshot).toContain("contabil.exe, notepad.exe");
    expect(look.snapshot).not.toContain("Pesquisar");
    await expect(manager.capture(ANA, undefined, grant())).rejects.toEqual(code("bad_request"));
    await expect(act({ kind: "press", key: "Enter" })).rejects.toEqual(code("bad_request"));
    expect(acted()).toEqual([]);
  });

  test("the picture is the window in front alone, placed among all the monitors", async () => {
    const { pc, manager, grant } = setup();
    const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    pc.on.screenshot = () => ok({ data: png });
    const shot = await manager.capture(ANA, undefined, grant());
    expect(shot.region).toEqual({ x: 2020, y: 50, width: 800, height: 600 });
    expect(shot.screen).toEqual({ width: 3840, height: 1080 });
    expect(Buffer.from(shot.data, "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
  });

  test("the programs to open leave out ContoBot, browsers and uninstallers", async () => {
    const { manager, grant } = setup();
    const { apps } = await manager.apps(ANA, grant());
    expect(apps.map((a) => a.id)).toEqual(["open:contabil.exe", "open:notepad.exe", "start:Folha"]);
  });
});

describe("acting", () => {
  test("needs the approval of this call", async () => {
    const { manager, grant, acted } = setup();
    await expect(manager.act(ANA, { kind: "press", key: "Enter" }, true, grant(false))).rejects.toEqual(
      code("bad_request"),
    );
    await expect(manager.act(ANA, { kind: "press", key: "Enter" })).rejects.toEqual(code("bad_request"));
    expect(acted()).toEqual([]);
  });

  test("clicks an element, whatever kind of click", async () => {
    const { act, acted } = setup();
    await act({ kind: "click", at: { ref: "e1" } });
    await act({ kind: "double_click", at: { ref: "e11" } });
    expect(acted()).toEqual(["click @s1:e1", "double-click @s1:e1"]);
  });

  test("clicks a point only where the program in front is, on any monitor", async () => {
    const { pc, act, acted } = setup();
    await act({ kind: "right_click", at: { x: 2020, y: 60 } });
    expect(acted()).toEqual(["mouse-click --xy=100,60 --button right"]);
    pc.pointAt = CONTOBOT.pid;
    await expect(act({ kind: "click", at: { x: 2020, y: 60 } })).rejects.toEqual(code("not_found"));
    expect(acted()).toHaveLength(1);
  });

  test("Portuguese and decimal commas arrive whole, and are read back", async () => {
    const { pc, act } = setup();
    const text = "Comissão à vista, ação nº 3 — R$ 1.234,56";
    await act({ kind: "fill", at: { ref: "e2" }, text });
    expect(pc.field).toBe(text);
    pc.field = "";
    await act({ kind: "type", at: { ref: "e12" }, text });
    // Refs are never reused: the second reading numbered them again.
    expect(pc.typed).toBe(text);
  });

  test("a field that shows something else is an error, and so is one written by hand that way", async () => {
    const { pc, act } = setup();
    pc.on.get = () => ok({ value: "1234.56" });
    await expect(act({ kind: "fill", at: { ref: "e2" }, text: "1.234,56" })).rejects.toThrow(/doesn't show exactly/);
    pc.on["set-value"] = () => fail("ACTION_NOT_SUPPORTED");
    await expect(act({ kind: "fill", at: { ref: "e7" }, text: "1.234,56" })).rejects.toThrow(/doesn't show exactly/);
    expect(pc.typed).toBe("1.234,56");
  });

  test("what it can't do is an error, never a success", async () => {
    const { pc, act, acted } = setup();
    await expect(act({ kind: "open_file", path: "a.txt" })).rejects.toEqual(code("bad_request"));
    await expect(act({ kind: "check", at: { x: 1, y: 1 } })).rejects.toEqual(code("bad_request"));
    await expect(act({ kind: "focus", at: { x: 1, y: 1 } })).rejects.toEqual(code("bad_request"));
    await expect(act({ kind: "explode" } as never)).rejects.toEqual(code("bad_request"));
    expect(acted()).toEqual([]);
    pc.on.select = () => fail("ACTION_NOT_SUPPORTED");
    await expect(act({ kind: "select", at: { ref: "e25" }, value: "Matriz" })).rejects.toThrow(/ACTION_NOT_SUPPORTED/);
  });

  test("opens a program that is open, and says when it didn't come", async () => {
    const { pc, act } = setup(CONTOBOT);
    const { look } = await act({ kind: "launch", app: "open:contabil.exe" });
    expect(look?.title).toBe("Domínio Contabilidade");
    pc.on["focus-window"] = () => ok({});
    await expect(act({ kind: "launch", app: "open:notepad.exe" })).rejects.toThrow(/didn't come to the front/);
    await expect(act({ kind: "launch", app: "start:Folha" })).rejects.toThrow(/didn't show a window/);
    await expect(act({ kind: "launch", app: "open:ContoBot.exe" })).rejects.toEqual(code("bad_request"));
    await expect(act({ kind: "launch", app: "start:Google Chrome" })).rejects.toEqual(code("bad_request"));
  });

  test("Windows is never turned off, locked or left", async () => {
    const { act, acted } = setup();
    await expect(act({ kind: "click", at: { ref: "e4" } })).rejects.toThrow(/Refused/);
    await expect(act({ kind: "type", text: "shutdown /s /t 0" })).rejects.toThrow(/Refused/);
    await expect(act({ kind: "press", key: "win+l" })).rejects.toEqual(code("bad_request"));
    await expect(act({ kind: "press", key: "ctrl+alt+del" })).rejects.toEqual(code("bad_request"));
    expect(acted()).toEqual([]);
  });
});

describe("stopping", () => {
  test("one agent at a time", async () => {
    const { pc, manager, grant, act } = setup();
    await act({ kind: "click", at: { ref: "e1" } });
    await expect(manager.look(BETO, grant())).rejects.toEqual(code("desktop_busy"));
    pc.now += 6 * 60_000;
    expect((await manager.look(BETO, grant())).title).toBe("Domínio Contabilidade");
  });

  test("the agent's own input is not taken for the person's", async () => {
    const { manager, act, grant, acted } = setup();
    const g = grant();
    await act({ kind: "click", at: { ref: "e1" } }, g);
    await manager.act(ANA, { kind: "press", key: "Tab" }, true, g);
    await manager.act(ANA, { kind: "type", text: "x".repeat(100) }, true, g);
    expect(acted()).toHaveLength(2);
  });

  test("the person's hand stops the typing midway; only a newly approved call goes on", async () => {
    const { pc, manager, grant, act } = setup();
    const g = grant();
    pc.onSleep = () => {
      if (pc.typed.length >= 16 && pc.typed.length < 40) {
        pc.onSleep = null;
        pc.touch();
      }
    };
    await expect(act({ kind: "type", text: "x".repeat(100) }, g)).rejects.toEqual(code("user_interrupted"));
    expect(pc.typed.length).toBeLessThan(40);
    expect(manager.activeSession).toBeNull();
    await expect(manager.act(ANA, { kind: "press", key: "Enter" }, true, g)).rejects.toEqual(code("user_interrupted"));
    await expect(manager.look(ANA, grant(false))).rejects.toEqual(code("user_interrupted"));
    await act({ kind: "press", key: "Enter" });
  });

  test("a touch between two steps stops the second one", async () => {
    const { pc, manager, act, grant, acted } = setup();
    const g = grant();
    await act({ kind: "click", at: { ref: "e1" } }, g);
    pc.touch();
    await expect(manager.act(ANA, { kind: "press", key: "Enter" }, true, g)).rejects.toEqual(code("user_interrupted"));
    expect(acted()).toEqual(["click @s1:e1"]);
  });

  test("the hand that just approved is waited for, and one that keeps moving stops it", async () => {
    const { pc, act, acted } = setup();
    let moves = 5;
    pc.onSleep = () => {
      if (moves-- > 0) pc.touch();
    };
    await act({ kind: "click", at: { ref: "e1" } });
    expect(acted()).toEqual(["click @s1:e1"]);
    pc.onSleep = () => pc.touch();
    await expect(act({ kind: "click", at: { ref: "e11" } })).rejects.toEqual(code("user_interrupted"));
    expect(acted()).toHaveLength(1);
  });

  test("Stop ends it in the middle of typing", async () => {
    const { pc, manager, act } = setup();
    pc.onSleep = () => {
      if (pc.typed.length >= 32) manager.stopSession();
    };
    await expect(act({ kind: "type", text: "x".repeat(100) })).rejects.toEqual(code("user_interrupted"));
    expect(pc.typed.length).toBe(32);
  });

  test("another window coming to the front stops the typing", async () => {
    const { pc, act } = setup();
    pc.onSleep = () => {
      if (pc.typed.length >= 16) pc.front = NOTEPAD;
    };
    await expect(act({ kind: "type", text: "x".repeat(100) })).rejects.toThrow(/after 16 characters/);
    expect(pc.typed.length).toBe(16);
  });

  test("a locked screen, and a program opened as administrator or that won't say, are left alone", async () => {
    const { pc, manager, grant, act, acted } = setup();
    pc.locked = true;
    await expect(manager.look(ANA, grant())).rejects.toThrow(/locked/);
    pc.locked = false;
    for (const elevated of [true, null]) {
      pc.front = { ...DOMINIO, elevated };
      await expect(act({ kind: "press", key: "Enter" })).rejects.toEqual(code("desktop_unavailable"));
    }
    expect(acted()).toEqual([]);
  });

  test("nothing typed, read or titled reaches the log", async () => {
    const { pc, manager, act } = setup();
    await act({ kind: "fill", at: { ref: "e2" }, text: "Comissão" });
    manager.stopSession();
    expect(pc.logs.length).toBeGreaterThan(0);
    expect(pc.logs.join("\n")).not.toMatch(/Comissão|Domínio|Histórico/);
  });
});

test("a computer that isn't Windows never serves it", async () => {
  const manager = new WinDesktopManager({ cli: async () => ok({}), native: {} as WinNative, platform: "linux" });
  expect(manager.info().available).toBe(false);
  await expect(manager.look(ANA, { id: "c", approved: true })).rejects.toEqual(code("desktop_unavailable"));
});

test("keys as agent-desktop names them: its `delete` is Backspace", () => {
  expect(winKey("ctrl+Page_Down")).toBe("ctrl+pagedown");
  expect(winKey("Delete")).toBe("forwarddelete");
  expect(winKey("BackSpace")).toBe("backspace");
});

test("the INPUT records: each character down and up, Enter and Tab as keys", () => {
  const { bytes, count } = keyInputs("ç\n");
  expect(count).toBe(4);
  expect(bytes.byteLength).toBe(160);
  const at = (i: number) => new DataView(bytes.buffer, i * 40);
  expect([at(0).getUint16(8, true), at(0).getUint16(10, true), at(0).getUint32(12, true)]).toEqual([0, 0xe7, 4]);
  expect(at(1).getUint32(12, true)).toBe(6);
  expect([at(2).getUint16(8, true), at(2).getUint16(10, true), at(2).getUint32(12, true)]).toEqual([0x0d, 0, 0]);
});

// ── What is never opened, read or used ───────────────────────────────────────

const win = (exe: string, over: Partial<Win> = {}): Win => ({
  id: "w-9",
  app_name: exe,
  title: "janela",
  pid: 90,
  exe,
  ...over,
});
const FORBIDDEN: [string, Win][] = [
  ["PowerShell", win("powershell.exe", { className: "ConsoleWindowClass" })],
  ["PowerShell 7", win("pwsh.exe")],
  ["the command prompt", win("cmd.exe")],
  ["Windows Terminal", win("WindowsTerminal.exe")],
  ["Git Bash", win("mintty.exe")],
  ["any program in a console", win("contas.exe", { className: "ConsoleWindowClass" })],
  ["the Run box", win("explorer.exe", { title: "Executar" })],
  ["the registry editor", win("regedit.exe")],
  ["the Task Manager", win("Taskmgr.exe")],
  ["the Task Scheduler", win("mmc.exe")],
  ["Windows Security", win("SecHealthUI.exe")],
  ["Settings", win("ApplicationFrameHost.exe", { title: "Configurações" })],
  ["the Control Panel", win("control.exe")],
];

describe("terminals and Windows' own tools", () => {
  test.each(FORBIDDEN)(
    "%s already open in front: not read, clicked, typed in, focused or pictured",
    async (_, front) => {
      const { pc, manager, grant, act, acted } = setup(front, [front, DOMINIO]);
      pc.pointAt = front.pid;
      const look = await manager.look(ANA, grant());
      expect(look.refs).toEqual({});
      expect(look.snapshot).toMatch(/Programs open: .*contabil\.exe\./);
      await expect(manager.capture(ANA, undefined, grant())).rejects.toThrow(/Refused/);
      for (const action of [
        { kind: "click", at: { x: 2020, y: 60 } },
        { kind: "right_click", at: { x: 2020, y: 60 } },
        { kind: "type", text: "dir" },
        { kind: "press", key: "Enter" },
        { kind: "press", key: "Tab" },
        { kind: "scroll", direction: "down", pixels: 100 },
      ] as DesktopAction[]) {
        await expect(act(action)).rejects.toThrow(/Refused/);
      }
      expect(acted()).toEqual([]);
      expect(pc.typed).toBe("");
      // Another program is still opened from there.
      expect((await act({ kind: "launch", app: "open:contabil.exe" })).look?.address).toBe("desktop://contabil/main");
    },
  );

  test.each(FORBIDDEN.filter(([, w]) => w.exe !== "contas.exe"))(
    "%s isn't listed nor brought to the front",
    async (_, w) => {
      const { manager, grant, act, acted } = setup(DOMINIO, [DOMINIO, w]);
      expect((await manager.apps(ANA, grant())).apps.map((a) => a.id)).toEqual(["open:contabil.exe", "start:Folha"]);
      await expect(act({ kind: "launch", app: `open:${w.app_name}` })).rejects.toThrow(/Refused/);
      expect(acted()).toEqual([]);
    },
  );

  test("a program running in a console is refused as soon as it is in front", async () => {
    const { act } = setup(DOMINIO, [DOMINIO, win("contas.exe", { className: "ConsoleWindowClass" })]);
    await expect(act({ kind: "launch", app: "open:contas.exe" })).rejects.toThrow(/Refused/);
  });

  test("a control read before the terminal came to the front is not used in it", async () => {
    const { pc, manager, grant, acted } = setup();
    const g = grant();
    await manager.look(ANA, g);
    pc.front = win("powershell.exe");
    for (const kind of ["click", "focus", "fill", "type"] as const) {
      await expect(manager.act(ANA, { kind, at: { ref: "e2" }, text: "x" } as never, true, g)).rejects.toThrow(
        /Refused/,
      );
    }
    pc.front = NOTEPAD;
    await expect(manager.act(ANA, { kind: "click", at: { ref: "e1" } }, true, g)).rejects.toEqual(code("not_found"));
    expect(acted()).toEqual([]);
  });

  test("the Start menu: refused by name, by what the shortcut starts, and by what came to the front", async () => {
    const { pc, manager, grant, act } = setup();
    pc.menu = [
      { name: "Windows PowerShell", file: "ps.lnk" },
      { name: "Prompt de Comando", file: "cmd.lnk" },
      { name: "Agendador de Tarefas", file: "ts.lnk" },
      { name: "Relatórios", file: "rel.lnk", blocked: true },
    ];
    expect((await manager.apps(ANA, grant())).apps.map((a) => a.name)).toEqual(["contabil", "notepad", "Folha"]);
    for (const { name } of pc.menu) {
      await expect(act({ kind: "launch", app: `start:${name}` })).rejects.toThrow(/Refused/);
    }
    expect(pc.started).toEqual([]);
    pc.onStart = () => {
      pc.front = win("cmd.exe", { className: "ConsoleWindowClass" });
    };
    await expect(act({ kind: "launch", app: "start:Folha" })).rejects.toThrow(/didn't show|Refused/);
    await expect(act({ kind: "type", text: "dir" })).rejects.toThrow(/Refused/);
  });

  test("a program Windows won't name is left alone", async () => {
    const { manager, grant, act, acted } = setup(win("", { app_name: "x.exe" }), [win("", { app_name: "x.exe" })]);
    expect((await manager.apps(ANA, grant())).apps.map((a) => a.id)).toEqual(["start:Folha"]);
    await expect(act({ kind: "press", key: "Tab" })).rejects.toBeDefined();
    expect(acted()).toEqual([]);
  });

  test("keys, menus and text that open one from inside another program", async () => {
    const { pc, act, on, acted } = setup();
    for (const key of ["ctrl+shift+Escape", "ctrl+Escape", "super+r"]) {
      await expect(act({ kind: "press", key })).rejects.toEqual(code("bad_request"));
    }
    for (const text of ["cmd", "powershell -c dir", "C:\\Windows\\System32\\cmd.exe", "wt"]) {
      await expect(act({ kind: "type", text })).rejects.toThrow(/Refused/);
      await expect(on("fill", "Histórico", undefined, { text })).rejects.toThrow(/Refused/);
    }
    pc.tree = { role: "window", children: [{ role: "menuitem", name: "Abrir no Terminal", ref_id: "@s1:e1" }] };
    await expect(on("click", "Abrir no Terminal")).rejects.toThrow(/Refused/);
    expect(acted()).toEqual([]);
    expect(COMMAND_TEXT.test("Pagamento conforme recibo do cmd 12, comissão 1.234,56")).toBe(false);
  });

  test("a shortcut's bytes tell what it starts, in either of Windows' encodings", async () => {
    const wide = (s: string) => Buffer.from(s, "utf16le");
    expect(shortcutRunsBlocked(Buffer.from("L\0\0C:\\Windows\\System32\\cmd.exe\0"))).toBe(true);
    expect(shortcutRunsBlocked(wide("..\\WindowsPowerShell\\v1.0\\powershell.exe"))).toBe(true);
    expect(shortcutRunsBlocked(wide("C:\\Dominio\\contabil.exe"))).toBe(false);
    const home = tempDir("menu-");
    const folder = path.join(home, "Microsoft", "Windows", "Start Menu", "Programs");
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, "Relatórios.lnk"), wide("C:\\Windows\\System32\\cmd.exe"));
    writeFileSync(path.join(folder, "Domínio.lnk"), wide("C:\\Dominio\\contabil.exe"));
    const found = await startMenu({ ProgramData: home } as never);
    rmSync(home, { recursive: true, force: true });
    expect(found.map((s) => [s.name, s.blocked])).toEqual([
      ["Domínio", false],
      ["Relatórios", true],
    ]);
  });

  test("the names", () => {
    for (const exe of ["C:\\x\\PowerShell.EXE", "wsl.exe", "putty.exe", "SystemSettings.exe", "Code.exe"]) {
      expect(blockedProgram(exe)).toBe(true);
    }
    for (const exe of ["contabil.exe", "notepad.exe", "excel.exe", "mstsc.exe"])
      expect(blockedProgram(exe)).toBe(false);
    for (const name of ["Executar", "Segurança do Windows", "Configurações", "Editor do Registro", "Terminal"]) {
      expect(blockedShortcut(name)).toBe(true);
    }
    expect(blockedShortcut("Domínio Contabilidade")).toBe(false);
  });
});

// ── Passwords ────────────────────────────────────────────────────────────────

const box = (x: number, y: number) => ({ x, y, width: 80, height: 20 });
const login = (focus: "Usuário" | "Senha" | null, senha: Record<string, unknown> = { states: ["secure"] }) => ({
  role: "window",
  name: "Entrar",
  children: [
    {
      role: "textfield",
      name: "Usuário",
      ref_id: "@s1:e1",
      bounds: box(110, 60),
      states: focus === "Usuário" ? ["focused"] : [],
    },
    {
      role: "textfield",
      name: "Senha",
      ref_id: "@s1:e2",
      bounds: box(110, 90),
      ...senha,
      states: [...((senha.states as string[]) ?? []), ...(focus === "Senha" ? ["focused"] : [])],
    },
    { role: "button", name: "Colar", ref_id: "@s1:e3", bounds: box(110, 120) },
  ],
});

describe("passwords", () => {
  test.each([
    ["marked by Windows", { name: "Chave", states: ["secure"] }],
    ["only named so", { name: "Senha" }],
    ["a code's", { name: "Código de verificação" }],
    ["showing dots", { name: "Acesso", value: "••••••" }],
  ])("%s: never typed, filled or pasted, by its element or its point", async (_, field) => {
    const { pc, act, on, acted } = setup();
    pc.tree = login(null, field);
    for (const kind of ["type", "fill"]) {
      await expect(on(kind, field.name, undefined, { text: "abc" })).rejects.toThrow(/Ask the person/);
      await expect(act({ kind, at: { x: 2040, y: 95 }, text: "abc" } as DesktopAction)).rejects.toThrow(
        /Ask the person/,
      );
    }
    await expect(on("click", "Colar")).rejects.toThrow(/Ask the person/);
    expect(acted()).toEqual([]);
    expect(pc.typed).toBe("");
  });

  test("with the keyboard on it, no letter and no paste; only what leaves it", async () => {
    const { pc, act, grant, manager } = setup();
    pc.tree = login("Senha");
    await expect(act({ kind: "type", text: "abc" })).rejects.toThrow(/Ask the person/);
    for (const key of ["a", "7", "ctrl+v", "shift+Insert", "BackSpace"]) {
      await expect(act({ kind: "press", key })).rejects.toThrow(/Ask the person/);
    }
    // No card lifts it.
    const g = grant(true, { what: "unknown_field", program: "contabil.exe" });
    await expect(manager.act(ANA, { kind: "type", text: "abc" }, true, g)).rejects.toThrow(/Ask the person/);
    await act({ kind: "press", key: "Tab" });
    expect(pc.typed).toBe("");
  });

  test("a Tab inside the text that lands on it stops the typing there", async () => {
    const { pc, act } = setup();
    pc.tree = login("Usuário");
    pc.onSleep = () => {
      if (pc.typed.endsWith("\t")) pc.tree = login("Senha");
    };
    await expect(act({ kind: "type", text: "ana\tsegredo" })).rejects.toThrow(/Ask the person/);
    expect(pc.typed).toBe("ana\t");
  });

  test("dragging text into it", async () => {
    const { pc, manager, grant, acted } = setup();
    pc.tree = login(null);
    const g = grant();
    await manager.look(ANA, g);
    await expect(
      manager.act(ANA, { kind: "drag", from: { ref: "e1" }, to: { x: 2040, y: 95 } } as DesktopAction, true, g),
    ).rejects.toThrow(/Ask the person/);
    expect(acted()).toEqual([]);
  });

  test("where it can't be told, the card has to say so", async () => {
    const { pc, manager, grant, act } = setup();
    // A remote window drawn as a picture: no field, no focus.
    pc.tree = { role: "window", name: "Domínio Web", children: [{ role: "group", ref_id: "@s1:e1" }] };
    await expect(act({ kind: "type", text: "100" })).rejects.toThrow(/"what":"unknown_field","program":"contabil.exe"/);
    expect(pc.typed).toBe("");
    const g = grant(true, { what: "unknown_field", program: "contabil.exe" });
    await manager.act(ANA, { kind: "type", text: "100" }, true, g);
    await manager.act(ANA, { kind: "type", text: "200" }, true, g);
    expect(pc.typed).toBe("100200");
    const other = grant(true, { what: "unknown_field", program: "notepad.exe" });
    await expect(manager.act(ANA, { kind: "type", text: "1" }, true, other)).rejects.toThrow(/Not done/);
  });
});

// ── Presses with a card of their own ─────────────────────────────────────────

const screenOf = (focused: string | null, ...children: Record<string, unknown>[]) => ({
  role: "window",
  name: "Lançamentos",
  children: children.map((c, i) => ({
    ref_id: `@s1:e${i + 1}`,
    bounds: box(110, 60 + i * 30),
    ...c,
    states: [...((c.states as string[]) ?? []), ...(c.name === focused ? ["focused"] : [])],
  })),
});
const yes = (button: string): DesktopConfirm => ({ what: "button", program: "contabil.exe", button });
const UNKNOWN: DesktopConfirm = { what: "unknown_button", program: "contabil.exe" };

describe("presses that delete, record or send", () => {
  test.each([
    "Excluir",
    "&Gravar",
    "Transmitir",
    "Retificar",
    "Encerrar",
    "Fechar período",
    "Reabrir",
    "Emitir guia",
    "Importar...",
    "Estornar",
  ])("%s: the call's yes isn't enough, only the card that names it", async (name) => {
    const { pc, act, on, acted } = setup();
    pc.tree = screenOf(null, { role: "button", name });
    await expect(on("click", name)).rejects.toThrow(/needs a confirmation of its own/);
    await expect(on("double_click", name)).rejects.toThrow(/Not done/);
    await expect(act({ kind: "click", at: { x: 2040, y: 65 } })).rejects.toThrow(/Not done/);
    await expect(on("click", name, yes("Cancelar"))).rejects.toThrow(/Not done/);
    await expect(on("click", name, { ...yes(name), program: "folha.exe" })).rejects.toThrow(/Not done/);
    await expect(on("click", name, UNKNOWN)).rejects.toThrow(/Not done/);
    expect(acted()).toEqual([]);
    await on("click", name, yes(name));
    expect(acted()).toEqual(["click @s1:e1"]);
  });

  test("one yes, one press", async () => {
    const { pc, manager, grant, acted } = setup();
    pc.tree = screenOf(null, { role: "button", name: "Gravar" });
    const g = grant(true, yes("Gravar"));
    await manager.look(ANA, g);
    await manager.act(ANA, { kind: "click", at: { ref: "e1" } }, false, g);
    await expect(manager.act(ANA, { kind: "click", at: { ref: "e1" } }, false, g)).rejects.toThrow(/Not done/);
    expect(acted()).toHaveLength(1);
  });

  test("a yes the server didn't mark as approved counts for nothing", async () => {
    const { pc, manager, grant, acted } = setup();
    pc.tree = screenOf(null, { role: "button", name: "Gravar" });
    const g = grant(false, yes("Gravar"));
    await manager.look(ANA, g);
    await expect(manager.act(ANA, { kind: "click", at: { ref: "e1" } }, true, g)).rejects.toEqual(code("bad_request"));
    expect(acted()).toEqual([]);
  });

  test("a check box, an option of a list and a drag that is a click", async () => {
    const { pc, manager, grant, on, acted } = setup();
    pc.tree = screenOf(
      null,
      { role: "checkbox", name: "Excluir lançamentos anteriores" },
      { role: "combobox", name: "Operação" },
      { role: "button", name: "Gravar" },
    );
    await expect(on("check", "Excluir lançamentos anteriores")).rejects.toThrow(/Not done/);
    await expect(on("select", "Operação", undefined, { value: "Estornar" })).rejects.toThrow(/Not done/);
    for (const at of ["ref", "point"]) {
      const g = grant();
      const { refs } = await manager.look(ANA, g);
      const ref = Object.entries(refs).find(([, v]) => v.name === "Gravar")?.[0];
      const here = at === "ref" ? { ref } : { x: 2040, y: 125 };
      const drag = { kind: "drag", from: here, to: here } as DesktopAction;
      await expect(manager.act(ANA, drag, true, g)).rejects.toThrow(/Not done/);
    }
    expect(acted()).toEqual([]);
    await on("select", "Operação", undefined, { value: "Matriz" });
  });

  test("a “Sim” that answers a question about it, by itself or inside a big window", async () => {
    const { pc, on, acted } = setup();
    const ask = { role: "statictext", name: "Deseja excluir o lançamento?" };
    const many = Array.from({ length: 40 }, (_, i) => ({ role: "button", name: `Botão ${i}` }));
    for (const more of [[], many]) {
      pc.tree = screenOf(null, ask, { role: "button", name: "Sim" }, { role: "button", name: "Não" }, ...more);
      await expect(on("click", "Sim")).rejects.toThrow(/"button":"Sim"/);
      await on("click", "Não");
    }
    expect(acted()).toEqual(["click @s1:e3", "click @s1:e3"]);
  });

  test("a button with no name, and a point where nothing says what is there", async () => {
    const { pc, act, on, acted, manager, grant } = setup();
    pc.tree = screenOf(null, { role: "button", name: "" }, { role: "group", name: "Painel" });
    await expect(on("click", "")).rejects.toThrow(/can't be told which button/);
    await expect(act({ kind: "click", at: { x: 2040, y: 95 } })).rejects.toThrow(/can't be told which button/);
    expect(acted()).toEqual([]);
    const g = grant(true, UNKNOWN);
    await manager.act(ANA, { kind: "click", at: { x: 2040, y: 95 } }, true, g);
    expect(acted()).toEqual(["mouse-click --xy=120,95"]);
  });

  test("data that mentions it is not a press of it", async () => {
    const { pc, on, acted } = setup();
    const row = { role: "treeitem", name: "Estorno de venda 1.234,56" };
    pc.tree = screenOf(
      null,
      row,
      { role: "textfield", name: "Data de importação" },
      { role: "button", name: "Pesquisar" },
    );
    await on("click", row.name);
    await on("click", "Data de importação");
    await on("click", "Pesquisar");
    expect(acted()).toHaveLength(3);
    expect(["Importante", "Encerra", "Programa", "Exclusivo"].map(riskyWord)).toEqual([false, true, false, false]);
  });
});

describe("keys that confirm", () => {
  const save = { role: "button", name: "Gravar" };
  const search = { role: "button", name: "Pesquisar" };
  const field = { role: "textfield", name: "Histórico" };

  test("Enter and Space follow the button with the keyboard", async () => {
    const { pc, manager, grant, act } = setup();
    pc.tree = screenOf("Gravar", save, search, field);
    for (const key of ["Enter", "space"]) {
      await expect(act({ kind: "press", key })).rejects.toThrow(/"button":"Gravar"/);
      await manager.act(ANA, { kind: "press", key }, true, grant(true, yes("Gravar")));
    }
    pc.tree = screenOf("Pesquisar", save, search, field);
    await act({ kind: "press", key: "Enter" });
    expect(pc.calls.filter((c) => c.startsWith("press"))).toHaveLength(3);
  });

  test("with no button known to have it, Enter asks", async () => {
    const { pc, manager, grant, act, acted } = setup();
    for (const [focus, ...children] of [
      [null, search],
      ["Histórico", field, save],
    ] as const) {
      pc.tree = screenOf(focus, ...children);
      await expect(act({ kind: "press", key: "Enter" })).rejects.toThrow(/can't be told which button/);
    }
    expect(acted()).toEqual([]);
    await manager.act(ANA, { kind: "press", key: "Enter" }, true, grant(true, UNKNOWN));
    // In a field of a window with nothing of the kind, it is only a key.
    pc.tree = screenOf("Histórico", field, search);
    await act({ kind: "press", key: "Enter" });
    expect(acted()).toHaveLength(2);
  });

  test("a line break in typed text is an Enter", async () => {
    const { pc, act } = setup();
    pc.tree = screenOf("Histórico", field, save);
    await expect(act({ kind: "type", text: "um\ndois" })).rejects.toThrow(/line break presses Enter/);
    expect(pc.typed).toBe("");
    pc.tree = screenOf("Histórico", field, search);
    await act({ kind: "type", text: "um\ndois" });
    expect(pc.typed).toBe("um\ndois");
  });

  test("a program's own shortcuts ask; moving around doesn't", async () => {
    const { pc, act, acted } = setup();
    pc.tree = screenOf("Histórico", field, search);
    for (const key of ["alt+g", "F5", "ctrl+s", "ctrl+Return"]) {
      await expect(act({ kind: "press", key })).rejects.toThrow(/can't be told which button/);
    }
    expect(acted()).toEqual([]);
    for (const key of ["Tab", "Down", "Escape", "ctrl+a", "Delete"]) await act({ kind: "press", key });
    expect(acted()).toHaveLength(5);
  });
});
