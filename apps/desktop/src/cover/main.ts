import { BRAND_NAME } from "@contobot/i18n/brand";
/**
 * The main window's cover (cover.ts): the ContoBot ground with the mascots' opening (mascots.ts), over the server's page
 * while it loads, so the window is never blank. Rust shows it and hides it (the page says when it painted); this page
 * only tells, while it shows, whether the server open now can be reached ("No internet connection…" or
 * "Can't reach {{host}}…"), and when it is back it asks to load the page again. Over the server here it says
 * that one's state instead (starting, updating, stopped, not starting, or Tailscale not connected), with the
 * buttons that fix it: a start or an update shows its time from 10 s, and Copy details once it takes longer than
 * expected. A server out of reach offers another one.
 */

import { clockHour } from "@contobot/client/lib/format";
import { CLOUD_SERVER, isTailnet, serverHost } from "@contobot/client/lib/server";
import "@fontsource-variable/inter/index.css";
import "@fontsource-variable/manrope/index.css";
import "./cover.css";
import {
  coverHere,
  coverTailnet,
  isHereServer,
  type LocalServerStatus,
  STEP_SLOW_MS,
  stepClock,
  type Tailnet,
  UPDATE_SLOW_MS,
} from "../control/local-server";
import { platformOf } from "../control/platform";
import { SITE_URL } from "../control/version";
import type { DesktopTranslations } from "../i18n/keys.en";
import { systemLocale } from "../i18n/locale";
import { elapsedClock, fillIn } from "../ui/time";
import { createStage } from "./mascots";
import { stuckAction } from "./stuck";

/** How long the cover waits before it asks whether the site can be reached, and how often after. */
const CHECK_MS = 3000;

/** What the shell gives the cover (the `cover` preload): its fourteen calls. A rejection is the plain string the command gave. */
interface CoverBridge {
  invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T>;
}

/** Without the shell (a browser while designing) every call fails, as a call the shell refuses does: the cover's own `.catch`es take it. */
function invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const shell = (window as { __contobotCover?: CoverBridge }).__contobotCover;
  return shell ? shell.invoke<T>(cmd, args) : Promise.reject(new Error("not inside the ContoBot app"));
}

const platform = platformOf(navigator.userAgent);
let stringsCache: DesktopTranslations | null = null;
let stringsPromise: Promise<DesktopTranslations> | null = null;

/** Loads the 14-language desktop dictionary only if the cover actually needs to display status/error copy. */
function loadStrings(): Promise<DesktopTranslations> {
  if (stringsCache) return Promise.resolve(stringsCache);
  if (!stringsPromise) {
    stringsPromise = import("../i18n/desktop-strings").then((m) => {
      stringsCache = m.desktopStrings(systemLocale());
      return stringsCache;
    });
  }
  return stringsPromise;
}

const root = document.querySelector<HTMLElement>(".cover");
const line = document.querySelector<HTMLElement>(".cover__line");
const time = document.querySelector<HTMLElement>(".cover__time");
const to = document.querySelector<HTMLElement>(".cover__to");
const acts = document.querySelector<HTMLElement>(".cover__acts");
document.documentElement.lang = systemLocale();

let shownAt = performance.now();
/** The site couldn't be reached: the cover says why and the mascots stay where they settled. */
let unreachable = false;
/** The server here wasn't up: once it answers, the page loads again. */
let hereWaiting = false;
/** Since when the cover sees the server here starting or updating. */
let waitSince: { state: "starting" | "migrating"; at: number } | null = null;
/** How many of the stuck page's steps were taken in this showing (`stuck.ts`). */
let stuckSteps = 0;
/** The server open now is the one here (the last check): Copy details copies its diagnostics, else the window's. */
let overHere = false;
/** A short word in the time's place ("Copied"), until then: the explanation above it stays as it is. */
let aside: { text: string; until: number } | null = null;

function sayAside(text: string) {
  aside = { text, until: performance.now() + 2500 };
  tick();
}

/** Motion the person asked the system to keep down: a still composition and a short fade (mascots.ts). */
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const canvas = document.querySelector<HTMLCanvasElement>(".cover__mascots");
const stage = canvas && root ? createStage(canvas, root, reduced) : null;
/** What this showing plays: the opening (cover.ts `revealed`), or a still row over a reload or a workspace switch. */
let mode: "opening" | "again" | "switch" = "opening";
let opened = false;

/**
 * The opening, at the moment the window becomes visible (cover.ts `revealed`): always "brand" on app launch unless
 * "daily" is explicitly requested. The cover's words wait until the mascots have settled.
 */
