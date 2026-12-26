/*
 * What runs inside the person's tab for an agent (docs/adr/doug-0079-person-browser.md), in an isolated world of its
 * own (`Page.createIsolatedWorld`): the page's scripts never see the refs nor these functions. Each function is
 * self-contained (it is sent as its source), takes plain arguments and returns plain values.
 *
 * The page is written in the screen layer's form (`packages/engine/src/screen/observation.ts`): one node per line,
 * indented by nesting, an element the agent can act on with its ref (`- button "Save" [ref=e3]`), a field with its
 * value after a colon, a password's value never.
 */

import type { ControlFacts } from "./risk";

export interface Snapshot {
  snapshot: string;
  url: string;
  title: string;
}

/** The page as text with refs; refs stay the same for the same element while the document lives. */
export function snapshotPage(maxLines: number): Snapshot {
  type Refs = { map: Map<string, Element>; of: WeakMap<Element, string>; n: number };
  const KEY = Symbol.for("doug.refs");
  const w = window as unknown as Record<symbol, Refs | undefined>;
  const refs: Refs = w[KEY] ?? { map: new Map(), of: new WeakMap(), n: 0 };
  w[KEY] = refs;
  refs.map.clear();
  const lines: string[] = [];
  const clean = (s: string | null | undefined, n = 200) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
  const INTERACTIVE =
    'a[href],button,input:not([type=hidden]),select,textarea,summary,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=checkbox],[role=radio],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=switch],[role=combobox],[role=textbox],[role=searchbox],[role=slider],[role=spinbutton]';
  const PLACES: Record<string, string> = {
    FORM: "form",
    DIALOG: "dialog",
    NAV: "navigation",
    MAIN: "main",
    HEADER: "banner",
    FOOTER: "contentinfo",
    ASIDE: "complementary",
    TABLE: "table",
    TR: "row",
    UL: "list",
    OL: "list",
    LI: "listitem",
    SECTION: "region",
    ARTICLE: "article",
  };
  const PLACE_ROLES = new Set([
    "dialog",
    "alertdialog",
    "form",
    "navigation",
    "main",
    "banner",
    "contentinfo",
    "complementary",
    "region",
    "table",
    "grid",
    "row",
    "list",
    "listitem",
    "menu",
    "menubar",
    "listbox",
    "tablist",
    "tabpanel",
    "toolbar",
    "group",
    "radiogroup",
    "article",
    "search",
  ]);
  const SKIP = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "HEAD", "META", "LINK", "IFRAME", "OBJECT"]);

  const shown = (el: Element) => {
    if (el.getAttribute("aria-hidden") === "true" || (el as HTMLElement).hidden) return false;
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || st.visibility === "collapse") return false;
    return true;
  };
  const labelled = (el: Element) => {
    const by = el.getAttribute("aria-labelledby");
    if (!by) return "";
    return by
      .split(/\s+/)
      .map((id) => document.getElementById(id)?.textContent ?? "")
      .join(" ");
  };
  const fieldLabel = (el: Element) => {
    const id = el.getAttribute("id");
    const label = (id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null) ?? el.closest("label");
    if (!label) return "";
    // A label wrapping its field: its own words, not the list's options nor the field's text.
    const words = label.cloneNode(true) as Element;
    for (const control of words.querySelectorAll("select, textarea, input, button")) control.remove();
    return words.textContent ?? "";
  };
  const roleOf = (el: Element): string => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit.split(/\s+/)[0] as string;
    const tag = el.tagName;
    if (tag === "A") return "link";
    if (tag === "BUTTON" || tag === "SUMMARY") return "button";
    if (tag === "SELECT") return (el as HTMLSelectElement).multiple ? "listbox" : "combobox";
    if (tag === "TEXTAREA") return "textbox";
    if (tag === "INPUT") {
      const t = ((el as HTMLInputElement).type || "text").toLowerCase();
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      if (t === "range") return "slider";
      if (t === "number") return "spinbutton";
      if (t === "search") return "searchbox";
      if (["button", "submit", "reset", "image"].includes(t)) return "button";
      if (t === "file") return "button";
      return "textbox";
    }
    if ((el as HTMLElement).isContentEditable) return "textbox";
    if (/^H[1-6]$/.test(tag)) return "heading";
    if (tag === "IMG") return "img";
    if (tag === "AUDIO") return "audio";
    return PLACES[tag] ?? "";
  };
  const nameOf = (el: Element, role: string): string => {
    const aria = el.getAttribute("aria-label") || labelled(el);
    if (aria.trim()) return clean(aria);
    const tag = el.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      const input = el as HTMLInputElement;
      if (["button", "submit", "reset"].includes(input.type)) return clean(input.value || input.type);
      if (input.type === "image") return clean(input.alt || "image");
      return clean(fieldLabel(el) || input.placeholder || el.getAttribute("title") || input.name);
    }
    if (tag === "IMG") return clean((el as HTMLImageElement).alt || el.getAttribute("title"));
    if (role === "textbox" || PLACE_ROLES.has(role)) return clean(el.getAttribute("title"));
    return clean((el as HTMLElement).innerText || el.textContent || el.getAttribute("title"), 160);
  };
  const refFor = (el: Element) => {
    let ref = refs.of.get(el);
    if (!ref) {
      refs.n += 1;
      ref = `e${refs.n}`;
      refs.of.set(el, ref);
    }
    refs.map.set(ref, el);
    return ref;
  };
  const push = (depth: number, text: string) => {
    if (lines.length < maxLines) lines.push(`${"  ".repeat(depth)}- ${text}`);
  };

  const element = (el: Element, role: string, depth: number) => {
    const attrs: string[] = [];
    const input = el as HTMLInputElement;
    if (role === "checkbox" || role === "radio" || role === "switch") {
      const on = el.tagName === "INPUT" ? input.checked : el.getAttribute("aria-checked") === "true";
      if (on) attrs.push("checked");
    }
    if (input.disabled || el.getAttribute("aria-disabled") === "true") attrs.push("disabled");
    if (el.getAttribute("aria-expanded") === "true") attrs.push("expanded");
    if (el.getAttribute("aria-selected") === "true") attrs.push("selected");
    if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") {
      if (input.readOnly) attrs.push("readonly");
      // A password, one-time code or card input, whatever its label: a saved contact is never written there.
      const auto = el.getAttribute("autocomplete") ?? "";
      const secret = /\b(current-password|new-password|one-time-code|cc-[a-z-]+)\b/i.test(auto);
      const signInName = /\busername\b/i.test(auto) && !["email", "tel"].includes(input.type);
      if (input.type === "password" || secret || signInName) {
        attrs.push("protected");
      }
    }
    if (document.activeElement === el) attrs.push("focused");
    attrs.push(`ref=${refFor(el)}`);
    let value = "";
    if (el.tagName === "SELECT") {
      const s = el as HTMLSelectElement;
      value = clean(s.selectedOptions[0]?.textContent);
      const options = [...s.options].map((o) => clean(o.textContent, 60)).filter(Boolean);
      if (options.length) value += ` (options: ${options.slice(0, 30).join(" | ")}${options.length > 30 ? " …" : ""})`;
    } else if (role === "textbox" || role === "searchbox" || role === "spinbutton" || role === "combobox") {
      if (input.type === "password") value = input.value ? "••••" : "";
      else if (el.tagName === "INPUT" || el.tagName === "TEXTAREA") value = clean(input.value, 300);
      else if ((el as HTMLElement).isContentEditable) value = clean((el as HTMLElement).innerText, 300);
    }
    const name = nameOf(el, role);
    const href = el.tagName === "A" ? (el as HTMLAnchorElement).href : "";
    const tail = value ? `: ${value}` : href && !href.startsWith("javascript:") ? `: ${href.slice(0, 200)}` : "";
    push(depth, `${role}${name ? ` ${quote(name)}` : ""} [${attrs.join(", ")}]${tail}`);
  };

  const walk = (node: Node, depth: number) => {
    if (lines.length >= maxLines) return;
    if (node.nodeType === Node.TEXT_NODE) {
      const text = clean(node.textContent, 500);
      if (text) push(depth, `text: ${text}`);
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as Element;
    if (SKIP.has(el.tagName) || !shown(el)) return;
    const role = roleOf(el);
    if (el.matches(INTERACTIVE) || ["button", "link", "checkbox", "radio", "textbox", "combobox"].includes(role)) {
      if (role) return element(el, role, depth);
    }
    // A player the agent can hear (`person_browser_listen`).
    if (el.tagName === "AUDIO") return element(el, role, depth);
    if (role === "heading") {
      const level = el.getAttribute("aria-level") ?? el.tagName.slice(1);
      push(depth, `heading ${quote(clean((el as HTMLElement).innerText, 200))} [level=${level}]`);
      return;
    }
    if (role === "img") {
      const name = nameOf(el, role);
      if (name) push(depth, `img ${quote(name)}`);
      return;
    }
    if (el.tagName === "svg") return;
    const kids = [...el.childNodes, ...((el as HTMLElement).shadowRoot?.childNodes ?? [])];
    // Plain text with nothing to act on inside: one line.
    if (!PLACE_ROLES.has(role) && !el.querySelector(INTERACTIVE) && !(el as HTMLElement).shadowRoot) {
      const text = clean((el as HTMLElement).innerText, 500);
      if (text) push(depth, `text: ${text}`);
      return;
    }
    if (PLACE_ROLES.has(role)) {
      const name = nameOf(el, role);
      push(depth, `${role}${name ? ` ${quote(name)}` : ""}:`);
      for (const k of kids) walk(k, depth + 1);
      return;
    }
    for (const k of kids) walk(k, depth);
  };

  if (document.body) walk(document.body, 0);
  if (lines.length >= maxLines) lines.push("- text: [the page goes on]");
  return { snapshot: lines.join("\n"), url: location.href, title: document.title };
}

