/**
 * What agents may never open, read or use on a person's Windows, and which presses need their own yes. Words and
 * program names only: `WinDesktopManager` applies them to what is really in front.
 */

/** A screen's element as the rules read it. */
export interface ScreenNode {
  /** The screen layer's role (`textbox`, `button`, `row`…). */
  role: string;
  /** Its name, else the text inside it. */
  label: string;
  value: string;
  focused: boolean;
  secure: boolean;
  disabled: boolean;
  bounds: { x: number; y: number; width: number; height: number } | null;
}

/** Lower case, with no accents, access keys (`&Gravar`), dots or double spaces. */
export const plain = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[&.…]+/g, "")
    .replace(/\s+/g, " ")
    .trim();

// ── Programs ─────────────────────────────────────────────────────────────────

/**
 * Programs that run commands or change Windows, by their file. Whole hosts where the program alone can't tell the
 * window: Explorer (the Run box, the Control Panel and an address bar that runs what is typed), the console of
 * administrative tools (`mmc`: Task Scheduler, Services) and the frame of the store's apps (`ApplicationFrameHost`:
 * Settings, Windows Security, and also Calculator). Code editors have a terminal inside.
 */
const BLOCKED_PROGRAM = new RegExp(
  `^(${[
    "powershell|powershell_ise|pwsh|cmd|windowsterminal(preview)?|wt|openconsole|conhost|wsl|wslg|wslhost|bash|sh|zsh",
    "mintty|git-bash|git-cmd|ubuntu.*|debian|kali|alacritty|wezterm.*|kitty.*|putty|plink|conemu.*|cmder|hyper|tabby",
    "warp|terminus|mobaxterm.*|xshell|securecrt|far|wscript|cscript|mshta|code|code - insiders|cursor|windsurf|devenv",
    "regedit|regedt32|reg|taskmgr|procexp.*|processhacker|systeminformer|mmc|taskschd|sechealthui|securityhealth.*",
    "systemsettings.*|control|rundll32|applicationframehost|msconfig|systemproperties.*|useraccountcontrolsettings",
    "optionalfeatures|netplwiz|explorer",
  ].join("|")})$`,
);
/** A console's window, whatever program runs in it: Windows says the program's own file, not the console's. */
const CONSOLE_CLASS = /^(consolewindowclass|cascadia_hosting_window_class|pseudoconsolewindow|mintty)$/i;

/** The same, by the names people see: a shortcut's, or a menu item that opens one. */
const NAMED_TOOL =
  /\b(powershell|prompt de comando|command prompt|windows terminal|terminal do windows|git bash|(abrir|open) (no|in) terminal|editor do registro|registry editor|gerenciador de tarefas|task manager|agendador de tarefas|task scheduler|seguranca do windows|windows security|painel de controle|control panel|ferramentas administrativas|administrative tools|ferramentas do windows|windows tools|gerenciamento do computador|computer management|configuracoes do windows|windows settings)\b/;
/** Words too common to be refused on a button of any program. */
const NAMED_SHORTCUT =
  /^(terminal|cmd|executar|run|configuracoes|settings|servicos|services|msconfig|configuracao do sistema|system configuration)$/;

const fileName = (program: string) => plain((program.split(/[\\/]/).at(-1) ?? "").replace(/\.(exe|com|scr)$/i, ""));

export const blockedProgram = (program: string, className = "") =>
  BLOCKED_PROGRAM.test(fileName(program)) || CONSOLE_CLASS.test(className);
export const opensBlocked = (name: string) => NAMED_TOOL.test(plain(name));
export const blockedShortcut = (name: string) =>
  opensBlocked(name) || NAMED_SHORTCUT.test(plain(name)) || blockedProgram(name);

/** Whether a `.lnk`'s bytes name one of them as a program (its paths are Windows' one-byte or two-byte text). */
export function shortcutRunsBlocked(bytes: Uint8Array): boolean {
  const said = Buffer.from(bytes).toString("latin1").replaceAll("\0", "");
  // A shortcut to a folder has Explorer nowhere; one that starts Explorer names it.
  return [...said.matchAll(/([\w .-]{1,40})\.(?:exe|com)\b/gi)].some((m) => {
    const words = (m[1] ?? "").split(/[^\w -]/).at(-1) ?? "";
    return blockedProgram(words) || blockedProgram(words.split(" ").at(-1) ?? "");
  });
}

