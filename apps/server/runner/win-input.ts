/**
 * What `agent-desktop` doesn't do on Windows, straight from the system's own libraries (`bun:ffi`, no program of our
 * own to install): whether the person touched the mouse or the keyboard, whether the screen is locked or showing a
 * permission prompt, which program is in front and whether it runs as administrator, and typing any character where the
 * focus is (the CLI types only into an element it can name, and a window that is just a picture has none).
 */
export interface WinState {
  /** The system's count (ms) at the last mouse or keyboard input, ours included. */
  inputTick: number;
  /** The pointer, in real pixels of the whole desktop (negative on a monitor to the left of the main one). */
  cursor: { x: number; y: number };
  /** Locked, at the sign-in screen, or on the protected desktop of a permission prompt. */
  locked: boolean;
  /** The program in front; `elevated` is null when Windows wouldn't say. */
  front: ({ pid: number; className: string } & WinProgram) | null;
}

export interface WinProgram {
  /** Its file's name; empty when Windows wouldn't say. */
  exe: string;
  elevated: boolean | null;
}

export interface WinNative {
  state(): Promise<WinState>;
  /** Types `text` where the focus is; throws unless Windows took every key. */
  typeText(text: string): Promise<void>;
  /** Which program a process is. */
  program(pid: number): Promise<WinProgram>;
  /** The process whose window is at a point of the whole desktop. */
  pidAt(x: number, y: number): Promise<number | null>;
  /** All the monitors together. */
  screen(): Promise<{ x: number; y: number; width: number; height: number }>;
}

const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
const TOKEN_QUERY = 0x8;
const TOKEN_ELEVATION = 20;
const UOI_NAME = 2;
/** `DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2`: coordinates in real pixels, as `agent-desktop`'s, at any scale. */
const REAL_PIXELS = -4n;
const KEYUP = 0x2;
const UNICODE = 0x4;
const VK_TAB = 0x09;
const VK_RETURN = 0x0d;
/** `sizeof(INPUT)` on 64-bit Windows, and where its keyboard fields are. */
const INPUT_BYTES = 40;

/** The `INPUT` records that type `text`: each UTF-16 unit down and up, a line break as Enter and a tab as Tab. */
export function keyInputs(text: string): { bytes: Uint8Array; count: number } {
  const units = text.replace(/\r\n?/g, "\n");
  const count = units.length * 2;
  const bytes = new Uint8Array(count * INPUT_BYTES);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < units.length; i++) {
    const unit = units.charCodeAt(i);
    const vk = unit === 0x0a ? VK_RETURN : unit === 0x09 ? VK_TAB : 0;
    for (const up of [0, 1]) {
      const at = (i * 2 + up) * INPUT_BYTES;
      view.setUint32(at, 1, true); // INPUT_KEYBOARD
      view.setUint16(at + 8, vk, true);
      view.setUint16(at + 10, vk ? 0 : unit, true);
      view.setUint32(at + 12, (vk ? 0 : UNICODE) | (up ? KEYUP : 0), true);
    }
  }
  return { bytes, count };
}

async function openLibraries() {
  const { dlopen, FFIType: T, ptr } = await import("bun:ffi");
  const user = dlopen("user32.dll", {
    SetThreadDpiAwarenessContext: { args: [T.i64], returns: T.i64 },
    GetLastInputInfo: { args: [T.ptr], returns: T.i32 },
    GetCursorPos: { args: [T.ptr], returns: T.i32 },
    OpenInputDesktop: { args: [T.u32, T.i32, T.u32], returns: T.ptr },
    CloseDesktop: { args: [T.ptr], returns: T.i32 },
    GetUserObjectInformationW: { args: [T.ptr, T.i32, T.ptr, T.u32, T.ptr], returns: T.i32 },
    GetForegroundWindow: { args: [], returns: T.ptr },
    GetClassNameW: { args: [T.ptr, T.ptr, T.i32], returns: T.i32 },
    GetWindowThreadProcessId: { args: [T.ptr, T.ptr], returns: T.u32 },
    // A POINT goes by value: its two 32-bit halves in one register.
    WindowFromPoint: { args: [T.i64], returns: T.ptr },
    GetSystemMetrics: { args: [T.i32], returns: T.i32 },
    SendInput: { args: [T.u32, T.ptr, T.i32], returns: T.u32 },
  }).symbols;
  const kernel = dlopen("kernel32.dll", {
    OpenProcess: { args: [T.u32, T.i32, T.u32], returns: T.ptr },
    CloseHandle: { args: [T.ptr], returns: T.i32 },
    QueryFullProcessImageNameW: { args: [T.ptr, T.u32, T.ptr, T.ptr], returns: T.i32 },
  }).symbols;
  const security = dlopen("advapi32.dll", {
    OpenProcessToken: { args: [T.ptr, T.u32, T.ptr], returns: T.i32 },
    GetTokenInformation: { args: [T.ptr, T.i32, T.ptr, T.u32, T.ptr], returns: T.i32 },
  }).symbols;
  return { user, kernel, security, ptr, asPointer: (n: bigint) => Number(n) as never };
}

