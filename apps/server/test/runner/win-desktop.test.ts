import { describe, expect, test } from "bun:test";
import type { AppsRunReply, DesktopAction } from "@contobot/adapters/machine-protocol";
import { type WinCli, WinDesktopManager, winKey } from "../../runner/win-desktop";
import { keyInputs, type WinNative, type WinState } from "../../runner/win-input";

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
    { role: "button", name: "Importar", ref_id: "@s1:e1", children: [{ role: "statictext", name: "Importar" }] },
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
    /** What each CLI command does besides being written down. */
    on: {} as Record<string, () => AppsRunReply | undefined>,
    calls: [] as string[],
    logs: [] as string[],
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
            elevated: pc.front.elevated === undefined ? false : pc.front.elevated,
          },
    }),
    typeText: async (text) => {
      pc.tick += 10;
      pc.typed += text;
      pc.field += text;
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
        return ok({ tree: tree(pc.field), window: { id: pc.front.id, title: pc.front.title } });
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
      { name: "Calculadora", file: "calc.lnk" },
      { name: "Google Chrome", file: "chrome.lnk" },
      { name: "Desinstalar Domínio", file: "un.lnk" },
    ],
    openShortcut: async () => {},
    log: (line) => pc.logs.push(line),
  });
  let grants = 0;
  const grant = (approved = true) => ({ id: `call-${++grants}`, approved });
  /** The screen read, then one act on it, in one approved call. */
  const act = async (action: DesktopAction, g = grant(), agent = ANA) => {
    await manager.look(agent, g);
    return manager.act(agent, action, true, g);
  };
  const acted = () => pc.calls.filter((c) => !/^(list-|snapshot|get )/.test(c));
  return { pc, manager, grant, act, acted };
}
const code = (code: string) => expect.objectContaining({ code });

describe("reading", () => {
  test("the program in front, its controls numbered, a password never read", async () => {
    const { manager, grant } = setup();
    const look = await manager.look(ANA, grant());
    expect(look.title).toBe("Domínio Contabilidade");
    expect(look.address).toBe("desktop://contabil/main");
    expect(look.snapshot).toContain('- button "Importar" [ref=e1]');
    expect(look.snapshot).toContain('- textbox "Histórico" [ref=e2] (focused)');
    expect(look.snapshot).not.toContain("segredo");
    expect(look.snapshot.match(/Importar/g)).toHaveLength(1);
  });

  test.each([CONTOBOT, EDGE])("never $app_name: it says which programs are open instead", async (front) => {
    const { manager, grant, act, acted } = setup(front);
    const look = await manager.look(ANA, grant());
    expect(look.snapshot).toContain("contabil.exe, notepad.exe");
    expect(look.snapshot).not.toContain("Importar");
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
    expect(apps.map((a) => a.id)).toEqual(["open:contabil.exe", "open:notepad.exe", "start:Calculadora"]);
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
    await expect(act({ kind: "launch", app: "start:Calculadora" })).rejects.toThrow(/didn't show a window/);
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
    await manager.act(ANA, { kind: "press", key: "ctrl+s" }, true, g);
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