/** Where to click an element: scrolled into view, its center, and what covers it there (null: nothing). */
export function pointOf(ref: string): { x: number; y: number; covered: string | null } | { error: string } {
  const KEY = Symbol.for("doug.refs");
  const refs = (window as unknown as Record<symbol, { map: Map<string, Element> } | undefined>)[KEY];
  const el = refs?.map.get(ref);
  if (!el?.isConnected) return { error: `${ref} is no longer on the page: read it again` };
  el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" as ScrollBehavior });
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return { error: `${ref} has no size on the page (it is hidden)` };
  const x = r.left + Math.min(r.width / 2, Math.max(1, r.width - 1));
  const y = r.top + Math.min(r.height / 2, Math.max(1, r.height - 1));
  const hit = document.elementFromPoint(x, y);
  const mine =
    !hit ||
    hit === el ||
    el.contains(hit) ||
    hit.contains(el) ||
    (el.getRootNode() as ShadowRoot).host === hit ||
    (hit.tagName === "LABEL" && (hit as HTMLLabelElement).control === el);
  const name = hit
    ? `${hit.tagName.toLowerCase()} "${(hit.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60)}"`
    : "";
  return { x, y, covered: mine ? null : name };
}

/** What an element is now: checked, a field, a list. */
export function stateOf(ref: string): { checked: boolean; field: boolean; select: boolean } | { error: string } {
  const KEY = Symbol.for("doug.refs");
  const el = (window as unknown as Record<symbol, { map: Map<string, Element> } | undefined>)[KEY]?.map.get(ref);
  if (!el?.isConnected) return { error: `${ref} is no longer on the page: read it again` };
  const input = el as HTMLInputElement;
  const checked = el.tagName === "INPUT" ? input.checked : el.getAttribute("aria-checked") === "true";
  const field = el.tagName === "INPUT" || el.tagName === "TEXTAREA" || (el as HTMLElement).isContentEditable;
  return { checked, field, select: el.tagName === "SELECT" };
}