function startOpening(intro?: unknown) {
  if (mode !== "opening" || root?.hasAttribute("data-fading")) return;
  opened = true;
  clearTimeout(unasked);
  shownAt = performance.now();
  stage?.play(intro === "daily" ? "daily" : "brand");
}
// Without the shell's word (a browser while designing), the brand opening plays by itself.
const unasked = setTimeout(() => {
  if (!opened && mode === "opening") startOpening("brand");
}, 1000);

let checkTimer: ReturnType<typeof setInterval> | null = null;
let tickTimer: ReturnType<typeof setInterval> | null = null;
function startTimers() {
  if (!checkTimer) checkTimer = setInterval(() => void check(), CHECK_MS);
  if (!tickTimer) tickTimer = setInterval(tick, 1000);
}
function stopTimers() {
  if (checkTimer) {
    clearInterval(checkTimer);
    checkTimer = null;
  }
  if (tickTimer) {
    clearInterval(tickTimer);
    tickTimer = null;
  }
}

function say(text: string) {
  if (line) line.textContent = text;
}

/** The cover's buttons: label and what it does; the first is the main one. */
function buttons(list: [string, () => void][]) {
  if (!acts) return;
  const now = list.map(([label]) => label).join("|");
  if (acts.dataset.now === now) return;
  acts.dataset.now = now;
  acts.replaceChildren(
    ...list.map(([label, run]) => {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", run);
      return button;
    }),
  );
}

/**
 * The wait's time from 10 s, and once it takes longer than expected (30 s starting, 2 minutes updating), that line
 * with Copy details.
 */
function tick() {
  const word = aside && performance.now() < aside.until ? aside.text : null;
  if (!waitSince) {
    if (time) time.textContent = word ?? "";
    return;
  }
  if (word) {
    if (time) time.textContent = word;
    return;
  }
  const strings = stringsCache;
  if (!strings) return;
  const words = strings.cover;
  const ms = performance.now() - waitSince.at;
  const clock = stepClock(ms, waitSince.state === "migrating" ? UPDATE_SLOW_MS : STEP_SLOW_MS);
  if (time)
    time.textContent = clock.slow ? `${strings.here.slow} · ${elapsedClock(ms)}` : clock.time ? elapsedClock(ms) : "";
  buttons(clock.slow ? [[words.copy, copyDiagnostics]] : []);
}

/** A workspace switch's words, as the site sent them through the app (cover.ts `note`). */
interface CoverNote {
  title: string;
  line: string;
}

/**
 * Shown again (cover.ts `show`): over a page already open (a reload) the logo is there at once, waiting; with a
 * workspace switch's words, the switch plays and says them. Nothing else is said yet.
 */
function shown(note?: CoverNote | null) {
  shownAt = performance.now();
  mode = note ? "switch" : "again";
  clearTimeout(unasked);
  stage?.still();
  unreachable = false;
  waitSince = null;
  stuckSteps = 0;
  root?.toggleAttribute("data-switch", !!note);
  if (to) to.textContent = note?.line ?? "";
  say(note ? `${note.title}…` : "");
  tick();
  buttons([]);
  root?.removeAttribute("data-fading");
  startTimers();
  void check();
}

/** On its way out (cover.ts `hide`): the opening's own way out, or a plain fade, the stage thinning into the site. */
function fade() {
  root?.setAttribute("data-fading", "");
  stopTimers();
  clearTimeout(unasked);
  stage?.exit();
}

const w = window as {
  __coverPendingIntro?: unknown;
  __coverStart?: (intro?: unknown) => void;
  __coverShown?: (note?: CoverNote | null) => void;
  __coverFade?: () => void;
};
w.__coverStart = startOpening;
w.__coverShown = shown;
w.__coverFade = fade;
if (w.__coverPendingIntro !== undefined) {
  const pending = w.__coverPendingIntro;
  w.__coverPendingIntro = undefined;
  startOpening(pending);
}

/** The server the main window opens (servers.json, through Rust); DougBot before one is chosen. */
const currentServer = () =>
  invoke<string | null>("cover_server").then(
    (s) => s ?? SITE_URL,
    () => SITE_URL,
  );

/** Whether the server answers at all (any answer: the cover can't read it, only that it came). */
async function reachable(server: string): Promise<boolean> {
  if (!navigator.onLine) return false;
  try {
    await fetch(`${server}/api/health`, { mode: "no-cors", cache: "no-store" });
    return true;
  } catch {
    return false;
  }
}

