import { and, asc, type Database, eq, inArray, schema } from "@contobot/db";
import { recordAudit } from "../audit";
import { actingFor } from "../audit-chain";
import { ConflictError, NotFoundError, ValidationError } from "../errors";
import { type ConnectorConnection, type ConnectorDeps, connectionSecret, markToReconnect } from "./connections";
import {
  DRIVE_API,
  type DriveFolderRef,
  type DriveMeta,
  driveMeta,
  FOLDER_MIME,
  quoteDrive,
} from "./native/google/drive-fence";
import { GOOGLE_DRIVE_FILE_SCOPE, GOOGLE_DRIVE_SCOPE, googleCall } from "./native/google/oauth";
import { oauthCovers } from "./native/oauth-scopes";
import { type NativeCall, NativeError } from "./native/types";
import { auditLabel, connectionFor } from "./personal";

/**
 * The folders a Google Drive account is limited to (`vault_drive_scopes`): who reads and changes the choice, and the
 * My Drive tree it is made on. The limit itself is enforced by the Drive tools (`native/google/drive-fence.ts`).
 */

const { vaultDriveScopes } = schema;

export const DRIVE_SCOPE_MAX_FOLDERS = 50;
/** Folders above one folder that are walked: Drive allows 100 levels. */
const MAX_DEPTH = 100;
/** Pages of 200 a level of the tree lists, and matches a search walks. */
const LIST_PAGES = 5;
const SEARCH_MATCHES = 30;

export interface DriveScopeFolder extends DriveFolderRef {
  /** Folders above it, nearest first, without My Drive's root. */
  ancestorIds: string[];
}

/** A folder of the picker; a search's matches also say where they are. */
export interface DriveFolderMatch extends DriveFolderRef {
  ancestorIds?: string[];
  path?: string;
}

/** The chosen folders of each connection that has a choice; a connection absent here reaches its whole Drive. */
export async function driveScopes(db: Database, orgId: string, connectionIds: string[]) {
  const out = new Map<string, DriveScopeFolder[]>();
  if (connectionIds.length === 0) return out;
  const rows = await db
    .select()
    .from(vaultDriveScopes)
    .where(and(eq(vaultDriveScopes.orgId, orgId), inArray(vaultDriveScopes.connectionId, connectionIds)))
    .orderBy(asc(vaultDriveScopes.folderName), asc(vaultDriveScopes.folderId));
  for (const r of rows) {
    const list = out.get(r.connectionId) ?? [];
    list.push({ id: r.folderId, name: r.folderName, ancestorIds: r.ancestorIds });
    out.set(r.connectionId, list);
  }
  return out;
}

/** Whoever may change the connection chooses its folders: the team's by who manages connectors, a personal one by its person. */
async function driveConnection(deps: ConnectorDeps, actorId: string, orgId: string, id: string) {
  const c = await connectionFor(deps.db, actorId, orgId, id, "change");
  if (c.connector !== "google-workspace" || !oauthCovers(c, [GOOGLE_DRIVE_SCOPE, GOOGLE_DRIVE_FILE_SCOPE])) {
    throw new ValidationError("This connection has no Google Drive access", "connector.drive_scope_unsupported");
  }
  return c;
}

/** One request's look at Google with the connection's sign-in, its failures said as the API's. */
async function withGoogle<T>(
  deps: ConnectorDeps,
  c: ConnectorConnection,
  work: (call: Pick<NativeCall, "http" | "secret">) => Promise<T>,
): Promise<T> {
  try {
    const secret = await connectionSecret(deps, c);
    if (!secret) throw new NativeError("connector.needs_reconnect", `${c.label} has no sign-in: reconnect it.`);
    return await work({ http: deps.http ?? fetch, secret });
  } catch (error) {
    if (!(error instanceof NativeError)) throw error;
    if (error.code === "connector.needs_reconnect") {
      await markToReconnect(deps.db, c, error.message);
      throw new ConflictError(error.message, "connector.needs_reconnect");
    }
    throw new ConflictError(error.message, "connector.drive_unavailable");
  }
}

/** My Drive's root id, and each folder's way up to it (null: it isn't under My Drive). */
async function myDrive(call: Pick<NativeCall, "http" | "secret">) {
  const root = (await driveMeta(call, "root")).id ?? "";
  if (!root) throw new NativeError("connector.failed", "Google Drive didn't say where My Drive is.");
  const known = new Map<string, Promise<DriveMeta | null>>();
  const meta = (id: string) => {
    let found = known.get(id);
    if (!found) {
      found = driveMeta(call, id).catch((error) => {
        if (error instanceof NativeError && error.code === "connector.refused") return null;
        throw error;
      });
      known.set(id, found);
    }
    return found;
  };
  const above = async (folder: DriveMeta): Promise<DriveMeta[] | null> => {
    const chain: DriveMeta[] = [];
    let at = folder.parents?.[0];
    while (at && chain.length <= MAX_DEPTH) {
      if (at === root) return chain;
      const parent = await meta(at);
      if (!parent) return null;
      chain.push(parent);
      at = parent.parents?.[0];
    }
    return null;
  };
  return { root, meta, above };
}

const FOLDERS = `mimeType = '${FOLDER_MIME}' and trashed = false`;

/**
 * The picker's tree: the folders directly inside `parent` (My Drive's top when absent), or, with `query`, the folders
 * of My Drive whose name has it, each with the way to it.
 */
