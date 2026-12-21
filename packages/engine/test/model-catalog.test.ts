import { afterEach, beforeEach, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import {
  type CatalogSource,
  isNewModel,
  isRetiredModel,
  listedModels,
  MODEL_CATALOG,
  modelInfo,
  resolveRetired,
  type ScannedModel,
  setScannedModels,
} from "@contobot/providers";
import {
  loadModelCatalog,
  MODEL_SCAN_EVERY_MS,
  MODEL_SCAN_RETRY_MS,
  modelScanDue,
  pickerModels,
  scanModelCatalog,
} from "../src";
import { type Fixture, setup } from "./fixtures";

const DAY = 86_400_000;
const NOW = new Date("2026-12-20T12:00:00Z");
const PRICES = { input: 2000, output: 10000, cacheRead: 200, cacheWrite: 2500 };

const model = (id: string, extra: Partial<ScannedModel> = {}): ScannedModel => ({
  id,
  label: `Model ${id}`,
  contextWindow: 750_000,
  prices: PRICES,
  ...extra,
});

/** A source that answers with `models` (every one of them listed), or fails. */
const source = (provider: CatalogSource["provider"], models: ScannedModel[] | Error): CatalogSource => ({
  provider,
  async read() {
    if (models instanceof Error) throw models;
    return { models, seen: new Set(models.map((m) => m.id)) };
  },
});

let f!: Fixture;
beforeEach(async () => {
  f = await setup();
  setScannedModels({}, {});
});
afterEach(async () => {
  setScannedModels({}, {});
  await f?.close();
});

const stored = async (id: string) =>
  (await f.db.select().from(schema.instanceModelCatalog).where(eq(schema.instanceModelCatalog.modelId, id)))[0];

test("a new model enters the catalog, carries its window and is marked New in the pickers", async () => {
  const summary = await scanModelCatalog(f.db, {
    force: true,
    now: NOW,
    sources: [source("anthropic", [model("claude-nova-6", { contextWindow: 2_000_000 })])],
  });
  expect(summary.added).toEqual(["claude-nova-6"]);
  expect(summary.providers.anthropic).toEqual({ ok: true, listed: 1 });

  // In the table, and in memory: the pickers read `listedModels`.
  expect((await stored("claude-nova-6"))?.status).toBe("active");
  expect(modelInfo("claude-nova-6")?.contextWindow).toBe(2_000_000);
  expect(listedModels().some(([id]) => id === "claude-nova-6")).toBe(true);
  expect(isNewModel("claude-nova-6", NOW.getTime())).toBe(true);
  expect(isNewModel("claude-nova-6", NOW.getTime() + 15 * DAY)).toBe(false);
  // It brings no routing choice with it: no tier, no pick for the judge.
  expect(modelInfo("claude-nova-6")?.tier).toBeUndefined();
  expect(modelInfo("claude-nova-6")?.router).toBeUndefined();
});

test("what a scan learned survives a restart, and a second scan keeps the day a model was first seen", async () => {
  const sources = [source("anthropic", [model("claude-nova-6")])];
  await scanModelCatalog(f.db, { force: true, now: NOW, sources });
  setScannedModels({}, {});
  expect(modelInfo("claude-nova-6")).toBeUndefined();

  expect(await loadModelCatalog(f.db)).toEqual({ active: 1, retired: 0 });
  expect(modelInfo("claude-nova-6")?.label).toBe("Model claude-nova-6");

  const later = new Date(NOW.getTime() + 10 * DAY);
  await scanModelCatalog(f.db, { force: true, now: later, sources });
  expect((await stored("claude-nova-6"))?.firstSeenAt.toISOString()).toBe(NOW.toISOString());
  expect(isNewModel("claude-nova-6", later.getTime())).toBe(true);
  expect(isNewModel("claude-nova-6", NOW.getTime() + 15 * DAY)).toBe(false);
});

test("a retired model with a successor moves the agents that chose it, and nothing breaks", async () => {
  await scanModelCatalog(f.db, {
    force: true,
    now: NOW,
    sources: [source("anthropic", [model("claude-old-5"), model("claude-new-6")])],
  });
  await f.db.update(schema.agents).set({ model: "claude-old-5" }).where(eq(schema.agents.id, f.agent.id));

  const later = new Date(NOW.getTime() + DAY);
  const summary = await scanModelCatalog(f.db, {
    force: true,
    now: later,
    sources: [
      source("anthropic", [
        model("claude-old-5", { retiresAt: "2026-12-21", successor: "claude-new-6" }),
        model("claude-new-6"),
      ]),
    ],
  });
  expect(summary.retired).toEqual(["claude-old-5"]);
  expect(summary.moved).toEqual([{ from: "claude-old-5", to: "claude-new-6", agents: 1 }]);

  const [agent] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, f.agent.id));
  expect(agent?.model).toBe("claude-new-6");
  expect((await stored("claude-old-5"))?.successor).toBe("claude-new-6");
  // Out of the pickers, still priced for a call in flight, and resolved to its successor.
  expect(isRetiredModel("claude-old-5")).toBe(true);
  expect(modelInfo("claude-old-5")).toBeDefined();
  expect(listedModels().some(([id]) => id === "claude-old-5")).toBe(false);
  expect(resolveRetired("claude-old-5")).toBe("claude-new-6");
});

