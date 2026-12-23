import { type NativeCall, NativeError } from "../types";
import { googleCall } from "./oauth";

/**
 * The fence around a Drive account limited to chosen folders: before a tool reaches a file, it walks the file's
 * parents up to one of them. Anything it can't prove to be inside is outside.
 */

export const DRIVE_API = "https://www.googleapis.com/drive/v3";
export const FOLDER_MIME = "application/vnd.google-apps.folder";
/** Folders walked above one file, and folders under the chosen ones a search names to Google. */
const MAX_WALK = 100;
const MAX_SEARCH_FOLDERS = 100;
/** Parents asked in one `'a' in parents or 'b' in parents` query. */
const PARENTS_PER_QUERY = 30;

export interface DriveFolderRef {
  id: string;
  name: string;
}

export interface DriveMeta {
  id?: string;
  name?: string;
  mimeType?: string;
  parents?: string[];
  trashed?: boolean;
}

type Google = Pick<NativeCall, "http" | "secret">;

export const quoteDrive = (s: string) => `'${s.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;

export const inParents = (ids: string[]) => `(${ids.map((id) => `${quoteDrive(id)} in parents`).join(" or ")})`;

export async function driveMeta(call: Google, id: string): Promise<DriveMeta> {
  return googleCall<DriveMeta>(
    call,
    `${DRIVE_API}/files/${encodeURIComponent(id)}?supportsAllDrives=true&fields=id,name,mimeType,parents,trashed`,
  );
}

/** A file Google won't show this account is outside; a dead sign-in or a limit is said as itself. */
async function parentsFrom(call: Google, id: string): Promise<string[]> {
  try {
    return (await driveMeta(call, id)).parents ?? [];
  } catch (error) {
    if (error instanceof NativeError && error.code === "connector.refused") return [];
    throw error;
  }
}

/** The allowed folders as a sentence's list. Names are other people's words: one line, quoted and short. */
export function folderList(folders: DriveFolderRef[]) {
  return folders
    .map((f) => `${JSON.stringify(f.name.replace(/[\p{Cc}\p{Cf}]+/gu, " ").slice(0, 80))} (id ${f.id})`)
    .join(", ");
}

export function createDriveFence(call: Google, folders: DriveFolderRef[]) {
  const allowed = new Set(folders.map((f) => f.id));
  const parents = new Map<string, Promise<string[]>>();
  const parentsOf = (id: string) => {
    let known = parents.get(id);
    if (!known) {
      known = parentsFrom(call, id);
      parents.set(id, known);
    }
    return known;
  };

  /** Whether `id` is a chosen folder or sits under one; `own`: its parents, when already read. */
  async function inside(id: string, own?: string[]): Promise<boolean> {
    if (allowed.has(id)) return true;
    const seen = new Set([id]);
    let level = own ?? (await parentsOf(id));
    while (level.length > 0 && seen.size <= MAX_WALK) {
      if (level.some((p) => allowed.has(p))) return true;
      const next: string[] = [];
      for (const p of level) {
        if (seen.has(p)) continue;
        seen.add(p);
        next.push(...(await parentsOf(p)));
      }
      level = next;
    }
    return false;
  }

  const refuse = (what: string) =>
    new NativeError(
      "connector.refused",
      `${what} This Google Drive account is limited to these folders and their subfolders: ${folderList(folders)}. Nothing was done.`,
    );

  return {
    folders,
    inside,
    refuse,
    isChosen: (id: string) => allowed.has(id),
    async require(id: string) {
      if (!(await inside(id))) throw refuse(`${JSON.stringify(id.slice(0, 80))} is outside the allowed folders.`);
    },
    /** The chosen folders and every folder under them; null when there are too many to name in a query. */
    async subtree(): Promise<string[] | null> {
      const all = new Set(allowed);
      let level = [...allowed];
      while (level.length > 0) {
        if (all.size > MAX_SEARCH_FOLDERS) return null;
        const next: string[] = [];
        for (let i = 0; i < level.length; i += PARENTS_PER_QUERY) {
          const params = new URLSearchParams({
            q: `mimeType = '${FOLDER_MIME}' and trashed = false and ${inParents(level.slice(i, i + PARENTS_PER_QUERY))}`,
            pageSize: "1000",
            supportsAllDrives: "true",
            fields: "nextPageToken,files(id)",
          });
          const data = await googleCall<{ files?: { id?: string }[]; nextPageToken?: string }>(
            call,
            `${DRIVE_API}/files?${params}`,
          );
          if (data.nextPageToken) return null;
          for (const f of data.files ?? []) {
            if (f.id && !all.has(f.id)) {
              all.add(f.id);
              next.push(f.id);
            }
          }
        }
        level = next;
      }
      return all.size > MAX_SEARCH_FOLDERS ? null : [...all].sort();
    },
  };
}

export type DriveFence = ReturnType<typeof createDriveFence>;
