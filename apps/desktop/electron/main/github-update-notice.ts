import { execFile } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { updateSummary } from "@contobot/client/lib/update-summary";
import { updateWords } from "@contobot/i18n/update";
import { api } from "./api";
import { hooks } from "./hooks";

/**
 * What the person sees of an update from GitHub's main (github-update.ts) besides its two dialogs: the menu item says
 * the build is under way while it runs (it takes minutes, with no window of its own), and the app, opened again on the
 * new version, says it was updated. The note between the two runs is a file in the app's own folder, written just
 * before the app quits for the switch and read once at the next start.
 */

/** Whether a build is under way now: the menu item reads it (menus.ts). */
let building = false;

export const githubUpdateBuilding = (): boolean => building;

/** How far the build is (github-update.ts `buildPercent`), said after the menu item's words; null before it starts. */
let percent: number | null = null;

export const githubUpdatePercent = (): number | null => percent;

/** The menu item's words while a build runs: "Montando a atualização… 42%". */
export const buildingLabel = (now: number | null = percent): string =>
  now === null ? "Montando a atualização…" : `Montando a atualização… ${now}%`;

const redraw = () => void import("./menus").then((m) => m.rebuild()).catch(() => {});

/** The build started or ended: the menu is drawn again so its item says so. */
export function setGithubUpdateBuilding(now: boolean): void {
  if (building === now) return;
  building = now;
  if (!now) percent = null;
  redraw();
}

/** The build's percent moved: the menu is drawn again only when the number it shows changed. */
export function setGithubUpdatePercent(now: number | null): void {
  if (percent === now) return;
  percent = now;
  if (building) redraw();
}

/** How long one look at GitHub's main is believed: once a day (the owner's choice), across restarts. */
export const LOOK_EVERY_MS = 24 * 60 * 60_000;

/** The last look at GitHub's main, kept in the app's own folder so a restart doesn't ask again. */
export interface SavedLook {
  /** When it looked, and the revision the app ran then. */
  at: number;
  running: string;
  /** The version it found to update to, or null for none. */
  update: { version: string } | null;
}

const lookPath = () => join(api().app.getPath("userData"), "contobot-update-check.json");

/** Undefined allows a new check. After installing another revision, hide stale results until the day is up. */
export function cachedUpdate(saved: SavedLook | null, running: string, now: number): SavedLook["update"] | undefined {
  if (!saved || now < saved.at || now - saved.at >= LOOK_EVERY_MS) return undefined;
  return saved.running === running ? saved.update : null;
}

/** The saved look as written, or null when it is missing or not one. */
export function readSavedLook(text: string): SavedLook | null {
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    const update = o.update as Record<string, unknown> | null | undefined;
    if (typeof o.at !== "number" || typeof o.running !== "string") return null;
    if (update === null) return { at: o.at, running: o.running, update: null };
    if (!update || typeof update.version !== "string") return null;
    return { at: o.at, running: o.running, update: { version: update.version } };
  } catch {
    return null;
  }
}

export function loadLook(): SavedLook | null {
  try {
    return readSavedLook(readFileSync(lookPath(), "utf8"));
  } catch {
    return null;
  }
}

/** Never fails: without it the app only looks again sooner. */
export function saveLook(look: SavedLook): void {
  try {
    writeFileSync(lookPath(), JSON.stringify(look), { mode: 0o600 });
  } catch {
    // Looked again at the next ask.
  }
}

/** The note the app leaves itself before quitting for the switch. */
export interface UpdateNote {
  /** The revision it ran and the one it switches to. */
  from: string;
  to: string;
  /** Their versions as people read them: "0.8.26.13566". */
  fromLabel: string;
  toLabel: string;
  /** The newest commits' subjects, one per line. */
  changes: string;
  /** The app may restart before its menu has sent the selected language again. */
  language?: string;
  /** What to know about the Keychain's password at this restart (mac-signing.ts), when it will be asked. */
  signing?: string;
}

const notePath = () => join(api().app.getPath("userData"), "contobot-update.json");

/** Written just before the app quits for the switch. Never fails the update: without it the app only says nothing. */
export function leaveUpdateNote(note: UpdateNote): void {
  try {
    writeFileSync(notePath(), JSON.stringify(note), { mode: 0o600 });
  } catch {
    // The update goes on; the next start just won't announce it.
  }
}

/** The note as written, or null when it is missing or not one. */
export function readUpdateNote(text: string): UpdateNote | null {
  try {
    const o = JSON.parse(text) as Record<string, unknown>;
    const fields = ["from", "to", "fromLabel", "toLabel", "changes"] as const;
    if (!fields.every((key) => typeof o[key] === "string")) return null;
    if (o.language !== undefined && typeof o.language !== "string") return null;
    if (o.signing !== undefined && typeof o.signing !== "string") return null;
    return o as unknown as UpdateNote;
  } catch {
    return null;
  }
}

/** The popover knows the person's preference. Older update notes carry no language. */
export const noticeLanguage = (saved?: string) => hooks.menuLabels().language ?? saved ?? api().app.getLocale();

function shortChanges(changes: string, language: string): string {
  return updateSummary(changes.split("\n"), language)
    .map((line) => `• ${line}`)
    .join("\n");
}

/** The manual check and the next launch use the same subjects. Safety advice stays outside the summary. */
export function updateOffer(input: {
  from: string;
  to: string;
  changes: string;
  language: string;
  warned: boolean;
  advice: { message: string; detail: string } | null;
}) {
  const { from, to, changes, language, warned, advice } = input;
  const words = updateWords(language);
  return {
    message: words.offer,
    detail: [
      `${from} → ${to}`,
      shortChanges(changes, language),
      words.restart,
      advice && `${advice.message}.\n${advice.detail}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    buttons: [words.cancel, warned ? words.anyway : words.update],
  };
}

/** A stale note says nothing. A rollback never announces the new version's changes. */
export function updateNotice(note: UpdateNote, running: string, language = note.language ?? "pt-BR") {
  const words = updateWords(language);
  if (running === note.to) {
    return {
      message: words.installed(note.toLabel),
      detail: [words.previous(note.fromLabel), shortChanges(note.changes, language), note.signing]
        .filter(Boolean)
        .join("\n\n"),
    };
  }
  if (running === note.from) return { message: words.failed, detail: words.restored(note.fromLabel) };
  return null;
}

/** On start: says how the update ended, once, and forgets the note. */
export async function announceGithubUpdate(): Promise<void> {
  let text: string;
  try {
    text = readFileSync(notePath(), "utf8");
  } catch {
    return;
  }
  rmSync(notePath(), { force: true });
  const note = readUpdateNote(text);
  if (!note) return;
  const { dialog } = api();
  try {
    const info = join(process.resourcesPath, "..", "Info.plist");
    const { stdout } = await promisify(execFile)("/usr/bin/plutil", ["-extract", "ContoBotRevision", "raw", info]);
    const notice = updateNotice(note, stdout.trim(), noticeLanguage(note.language));
    if (notice) await dialog.showMessageBox({ ...notice, buttons: ["OK"] });
  } catch {
    // A build without the revision (a development run): nothing to compare, nothing said.
  }
}