/** Selects what the field holds, so typing replaces it. */
export function selectContents(ref: string): boolean {
  const KEY = Symbol.for("doug.refs");
  const el = (window as unknown as Record<symbol, { map: Map<string, Element> } | undefined>)[KEY]?.map.get(ref);
  if (!el) return false;
  const h = el as HTMLInputElement;
  h.focus();
  if (typeof h.select === "function" && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
    h.select();
    return true;
  }
  const range = document.createRange();
  range.selectNodeContents(el);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
  return true;
}

/**
 * A date, time, month, week, color or range field takes its value as a whole: typed key by key, Chrome's pickers
 * read "19:30" as minutes and leave the field invalid. The words come as a person writes them ("19:30", "7:30 pm",
 * "10/12/2026", "10/12/2026 19:30") and are set in the field's own format, with the events a page listens for.
 * `{ skip: true }` for every other field: it is typed as before.
 */
export function setPickerValue(ref: string, text: string): { set: string } | { skip: true } | { error: string } {
  const KEY = Symbol.for("doug.refs");
  const el = (window as unknown as Record<symbol, { map: Map<string, Element> } | undefined>)[KEY]?.map.get(ref);
  if (!el?.isConnected) return { error: `${ref} is no longer on the page: read it again` };
  if (el.tagName !== "INPUT") return { skip: true };
  const input = el as HTMLInputElement;
  const kind = input.type;
  if (!["date", "time", "datetime-local", "month", "week", "color", "range"].includes(kind)) return { skip: true };
  const two = (n: number) => String(n).padStart(2, "0");
  const timeOf = (t: string): string | null => {
    const m = /(\d{1,2})\s*(?:[:h.]\s*(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/i.exec(t);
    if (!m) return null;
    let h = Number(m[1]);
    const min = Number(m[2] ?? "0");
    const half = (m[3] ?? "").toLowerCase();
    if (half.startsWith("p") && h < 12) h += 12;
    if (half.startsWith("a") && h === 12) h = 0;
    return h < 24 && min < 60 ? `${two(h)}:${two(min)}` : null;
  };
  const dateOf = (t: string): string | null => {
    const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
    if (iso) return `${iso[1]}-${two(Number(iso[2]))}-${two(Number(iso[3]))}`;
    const m = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/.exec(t);
    if (!m) return null;
    let a = Number(m[1]);
    let b = Number(m[2]);
    // Day first (10/12 is the 10th of December) unless the second number is past 12, so it can only be the day.
    if (b > 12 && a <= 12) [a, b] = [b, a];
    const y = m[3]?.length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return b >= 1 && b <= 12 && a >= 1 && a <= 31 ? `${y}-${two(b)}-${two(a)}` : null;
  };
  const words = text.trim();
  let value: string | null = words;
  if (kind === "time") value = timeOf(words);
  else if (kind === "date") value = dateOf(words);
  else if (kind === "datetime-local") {
    const d = dateOf(words);
    const rest = d ? words.replace(/\d{4}-\d{1,2}-\d{1,2}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}/, "") : "";
    const t = rest.trim() ? timeOf(rest) : "00:00";
    value = d && t ? `${d}T${t}` : null;
  } else if (kind === "month") {
    const m = /(\d{4})-(\d{1,2})/.exec(words) ?? /(\d{1,2})[/.-](\d{4})/.exec(words);
    value = m ? (m[1]?.length === 4 ? `${m[1]}-${two(Number(m[2]))}` : `${m[2]}-${two(Number(m[1]))}`) : null;
  }
  const example: Record<string, string> = {
    time: "19:30",
    date: "10/12/2026",
    "datetime-local": "10/12/2026 19:30",
    month: "12/2026",
    week: "2026-W50",
    color: "#ff8800",
    range: input.min || "0",
  };
  if (value === null) return { error: `${ref} is a ${kind} field: give it like "${example[kind]}"` };
  input.focus();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter) setter.call(input, value);
  else input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
  if (input.value === "" && value !== "") {
    return { error: `${ref} didn't take "${words}": give it like "${example[kind]}"` };
  }
  return { set: input.value };
}

