import { afterEach, expect, test } from "bun:test";
import {
  isNewModel,
  isRetiredModel,
  listedModels,
  MODEL_CATALOG,
  modelInfo,
  NEW_MODEL_DAYS,
  resolveRetired,
  setScannedModels,
} from "../src/catalog";
import {
  catalogSourceFor,
  publicCatalogSources,
  reconcileScan,
  type ScanResult,
  type ScanRow,
  scanSources,
} from "../src/catalog-scan";

const NOW = new Date("2026-12-20T12:00:00Z");
const DAY = 86_400_000;
const daysAgo = (n: number) => Math.floor((NOW.getTime() - n * DAY) / 1000);

/** One entry of OpenRouter's list (`GET /api/v1/models`), as it looks to a model that can be used. */
const raw = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  name: `Maker: ${id.split("/")[1]}`,
  created: daysAgo(10),
  context_length: 1_000_000,
  architecture: { output_modalities: ["text"] },
  pricing: { prompt: "0.000002", completion: "0.00001" },
  top_provider: { max_completion_tokens: 128_000 },
  supported_parameters: ["tools", "structured_outputs"],
  ...extra,
});

/** What a source says of a list: the parser through the public sources, with a fake list. */
const readOf = async (provider: string, data: unknown[]) => {
  const sources = publicCatalogSources(
    (async () => new Response(JSON.stringify({ data }))) as unknown as typeof fetch,
    () => NOW.getTime(),
  );
  const source = sources.find((s) => s.provider === provider);
  if (!source) throw new Error(`no source for ${provider}`);
  return source.read();
};

afterEach(() => setScannedModels({}, {}));

test("each maker's ids come out as the catalog writes them", async () => {
  const data = [
    raw("anthropic/claude-opus-5.5"),
    raw("openai/gpt-6.3-astra"),
    raw("google/gemini-3.8-flash"),
    raw("moonshotai/kimi-k3.1-pro"),
    raw("z-ai/glm-5.3"),
  ];
  const ids = async (provider: string) => (await readOf(provider, data)).models.map((m) => m.id);
  expect(await ids("anthropic")).toEqual(["claude-opus-5-5"]);
  expect(await ids("openai")).toEqual(["gpt-6.3-astra"]);
  expect(await ids("gemini")).toEqual(["gemini-3.8-flash"]);
  expect(await ids("moonshot")).toEqual(["kimi-k3.1-pro"]);
  expect(await ids("zai")).toEqual(["glm-5.3"]);
  for (const id of ["claude-opus-5-5", "gpt-6.3-astra", "gemini-3.8-flash", "kimi-k3.1-pro", "glm-5.3"]) {
    expect(MODEL_CATALOG[id]).toBeDefined();
  }
});

test("a model carries its window, output limit, prices and label", async () => {
  const read = await readOf("anthropic", [
    raw("anthropic/claude-nova-6", {
      name: "Anthropic: Claude Nova 6",
      context_length: 2_000_000,
      top_provider: { max_completion_tokens: 64_000 },
      pricing: { prompt: "0.000003", completion: "0.000015", input_cache_read: "0.0000003" },
    }),
  ]);
  expect(read.models).toEqual([
    {
      id: "claude-nova-6",
      label: "Claude Nova 6",
      contextWindow: 2_000_000,
      maxOutputTokens: 64_000,
      prices: { input: 3000, output: 15000, cacheRead: 300, cacheWrite: 3000 },
      createdAt: new Date(daysAgo(10) * 1000).toISOString(),
    },
  ]);
});

test("what doesn't look like a usable model is left out but still counts as listed", async () => {
  const read = await readOf("openai", [
    raw("openai/gpt-7"),
    raw("openai/gpt-7:batch"),
    raw("openai/gpt-7-pro"),
    raw("openai/gpt-image-3", { architecture: { output_modalities: ["text", "image"] } }),
    raw("openai/gpt-tiny", { context_length: 8000 }),
    raw("openai/gpt-notools", { supported_parameters: [] }),
    raw("openai/gpt-free", { pricing: {} }),
    raw("openai/gpt-old", { created: daysAgo(400) }),
    raw("anthropic/claude-other"),
  ]);
  expect(read.models.map((m) => m.id)).toEqual(["gpt-7"]);
  // The list still carries them: a model in it is never "gone".
  expect([...read.seen].sort()).toEqual(
    ["gpt-7", "gpt-7-pro", "gpt-free", "gpt-image-3", "gpt-notools", "gpt-old", "gpt-tiny"].sort(),
  );
});

test("a catalog model older than the window is still read, for its retirement", async () => {
  const read = await readOf("openai", [
    raw("openai/gpt-6-sol", { created: daysAgo(400), expiration_date: "2026-12-01" }),
  ]);
  expect(read.models.map((m) => [m.id, m.retiresAt])).toEqual([["gpt-6-sol", "2026-12-01"]]);
});

