import { and, type Database, eq, isNull, lte, or, schema, sql } from "@contobot/db";
import {
  type CatalogSource,
  catalogSourceFor,
  MODEL_CATALOG,
  type ModelInfo,
  type ProviderId,
  publicCatalogSources,
  reconcileScan,
  type ScanResult,
  type ScanRow,
  scanSources,
  setScannedModels,
} from "@contobot/providers";
import { caches } from "./cache";

/**
 * The daily scan of the makers' public model lists (docs/adr/doug-0218-daily-model-scan.md): new models enter the
 * pickers (marked "New" for `NEW_MODEL_DAYS`), a model a maker retires leaves them and its choices move to the model
 * the list named in its place, and each model carries the window its list gave. What a scan learns is kept in
 * `instance_model_catalog`, so a restart or a down list changes nothing; the static catalog in `catalog.ts` is what
 * every failed scan, and every provider with no public list, keeps.
 */

/** A scan is due when this long has passed since the last. */
export const MODEL_SCAN_EVERY_MS = 24 * 60 * 60_000;
/** When every list failed, the scan is due again after this: a day's wait would leave the lists unread for two. */
export const MODEL_SCAN_RETRY_MS = 60 * 60_000;

const infoOf = (row: typeof schema.instanceModelCatalog.$inferSelect): ModelInfo | null => {
  const v = row.info as Partial<ModelInfo> | null;
  const p = v?.prices;
  const ok = (n: unknown) => typeof n === "number" && Number.isFinite(n) && n >= 0;
  if (!v || typeof v.label !== "string" || typeof v.provider !== "string") return null;
  if (!p || !ok(p.input) || !ok(p.output) || !ok(p.cacheRead) || !ok(p.cacheWrite)) return null;
  // The columns are the truth for these two: the copy inside `info` could be stale.
  return {
    ...(v as ModelInfo),
    scan: { ...v.scan, firstSeenAt: row.firstSeenAt.toISOString() },
  };
};

/**
 * Reads what scans learned from the database into this process. Safe to repeat: the server does it at boot and the
 * workers after each tick, so a replica that did not run the scan catches up within the hour.
 */
export async function loadModelCatalog(db: Database): Promise<{ active: number; retired: number }> {
  const rows = await db.select().from(schema.instanceModelCatalog);
  const active: Record<string, ModelInfo> = {};
  const retired: Record<string, ModelInfo> = {};
  for (const row of rows) {
    const inCatalog = Object.hasOwn(MODEL_CATALOG, row.modelId);
    const info = inCatalog ? MODEL_CATALOG[row.modelId] : infoOf(row);
    if (!info) continue;
    if (row.status === "retired") {
      retired[row.modelId] = {
        ...info,
        retired: {
          at: (row.retiredAt ?? row.lastSeenAt).toISOString(),
          ...(row.successor ? { successor: row.successor } : {}),
        },
      };
    } else if (!inCatalog) active[row.modelId] = info;
  }
  setScannedModels(active, retired);
  return { active: Object.keys(active).length, retired: Object.keys(retired).length };
}

/** What a scan did. */
export interface ModelScanSummary {
  ran: boolean;
  /** Each provider that has a public list: how many of its models the list carried, or why it failed. */
  providers: Partial<Record<ProviderId, { ok: true; listed: number } | { ok: false; error: string }>>;
  /** Providers with no public list: the static catalog is all they have. */
  withoutList: ProviderId[];
  added: string[];
  retired: string[];
  restored: string[];
  /** Choices moved to a successor, with how many agents each move changed. */
  moved: { from: string; to: string; agents: number }[];
}

/** The providers the catalog has models of but no public list covers (DeepSeek, MiniMax…): static catalog only. */
const withoutList = () =>
  [...new Set(Object.values(MODEL_CATALOG).map((m) => m.provider))].filter((p) => !catalogSourceFor(p));

const empty = (ran: boolean): ModelScanSummary => ({
  ran,
  providers: {},
  withoutList: withoutList(),
  added: [],
  retired: [],
  restored: [],
  moved: [],
});

/** Whether a scan is due: never run, or a day (or the retry wait, after a scan that read nothing) has passed. */
export async function modelScanDue(db: Database, now = new Date()): Promise<boolean> {
  const [row] = await db.select().from(schema.instanceModelScan).where(eq(schema.instanceModelScan.id, 1));
  return !row?.scannedAt || now.getTime() - row.scannedAt.getTime() >= MODEL_SCAN_EVERY_MS;
}

