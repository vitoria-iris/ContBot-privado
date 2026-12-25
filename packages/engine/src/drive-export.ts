import { and, eq, inArray, schema } from "@contobot/db";
import {
  ARTIFACT_PAGE_MAX,
  type ArtifactDeps,
  type ArtifactView,
  artifactFileAs,
  cleanFileName,
  listArtifacts,
  storedFileOfArtifact,
} from "./artifacts";
import { folderPaths, listFolders } from "./drive-folders";
import { ValidationError } from "./errors";
import { requirePermission } from "./organizations";
import { type ZipSource, zipStream } from "./zip";

/**
 * The Drive's files as one zip, beside the workspace's export (ADR 0055 addendum): the files the person sees in the
 * Drive, in its folders. An uploaded file goes as it is, a live file as it downloads (an Office file, a canvas's
 * JSON). Same permission as the export; never the trash, and never a file the person can't open.
 */

/** The zip has no zip64: under 4 GiB and 65,535 entries. */
export const DRIVE_EXPORT_LIMITS = { files: 10_000, bytes: 3.5 * 1024 ** 3 };
/** Listed in the zip when a file couldn't be read, so none goes missing in silence. */
export const DRIVE_EXPORT_MISSING = "_missing.txt";

const { artifactVersions } = schema;

export interface DriveExportSummary {
  files: number;
  bytes: number;
  /** Past what one zip holds: nothing is downloaded. */
  tooLarge: boolean;
}

async function driveFilesOf(deps: ArtifactDeps, userId: string, orgId: string) {
  await requirePermission(deps.db, userId, orgId, "manage_agents");
  const found = new Map<string, ArtifactView>();
  for (let offset = 0; found.size <= DRIVE_EXPORT_LIMITS.files; offset += ARTIFACT_PAGE_MAX) {
    const page = await listArtifacts(deps.db, { type: "person", userId }, orgId, {
      limit: ARTIFACT_PAGE_MAX,
      offset,
      sort: "name",
    });
    for (const a of page) found.set(a.id, a);
    if (page.length < ARTIFACT_PAGE_MAX) break;
  }
  return [...found.values()];
}

async function summaryOf(deps: ArtifactDeps, orgId: string, files: ArtifactView[]): Promise<DriveExportSummary> {
  const current = new Map(files.map((f) => [f.id, f.version]));
  let bytes = 0;
  for (let at = 0; at < files.length; at += 500) {
    const rows = await deps.db
      .select({ id: artifactVersions.artifactId, version: artifactVersions.version, size: artifactVersions.size })
      .from(artifactVersions)
      .where(
        and(
          eq(artifactVersions.orgId, orgId),
          inArray(
            artifactVersions.artifactId,
            files.slice(at, at + 500).map((f) => f.id),
          ),
        ),
      );
    for (const r of rows) if (current.get(r.id) === r.version) bytes += r.size;
  }
  return {
    files: files.length,
    bytes,
    tooLarge: files.length > DRIVE_EXPORT_LIMITS.files || bytes > DRIVE_EXPORT_LIMITS.bytes,
  };
}

export async function driveExportSummary(deps: ArtifactDeps, userId: string, orgId: string) {
  return summaryOf(deps, orgId, await driveFilesOf(deps, userId, orgId));
}

/** A path inside the zip that any system can write, with " (2)" for a name already taken there. */
function freePath(taken: Set<string>, folder: string, name: string) {
  const safe = name.replace(/[<>:|?*\\/]/g, "_");
  const dot = safe.lastIndexOf(".");
  const [stem, ext] = dot > 0 ? [safe.slice(0, dot), safe.slice(dot)] : [safe, ""];
  let path = `${folder}${safe}`;
  for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${folder}${stem} (${n})${ext}`;
  taken.add(path.toLowerCase());
  return path;
}

async function* chunksOf(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  } finally {
    // A download given up on: let the store's read go.
    await reader.cancel().catch(() => {});
  }
}

/** One file's name and bytes, read as the person; an uploaded one streamed, never whole where the store streams. */
async function sourceOf(deps: ArtifactDeps, userId: string, orgId: string, a: ArtifactView) {
  const actor = { type: "person" as const, userId };
  if (a.kind !== "file") {
    const out = await artifactFileAs(deps, actor, orgId, a.id);
    return { name: cleanFileName(out.filename), chunks: [out.body] };
  }
  const stored = await storedFileOfArtifact(deps, actor, orgId, a.id);
  const store = await deps.blobs.forConfig(orgId, stored.storageConfigId);
  const stream = store.stream ? await store.stream(stored.blobKey) : null;
  if (stream) return { name: cleanFileName(stored.name), chunks: chunksOf(stream) };
  const object = await store.get(stored.blobKey);
  if (!object) throw new Error("The stored file is missing");
  return { name: cleanFileName(stored.name), chunks: [object.body] };
}

/** The zip, one file read at a time as it is downloaded. */
export async function driveExport(deps: ArtifactDeps, userId: string, orgId: string) {
  const files = await driveFilesOf(deps, userId, orgId);
  if ((await summaryOf(deps, orgId, files)).tooLarge) {
    throw new ValidationError("The Drive is too large for one download (max 3.5 GB or 10,000 files)");
  }
  const paths = folderPaths(await listFolders(deps.db, { type: "person", userId }, orgId));
  // A folder's name is taken too: a file can't share it.
  const taken = new Set<string>([DRIVE_EXPORT_MISSING]);
  for (const path of paths.values()) {
    const parts = path.split("/");
    for (let n = 1; n <= parts.length; n++) taken.add(parts.slice(0, n).join("/").toLowerCase());
  }
  async function* entries(): AsyncGenerator<ZipSource> {
    const missing: string[] = [];
    for (const a of files) {
      const path = a.folderId ? paths.get(a.folderId) : undefined;
      const folder = path ? `${path.replace(/[<>:|?*\\]/g, "_")}/` : "";
      const source = await sourceOf(deps, userId, orgId, a).catch(() => null);
      if (source) yield { path: freePath(taken, folder, source.name), chunks: source.chunks };
      else missing.push(`${folder}${a.title}`);
    }
    if (missing.length) {
      yield { path: DRIVE_EXPORT_MISSING, chunks: [new TextEncoder().encode(`${missing.join("\n")}\n`)] };
    }
  }
  return zipStream(entries());
}
