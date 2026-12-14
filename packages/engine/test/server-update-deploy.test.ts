import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UPDATE_FOLDER } from "../src/server-update";
import {
  type DeployUpdateDeps,
  deployUpdateView,
  requestDeployUpdate,
  resetDeployUpdateCache,
} from "../src/server-update-deploy";

// The update button on a server Easypanel builds from Git (docs/adr/doug-0173-contbot-update-through-easypanel.md).
const OLD = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEW = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const HOOK = "http://easypanel:3000/api/deploy/secret-token";
const at = new Date("2026-12-14T12:00:00Z");

/** GitHub's branch and compare, the deploy webhook, and every call with its authorization. */
function fakeNet(options: { head?: string; hookStatus?: number } = {}) {
  const calls: { url: string; method: string; auth: string | null }[] = [];
  const fn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const auth = new Headers(init?.headers).get("authorization");
    calls.push({ url, method: init?.method ?? "GET", auth });
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url === "https://api.github.com/repos/vitoria-iris/ContBot-privado/commits/main") {
      return auth ? ok({ sha: options.head ?? NEW }) : new Response("not found", { status: 404 });
    }
    if (url.startsWith("https://api.github.com/repos/vitoria-iris/ContBot-privado/compare/"))
      return ok({
        ahead_by: 3,
        commits: [
          { commit: { message: "Primeira mudança\n\ncorpo" }, parents: [{}] },
          { commit: { message: "Merge pull request #9" }, parents: [{}, {}] },
          { commit: { message: "Segunda mudança" }, parents: [{}] },
        ],
      });
    if (url === HOOK) return new Response("ok", { status: options.hookStatus ?? 200 });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return { fn, calls };
}

let dir: string;
const deps = (over: Partial<DeployUpdateDeps> = {}): DeployUpdateDeps => ({
  filesDir: dir,
  commit: OLD,
  sourceUrl: "https://github.com/vitoria-iris/ContBot-privado",
  branch: "main",
  hookUrl: HOOK,
  githubToken: "ghp_read_only",
  fetch: fakeNet().fn,
  now: () => at,
  ...over,
});

beforeEach(async () => {
  resetDeployUpdateCache();
  dir = await mkdtemp(join(tmpdir(), "contbot-deploy-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("the owner's card", () => {
  test("main ahead of what runs: what it brings, read with the token, the webhook not called", async () => {
    const net = fakeNet();
    const view = await deployUpdateView(deps({ fetch: net.fn }));
    expect(view).toMatchObject({
      current: OLD,
      latest: NEW,
      available: true,
      behind: 3,
      changes: ["Segunda mudança", "Primeira mudança"],
      updater: true,
      state: "idle",
      via: "easypanel",
    });
    expect(net.calls.every((c) => c.auth === "Bearer ghp_read_only")).toBe(true);
    expect(net.calls.some((c) => c.url === HOOK)).toBe(false);
  });

  test("the same commit, a private repository without the token, or GitHub down: nothing offered", async () => {
    expect((await deployUpdateView(deps({ fetch: fakeNet({ head: OLD }).fn }))).available).toBe(false);
    resetDeployUpdateCache();
    expect((await deployUpdateView(deps({ githubToken: undefined }))).available).toBe(false);
    resetDeployUpdateCache();
    const down = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect((await deployUpdateView(deps({ fetch: down }))).latest).toBe(null);
  });

  test("GitHub is read again only after a few minutes", async () => {
    const net = fakeNet();
    await deployUpdateView(deps({ fetch: net.fn }));
    const reads = net.calls.length;
    await deployUpdateView(deps({ fetch: net.fn, now: () => new Date(at.getTime() + 60_000) }));
    expect(net.calls.length).toBe(reads);
    await deployUpdateView(deps({ fetch: net.fn, now: () => new Date(at.getTime() + 11 * 60_000) }));
    expect(net.calls.length).toBeGreaterThan(reads);
  });
});

describe("pressing the button", () => {
  test("calls Easypanel's webhook once, then follows the deploy until the new server runs main", async () => {
    const net = fakeNet();
    const view = await requestDeployUpdate(deps({ fetch: net.fn }));
    expect(view.state).toBe("updating");
    expect(net.calls.filter((c) => c.url === HOOK)).toEqual([{ url: HOOK, method: "POST", auth: null }]);
    const status = JSON.parse(await readFile(join(dir, UPDATE_FOLDER, "status"), "utf8"));
    expect(status).toEqual({ state: "updating", at: at.toISOString(), from: OLD, to: NEW });

    // Pressed again while Easypanel builds: no second deploy.
    await requestDeployUpdate(deps({ fetch: net.fn }));
    expect(net.calls.filter((c) => c.url === HOOK).length).toBe(1);

    // The new server answers with main's commit: done, and nothing more to offer.
    const later = () => new Date(at.getTime() + 8 * 60_000);
    resetDeployUpdateCache();
    expect(await deployUpdateView(deps({ commit: NEW, now: later }))).toMatchObject({
      state: "done",
      available: false,
    });
  });

  test("a deploy that never brings main counts as failed, and can be asked again", async () => {
    await requestDeployUpdate(deps());
    const late = () => new Date(at.getTime() + 50 * 60_000);
    resetDeployUpdateCache();
    const view = await deployUpdateView(deps({ now: late }));
    expect(view).toMatchObject({ state: "failed", available: true });
  });

  test("a webhook that refuses says failed at once; nothing newer or no FILES_DIR calls nothing", async () => {
    expect((await requestDeployUpdate(deps({ fetch: fakeNet({ hookStatus: 404 }).fn }))).state).toBe("failed");
    resetDeployUpdateCache();
    const same = fakeNet({ head: OLD });
    await requestDeployUpdate(deps({ fetch: same.fn }));
    resetDeployUpdateCache();
    const noFiles = fakeNet();
    await requestDeployUpdate(deps({ fetch: noFiles.fn, filesDir: undefined }));
    expect([...same.calls, ...noFiles.calls].some((c) => c.url === HOOK)).toBe(false);
  });
});
