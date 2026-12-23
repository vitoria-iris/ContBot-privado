import { afterEach, describe, expect, test } from "bun:test";
import { and, eq, isNull, schema } from "@contobot/db";
import {
  browseDriveFolders,
  type ConnectorDeps,
  carryOver,
  completeOAuth,
  createNativeConnectorToolSource,
  createOrganization,
  getDriveScope,
  type OAuthApps,
  setDriveScope,
  startOAuth,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { runContext } from "./mail-fixtures";

let f: Fixture;
afterEach(async () => {
  const cur = f;
  f = undefined as unknown as Fixture;
  await cur?.close();
});

const APPS: OAuthApps = { "google-workspace": { clientId: "id", clientSecret: "secret", bundles: ["drive"] } };
const FOLDER = "application/vnd.google-apps.folder";

/** My Drive: Clientes (> Acme > Notas), Pessoal, a loose file at the top; and a file of a shared drive. */
function fakeDrive() {
  const node = (id: string, name: string, parent: string | null, mimeType = FOLDER) => ({
    id,
    name,
    mimeType,
    parents: parent ? [parent] : [],
  });
  const nodes = [
    node("my-root", "My Drive", null),
    node("clients", "Clientes", "my-root"),
    node("acme", "Acme", "clients"),
    node("notes", "Notas", "acme"),
    node("private", "Pessoal", "my-root"),
    node("plan", "plano.txt", "clients", "text/plain"),
    node("deep", "ata.txt", "notes", "text/plain"),
    node("secret", "salarios.txt", "private", "text/plain"),
    node("loose", "solto.txt", "my-root", "text/plain"),
    node("team-drive", "Time", null),
    node("shared", "drive-compartilhado.txt", "team-drive", "text/plain"),
  ];
  const writes: string[] = [];
  const queries: URLSearchParams[] = [];
  const http = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? "GET";
    if (url.hostname === "oauth2.googleapis.com") {
      return Response.json({
        access_token: "ya29.test",
        refresh_token: "1//refresh",
        expires_in: 3600,
        scope: "openid https://www.googleapis.com/auth/drive",
      });
    }
    if (url.pathname.includes("/userinfo")) return Response.json({ id: "sub-1", email: "ana@acme.com" });
    if (method !== "GET") {
      writes.push(`${method} ${url.pathname}${url.search}`);
      return Response.json({ id: "written" });
    }
    const one = url.pathname.match(/^\/drive\/v3\/files\/([^/]+)(\/comments)?$/);
    if (one) {
      const id = one[1] === "root" ? "my-root" : decodeURIComponent(one[1] ?? "");
      const found = nodes.find((n) => n.id === id);
      if (!found) return new Response("{}", { status: 404 });
      if (one[2]) return Response.json({ comments: [] });
      if (url.searchParams.get("alt") === "media") return new Response(`conteúdo de ${found.name}`);
      return Response.json(found);
    }
    if (url.pathname === "/drive/v3/files") {
      queries.push(url.searchParams);
      const q = url.searchParams.get("q") ?? "";
      const parents = [...q.matchAll(/'([^']+)' in parents/g)].map((m) => (m[1] === "root" ? "my-root" : m[1]));
      const name = q.match(/name contains '([^']+)'/)?.[1];
      const onlyFolders = q.includes(`mimeType = '${FOLDER}'`);
      const files = nodes.filter(
        (n) =>
          n.id !== "my-root" &&
          (!onlyFolders || n.mimeType === FOLDER) &&
          (parents.length === 0 || parents.some((p) => n.parents.includes(p as string))) &&
          (!name || n.name.includes(name)),
      );
      return Response.json({ files });
    }
    return new Response("{}", { status: 404 });
  }) as typeof fetch;
  return { http, writes, queries };
}