test("one request serves every source, and a list that fails fails each source with its reason", async () => {
  let asked = 0;
  const sources = publicCatalogSources(
    (async () => {
      asked++;
      return new Response("down", { status: 503 });
    }) as unknown as typeof fetch,
    () => NOW.getTime(),
  );
  const results = await scanSources(sources);
  expect(asked).toBe(1);
  expect(results.length).toBe(sources.length);
  expect(results.every((r) => !r.ok && r.error.includes("503"))).toBe(true);
});

test("a list with none of a maker's models is a broken list, not a maker that retired everything", async () => {
  await expect(readOf("zai", [raw("openai/gpt-7")])).rejects.toThrow("none of this maker's models");
});

test("providers with no public list have no source: their catalog stays as written", () => {
  expect(catalogSourceFor("deepseek")).toBe(false);
  expect(catalogSourceFor("minimax")).toBe(false);
  expect(catalogSourceFor("openrouter")).toBe(false);
  expect(catalogSourceFor("anthropic")).toBe(true);
});

// ── What a scan changes ─────────────────────────────────────────────────────

const found = (provider: ScanResult["provider"], ...ids: string[]): ScanResult => ({
  provider,
  ok: true,
  models: ids.map((id) => ({
    id,
    label: id,
    contextWindow: 500_000,
    prices: { input: 1000, output: 5000, cacheRead: 100, cacheWrite: 1000 },
  })),
  seen: new Set(ids),
});

const SONNET = MODEL_CATALOG["claude-sonnet-5-5"];
if (!SONNET) throw new Error("missing catalog fixture");

const row = (id: string, extra: Partial<ScanRow> = {}): ScanRow => ({
  id,
  provider: "anthropic",
  info: { ...SONNET, label: id, scan: { firstSeenAt: NOW.toISOString() } },
  status: "active",
  firstSeenAt: new Date(NOW.getTime() - 5 * DAY).toISOString(),
  lastSeenAt: new Date(NOW.getTime() - DAY).toISOString(),
  retiredAt: null,
  successor: null,
  ...extra,
});

test("a model the catalog lacks enters, with the window the list gave it, and is new", () => {
  const out = reconcileScan([], [found("anthropic", "claude-nova-6")], NOW);
  expect(out.added).toEqual(["claude-nova-6"]);
  const [added] = out.rows;
  expect(added?.status).toBe("active");
  expect(added?.info.contextWindow).toBe(500_000);
  // Nothing is assumed of a model nobody tried: no tier, no pick for routing, no server-side fallback.
  expect(added?.info.tier).toBeUndefined();
  expect(added?.info.router).toBeUndefined();
  expect(added?.info.cheap).toBeUndefined();
  expect(added?.info.serverSideFallback).toBe(false);

  if (!added) throw new Error("expected added row");
  setScannedModels({ "claude-nova-6": added.info });
  expect(modelInfo("claude-nova-6")?.label).toBe("claude-nova-6");
  expect(listedModels().some(([id]) => id === "claude-nova-6")).toBe(true);
  expect(isNewModel("claude-nova-6", NOW.getTime())).toBe(true);
  expect(isNewModel("claude-nova-6", NOW.getTime() + (NEW_MODEL_DAYS + 1) * DAY)).toBe(false);
  expect(isNewModel("claude-sonnet-5-5", NOW.getTime())).toBe(false);
});

test("a model first seen earlier keeps its day, so its mark ends on time", () => {
  const first = new Date(NOW.getTime() - 9 * DAY).toISOString();
  const out = reconcileScan([row("claude-nova-6", { firstSeenAt: first })], [found("anthropic", "claude-nova-6")], NOW);
  expect(out.added).toEqual([]);
  expect(out.rows[0]?.firstSeenAt).toBe(first);
  expect(out.rows[0]?.info.scan?.firstSeenAt).toBe(first);
});

test("a catalog model is never replaced by what the list says of it", () => {
  const out = reconcileScan([], [found("anthropic", "claude-sonnet-5-5")], NOW);
  expect(out.rows).toEqual([]);
  expect(out.added).toEqual([]);
});

test("a retired model with a successor moves its choices there, and keeps pricing", () => {
  const result: ScanResult = {
    provider: "anthropic",
    ok: true,
    models: [
      {
        id: "claude-old-5",
        label: "Old 5",
        contextWindow: 200_000,
        prices: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 },
        retiresAt: "2026-12-19",
        successor: "claude-new-6",
      },
      {
        id: "claude-new-6",
        label: "New 6",
        contextWindow: 500_000,
        prices: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 },
      },
    ],
    seen: new Set(["claude-old-5", "claude-new-6"]),
  };
  const out = reconcileScan([row("claude-old-5")], [result], NOW);
  expect(out.retired).toEqual(["claude-old-5"]);
  expect(out.added).toEqual(["claude-new-6"]);
  expect(out.moves).toEqual([{ from: "claude-old-5", to: "claude-new-6" }]);

  const retired = out.rows.find((r) => r.id === "claude-old-5");
  const fresh = out.rows.find((r) => r.id === "claude-new-6");
  if (!retired || !fresh) throw new Error("expected retired and fresh rows");
  setScannedModels(
    { "claude-new-6": fresh.info },
    { "claude-old-5": { ...retired.info, retired: { at: NOW.toISOString(), successor: "claude-new-6" } } },
  );
  expect(isRetiredModel("claude-old-5")).toBe(true);
  expect(resolveRetired("claude-old-5")).toBe("claude-new-6");
  // A call that already holds the old id can still be priced, but no picker lists it.
  expect(modelInfo("claude-old-5")).toBeDefined();
  expect(listedModels().some(([id]) => id === "claude-old-5")).toBe(false);
  expect(isNewModel("claude-old-5", NOW.getTime())).toBe(false);
});