/** The real thing. Not tried on a Windows computer yet: tests use a fake. */
export function createWinNative(): WinNative {
  let libraries: ReturnType<typeof openLibraries> | null = null;
  const open = () => {
    libraries ??= openLibraries();
    return libraries;
  };
  type Libraries = Awaited<ReturnType<typeof openLibraries>>;

  const utf16 = (units: Uint16Array, length: number) => String.fromCharCode(...units.subarray(0, length));

  const inputDesktop = ({ user, ptr }: Libraries) => {
    const desktop = user.OpenInputDesktop(0, 0, 1);
    if (!desktop) return null;
    try {
      const name = new Uint16Array(64);
      const ok = user.GetUserObjectInformationW(desktop, UOI_NAME, ptr(name), name.byteLength, null);
      const end = name.indexOf(0);
      return ok ? utf16(name, end < 0 ? name.length : end) : null;
    } finally {
      user.CloseDesktop(desktop);
    }
  };

  const program = ({ kernel, security, ptr, asPointer }: Libraries, pid: number) => {
    const handle = kernel.OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
    if (!handle) return { exe: "", elevated: null };
    try {
      const path = new Uint16Array(1024);
      const size = new Uint32Array([path.length]);
      const named = kernel.QueryFullProcessImageNameW(handle, 0, ptr(path), ptr(size));
      const exe = named
        ? (utf16(path, size[0] ?? 0)
            .split("\\")
            .at(-1) ?? "")
        : "";
      const token = new BigUint64Array(1);
      if (!security.OpenProcessToken(handle, TOKEN_QUERY, ptr(token))) return { exe, elevated: null };
      const opened = asPointer(token[0] ?? 0n);
      try {
        const elevation = new Uint32Array(1);
        const got = new Uint32Array(1);
        const ok = security.GetTokenInformation(opened, TOKEN_ELEVATION, ptr(elevation), 4, ptr(got));
        return { exe, elevated: ok ? elevation[0] !== 0 : null };
      } finally {
        kernel.CloseHandle(opened);
      }
    } finally {
      kernel.CloseHandle(handle);
    }
  };

  const pidOf = ({ user, ptr }: Libraries, window: Parameters<Libraries["user"]["GetWindowThreadProcessId"]>[0]) => {
    if (!window) return null;
    const pid = new Uint32Array(1);
    user.GetWindowThreadProcessId(window, ptr(pid));
    return pid[0] || null;
  };

  return {
    async state() {
      const lib = await open();
      const { user, ptr } = lib;
      user.SetThreadDpiAwarenessContext(REAL_PIXELS);
      const last = new Uint32Array([8, 0]);
      const point = new Int32Array(2);
      if (!user.GetLastInputInfo(ptr(last))) throw new Error("Windows didn't say when it was last used");
      const locked = inputDesktop(lib) !== "Default" || !user.GetCursorPos(ptr(point));
      const window = locked ? null : user.GetForegroundWindow();
      const pid = pidOf(lib, window);
      const className = new Uint16Array(256);
      const named = window ? user.GetClassNameW(window, ptr(className), className.length) : 0;
      return {
        inputTick: last[1] ?? 0,
        cursor: { x: point[0] ?? 0, y: point[1] ?? 0 },
        locked,
        front: pid ? { pid, className: utf16(className, named), ...program(lib, pid) } : null,
      };
    },
    async typeText(text) {
      const { user, ptr } = await open();
      const { bytes, count } = keyInputs(text);
      if (count === 0) return;
      const sent = user.SendInput(count, ptr(bytes), INPUT_BYTES);
      if (sent !== count) throw new Error(`Windows took ${sent} of ${count} key events`);
    },
    async program(pid) {
      return program(await open(), pid);
    },
    async pidAt(x, y) {
      const lib = await open();
      lib.user.SetThreadDpiAwarenessContext(REAL_PIXELS);
      const packed = (BigInt.asUintN(32, BigInt(Math.round(y))) << 32n) | BigInt.asUintN(32, BigInt(Math.round(x)));
      return pidOf(lib, lib.user.WindowFromPoint(BigInt.asIntN(64, packed)));
    },
    async screen() {
      const { user } = await open();
      user.SetThreadDpiAwarenessContext(REAL_PIXELS);
      const metric = (n: number) => user.GetSystemMetrics(n);
      return { x: metric(76), y: metric(77), width: metric(78), height: metric(79) };
    },
  };
}
