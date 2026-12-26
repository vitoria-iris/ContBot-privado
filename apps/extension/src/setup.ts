import { chosenMessage } from "./lang";
import { serverOrigin } from "./protocol";
import { connectTyped, type findServer, openServers } from "./server-check";

/** The person's theme from the panel's "···": light or dark for good; absent, the system's. */
export const THEME_KEY = "uiTheme";

/**
 * The identity's theme (`tokens.css`): the one the person chose in the panel, else the system's, kept in step when
 * either changes.
 */
export function followTheme() {
  const media = window.matchMedia("(prefers-color-scheme: light)");
  let chosen: "light" | "dark" | null = null;
  const apply = () => {
    document.documentElement.dataset.theme = chosen ?? (media.matches ? "light" : "dark");
  };
  apply();
  media.addEventListener("change", apply);
  const read = (value: unknown) => {
    chosen = value === "light" || value === "dark" ? value : null;
    apply();
  };
  void chrome.storage.local.get(THEME_KEY).then(
    (v) => read(v[THEME_KEY]),
    () => undefined,
  );
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && THEME_KEY in changes) read(changes[THEME_KEY]?.newValue);
  });
}

/** Where the server's origin is kept (`chrome.storage.local`). */
export const SERVER_KEY = "server";

export const t = (name: string, sub?: string | string[]) =>
  chosenMessage(name, sub) ?? (chrome.i18n.getMessage(name, sub) || name);

export async function savedServer(): Promise<string | null> {
  const value = (await chrome.storage.local.get(SERVER_KEY))[SERVER_KEY];
  return typeof value === "string" ? serverOrigin(value) : null;
}

/** An element with its class and children (text or elements), the extension's whole UI kit. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> & { className?: string } = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** Why a server wasn't saved, in the person's words. */
export function refusalWords(result: Exclude<Awaited<ReturnType<typeof findServer>>, { ok: true }>): string {
  return t(result.why === "not-contobot" ? "setupNotContobot" : "setupUnreachable", result.host);
}

/**
 * "Conectar ao ContoBot" (docs/adr/doug-0228-extension-for-accounting-and-the-store.md): a ContoBot already open in one
 * of the person's tabs, or any address typed. Saved only once it answers as ContoBot, with Chrome's access asked on the
 * click; `onSaved` gets the origin.
 */
export function setupForm(current: string | null, onSaved: (origin: string) => void): HTMLElement {
  const input = el("input", {
    type: "text",
    id: "server",
    value: current ?? "",
    placeholder: "https://contobot.example.com",
    spellcheck: false,
    inputMode: "url",
  });
  const note = el("p", { className: "note", role: "alert" });
  const connect = el("button", { type: "submit", className: "primary" }, t("setupConnect"));
  const found = el("div", { className: "found" });
  const field = el("label", { htmlFor: "server" }, t("setupField"));
  let busy = false;

  function go(typed: string, button: HTMLButtonElement) {
    if (busy) return;
    const attempt = connectTyped(typed);
    if (!attempt) {
      note.textContent = t("setupBadAddress");
      return;
    }
    busy = true;
    note.textContent = "";
    const label = button.textContent;
    button.textContent = t("setupChecking");
    void attempt.found.then(async (result) => {
      busy = false;
      button.textContent = label;
      if (result === "denied") note.textContent = t("setupDenied");
      else if (!result.ok) note.textContent = refusalWords(result);
      else {
        await chrome.storage.local.set({ [SERVER_KEY]: result.origin });
        onSaved(result.origin);
      }
    });
  }

  // A ContoBot open in a tab goes first, and the field becomes the other way.
  void openServers(null).then((origins) => {
    if (origins.length === 0) return;
    connect.className = "secondary";
    field.textContent = t("setupOther");
    found.replaceChildren(
      ...origins.map((origin, i) => {
        const button = el(
          "button",
          { type: "button", className: i === 0 ? "primary" : "secondary" },
          t("setupUseHost", new URL(origin).host),
        );
        button.onclick = () => go(origin, button);
        return button;
      }),
    );
  });

  const form = el(
    "form",
    { className: "view", noValidate: true },
    el("h1", {}, t("setupTitle")),
    el("p", { className: "lead" }, `${t("setupLead")} ${t("setupData")}`),
    found,
    field,
    input,
    note,
    connect,
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    go(input.value, connect);
  });
  return form;
}