/** Picks an option of a list by its value or visible text; its label, or an error. */
export function chooseOption(ref: string, wanted: string): { chosen: string } | { error: string } {
  const KEY = Symbol.for("doug.refs");
  const el = (window as unknown as Record<symbol, { map: Map<string, Element> } | undefined>)[KEY]?.map.get(ref);
  if (el?.tagName !== "SELECT") return { error: `${ref} is not a list on the page` };
  const s = el as HTMLSelectElement;
  const norm = (t: string | null) => (t ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const w = norm(wanted);
  const option =
    [...s.options].find((o) => o.value === wanted) ??
    [...s.options].find((o) => norm(o.textContent) === w) ??
    [...s.options].find((o) => norm(o.textContent).includes(w));
  if (!option) return { error: `the list has no option "${wanted}"` };
  s.value = option.value;
  s.dispatchEvent(new Event("input", { bubbles: true }));
  s.dispatchEvent(new Event("change", { bubbles: true }));
  return { chosen: (option.textContent ?? "").trim() };
}

/**
 * Resolves once the page has been quiet for 120 ms (at most 2 s), as the agent's own browser waits
 * (`packages/engine/src/browser/surface.ts`); `lateMs`: time the page gets for its first change after a click.
 */
export function settlePage(lateMs: number, maxMs = 2000): Promise<boolean> {
  // A short quiet of the DOM, and no visible placeholder saying the page is still loading: `aria-busy`, a skeleton or a
  // shimmer (the same rule as the agent's own browser, `settleScript` in the engine). The tab's requests are the
  // driver's to wait for (`network-watch.ts`): this script can't see them.
  const BUSY = '[aria-busy="true"],[class*="skeleton" i],[class*="shimmer" i]';
  const busy = () => {
    for (const el of document.querySelectorAll(BUSY)) {
      if (el.getClientRects().length === 0) continue;
      const st = getComputedStyle(el);
      if (st.visibility !== "hidden" && st.display !== "none") return true;
    }
    return false;
  };
  return new Promise((resolve) => {
    const start = performance.now();
    let last = start;
    let changed = false;
    const obs = new MutationObserver(() => {
      last = performance.now();
      changed = true;
    });
    obs.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
    const tick = () => {
      const now = performance.now();
      const quiet = now - last;
      if ((quiet >= 80 && (changed || now - start >= lateMs) && !busy()) || now - start >= maxMs) {
        obs.disconnect();
        resolve(true);
      } else setTimeout(tick, 40);
    };
    tick();
  });
}

/** The page has its document (not still loading), at most `ms`. */
export function pageLoaded(ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    const start = performance.now();
    const tick = () => {
      if (document.readyState !== "loading" || performance.now() - start >= ms) resolve(true);
      else setTimeout(tick, 50);
    };
    tick();
  });
}

