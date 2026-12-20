import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetServerUpdateCache, UPDATE_COMMAND, UPDATE_FOLDER } from "@contobot/engine";
import { browser, createTestServer, signUp, type TestServer } from "./harness";

const NEW = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

/** The registry says `latest` is NEW; GitHub has no compare for these commits. */
const registry = (async (input: string | URL | Request) => {
  const url = String(input);
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  if (url.startsWith("https://ghcr.io/token")) return ok({ token: "t" });
  if (url.endsWith("/manifests/latest")) return ok({ config: { digest: "sha256:cfg" } });
  if (url.endsWith("/blobs/sha256:cfg")) return ok({ config: { Env: [`DOUG_COMMIT=${NEW}`] } });
  return new Response("", { status: 404 });
}) as typeof fetch;

let t: TestServer | undefined;
let dir: string;

beforeEach(async () => {
  resetServerUpdateCache();
  dir = await mkdtemp(join(tmpdir(), "doug-update-route-"));
});
afterEach(async () => {
  await t?.close();
  t = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function server(env: Record<string, string> = {}) {
  t = await createTestServer({
    env: {
      ALLOW_SIGNUP: "true",
      INSTALL_MODE: "docker",
      FILES_DIR: dir,
      DOUG_COMMIT: "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      ...env,
    },
    updateFetch: registry,
  });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const other = browser(t);
  await signUp(other, "other@example.com");
  return { owner, other };
}

test("only the installation's owner sees the update and asks for it", async () => {
  const { owner, other } = await server({ UPDATE_IMAGE: "ghcr.io/dougbotapp/dougbot:latest" });
  expect((await other("/api/app/server-update")).status).toBe(404);
  expect((await other("/api/app/server-update", { method: "POST", json: {} })).status).toBe(404);

  const res = await owner("/api/app/server-update");
  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ latest: NEW, available: true, updater: false, state: "idle" });

  // No updater on the machine yet: the request is not left.
  expect(await (await owner("/api/app/server-update", { method: "POST", json: {} })).json()).toMatchObject({
    state: "idle",
  });

  await mkdir(join(dir, UPDATE_FOLDER), { recursive: true });
  await writeFile(join(dir, UPDATE_FOLDER, "agent"), JSON.stringify({ at: new Date().toISOString() }));
  const asked = await owner("/api/app/server-update", { method: "POST", json: {} });
  expect(await asked.json()).toMatchObject({ updater: true, state: "requested" });
});

test("not offered with UPDATES=off or outside Docker", async () => {
  for (const env of [{ UPDATES: "off" }, { INSTALL_MODE: "native" }] as Record<string, string>[]) {
    const { owner } = await server(env);
    expect((await owner("/api/app/server-update")).status).toBe(404);
    await t?.close();
    t = undefined;
  }
});

test("the answer says how to update by hand, taking out the pin of a server held on a version", async () => {
  const { owner } = await server();
  const howTo = async (as: typeof owner) =>
    ((await (await as("/api/app/server-update")).json()) as { howTo: unknown }).howTo;
  expect(await howTo(owner)).toEqual({
    command: UPDATE_COMMAND,
    guideUrl: "https://dougbot.app/docs/install-on-a-server#upgrades",
  });
  await t?.close();
  t = undefined;

  const held = await server({ DOUGBOT_IMAGE: "ghcr.io/dougbotapp/dougbot:1.2.3" });
  expect(await howTo(held.owner)).toMatchObject({
    command: `sed -i.bak '/^DOUGBOT_IMAGE=/d' .env && ${UPDATE_COMMAND}`,
    pinned: true,
  });
});

test("ContBot builds from Git: with no image set, the branch its updater reads is the update, never a registry", async () => {
  const { owner } = await server();
  // The registry stand-in would answer NEW; nothing should ask it.
  const view = async () => (await (await owner("/api/app/server-update")).json()) as Record<string, unknown>;
  expect(await view()).toMatchObject({ latest: null, available: false });

  await mkdir(join(dir, UPDATE_FOLDER), { recursive: true });
  const now = new Date().toISOString();
  await writeFile(join(dir, UPDATE_FOLDER, "agent"), JSON.stringify({ at: now, source: "git", branch: "main" }));
  const branch = "3".repeat(40);
  await writeFile(
    join(dir, UPDATE_FOLDER, "source"),
    JSON.stringify({ at: now, commit: branch, behind: 3, changes: ["Chat: faster"] }),
  );
  expect(await view()).toMatchObject({ latest: branch, available: true, behind: 3, changes: ["Chat: faster"] });
});

test("the daily update: on at 10:00 by default, read by everyone, changed only by the installation's owner", async () => {
  const { owner, other } = await server();
  const read = async (as: typeof owner) => (await (await as("/api/app/auto-update")).json()) as Record<string, unknown>;
  expect(await read(owner)).toEqual({ on: true, at: "10:00", zone: "America/Sao_Paulo", canEdit: true });
  expect(await read(other)).toEqual({ on: true, at: "10:00", zone: "America/Sao_Paulo", canEdit: false });

  expect((await other("/api/app/auto-update", { method: "PUT", json: { on: false, at: "08:00" } })).status).toBe(404);
  expect((await owner("/api/app/auto-update", { method: "PUT", json: { on: true, at: "8h" } })).status).toBe(400);
  const changed = await owner("/api/app/auto-update", { method: "PUT", json: { on: true, at: "07:30" } });
  expect(changed.status).toBe(200);
  expect(await read(other)).toMatchObject({ on: true, at: "07:30", canEdit: false });
});

test("Reparar banco: only the owner, only while the updater holds an update for the database", async () => {
  const { owner, other } = await server();
  const now = new Date().toISOString();
  await mkdir(join(dir, UPDATE_FOLDER), { recursive: true });
  await writeFile(join(dir, UPDATE_FOLDER, "agent"), JSON.stringify({ at: now, source: "git", branch: "main" }));
  const repair = (as: typeof owner) => as("/api/app/server-update/repair", { method: "POST", json: {} });

  expect((await repair(other)).status).toBe(404);
  // A healthy database: nothing is asked of the updater.
  expect(await (await repair(owner)).json()).toMatchObject({ state: "idle", reason: null });
  expect(await Bun.file(join(dir, UPDATE_FOLDER, "repair")).exists()).toBe(false);

  await writeFile(
    join(dir, UPDATE_FOLDER, "status"),
    JSON.stringify({ state: "held", reason: "database", at: new Date(Date.now() - 1000).toISOString() }),
  );
  expect(await (await owner("/api/app/server-update")).json()).toMatchObject({ state: "held", reason: "database" });
  expect(await (await repair(owner)).json()).toMatchObject({ state: "repairing", reason: "database" });
  expect(await Bun.file(join(dir, UPDATE_FOLDER, "repair")).exists()).toBe(true);
});
