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

/** The build started or ended: the menu is drawn again so its item says so. */
export function setGithubUpdateBuilding(now: boolean): void {
  if (building === now) return;
  building = now;
  void import("./menus").then((m) => m.rebuild()).catch(() => {});
}

/** The note the app leaves itself before quitting for the switch. */
export interface UpdateNote {
  /** The revision it ran and the one it switches to. */
  from: string;
  to: string;
  /** Their versions as people read them: "0.8.26 (13566)". */
  fromLabel: string;
  toLabel: string;
  /** The newest commits' subjects, one per line. */
  changes: string;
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
    return o as unknown as UpdateNote;
  } catch {
    return null;
  }
}

/**
 * What the app says on its first start after an update, given the revision it runs now: updated (it runs the new
 * one), or still on the old one (the switch was put back). Null for any other revision: the note is stale.
 */
export function updateNotice(note: UpdateNote, running: string): { message: string; detail: string } | null {
  if (running === note.to) {
    const changes = note.changes.trim();
    return {
      message: `ContBot atualizado para a versão ${note.toLabel}`,
      detail: `Antes: ${note.fromLabel}.${changes ? `\n\nNovidades:\n${changes}` : ""}`,
    };
  }
  if (running === note.from) {
    return {
      message: "A atualização não foi concluída",
      detail: `A versão nova não abriu, então o ContBot voltou para a versão ${note.fromLabel}. Seus dados estão como antes.`,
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