test("a retired model with no successor, or one that isn't offered, moves nothing and throws nothing", () => {
  const retire = (successor?: string): ScanResult => ({
    provider: "anthropic",
    ok: true,
    models: [
      {
        id: "claude-old-5",
        label: "x",
        contextWindow: 200_000,
        prices: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 },
        retiresAt: "2026-12-01",
        ...(successor ? { successor } : {}),
      },
    ],
    seen: new Set(["claude-old-5"]),
  });
  for (const successor of [undefined, "claude-ghost-9", "gpt-6.2-sol", "claude-old-5"]) {
    const out = reconcileScan([row("claude-old-5")], [retire(successor)], NOW);
    expect(out.moves).toEqual([]);
    expect(out.rows[0]?.status).toBe("retired");
    expect(out.rows[0]?.successor).toBeNull();
  }
  setScannedModels({}, { "claude-old-5": { ...row("claude-old-5").info, retired: { at: "x" } } });
  expect(resolveRetired("claude-old-5")).toBe("claude-old-5");
});

test("a catalog model the maker retires is marked, never removed from the catalog", () => {
  const list: ScanResult = {
    provider: "openai",
    ok: true,
    models: [
      {
        id: "gpt-6-sol",
        label: "GPT-6 Sol",
        contextWindow: 1_050_000,
        prices: { input: 1, output: 1, cacheRead: 1, cacheWrite: 1 },
        retiresAt: "2026-12-20",
        successor: "gpt-6.2-sol",
      },
    ],
    seen: new Set(["gpt-6-sol"]),
  };
  const out = reconcileScan([], [list], NOW);
  expect(out.retired).toEqual(["gpt-6-sol"]);
  expect(out.moves).toEqual([{ from: "gpt-6-sol", to: "gpt-6.2-sol" }]);
  expect(out.rows[0]?.info).toBe(MODEL_CATALOG["gpt-6-sol"]);
  expect(MODEL_CATALOG["gpt-6-sol"]).toBeDefined();
});

test("a retirement date still ahead is no retirement", () => {
  const list = found("anthropic", "claude-nova-6");
  if (!list.ok || !list.models[0]) throw new Error("unreachable");
  const out = reconcileScan([], [{ ...list, models: [{ ...list.models[0], retiresAt: "2027-01-28" }] }], NOW);
  expect(out.retired).toEqual([]);
  expect(out.rows[0]?.status).toBe("active");
});

test("a model the list stops carrying is retired only after a few days", () => {
  const empty = (provider: ScanResult["provider"]): ScanResult => ({ provider, ok: true, models: [], seen: new Set() });
  const recent = row("claude-nova-6", { lastSeenAt: new Date(NOW.getTime() - DAY).toISOString() });
  expect(reconcileScan([recent], [empty("anthropic")], NOW).retired).toEqual([]);
  const stale = row("claude-nova-6", { lastSeenAt: new Date(NOW.getTime() - 4 * DAY).toISOString() });
  const out = reconcileScan([stale], [empty("anthropic")], NOW);
  expect(out.retired).toEqual(["claude-nova-6"]);
  expect(out.moves).toEqual([]);
});

test("a model that is back is restored", () => {
  const gone = row("claude-nova-6", { status: "retired", retiredAt: NOW.toISOString() });
  const out = reconcileScan([gone], [found("anthropic", "claude-nova-6")], NOW);
  expect(out.restored).toEqual(["claude-nova-6"]);
  expect(out.rows[0]?.status).toBe("active");
  expect(out.rows[0]?.retiredAt).toBeNull();
});

test("a provider whose read failed changes nothing: the stored models and the catalog stay", () => {
  const stale = row("claude-nova-6", { lastSeenAt: new Date(NOW.getTime() - 30 * DAY).toISOString() });
  const failed: ScanResult = { provider: "anthropic", ok: false, error: "down" };
  const out = reconcileScan([stale], [failed], NOW);
  expect(out).toEqual({ rows: [], added: [], retired: [], restored: [], moves: [] });
});

test("another provider's scan never touches this provider's models", () => {
  const stale = row("claude-nova-6", { lastSeenAt: new Date(NOW.getTime() - 30 * DAY).toISOString() });
  const out = reconcileScan([stale], [found("openai", "gpt-7")], NOW);
  expect(out.retired).toEqual([]);
  expect(out.added).toEqual(["gpt-7"]);
});