async function connected() {
  f = await setup();
  const drive = fakeDrive();
  const deps: ConnectorDeps = {
    db: f.db,
    keyWrappers: [f.keyWrapper],
    oauthApps: APPS,
    publicUrl: "http://localhost:3000",
    http: drive.http,
  };
  const connect = async () => {
    const started = await startOAuth(deps, f.owner.id, f.org.id, "google-workspace", {
      returnTo: "/settings/connectors",
      bundles: ["drive"],
    });
    const state = new URL(started.authorizeUrl).searchParams.get("state") ?? "";
    return (await completeOAuth(deps, { id: f.owner.id }, { state, code: "code" })).connection;
  };
  const connection = await connect();
  const source = createNativeConnectorToolSource({ ...deps, artifacts: f.artifactDeps });
  const ctx = await runContext(f);
  const tools = async () => new Map((await source.tools(ctx)).map((t) => [t.name.replace("google_", ""), t]));
  const run = async (name: string, input: Record<string, unknown>) => {
    const tool = (await tools()).get(name);
    if (!tool) throw new Error(`no tool ${name}`);
    return tool.execute(input, ctx);
  };
  const limit = (ids: string[] | null) => setDriveScope(deps, f.owner.id, f.org.id, connection.id, ids);
  return { drive, deps, connection, connect, tools, run, limit };
}

const names = (content: unknown) => [...String(content).matchAll(/"name": "([^"]+)"/g)].map((m) => m[1]);

