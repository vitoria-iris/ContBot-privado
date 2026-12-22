import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  githubRepoOf,
  parseImage,
  PUBLISHED_IMAGE,
  publishedCommit,
  repairOffered,
  requestDatabaseRepair,
  requestServerUpdate,
  resetServerUpdateCache,
  type ServerUpdateDeps,
  serverUpdateView,
  UPDATE_FOLDER,
} from "../src/server-update";

const IMAGE = "ghcr.io/dougbotapp/dougbot:latest";
const SOURCE = "https://github.com/DougBotAPP/dougbot";
const OLD = "1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const NEW = "2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

/** A registry with a multi-platform `latest` whose amd64 image says `DOUG_COMMIT=<commit>`, and GitHub's compare. */
function fakeNet(commit: string | null, calls: string[] = []) {
  const fn = (async (input: string | URL | Request) => {
    const url = String(input);
    calls.push(url);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url.startsWith("https://ghcr.io/token")) return ok({ token: "t" });
    if (url.endsWith("/manifests/latest"))
      return ok({
        manifests: [
          { digest: "sha256:att", platform: { os: "unknown", architecture: "unknown" } },
          { digest: "sha256:amd", platform: { os: "linux", architecture: "amd64" } },
          { digest: "sha256:arm", platform: { os: "linux", architecture: "arm64" } },
        ],
      });
    if (url.endsWith("/manifests/sha256:amd") || url.endsWith("/manifests/sha256:arm"))
      return ok({ config: { digest: "sha256:cfg" } });
    if (url.endsWith("/blobs/sha256:cfg"))
      return ok({ config: { Env: ["PATH=/bin", ...(commit ? [`DOUG_COMMIT=${commit}`] : [])] } });
    if (url.startsWith("https://api.github.com/repos/DougBotAPP/dougbot/compare/"))
      return ok({
        ahead_by: 3,
        commits: [
          { commit: { message: "Primeira mudança\n\ncorpo" }, parents: [{}] },
          { commit: { message: "Merge pull request #9" }, parents: [{}, {}] },
          { commit: { message: "Segunda mudança" }, parents: [{}] },
        ],
      });
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
  return fn;
}

let dir: string;
const at = new Date("2026-11-23T12:00:00Z");
const deps = (over: Partial<ServerUpdateDeps> = {}): ServerUpdateDeps => ({
  filesDir: dir,
  commit: OLD,
  image: IMAGE,
  sourceUrl: SOURCE,
  fetch: fakeNet(NEW),
  now: () => at,
  ...over,
});
const beat = async (when = at) => {
  await mkdir(join(dir, UPDATE_FOLDER), { recursive: true });
  await writeFile(join(dir, UPDATE_FOLDER, "agent"), JSON.stringify({ at: when.toISOString() }));
};

beforeEach(async () => {
  resetServerUpdateCache();
  dir = await mkdtemp(join(tmpdir(), "doug-update-"));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("reading the published image", () => {
  test("an image reference, and a GitHub source", () => {
    expect(parseImage(IMAGE)).toEqual({ registry: "ghcr.io", repo: "dougbotapp/dougbot", tag: "latest" });
    expect(parseImage(PUBLISHED_IMAGE)).toEqual({
      registry: "ghcr.io",
      repo: "vitoria-iris/contobot",
      tag: "latest",
    });
    expect(parseImage("no-tag")).toBeNull();
    expect(githubRepoOf(SOURCE)).toBe("DougBotAPP/dougbot");
    expect(githubRepoOf("https://gitlab.com/a/b")).toBeNull();
  });

  test("the commit comes from the real platform's config, never the attestation", async () => {
    const calls: string[] = [];
    expect(await publishedCommit(IMAGE, fakeNet(NEW, calls))).toBe(NEW);
    expect(calls.some((u) => u.includes("sha256:att"))).toBe(false);
  });

  test("an image without DOUG_COMMIT, or a registry that fails, says nothing", async () => {
    expect(await publishedCommit(IMAGE, fakeNet(null))).toBeNull();
    const down = (async () => new Response("", { status: 500 })) as unknown as typeof fetch;
    expect(await publishedCommit(IMAGE, down)).toBeNull();
  });
});

describe("the owner's card", () => {
  test("a newer image: what it brings, without merges, newest first", async () => {
    await beat();
    const view = await serverUpdateView(deps());
    expect(view).toMatchObject({ current: OLD, latest: NEW, available: true, behind: 3, updater: true, state: "idle" });
    expect(view.changes).toEqual(["Segunda mudança", "Primeira mudança"]);
  });

  test("the same commit, even shortened: nothing to offer", async () => {
    const view = await serverUpdateView(deps({ commit: NEW.slice(0, 7) }));
    expect(view.available).toBe(false);
    expect(view.changes).toEqual([]);
  });

  test("a server that doesn't know its commit is offered any image that says one", async () => {
    expect((await serverUpdateView(deps({ commit: undefined }))).available).toBe(true);
    resetServerUpdateCache();
    expect((await serverUpdateView(deps({ commit: undefined, fetch: fakeNet(null) }))).available).toBe(false);
  });

  test("the registry is read again only after a few hours", async () => {
    const calls: string[] = [];
    let now = at;
    const d = deps({ fetch: fakeNet(NEW, calls), now: () => now });
    await serverUpdateView(d);
    const first = calls.filter((u) => u.includes("ghcr.io")).length;
    now = new Date(at.getTime() + 60 * 60_000);
    await serverUpdateView(d);
    expect(calls.filter((u) => u.includes("ghcr.io")).length).toBe(first);
    now = new Date(at.getTime() + 4 * 60 * 60_000);
    await serverUpdateView(d);
    expect(calls.filter((u) => u.includes("ghcr.io")).length).toBe(first * 2);
  });

  test("an updater silent for more than 5 minutes counts as gone", async () => {
    await beat(new Date(at.getTime() - 6 * 60_000));
    expect((await serverUpdateView(deps())).updater).toBe(false);
  });
});

describe("asking for the update", () => {
  test("leaves the request for the updater, once", async () => {
    await beat();
    const view = await requestServerUpdate(deps());
    expect(view.state).toBe("requested");
    const request = JSON.parse(await readFile(join(dir, UPDATE_FOLDER, "request"), "utf8"));
    expect(request).toEqual({ at: at.toISOString(), to: NEW });
  });

  test("no updater, nothing newer or no FILES_DIR: nothing is written", async () => {
    expect((await requestServerUpdate(deps())).state).toBe("idle");
    await beat();
    resetServerUpdateCache();
    expect((await requestServerUpdate(deps({ commit: NEW }))).state).toBe("idle");
    expect((await requestServerUpdate(deps({ filesDir: undefined }))).state).toBe("idle");
    expect(await Bun.file(join(dir, UPDATE_FOLDER, "request")).exists()).toBe(false);
  });

  test("the updater's status follows the request: updating, then done", async () => {
    await beat();
    await requestServerUpdate(deps());
    const later = new Date(at.getTime() + 60_000);
    await writeFile(
      join(dir, UPDATE_FOLDER, "status"),
      JSON.stringify({ state: "updating", at: later.toISOString(), from: OLD, to: NEW }),
    );
    expect((await serverUpdateView(deps({ now: () => later }))).state).toBe("updating");
    const done = new Date(at.getTime() + 5 * 60_000);
    await writeFile(join(dir, UPDATE_FOLDER, "status"), JSON.stringify({ state: "done", at: done.toISOString() }));
    expect((await serverUpdateView(deps({ now: () => done }))).state).toBe("done");
    const nextDay = new Date(done.getTime() + 25 * 60 * 60_000);
    await beat(nextDay);
    expect((await serverUpdateView(deps({ now: () => nextDay }))).state).toBe("idle");
  });
});

describe("a database that failed its integrity check (Reparar banco)", () => {
  const status = (state: string, extra: Record<string, unknown> = {}, when = at) =>
    writeFile(
      join(dir, UPDATE_FOLDER, "status"),
      JSON.stringify({ state, at: when.toISOString(), from: OLD, to: NEW, ...extra }),
    );

  test("the updater's hold shows as held for the database, and the repair is offered", async () => {
    await beat();
    await status("held", { reason: "database" });
    const view = await serverUpdateView(deps());
    expect(view).toMatchObject({ state: "held", reason: "database", available: true });
    expect(repairOffered(view)).toBe(true);
  });

  test("a healthy server is never offered a repair, and asking leaves nothing for the updater", async () => {
    await beat();
    await status("failed"); // an update that failed for another reason
    expect(repairOffered(await serverUpdateView(deps()))).toBe(false);
    const view = await requestDatabaseRepair(deps());
    expect(view.state).toBe("failed");
    await expect(readFile(join(dir, UPDATE_FOLDER, "repair"), "utf8")).rejects.toThrow();
  });

  test("asked: one request is left for the updater, and the card says it is repairing until the updater answers", async () => {
    await beat();
    await status("held", { reason: "database" }, new Date(at.getTime() - 60_000));
    const view = await requestDatabaseRepair(deps());
    expect(view).toMatchObject({ state: "repairing", reason: "database" });
    expect(JSON.parse(await readFile(join(dir, UPDATE_FOLDER, "repair"), "utf8"))).toEqual({ at: at.toISOString() });
    // Not offered again meanwhile.
    expect(repairOffered(view)).toBe(false);
  });

  test("the updater's own words after the repair: repairing, then done or failed for the database", async () => {
    await beat();
    await status("repairing", { reason: "database" });
    expect(await serverUpdateView(deps())).toMatchObject({ state: "repairing", reason: "database" });
    await status("failed", { reason: "database" });
    const failed = await serverUpdateView(deps());
    expect(failed).toMatchObject({ state: "failed", reason: "database" });
    expect(repairOffered(failed)).toBe(true);
    await status("done", { reason: "database" });
    expect(repairOffered(await serverUpdateView(deps()))).toBe(false);
  });

  test("no updater, no repair", async () => {
    await mkdir(join(dir, UPDATE_FOLDER), { recursive: true });
    await status("held", { reason: "database" });
    expect(repairOffered(await serverUpdateView(deps()))).toBe(false);
  });
});