test("a retired model with no successor is handled without an error, and its choice stays put", async () => {
  await scanModelCatalog(f.db, { force: true, now: NOW, sources: [source("anthropic", [model("claude-old-5")])] });
  await f.db.update(schema.agents).set({ model: "claude-old-5" }).where(eq(schema.agents.id, f.agent.id));

  const summary = await scanModelCatalog(f.db, {
    force: true,
    now: new Date(NOW.getTime() + DAY),
    sources: [source("anthropic", [model("claude-old-5", { retiresAt: "2026-12-20" })])],
  });
  expect(summary.retired).toEqual(["claude-old-5"]);
  expect(summary.moved).toEqual([]);
  const [agent] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, f.agent.id));
  expect(agent?.model).toBe("claude-old-5");
  expect((await stored("claude-old-5"))?.successor).toBeNull();
  expect(resolveRetired("claude-old-5")).toBe("claude-old-5");
});

test("a successor that isn't offered, or is another provider's, is dropped and no agent moves", async () => {
  await scanModelCatalog(f.db, { force: true, now: NOW, sources: [source("anthropic", [model("claude-old-5")])] });
  await f.db.update(schema.agents).set({ model: "claude-old-5" }).where(eq(schema.agents.id, f.agent.id));
  for (const successor of ["claude-ghost-9", "gpt-6.2-sol"]) {
    const summary = await scanModelCatalog(f.db, {
      force: true,
      now: new Date(NOW.getTime() + DAY),
      sources: [source("anthropic", [model("claude-old-5", { retiresAt: "2026-12-20", successor })])],
    });
    expect(summary.moved).toEqual([]);
  }
  const [agent] = await f.db.select().from(schema.agents).where(eq(schema.agents.id, f.agent.id));
  expect(agent?.model).toBe("claude-old-5");
});

test("a provider with no public list keeps its static catalog, and a failed list changes nothing", async () => {
  const before = JSON.stringify(Object.keys(MODEL_CATALOG));
  const summary = await scanModelCatalog(f.db, {
    force: true,
    now: NOW,
    sources: [source("anthropic", new Error("the list answered 503")), source("openai", [model("gpt-7")])],
  });
  // DeepSeek and MiniMax have no list to read: the summary says so, and their models are the catalog's own.
  expect(summary.withoutList).toEqual(expect.arrayContaining(["deepseek", "minimax"]));
  expect(summary.providers.anthropic).toEqual({ ok: false, error: "the list answered 503" });
  expect(summary.added).toEqual(["gpt-7"]);
  expect(modelInfo("deepseek-flash")).toBe(MODEL_CATALOG["deepseek-flash"]);
  expect(modelInfo("claude-sonnet-5-5")).toBe(MODEL_CATALOG["claude-sonnet-5-5"]);
  expect(JSON.stringify(Object.keys(MODEL_CATALOG))).toBe(before);
  // The failed provider's picker is as it was.
  expect(listedModels().filter(([id]) => id.startsWith("claude-nova")).length).toBe(0);
});

