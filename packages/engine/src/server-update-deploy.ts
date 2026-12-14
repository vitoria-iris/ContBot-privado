import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  CHANGES_SHOWN,
  githubRepoOf,
  type ServerUpdateView,
  UPDATE_FOLDER,
  type UpdateState,
  updateGuideUrl,
} from "./server-update";

/**
 * The owner's update button on a server Easypanel builds from Git (docs/adr/doug-0173-contbot-update-through-easypanel.md).
 * The same card as docs/adr/doug-0063-update-from-the-app.md, with its two halves done another way:
 *
 * - what is newer: the branch's newest commit, read from GitHub with `UPDATE_GITHUB_TOKEN` (the repository is private),
 *   against the commit Easypanel built this server from (`GIT_SHA`, read as `DOUG_COMMIT`);
 * - who updates: Easypanel, through its deploy webhook (`UPDATE_DEPLOY_HOOK`), called only when the owner presses the
 *   button. Easypanel builds the branch and swaps the app; the new server, answering with the commit it was asked for,
 *   is what says the update is done.
 *
 * The update's state is one file in the update folder of `FILES_DIR`, `status`:
 * `{ state: "updating" | "failed", at, from, to }`, written here.
 */

/** How often the branch is read again from GitHub. */
export const DEPLOY_LATEST_TTL_MS = 10 * 60_000;
/** How long a deploy may take before it counts as failed: Easypanel builds the image first. */
export const DEPLOY_WAIT_MS = 45 * 60_000;

export type DeployUpdateDeps = {
  /** `FILES_DIR`, where the update's state is kept across the restart. */
  filesDir: string | undefined;
  /** The commit this server runs (`DOUG_COMMIT`, or Easypanel's `GIT_SHA`). */
  commit: string | undefined;
  /** `SOURCE_URL`: the GitHub repository Easypanel builds. */
  sourceUrl: string;
  /** `UPDATE_BRANCH`. */
  branch: string;
  /** `UPDATE_DEPLOY_HOOK`. */
  hookUrl: string;
  /** `UPDATE_GITHUB_TOKEN`. */
  githubToken?: string | undefined;
  fetch?: typeof fetch;
  now?: () => Date;
};

type Found = { commit: string | null; behind: number | null; changes: string[] };
let found: { key: string; at: number; value: Found } | null = null;

/** Test hook: forget what was read from GitHub. */
export function resetDeployUpdateCache() {
  found = null;
}

const COMMIT = /^[0-9a-f]{7,40}$/;
const sameCommit = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);
const timeOf = (v: unknown) => (typeof v === "string" && !Number.isNaN(Date.parse(v)) ? Date.parse(v) : null);

/** The branch's newest commit and, when this server's commit is known, how far ahead it is and its changes. */
export async function branchLatest(deps: DeployUpdateDeps): Promise<Found> {
  const nothing: Found = { commit: null, behind: null, changes: [] };
  const repo = githubRepoOf(deps.sourceUrl);
  if (!repo) return nothing;
  const now = (deps.now?.() ?? new Date()).getTime();
  const key = `${repo}:${deps.branch}:${deps.commit ?? ""}`;
  if (found && found.key === key && now - found.at < DEPLOY_LATEST_TTL_MS) return found.value;
  const fetcher = deps.fetch ?? fetch;
  const headers: Record<string, string> = {
    accept: "application/vnd.github+json",
    "x-github-api-version": "2022-11-28",
    ...(deps.githubToken ? { authorization: `Bearer ${deps.githubToken}` } : {}),
  };
  const get = async (path: string) => {
    const res = await fetcher(`https://api.github.com/repos/${repo}/${path}`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`github ${res.status}`);
    return res.json() as Promise<unknown>;
  };
  let value = nothing;
  try {
    const head = (await get(`commits/${encodeURIComponent(deps.branch)}`)) as { sha?: unknown };
    const commit = typeof head.sha === "string" && COMMIT.test(head.sha) ? head.sha : null;
    value = { commit, behind: null, changes: [] };
    if (commit && deps.commit && !sameCommit(commit, deps.commit)) {
      const compare = (await get(`compare/${deps.commit}...${commit}`)) as {
        ahead_by?: unknown;
        commits?: { commit?: { message?: unknown }; parents?: unknown[] }[];
      };
      const changes = (compare.commits ?? [])
        .filter((c) => (c.parents?.length ?? 1) < 2)
        .map((c) => (typeof c.commit?.message === "string" ? (c.commit.message.split("\n")[0] ?? "").trim() : ""))
        .filter(Boolean)
        .reverse()
        .slice(0, CHANGES_SHOWN);
      value = { commit, behind: typeof compare.ahead_by === "number" ? compare.ahead_by : null, changes };
    }
  } catch {
    // GitHub unreachable or the token refused: read again on the next look, nothing offered meanwhile.
    return value;
  }
  found = { key, at: now, value };
  return value;
}

