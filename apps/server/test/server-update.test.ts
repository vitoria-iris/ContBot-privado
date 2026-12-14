import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resetDeployUpdateCache, resetServerUpdateCache, UPDATE_FOLDER } from "@dougbot/engine";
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
  resetDeployUpdateCache();
  dir = await mkdtemp(join(tmpdir(), "doug-update-route-"));
});
afterEach(async () => {
  await t?.close();
  t = undefined;
  await rm(dir, { recursive: true, force: true });
});

async function server(env: Record<string, string> = {}, updateFetch: typeof fetch = registry) {
  t = await createTestServer({
    env: {
      ALLOW_SIGNUP: "true",
      INSTALL_MODE: "docker",
      FILES_DIR: dir,
      DOUG_COMMIT: "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      ...env,
    },
    updateFetch,
  });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const other = browser(t);
  await signUp(other, "other@example.com");
  return { owner, other };
}

test("only the installation's owner sees the update and asks for it", async () => {
  const { owner, other } = await server();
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
    command: "docker compose pull && docker compose up -d",
    guideUrl: "https://dougbot.app/docs/install-on-a-server#upgrades",
  });
  await t?.close();
  t = undefined;

  const held = await server({ DOUGBOT_IMAGE: "ghcr.io/dougbotapp/dougbot:1.2.3" });
  expect(await howTo(held.owner)).toMatchObject({
    command: "sed -i.bak '/^DOUGBOT_IMAGE=/d' .env && docker compose pull && docker compose up -d",
    pinned: true,
  });
});

test("built by Easypanel: Easypanel's commit is this server's, and the button calls its deploy webhook, never shown", async () => {
  const HOOK = "http://easypanel:3000/api/deploy/hook-secret";
  const called: string[] = [];
  const net = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    called.push(`${init?.method ?? "GET"} ${url}`);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url.endsWith("/repos/vitoria-iris/ContBot-privado/commits/main")) return ok({ sha: NEW });
    if (url.includes("/repos/vitoria-iris/ContBot-privado/compare/")) return ok({ ahead_by: 1, commits: [] });
    if (url === HOOK) return new Response("ok", { status: 200 });
    return new Response("", { status: 404 });
  }) as typeof fetch;
  const { owner, other } = await server(
    {
      DOUG_COMMIT: "",
      GIT_SHA: "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      UPDATE_DEPLOY_HOOK: HOOK,
      UPDATE_GITHUB_TOKEN: "github-token-secret",
    },
    net,
  );
  expect((await other("/api/app/server-update", { method: "POST", json: {} })).status).toBe(404);
  const seen = await (await owner("/api/app/server-update")).text();
  expect(JSON.parse(seen)).toMatchObject({
    current: "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    latest: NEW,
    available: true,
    updater: true,
    state: "idle",
    via: "easypanel",
  });
  const asked = await (await owner("/api/app/server-update", { method: "POST", json: {} })).text();
  expect(JSON.parse(asked)).toMatchObject({ state: "updating" });
  expect(called.filter((c) => c === `POST ${HOOK}`)).toHaveLength(1);
  for (const body of [seen, asked]) {
    expect(body).not.toContain("hook-secret");
    expect(body).not.toContain("github-token-secret");
  }
});