test("when every list fails nothing is learned or forgotten, and the scan is tried again in an hour", async () => {
  await scanModelCatalog(f.db, { force: true, now: NOW, sources: [source("anthropic", [model("claude-nova-6")])] });
  const down = new Date(NOW.getTime() + 5 * DAY);
  const summary = await scanModelCatalog(f.db, {
    force: true,
    now: down,
    sources: [source("anthropic", new Error("down")), source("openai", new Error("down"))],
  });
  expect(summary.added).toEqual([]);
  expect(summary.retired).toEqual([]);
  expect((await stored("claude-nova-6"))?.status).toBe("active");
  expect(await modelScanDue(f.db, new Date(down.getTime() + MODEL_SCAN_RETRY_MS - 1))).toBe(false);
  expect(await modelScanDue(f.db, new Date(down.getTime() + MODEL_SCAN_RETRY_MS))).toBe(true);
});

test("the scan runs daily: once a day only, and only one of two processes ticking together runs it", async () => {
  expect(await modelScanDue(f.db, NOW)).toBe(true);
  let reads = 0;
  const counted: CatalogSource = {
    provider: "anthropic",
    async read() {
      reads++;
      return { models: [model("claude-nova-6")], seen: new Set(["claude-nova-6"]) };
    },
  };
  const [a, b] = await Promise.all([
    scanModelCatalog(f.db, { now: NOW, sources: [counted] }),
    scanModelCatalog(f.db, { now: NOW, sources: [counted] }),
  ]);
  expect([a.ran, b.ran].sort()).toEqual([false, true]);
  expect(reads).toBe(1);

  expect(await modelScanDue(f.db, new Date(NOW.getTime() + MODEL_SCAN_EVERY_MS - 1))).toBe(false);
  const next = await scanModelCatalog(f.db, {
    now: new Date(NOW.getTime() + MODEL_SCAN_EVERY_MS - 1),
    sources: [counted],
  });
  expect(next.ran).toBe(false);
  const day = await scanModelCatalog(f.db, { now: new Date(NOW.getTime() + MODEL_SCAN_EVERY_MS), sources: [counted] });
  expect(day.ran).toBe(true);
  expect(reads).toBe(2);
  const [scan] = await f.db.select().from(schema.instanceModelScan);
  expect(scan?.results).toEqual({ anthropic: { ok: true, listed: 1 } });
});

test("a catalog model the maker retires is marked, and the catalog's own entry is never changed", async () => {
  const entry = MODEL_CATALOG["gpt-6-sol"];
  if (!entry) throw new Error("missing catalog entry");
  const summary = await scanModelCatalog(f.db, {
    force: true,
    now: NOW,
    sources: [source("openai", [model("gpt-6-sol", { retiresAt: "2026-12-20", successor: "gpt-6.2-sol" })])],
  });
  expect(summary.retired).toEqual(["gpt-6-sol"]);
  expect(summary.moved[0]?.to).toBe("gpt-6.2-sol");
  expect(isRetiredModel("gpt-6-sol")).toBe(true);
  expect(MODEL_CATALOG["gpt-6-sol"]).toBe(entry);
  expect(modelInfo("gpt-6-sol")).toBe(entry);
  expect(resolveRetired("gpt-6-sol")).toBe("gpt-6.2-sol");
  expect((await pickerModels(f.db)).some(([id]) => id === "gpt-6-sol")).toBe(false);
});

test("a row in the table that doesn't look like a model is ignored, not trusted", async () => {
  await f.db.insert(schema.instanceModelCatalog).values({
    modelId: "claude-broken-1",
    provider: "anthropic",
    info: { label: "Broken", provider: "anthropic", prices: { input: "free" } },
  });
  expect(await loadModelCatalog(f.db)).toEqual({ active: 0, retired: 0 });
  expect(modelInfo("claude-broken-1")).toBeUndefined();
});