/** Text that is a command: an address bar or a file box can run it. */
export const COMMAND_TEXT =
  /(?:^|[\\/"'\n])\s*(?:cmd|powershell(?:_ise)?|pwsh|wt|wscript|cscript|mshta|rundll32|regsvr32|regedit|schtasks|taskkill|taskmgr|bash|wsl)(?:\.exe)?(?:"|'|\s+[-/\\&|]|\s*$)|\b(?:cmd|powershell|pwsh)\.exe\b/im;

// ── Passwords ────────────────────────────────────────────────────────────────

const SECRET_NAME =
  /\b(senha|password|passcode|pin|token|otp|2fa|codigo de (verificacao|seguranca|acesso|autenticacao|confirmacao)|(verification|security|access|authentication) code)\b/;

/** Where text goes: Enter, a letter or a space here isn't a button's. */
const FIELDS = new Set(["textbox", "combobox", "incrementor", "document", "searchbox", "spinbutton", "slider"]);
export const isField = (n: Pick<ScreenNode, "role">) => FIELDS.has(n.role);

/** A password's or a code's field: marked so by Windows, named so, or showing only dots. */
export const isSecret = (n: Pick<ScreenNode, "role" | "label" | "value" | "secure">) =>
  n.secure || (isField(n) && (SECRET_NAME.test(plain(n.label)) || /^[*•●]{2,}$/.test(n.value.trim())));

// ── Presses that need their own yes ──────────────────────────────────────────

/** Excluir, gravar, transmitir, retificar, encerrar, fechar período, reabrir, emitir guia, importar, estornar. */
const RISKY =
  /\b(exclu(ir|a|i|sao|soes|indo)|grav(ar|a|e|acao|ando)|transmi(tir|te|ta|ssao|ssoes|tindo)|retific(ar|a|acao|acoes|adora|ando|que)|encerr(ar|a|e|amento|amentos|ando)|fech(ar|a|e|amento|ando)( \w+){0,3} (periodo|mes|exercicio|competencia|ano)|reab(rir|re|ra|ertura|rindo)|emi(tir|te|ta|ssao|tindo)( \w+){0,3} guias?|import(ar|a|e|acao|acoes|ando)|estorn(ar|a|e|o|os|ando))\b/;
/** A line of data says such a word as a fact ("Estorno de venda"); only one that starts as an order is a press. */
const RISKY_ORDER =
  /^(excluir|gravar|transmitir|retificar|encerrar|fechar .*(periodo|mes|exercicio)|reabrir|emitir .*guia|importar|estornar)\b/;
const DATA = new Set(["row", "cell", "option", "text", "column"]);
const PRESSED = new Set(["button", "menuitem", "link", "tab", "checkbox", "radio", "switch", ...DATA]);
/** A button that says yes to a question written beside it. */
const YES =
  /^(sim|ok|confirmar|confirma|continuar|prosseguir|concluir|avancar|aplicar|yes|continue|confirm|apply|next|finish)\b/;
/** A message box has a few elements, its title bar's included; a program's own window has many. */
const MESSAGE_BOX = 24;

/** What a press needs: nothing, a yes to this button, or a yes to a button nobody can name. */
export type PressNeed = "none" | "unknown" | { button: string };

export const clipLabel = (label: string) => label.replace(/\s+/g, " ").trim().slice(0, 100);

export const riskyWord = (label: string) => RISKY.test(plain(label));

/** Pressing `node`, in the window `all` is of. */
export function pressNeed(node: ScreenNode | null, all: readonly ScreenNode[]): PressNeed {
  if (!node) return "unknown";
  if (isField(node)) return "none";
  if (!node.label.trim()) return "unknown";
  const said = plain(node.label);
  if (DATA.has(node.role) ? RISKY_ORDER.test(said) : RISKY.test(said)) return { button: clipLabel(node.label) };
  const small = all.length <= MESSAGE_BOX;
  const asked = all.some((n) => n !== node && riskyWord(n.label) && (small || /\?\s*$/.test(n.label)));
  return YES.test(said) && asked ? { button: clipLabel(node.label) } : "none";
}

/** What is pressed at a point: the smallest thing there that takes a press, or null when nothing says. */
export function nodeAt(all: readonly ScreenNode[], x: number, y: number): ScreenNode | null {
  let best: ScreenNode | null = null;
  let size = Number.POSITIVE_INFINITY;
  for (const n of all) {
    const b = n.bounds;
    if (!b || (!PRESSED.has(n.role) && !isField(n))) continue;
    // A label inside a button is the button's; alone, it says nothing of what is under it.
    if (n.role === "text" || x < b.x || y < b.y || x >= b.x + b.width || y >= b.y + b.height) continue;
    if (b.width * b.height < size) {
      best = n;
      size = b.width * b.height;
    }
  }
  return best;
}

/** The element with the keyboard; a window or a group with it says nothing about what is inside. */
export function focusedNode(all: readonly ScreenNode[]): ScreenNode | null {
  const focused = all.filter((n) => n.focused).at(-1);
  return focused && focused.role !== "text" && (PRESSED.has(focused.role) || isField(focused)) ? focused : null;
}

const MOVES = /^((ctrl\+)?(shift\+)?(tab|left|right|up|down|home|end|pageup|pagedown)|escape|ctrl\+[ac]|alt\+tab)$/;
const LEAVES_SECRET = /^((shift\+)?tab|escape|return|left|right|up|down)$/;
const EDITS = /^((shift\+)?[a-z0-9]|space|(ctrl\+)?(backspace|forwarddelete)|ctrl\+[vxzy]|shift\+insert)$/;
/** They open the Task Manager and the Start menu. */
const OPENS_WINDOWS = /^ctrl\+(shift\+)?escape$/;

/** What a key needs before it is pressed (as `winKey` names it). `secret`: never here; `field`: can't tell. */
export function keyNeed(key: string, all: readonly ScreenNode[]): PressNeed | "secret" | "field" | "refused" {
  if (OPENS_WINDOWS.test(key)) return "refused";
  const focus = focusedNode(all);
  if (focus && isSecret(focus) && !LEAVES_SECRET.test(key)) return "secret";
  if (MOVES.test(key)) return "none";
  if (key === "return") {
    const need = pressNeed(focus, all);
    if (need !== "none" || !focus || !(isField(focus) || DATA.has(focus.role))) return need;
    // In a field or a list, Enter presses the window's default button, which nothing names.
    return all.some((n) => n !== focus && !n.disabled && !isField(n) && pressNeed(n, all) !== "none" && n.label)
      ? "unknown"
      : "none";
  }
  if (EDITS.test(key)) {
    if (!focus) return key === "space" ? "unknown" : "field";
    if (isField(focus)) return "none";
    return key === "space" ? pressNeed(focus, all) : "unknown";
  }
  // Any other combination is a program's shortcut: Alt+G may be Gravar.
  return "unknown";
}
