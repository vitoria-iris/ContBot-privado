import { afterEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { loadConfig } from "@contobot/config";
import { createApp } from "../src/app";
import { createLogger } from "../src/logger";
import { approvalPortalAdapters } from "../src/start";
import { browser, createTestServer, seedOrg, signUp, type TestServer } from "./harness";

// A server with no approval portal, the default (docs/adr/doug-0031-embedded-approval-portal.md): neither a bridge
// (`APPROVAL_PORTAL_URL`) nor its own turned on (`APPROVAL_PORTAL_EMBEDDED`).

let t: TestServer | undefined;
let dir: string | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

const TOKEN = "an-old-link-of-a-client-000000";

test("which portal a server has: none by default, its own when turned on, the bridge whatever that says", async () => {
  t = await createTestServer();
  const { db, adapters } = t;
  const made = (env: Record<string, string>) =>
    approvalPortalAdapters(
      loadConfig({
        DATABASE_URL: "postgres://localhost/x",
        CONTOBOT_SECRET: "x".repeat(40),
        AGENTES_SECRET: "x".repeat(40),
        PUBLIC_URL: "http://localhost:3000",
        ...env,
      }),
      db,
      adapters.platformBlobs as never,
      createLogger("error"),
    ) as { approvalPortal: unknown; approvalPortalEmbedded?: boolean };
  expect(made({})).toEqual({ approvalPortal: null });
  const own = made({ APPROVAL_PORTAL_EMBEDDED: "true" });
  expect(own.approvalPortal).toBeTruthy();
  expect(own.approvalPortalEmbedded).toBe(true);
  const bridge = { APPROVAL_PORTAL_URL: "https://portal.example.com", APPROVAL_PORTAL_TOKEN: "t".repeat(32) };
  for (const env of [bridge, { ...bridge, APPROVAL_PORTAL_EMBEDDED: "true" }]) {
    const got = made(env);
    expect(got.approvalPortal).toBeTruthy();
    expect("approvalPortalEmbedded" in got).toBe(false);
  }
});

test("off: the board, the clients and the settings' section are gone, and the server says so", async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const config = (await (await owner("/api/app/auth-config")).json()) as Record<string, unknown>;
  expect(config.approvalPortal).toBe(false);
  expect(config.approvalPortalEmbedded).toBe(false);
  for (const path of ["/portal", "/portal/clients/acme", "/portal-clients"])
    expect((await owner(`/api/app/organizations/${orgId}${path}`)).status).toBe(404);
});

test("off: a client's old link is not found, page and data, and nothing else of the app changes", async () => {
  t = await createTestServer({ env: { ALLOW_SIGNUP: "true" } });
  dir = mkdtempSync(join(tmpdir(), "portal-off-"));
  writeFileSync(join(dir, "index.html"), '<!doctype html><div id="root"></div>');
  const { db, auth, config, adapters } = t;
  const app = createApp({
    edition: "selfhost",
    version: "test",
    modules: [],
    pingDatabase: async () => {},
    services: { db, auth, config, adapters },
    webDir: dir,
  });
  // The page still opens, to say the link wasn't found; its status and its data say the same.
  const page = await app.request(`/p/${TOKEN}`, { headers: { accept: "text/html" } });
  expect(page.status).toBe(404);
  expect(page.headers.get("cache-control")).toBe("no-store");
  expect(await page.text()).toContain('id="root"');
  for (const [path, method] of [
    [`/p/api/${TOKEN}`, "GET"],
    [`/p/api/${TOKEN}/decide`, "POST"],
    [`/p/api/${TOKEN}/files/x`, "GET"],
  ] as const) {
    const res = await app.request(path, { method });
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("Not found");
  }
  expect((await app.request("/login", { headers: { accept: "text/html" } })).status).toBe(200);
});