describe("Google Drive limited to chosen folders", () => {
  test("with no choice the whole Drive is reached, root and shared drives included", async () => {
    const { run, drive, deps, connection, tools } = await connected();
    expect(await getDriveScope(deps, f.owner.id, f.org.id, connection.id)).toEqual([]);
    expect((await tools()).get("drive_search")?.description).not.toContain("Limited to");
    expect((await run("drive_read_file", { file_id: "secret" })).isError).toBeFalsy();
    expect(names((await run("drive_search", {})).content)).toContain("drive-compartilhado.txt");
    expect(drive.queries.at(-1)?.get("includeItemsFromAllDrives")).toBe("true");
    expect((await run("drive_create_folder", { name: "Novo" })).isError).toBeFalsy();
    expect(drive.writes).toHaveLength(1);
  });

  test("a chosen folder covers its subfolders, and everything else is refused before Google is asked to act", async () => {
    const { run, limit, drive, tools } = await connected();
    expect(await limit(["clients"])).toEqual([{ id: "clients", name: "Clientes", ancestorIds: [] }]);
    expect((await tools()).get("drive_read_file")?.description).toContain('"Clientes" (id clients)');

    expect((await run("drive_read_file", { file_id: "deep" })).content).toContain("conteúdo de ata.txt");
    expect((await run("drive_get_file", { file_id: "plan" })).isError).toBeFalsy();
    expect((await run("drive_create_file", { name: "x.txt", folder_id: "secret-none" })).isError).toBe(true);
    expect((await run("drive_create_folder", { name: "Novo", parent_id: "notes" })).isError).toBeFalsy();
    expect(drive.writes).toHaveLength(1);

    for (const id of ["secret", "loose", "shared", "team-drive", "my-root", "root", "nothing"]) {
      for (const [tool, input] of [
        ["drive_get_file", {}],
        ["drive_read_file", {}],
        ["drive_list_comments", {}],
        ["drive_update_file", { name: "y" }],
        ["drive_comment", { content: "oi" }],
        ["drive_share_file", { role: "reader", type: "anyone" }],
        ["drive_trash_file", {}],
      ] as const) {
        const out = await run(tool, { file_id: id, ...input });
        expect([tool, id, out.isError]).toEqual([tool, id, true]);
        expect(out.content).toContain("limited to these folders");
      }
    }
    expect(drive.writes).toHaveLength(1);
  });

  test("nothing is created at the root, and moving stays inside", async () => {
    const { run, limit, drive } = await connected();
    await limit(["clients"]);
    for (const [tool, input] of [
      ["drive_create_folder", { name: "Novo" }],
      ["drive_create_folder", { name: "Novo", parent_id: "root" }],
      ["drive_create_folder", { name: "Novo", parent_id: "private" }],
      ["drive_create_file", { name: "x.txt", content: "x" }],
      ["drive_move_file", { file_id: "plan", target_folder_id: "private" }],
      ["drive_move_file", { file_id: "plan", target_folder_id: "root" }],
      ["drive_move_file", { file_id: "plan", target_folder_id: "acme,private" }],
      ["drive_move_file", { file_id: "secret", target_folder_id: "acme" }],
      ["drive_move_file", { file_id: "clients", target_folder_id: "acme" }],
    ] as const) {
      expect([tool, input, (await run(tool, input)).isError]).toEqual([tool, input, true]);
    }
    expect(drive.writes).toEqual([]);

    // The parents it leaves are Google's, never the ones the call names.
    const moved = await run("drive_move_file", {
      file_id: "plan",
      target_folder_id: "notes",
      remove_parents: ["private"],
    });
    expect(moved.isError).toBeFalsy();
    expect(drive.writes[0]).toContain("removeParents=clients");
    expect(drive.writes[0]).not.toContain("private");
  });

  test("search only shows what is inside, whatever the query says", async () => {
    const { run, limit, drive } = await connected();
    await limit(["clients"]);
    const all = await run("drive_search", {});
    expect(names(all.content).sort()).toEqual(["Acme", "Notas", "ata.txt", "plano.txt"]);
    expect(drive.queries.at(-1)?.get("q")).toContain("'notes' in parents");
    expect(drive.queries.at(-1)?.get("includeItemsFromAllDrives")).toBe("false");

    // A query written to get out of the clauses around it is still filtered file by file.
    const sly = await run("drive_search", { query: "name contains 'txt') or (trashed = false" });
    expect(names(sly.content)).not.toContain("salarios.txt");
    expect(names(sly.content)).not.toContain("drive-compartilhado.txt");
    expect((await run("drive_search", { folder_id: "private" })).isError).toBe(true);
    expect(names((await run("drive_search", { folder_id: "acme" })).content)).toEqual(["Notas"]);
  });

  test("the choice is checked at Google, nested folders are one, and `all` gives the Drive back", async () => {
    const { limit, run } = await connected();
    for (const bad of [["plan"], ["team-drive"], ["root"], ["my-root"], ["nothing"], []]) {
      await expect(limit(bad)).rejects.toThrow();
    }
    expect((await limit(["notes", "clients"])).map((x) => x.id)).toEqual(["clients"]);
    expect((await limit(["notes"]))[0]?.ancestorIds).toEqual(["acme", "clients"]);
    expect((await run("drive_read_file", { file_id: "plan" })).isError).toBe(true);
    expect(await limit(null)).toEqual([]);
    expect((await run("drive_read_file", { file_id: "secret" })).isError).toBeFalsy();
  });

  test("the picker lists one level of My Drive, and a search says where each folder is", async () => {
    const { deps, connection } = await connected();
    const top = await browseDriveFolders(deps, f.owner.id, f.org.id, connection.id, {});
    expect(top.folders.map((x) => x.name)).toEqual(["Clientes", "Pessoal"]);
    const found = await browseDriveFolders(deps, f.owner.id, f.org.id, connection.id, { query: "Notas" });
    expect(found.folders).toEqual([
      { id: "notes", name: "Notas", ancestorIds: ["acme", "clients"], path: "Clientes / Acme" },
    ]);
  });

  test("the limit stays through Reconectar and goes along to another workspace", async () => {
    const { limit, connect, deps } = await connected();
    await limit(["clients"]);
    const again = await connect();
    expect((await getDriveScope(deps, f.owner.id, f.org.id, again.id)).map((x) => x.id)).toEqual(["clients"]);

    const { organization } = await createOrganization(f.db, f.owner.id, { name: "Segunda" });
    await carryOver(
      { connectors: deps, skills: () => ({ db: f.db, blobs: f.artifactDeps.blobs }) },
      f.owner.id,
      organization.id,
      { connectionIds: [again.id] },
    );
    const [carried] = await f.db
      .select()
      .from(schema.connectorConnections)
      .where(
        and(eq(schema.connectorConnections.orgId, organization.id), isNull(schema.connectorConnections.revokedAt)),
      );
    const there = await getDriveScope(deps, f.owner.id, organization.id, carried?.id ?? "");
    expect(there.map((x) => x.id)).toEqual(["clients"]);
  });
});