/** Why the page isn't there: no internet, or this server; on Tailscale, the likely reason too. */
function unreachableText(server: string, strings: DesktopTranslations): string {
  const words = strings.cover;
  const device = strings.device[platform];
  if (!navigator.onLine) return words.offline;
  const text = fillIn(words.unreachable, { host: serverHost(server) });
  return isTailnet(server) ? `${text} ${fillIn(words.tailnet, { device })}` : text;
}

const localStatus = () => invoke<LocalServerStatus>("local_server_status").catch(() => null);

/**
 * Copy details: the server here's diagnostics over it, the window's own story (its log) over any other server.
 * "Copied" or that it couldn't shows in the time's place, never over what the cover explains.
 */
const copyDiagnostics = () => {
  void (async () => {
    const strings = await loadStrings();
    try {
      const text = await invoke<string>(overHere ? "local_server_diagnostics" : "cover_details");
      await navigator.clipboard.writeText(text);
      sayAside(strings.cover.copied);
    } catch {
      sayAside(strings.cover.copyFailed);
    }
  })();
};

/** Another server of the app's list than the one open (and the server here), to open instead. */
async function otherServer(status: LocalServerStatus | null): Promise<string | null> {
  const list = await invoke<{ current: string | null; servers: string[] }>("servers_get").catch(() => null);
  if (!list) return null;
  return list.servers.find((s) => s !== list.current && !(status && isHereServer(status, s))) ?? null;
}
// DougBot: the cloud server is named after the product.
const serverName = (server: string) => (server === CLOUD_SERVER ? BRAND_NAME : serverHost(server));
const openServer = (server: string) => void invoke("server_choose", { server }).catch(() => {});

/** "Use only on this Mac": reach off, said while it takes and when it didn't work. */
function useOnlyHere() {
  void (async () => {
    const strings = await loadStrings();
    const words = strings.cover;
    const device = strings.device[platform];
    say(fillIn(words.onlyHereWorking, { device }));
    buttons([]);
    const ok = await invoke<{ ok: boolean }>("local_server_reach", { on: false }).then(
      (r) => r.ok,
      () => false,
    );
    if (ok) return;
    say(fillIn(words.onlyHereFailed, { device }));
    buttons([
      [words.retry, useOnlyHere],
      [words.copy, copyDiagnostics],
    ]);
  })();
}