export async function browseDriveFolders(
  deps: ConnectorDeps,
  actorId: string,
  orgId: string,
  connectionId: string,
  input: { parent?: string; query?: string },
): Promise<{ folders: DriveFolderMatch[]; truncated: boolean }> {
  const c = await driveConnection(deps, actorId, orgId, connectionId);
  return withGoogle(deps, c, async (call) => {
    const query = input.query?.trim();
    const q = query
      ? `${FOLDERS} and name contains ${quoteDrive(query)}`
      : `${FOLDERS} and ${quoteDrive(input.parent || "root")} in parents`;
    const found: DriveMeta[] = [];
    let pageToken = "";
    for (let page = 0; page < (query ? 1 : LIST_PAGES); page++) {
      const params = new URLSearchParams({
        q,
        corpora: "user",
        pageSize: String(query ? SEARCH_MATCHES : 200),
        fields: "nextPageToken,files(id,name,parents)",
        ...(query ? {} : { orderBy: "name_natural" }),
        ...(pageToken ? { pageToken } : {}),
      });
      const data = await googleCall<{ files?: DriveMeta[]; nextPageToken?: string }>(
        call,
        `${DRIVE_API}/files?${params}`,
      );
      found.push(...(data.files ?? []));
      pageToken = data.nextPageToken ?? "";
      if (!pageToken) break;
    }
    const truncated = Boolean(pageToken);
    if (!query) {
      return { folders: found.flatMap((f) => (f.id ? [{ id: f.id, name: f.name ?? f.id }] : [])), truncated };
    }
    const drive = await myDrive(call);
    const folders: DriveFolderMatch[] = [];
    for (const f of found) {
      const chain = f.id ? await drive.above(f) : null;
      if (!f.id || !chain) continue;
      folders.push({
        id: f.id,
        name: f.name ?? f.id,
        ancestorIds: chain.map((a) => a.id as string),
        path: chain
          .map((a) => a.name ?? "")
          .reverse()
          .join(" / "),
      });
    }
    return { folders, truncated };
  });
}

/** The connection's chosen folders; none: the whole Drive. */
export async function getDriveScope(
  deps: ConnectorDeps,
  actorId: string,
  orgId: string,
  connectionId: string,
): Promise<DriveScopeFolder[]> {
  await driveConnection(deps, actorId, orgId, connectionId);
  return (await driveScopes(deps.db, orgId, [connectionId])).get(connectionId) ?? [];
}

/**
 * Limits the account to `folderIds` (folders of its My Drive, checked at Google; one inside another chosen one adds
 * nothing and is left out), or gives it the whole Drive back with `null`. An empty list is refused, never read as "all".
 */
export async function setDriveScope(
  deps: ConnectorDeps,
  actorId: string,
  orgId: string,
  connectionId: string,
  folderIds: string[] | null,
): Promise<DriveScopeFolder[]> {
  const c = await driveConnection(deps, actorId, orgId, connectionId);
  const ids = folderIds === null ? null : [...new Set(folderIds)];
  if (ids && (ids.length === 0 || ids.length > DRIVE_SCOPE_MAX_FOLDERS)) {
    throw new ValidationError(`Choose 1 to ${DRIVE_SCOPE_MAX_FOLDERS} folders`, "connector.drive_scope_folders");
  }
  const chosen = ids
    ? await withGoogle(deps, c, async (call) => {
        const drive = await myDrive(call);
        const folders: DriveScopeFolder[] = [];
        for (const id of ids) {
          const folder = id === drive.root ? null : await drive.meta(id);
          const chain = folder?.mimeType === FOLDER_MIME && !folder.trashed ? await drive.above(folder) : null;
          // The id Google answers with, never an alias such as `root`: the tools compare parents' ids.
          if (!folder?.id || !chain) {
            throw new ValidationError("That isn't a folder in this account's My Drive", "connector.drive_scope_folder");
          }
          folders.push({
            id: folder.id,
            name: folder.name ?? folder.id,
            ancestorIds: chain.map((a) => a.id as string),
          });
        }
        const picked = new Set(folders.map((f) => f.id));
        return folders.filter((f) => !f.ancestorIds.some((a) => picked.has(a)));
      })
    : [];
  await deps.db.transaction(async (tx) => {
    // The row's lock: two saves at once never leave a mix of both choices.
    const { connectorConnections } = schema;
    const [live] = await tx
      .select({ id: connectorConnections.id, revokedAt: connectorConnections.revokedAt })
      .from(connectorConnections)
      .where(and(eq(connectorConnections.id, c.id), eq(connectorConnections.orgId, orgId)))
      .for("update");
    if (!live || live.revokedAt) throw new NotFoundError("Connection not found");
    await tx
      .delete(vaultDriveScopes)
      .where(and(eq(vaultDriveScopes.orgId, orgId), eq(vaultDriveScopes.connectionId, c.id)));
    if (chosen.length > 0) {
      await tx.insert(vaultDriveScopes).values(
        chosen.map((f) => ({
          orgId,
          connectionId: c.id,
          folderId: f.id,
          folderName: f.name,
          ancestorIds: f.ancestorIds,
          createdByUserId: actorId,
        })),
      );
    }
    await recordAudit(tx, {
      orgId,
      ...actingFor(actorId),
      action: "connector.drive_scope_changed",
      target: { type: "connector", id: c.id },
      details: {
        connector: c.connector,
        label: auditLabel(c),
        // How many, never their names: a personal account's folders are its person's.
        folders: chosen.length,
        ...(c.ownerUserId ? { personal: true, personalOf: c.ownerUserId } : {}),
      },
    });
  });
  return chosen;
}
