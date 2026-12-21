import { execFile } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { api } from "./api";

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

const lookPath = () => join(api().app.getPath("userData"), "contbot-update-check.json");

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
  /** What to know about the Keychain's password at this restart (mac-signing.ts), when it will be asked. */
  signing?: string;
}

const notePath = () => join(api().app.getPath("userData"), "contbot-update.json");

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
    if (o.signing !== undefined && typeof o.signing !== "string") return null;
    return o as unknown as UpdateNote;
  } catch {
    return null;
  }
}

/** At most this many of the newest changes in the "updated" dialog: a short list (the owner's choice). */
export const SHORT_CHANGES = 5;

/** The newest commits' subjects as a short list, one bullet each, merges and work in progress left out. */
export function shortChanges(changes: string): string {
  return changes
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !/^(merge\b|wip\b)/i.test(line))
    .slice(0, SHORT_CHANGES)
    .map((line) => `• ${line}`)
    .join("\n");
}

/**
 * What the app says on its first start after an update, given the revision it runs now: updated (it runs the new
 * one), or still on the old one (the switch was put back). Null for any other revision: the note is stale.
 */
export function updateNotice(note: UpdateNote, running: string): { message: string; detail: string } | null {
  if (running === note.to) {
    const changes = shortChanges(note.changes);
    return {
      message: `ContoBot atualizado para a versão ${note.toLabel}`,
      detail: `Antes: ${note.fromLabel}.${changes ? `\n\nNovidades:\n${changes}` : ""}${note.signing ? `\n\n${note.signing}` : ""}`,
    };
  }
  if (running === note.from) {
    return {
      message: "A atualização não foi concluída",
      detail: `A versão nova não abriu, então o ContoBot voltou para a versão ${note.fromLabel}. Seus dados estão como antes.`,
    };
  }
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
    const { stdout } = await promisify(execFile)("/usr/bin/plutil", ["-extract", "ContBotRevision", "raw", info]);
    const notice = updateNotice(note, stdout.trim());
    if (notice) await dialog.showMessageBox({ ...notice, buttons: ["OK"] });
  } catch {
    // A build without the revision (a development run): nothing to compare, nothing said.
  }
}