export function viewport(): { width: number; height: number; x: number; y: number } {
  return { width: innerWidth, height: innerHeight, x: scrollX, y: scrollY };
}

/**
 * What a click on this target, or a key pressed now (`target` null), falls on: the facts `risk.ts` reads before the
 * step is done. For a ref, what is really under its center, where the click lands; nothing is guessed: a control in
 * another page inside this one (an iframe) reads as `frame`. `{ error }`: the target is gone or covered.
 */
export function factsOf(target: { ref: string } | { x: number; y: number } | null): ControlFacts | { error: string } {
  const w = window as unknown as Record<symbol, unknown>;
  const refs = (w[Symbol.for("doug.refs")] as { map: Map<string, Element> } | undefined)?.map;
  const MARKS = Symbol.for("contobot.marks");
  if (!w[MARKS]) w[MARKS] = { of: new WeakMap<Element, number>(), n: 0 };
  const marks = w[MARKS] as { of: WeakMap<Element, number>; n: number };
  const markOf = (el: Element) => {
    let n = marks.of.get(el);
    if (n === undefined) {
      n = ++marks.n;
      marks.of.set(el, n);
    }
    return `${performance.timeOrigin}:${location.href}:${n}`;
  };
  const clean = (s: string | null | undefined, n = 300) => (s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
  const up = (el: Element): Element | null => el.parentElement ?? (el.getRootNode() as ShadowRoot).host ?? null;
  const within = (el: Element | null, outer: Element) => {
    for (let e = el; e; e = up(e)) if (e === outer) return true;
    return false;
  };
  const hitAt = (x: number, y: number) => {
    let hit = document.elementFromPoint(x, y);
    while (hit?.shadowRoot) {
      const inner = hit.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === hit) break;
      hit = inner;
    }
    return hit;
  };

  let start: Element | null;
  if (!target) {
    start = document.activeElement;
    while (start?.shadowRoot?.activeElement) start = start.shadowRoot.activeElement;
    if (start === document.body || start === document.documentElement) start = null;
  } else if ("x" in target) start = hitAt(target.x, target.y);
  else {
    const el = refs?.get(target.ref.replace(/^@/, ""));
    if (!el?.isConnected) return { error: `${target.ref} is no longer on the page: read it again` };
    el.scrollIntoView({ block: "center", inline: "center", behavior: "instant" as ScrollBehavior });
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return { error: `${target.ref} has no size on the page (it is hidden)` };
    const hit = hitAt(
      r.left + Math.min(r.width / 2, Math.max(1, r.width - 1)),
      r.top + Math.min(r.height / 2, Math.max(1, r.height - 1)),
    );
    const label = hit?.closest("label") as HTMLLabelElement | null | undefined;
    if (hit && !within(hit, el) && !within(el, hit) && label?.control !== el)
      return { error: `${target.ref} is covered by something else on the page: read it again` };
    start = hit ?? el;
  }

  const CONTROLS =
    'button,a,input,select,textarea,summary,label,option,[contenteditable=""],[contenteditable=true],[role=button],[role=link],[role=checkbox],[role=radio],[role=switch],[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=menuitemradio],[role=option],[role=combobox],[role=textbox],[role=searchbox],[role=spinbutton],[role=slider]';
  let control: Element | null = null;
  for (let e = start; e && !control; e = up(e)) if (e.matches(CONTROLS)) control = e;
  // A label's click is its field's.
  if (control?.tagName === "LABEL") control = (control as HTMLLabelElement).control ?? null;

  const labelled = (el: Element) =>
    (el.getAttribute("aria-labelledby") ?? "")
      .split(/\s+/)
      .map((id) => (id ? (document.getElementById(id)?.textContent ?? "") : ""))
      .join(" ");
  const read = (el: Element) => {
    const h = el as HTMLInputElement;
    const accessible = clean(el.getAttribute("aria-label") || labelled(el) || el.getAttribute("title"));
    const pictured = clean(
      el.querySelector("img[alt]")?.getAttribute("alt") || el.querySelector("svg title")?.textContent || "",
    );
    const pressed = el.tagName === "INPUT" && ["button", "submit", "reset", "image"].includes(h.type);
    const typed = !pressed && ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName);
    let text = "";
    if (pressed) text = clean(h.value || h.alt || (h.type === "submit" ? "Enviar" : ""));
    else if (typed) text = clean([...(h.labels ?? [])].map((l) => l.innerText).join(" ") || h.placeholder);
    else if (!(el as HTMLElement).isContentEditable) text = clean((el as HTMLElement).innerText || el.textContent);
    const says = /[\p{L}\p{N}]/u;
    const name = says.test(text) ? text : accessible || pictured || text;
    const hint = [
      el.id,
      el.getAttribute("name"),
      el.getAttribute("data-testid"),
      el.getAttribute("data-action"),
      el.getAttribute("formaction"),
      accessible === name ? "" : accessible,
      pictured === name ? "" : pictured,
      // An icon with no words is known by its class alone (`fa-trash`).
      says.test(name) ? "" : `${el.getAttribute("class") ?? ""} ${el.firstElementChild?.getAttribute("class") ?? ""}`,
    ];
    return { name, hint: clean(hint.filter(Boolean).join(" "), 400) };
  };

  /** A field's caption ("Valor a pagar") says what goes in it, not what the form does. A box's is a sentence. */
  const caption = (at: Element) => {
    const c = at.closest("label")?.control as HTMLInputElement | null | undefined;
    return Boolean(c) && !["checkbox", "radio"].includes((c as HTMLInputElement).type);
  };
  /** The visible words of a part of the page, its buttons', links' and field captions left out. */
  const said = (root: Element, max: number) => {
    const out: string[] = [];
    let size = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n && size <= max; n = walker.nextNode()) {
      const text = clean(n.textContent, max);
      const at = n.parentElement;
      if (!text || !at || at.closest("button,a,script,style,noscript,option,textarea,[role=button],[role=menuitem]"))
        continue;
      if (caption(at)) continue;
      if (at.checkVisibility && !at.checkVisibility({ visibilityProperty: true })) continue;
      out.push(text);
      size += text.length;
    }
    return { text: out.join(" ").slice(0, max), whole: size <= max };
  };
  const contextOf = (el: Element) => {
    let form: Element | null = null;
    for (let e = up(el); e && e !== document.body; e = up(e)) {
      if (
        e.matches(
          'dialog,[role=dialog],[role=alertdialog],[aria-modal=true],[class*="modal" i],[class*="dialog" i],[class*="swal" i]',
        )
      ) {
        const words = said(e, 1500).text;
        if (words) return words;
      }
      if (!form && e.tagName === "FORM") form = e;
    }
    if (form) {
      // An old system's whole page is one form: there only what is beside the control counts.
      const all = said(form, 1500);
      if (all.whole) return all.text;
    }
    for (let e = up(el), n = 0; e && e !== document.body && n < 6; e = up(e), n++) {
      const near = said(e, 600);
      if (!near.whole) return "";
      if (near.text.length > 12) return near.text;
    }
    return "";
  };

  const base = {
    name: "",
    hint: "",
    context: "",
    submits: false,
    pointer: false,
    href: "",
    opens: false,
    search: false,
    multiline: false,
    form: null,
    mark: "",
  };
  if (!start) {
    const open = !target && document.querySelector("dialog[open],[role=alertdialog],[aria-modal=true]");
    return { ...base, kind: "none", context: open ? said(open, 1500).text : "" };
  }
  if (["IFRAME", "FRAME", "OBJECT", "EMBED", "CANVAS"].includes(start.tagName))
    return { ...base, kind: "frame", mark: markOf(start) };

  if (!control) {
    const pointer = getComputedStyle(start).cursor === "pointer" || start.hasAttribute("onclick");
    let at = start;
    let r = read(at);
    for (let e = up(at), n = 0; pointer && !r.name && e && n < 4; e = up(e), n++) {
      if (getComputedStyle(e).cursor !== "pointer") break;
      const next = read(e);
      at = e;
      r = { name: next.name, hint: clean(`${r.hint} ${next.hint}`, 400) };
    }
    return { ...base, ...r, kind: "plain", pointer, context: contextOf(at), mark: markOf(at) };
  }

  const input = control as HTMLInputElement;
  const tag = control.tagName;
  const role = (control.getAttribute("role") ?? "").split(/\s+/)[0] ?? "";
  const type = tag === "INPUT" ? input.type : "";
  let kind: ControlFacts["kind"] = "button";
  if (role === "switch") kind = "switch";
  else if (["checkbox", "radio"].includes(type) || ["checkbox", "radio"].includes(role)) kind = "box";
  else if (tag === "SELECT") kind = "select";
  else if (tag === "OPTION" || role === "option") kind = "option";
  else if (tag === "TEXTAREA" || (tag === "INPUT" && !["button", "submit", "reset", "image"].includes(type)))
    // A file field's click opens the computer's own picker, where the person chooses.
    kind = "field";
  else if (["button", "menuitem", "menuitemcheckbox", "menuitemradio", "tab"].includes(role)) kind = "button";
  else if (["textbox", "searchbox", "combobox", "spinbutton", "slider"].includes(role)) kind = "field";
  else if ((control as HTMLElement).isContentEditable && !["BUTTON", "A", "SUMMARY"].includes(tag)) kind = "field";
  else if (tag === "A" || role === "link") kind = "link";

  const form = (input.form ?? control.closest("form")) as HTMLFormElement | null;
  const submitter = form?.querySelector<HTMLElement>(
    "button:not([type]),button[type=submit],input[type=submit],input[type=image]",
  );
  const r = read(control);
  const looksUp =
    kind === "field" &&
    (type === "search" ||
      role === "searchbox" ||
      Boolean(control.closest("[role=search]")) ||
      /^(q|query|search|busca|pesquisa|filtro|filter)$/i.test(input.name || control.id) ||
      /^\s*(pesquis|busca|buscar|procur|search|filtr)/i.test(r.name));
  /** An address of its own, and no sign that the click does something else than go there. */
  const opens = () => {
    const a = control as HTMLAnchorElement;
    if (tag !== "A" || role || !/^https?:$/.test(a.protocol)) return false;
    const here = a.href.split("#")[0] === location.href.split("#")[0];
    if (here && !/^#!?\//.test(a.hash)) return false;
    if (a.hasAttribute("download")) return false;
    for (let e: Element | null = a, n = 0; e && n < 4; e = up(e), n++)
      for (const { name } of e.attributes)
        if (
          /^(on(?!load)|@|v-on|ng-|\(|x-on|hx-|jsaction|wire:|data-(method|confirm|remote|action|ajax|toggle))/i.test(
            name,
          )
        )
          return false;
    return true;
  };
  return {
    ...base,
    ...r,
    kind,
    opens: opens(),
    pointer: true,
    context: contextOf(control),
    submits:
      form !== null &&
      ((tag === "BUTTON" && !["button", "reset"].includes(control.getAttribute("type")?.toLowerCase() ?? "")) ||
        ["submit", "image"].includes(type)),
    href: tag === "A" ? (control as HTMLAnchorElement).href : "",
    search: looksUp,
    multiline: kind === "field" && (tag === "TEXTAREA" || (control as HTMLElement).isContentEditable),
    form: form ? (submitter ? read(submitter) : { name: "", hint: "" }) : null,
    mark: markOf(control),
  };
}