async function readStatus(filesDir: string | undefined): Promise<Record<string, unknown> | null> {
  if (!filesDir) return null;
  try {
    return JSON.parse(await readFile(join(filesDir, UPDATE_FOLDER, "status"), "utf8")) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function writeStatus(filesDir: string, status: Record<string, unknown>) {
  const dir = join(filesDir, UPDATE_FOLDER);
  await mkdir(dir, { recursive: true });
  // Written whole, then moved in place: a look in between never reads half a file.
  const tmp = join(dir, `status.${process.pid}.tmp`);
  await writeFile(tmp, JSON.stringify(status));
  await rename(tmp, join(dir, "status"));
}

/** What the owner's card shows. */
export async function deployUpdateView(deps: DeployUpdateDeps): Promise<ServerUpdateView> {
  const now = (deps.now?.() ?? new Date()).getTime();
  const current = deps.commit ?? null;
  const latestFound = await branchLatest(deps);
  const latest = latestFound.commit;
  const available = latest !== null && (current === null || !sameCommit(current, latest));

  let state: UpdateState = "idle";
  let since: string | null = null;
  const status = await readStatus(deps.filesDir);
  const at = timeOf(status?.at);
  const to = typeof status?.to === "string" ? status.to : "";
  if (at !== null && now - at < 24 * 60 * 60_000) {
    since = new Date(at).toISOString();
    if (status?.state === "updating") {
      // The new server answers with the commit it was asked for: the deploy is done. Too long without it, it failed.
      if (current && to && sameCommit(current, to)) state = "done";
      else state = now - at > DEPLOY_WAIT_MS ? "failed" : "updating";
    } else if (status?.state === "failed") state = "failed";
  }
  if (state === "idle") since = null;
  return {
    current,
    latest,
    available,
    behind: available ? latestFound.behind : null,
    changes: available ? latestFound.changes : [],
    updater: Boolean(deps.filesDir),
    state,
    since,
    howTo: { guideUrl: updateGuideUrl(), command: "Easypanel › app › Deploy" },
    via: "easypanel",
  };
}

/**
 * The owner pressed the button: Easypanel's deploy webhook is called once, and the state says "updating" until the new
 * server answers with that commit. Nothing is called without a newer commit, or while a deploy is under way.
 */
export async function requestDeployUpdate(deps: DeployUpdateDeps): Promise<ServerUpdateView> {
  const view = await deployUpdateView(deps);
  if (!deps.filesDir || !view.available || !view.latest || view.state === "updating") return view;
  const now = deps.now?.() ?? new Date();
  const from = deps.commit ?? "";
  let ok = false;
  try {
    const res = await (deps.fetch ?? fetch)(deps.hookUrl, { method: "POST", signal: AbortSignal.timeout(20_000) });
    ok = res.ok;
  } catch {
    ok = false;
  }
  await writeStatus(deps.filesDir, { state: ok ? "updating" : "failed", at: now.toISOString(), from, to: view.latest });
  return deployUpdateView(deps);
}