/** Takes the scan for this process: one UPDATE, so of several replicas ticking at once only one reads the lists. */
async function claimScan(db: Database, now: Date): Promise<boolean> {
  await db.insert(schema.instanceModelScan).values({ id: 1 }).onConflictDoNothing();
  const due = new Date(now.getTime() - MODEL_SCAN_EVERY_MS);
  const claimed = await db
    .update(schema.instanceModelScan)
    .set({ scannedAt: now })
    .where(
      and(
        eq(schema.instanceModelScan.id, 1),
        or(isNull(schema.instanceModelScan.scannedAt), lte(schema.instanceModelScan.scannedAt, due)),
      ),
    )
    .returning({ id: schema.instanceModelScan.id });
  return claimed.length > 0;
}

function storedRows(rows: (typeof schema.instanceModelCatalog.$inferSelect)[]): ScanRow[] {
  return rows.flatMap((row): ScanRow[] => {
    const info = Object.hasOwn(MODEL_CATALOG, row.modelId) ? MODEL_CATALOG[row.modelId] : infoOf(row);
    if (!info) return [];
    return [
      {
        id: row.modelId,
        provider: row.provider as ProviderId,
        info,
        status: row.status === "retired" ? "retired" : "active",
        firstSeenAt: row.firstSeenAt.toISOString(),
        lastSeenAt: row.lastSeenAt.toISOString(),
        retiredAt: row.retiredAt?.toISOString() ?? null,
        successor: row.successor,
      },
    ];
  });
}

/**
 * Scans the public lists and keeps what they say: new models in, retired ones out with their choices moved, the rest
 * as it was. Runs when due (once a day, one replica), or at once with `force` (a test, a person asking). A list that
 * fails or has no source changes nothing for its provider. Never throws for a list: the summary says what failed.
 */
export async function scanModelCatalog(
  db: Database,
  opts: { fetch?: typeof fetch; sources?: readonly CatalogSource[]; now?: Date; force?: boolean } = {},
): Promise<ModelScanSummary> {
  const now = opts.now ?? new Date();
  if (!opts.force && !(await claimScan(db, now))) return empty(false);
  const sources = opts.sources ?? publicCatalogSources(opts.fetch ?? fetch, () => now.getTime());
  const results = await scanSources(sources);

  const summary = empty(true);
  for (const r of results) {
    summary.providers[r.provider] = r.ok ? { ok: true, listed: r.seen.size } : { ok: false, error: r.error };
  }

  const answered = results.filter((r): r is Extract<ScanResult, { ok: true }> => r.ok);
  if (answered.length === 0) {
    // Nothing to learn, and nothing to forget: try again soon instead of in a day.
    await recordScan(db, summary, new Date(now.getTime() - (MODEL_SCAN_EVERY_MS - MODEL_SCAN_RETRY_MS)));
    return summary;
  }

  const moved: ModelScanSummary["moved"] = [];
  await db.transaction(async (tx) => {
    const stored = storedRows(await tx.select().from(schema.instanceModelCatalog));
    const out = reconcileScan(stored, results, now);
    for (const r of out.rows) {
      const values = {
        modelId: r.id,
        provider: r.provider,
        info: r.info,
        status: r.status,
        firstSeenAt: new Date(r.firstSeenAt),
        lastSeenAt: new Date(r.lastSeenAt),
        retiredAt: r.retiredAt ? new Date(r.retiredAt) : null,
        successor: r.successor,
      };
      await tx
        .insert(schema.instanceModelCatalog)
        .values(values)
        .onConflictDoUpdate({
          target: schema.instanceModelCatalog.modelId,
          // `firstSeenAt` is the day it was first seen: never moved by a later scan.
          set: { ...values, firstSeenAt: sql`${schema.instanceModelCatalog.firstSeenAt}` },
        });
    }
    for (const move of out.moves) {
      const changed = await tx
        .update(schema.agents)
        .set({ model: move.to })
        .where(eq(schema.agents.model, move.from))
        .returning({ id: schema.agents.id, orgId: schema.agents.orgId });
      for (const a of changed) {
        caches.agents.delete(`${a.orgId}:${a.id}`);
        caches.agents.delete(`${a.orgId}:team`);
      }
      moved.push({ ...move, agents: changed.length });
    }
    summary.added = out.added;
    summary.retired = out.retired;
    summary.restored = out.restored;
    summary.moved = moved;
  });

  await recordScan(db, summary, now);
  await loadModelCatalog(db);
  return summary;
}

async function recordScan(db: Database, summary: ModelScanSummary, at: Date) {
  const values = { id: 1, scannedAt: at, results: summary.providers };
  await db
    .insert(schema.instanceModelScan)
    .values(values)
    .onConflictDoUpdate({ target: schema.instanceModelScan.id, set: { scannedAt: at, results: summary.providers } });
}