/** The server here's state on the cover, with what fixes it. */
function showHere(
  state: NonNullable<ReturnType<typeof coverHere>>,
  tailnet: Tailnet | null,
  status: LocalServerStatus,
  other: string | null,
  strings: DesktopTranslations,
) {
  const words = strings.cover;
  const device = strings.device[platform];
  const start = () => void invoke("local_server_start").catch(() => {});
  const fill = (text: string) => fillIn(text, { device });
  if (state === "starting" || state === "migrating") {
    if (waitSince?.state !== state) waitSince = { state, at: performance.now() };
    say(fill(state === "starting" ? words.starting : words.migrating));
    tick();
    return;
  }
  waitSince = null;
  tick();
  if (state === "stopped") {
    // Stopped to stay stopped (Stop): until when, Start now, and another server of the list meanwhile.
    const until = status.held && status.heldUntil ? clockTime(status.heldUntil) : null;
    say(
      until ? fillIn(words.heldUntil, { device, time: until }) : status.held ? fill(words.held) : fill(words.stopped),
    );
    buttons([
      [status.held ? words.startNow : words.start, start],
      ...(other
        ? ([[fillIn(words.openOther, { server: serverName(other) }), () => openServer(other)]] as [
            string,
            () => void,
          ][])
        : []),
    ]);
  } else if (state === "otherBuild") {
    // Another build's database: the welcome window asks whether DougBot starts with a new one.
    say(fill(words.otherBuild));
    buttons([
      [words.choose, () => void invoke("show_window", { name: "welcome" }).catch(() => {})],
      [words.copy, copyDiagnostics],
    ]);
  } else if (state === "database") {
    // The start failed on the database: what happened once, where the logs are, and the way on.
    const repair = () => void invoke("local_server_repair").catch(() => {});
    say(
      [
        `${fill(words.failing)}.`,
        status.database === "repair_failed" ? words.reasons.repair_failed : words.reasons.database,
        status.logs ? fillIn(words.logsAt, { path: status.logs }) : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
    buttons([
      [words.repair, repair],
      [words.retry, start],
      [words.copy, copyDiagnostics],
    ]);
  } else if (state === "failing") {
    // The reason once (a fixed word of the server's exit, never its own text), where its logs are, and Try again.
    const reason = status.reason ? words.reasons[status.reason] : "";
    say(
      [
        `${fill(words.failing)}.`,
        reason ? fill(reason) : "",
        status.logs ? fillIn(words.logsAt, { path: status.logs }) : "",
      ]
        .filter(Boolean)
        .join(" "),
    );
    buttons([
      [words.retry, start],
      [words.copy, copyDiagnostics],
    ]);
  } else {
    const onlyHere: [string, () => void] = [fill(words.onlyHere), useOnlyHere];
    const copy: [string, () => void] = [words.copy, copyDiagnostics];
    const next = coverTailnet(platform, tailnet);
    if (next === "tailnetDns") {
      // Connected, and the address still doesn't answer: what to look at, and the details to send.
      say(`${fill(words.tailnetSilent)} ${words.tailnetDns}`);
      buttons([onlyHere, copy]);
    } else if (next === "openTailscale") {
      say(fill(words.tailnetOff));
      buttons([[words.openTailscale, () => void invoke("tailscale_open", { page: "app" }).catch(() => {})], onlyHere]);
    } else {
      say(`${fill(words.tailnetOff)} ${words[next]}`);
      buttons([onlyHere, copy]);
    }
  }
}

async function check() {
  if (document.visibilityState !== "visible" || root?.hasAttribute("data-fading")) return;
  const waited = performance.now() - shownAt;
  const server = await currentServer();
  const here = await localStatus();
  overHere = !!here && isHereServer(here, server);
  if (here && overHere) {
    const answered = here.phase === "running" && (await reachable(server));
    const state = coverHere(here, server, answered);
    if (state) {
      hereWaiting = true;
      unreachable =
        state === "stopped" ||
        state === "failing" ||
        state === "database" ||
        state === "otherBuild" ||
        state === "tailnetOff";
      const [tailnet, other, strings] = await Promise.all([
        state === "tailnetOff" ? invoke<Tailnet>("tailscale_status").catch(() => null) : Promise.resolve(null),
        state === "stopped" ? otherServer(here) : Promise.resolve(null),
        loadStrings(),
      ]);
      showHere(state, tailnet, here, other, strings);
      return;
    }
    if (hereWaiting) {
      // Up now: the page loads again; the cover stays until it painted.
      hereWaiting = false;
      shown();
      void invoke("cover_retry").catch(() => {});
      return;
    }
  }
  if (waited < CHECK_MS) return;
  if (!(await reachable(server))) {
    unreachable = true;
    const strings = await loadStrings();
    const words = strings.cover;
    say(unreachableText(server, strings));
    const welcome: [string, () => void] = [
      words.otherServer,
      () => void invoke("show_window", { name: "welcome" }).catch(() => {}),
    ];
    // On Tailscale: connecting it here is the likely fix.
    buttons(
      isTailnet(server)
        ? [[words.openTailscale, () => void invoke("tailscale_open", { page: "app" }).catch(() => {})], welcome]
        : [welcome],
    );
    return;
  }
  if (unreachable) {
    // Back: the site loads again; the cover stays until it painted.
    shown();
    void invoke("cover_retry").catch(() => {});
    return;
  }
  // The server answers: a page that shows but never said so (its signal lost on the way) is shown at once, never
  // loaded again over and over nor said not to have opened.
  if (await invoke<boolean>("cover_check_page", { waited: Math.round(waited / 1000) }).catch(() => false)) return;
  await stuck(waited);
}

/** The server answers and the page neither painted nor shows: load it again, then with the web cache cleared, then say so. */
async function stuck(waited: number) {
  const next = stuckAction(waited, stuckSteps);
  if (!next) return;
  stuckSteps = next.step;
  const seconds = Math.round(waited / 1000);
  if (next.action !== "say") {
    const why = `not painted after ${seconds} s`;
    void invoke("cover_retry", { fresh: next.action === "fresh", why }).catch(() => {});
    return;
  }
  const strings = await loadStrings();
  const words = strings.cover;
  say(words.stuck);
  buttons([
    [
      words.retry,
      () => {
        shown();
        void invoke("cover_retry", { fresh: true, why: "try again" }).catch(() => {});
      },
    ],
    [words.copy, copyDiagnostics],
    [words.showAnyway, () => void invoke("cover_hide").catch(() => {})],
  ]);
}

/** "15:32": the hour and minute in the person's own way. */
function clockTime(ms: number): string {
  try {
    return new Date(ms).toLocaleTimeString(systemLocale(), { hour: clockHour(systemLocale()), minute: "2-digit" });
  } catch {
    return new Date(ms).toLocaleTimeString();
  }
}

startTimers();
// Check server state right away so a starting or migrating local server shows progress immediately instead of waiting 3 s.
void check();
