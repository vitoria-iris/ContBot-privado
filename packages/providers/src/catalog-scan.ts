import { MODEL_CATALOG, type ModelInfo, type ProviderId } from "./catalog";
import { ATTRIBUTION, OPENROUTER_API, pricingOf } from "./openrouter";

/**
 * The daily scan of the makers' public model lists (docs/adr/doug-0217-daily-model-scan.md): which models exist, how
 * big their windows are and which ones the makers retire. Pure: this file reads a list and decides; the engine
 * (`packages/engine/src/model-catalog.ts`) keeps the answer in the database.
 *
 * Only OpenRouter publishes a list without a key. Each maker's own list (`/v1/models`) answers 401 or 403 without
 * one, and one workspace's key is never used to learn about another's. So a source here is OpenRouter's public list
 * read for one maker's models, with their ids written as the maker's own API names them. A provider with no source
 * (`catalogSourceFor` is null) keeps the static catalog in `catalog.ts`, which a failed scan keeps too.
 */

/** A model as a source saw it. */
export interface ScannedModel {
  /** The id the provider's own API takes. */
  id: string;
  label: string;
  contextWindow: number;
  maxOutputTokens?: number;
  prices: ModelInfo["prices"];
  longContext?: ModelInfo["longContext"];
  /** It takes a reasoning effort (read only for OpenAI's models, the ones that flag is for). */
  reasoning?: boolean;
  /** It can't follow an `outputSchema`. */
  structuredOutput?: false;
  /** When the maker published it (ISO). */
  createdAt?: string;
  /** The day (ISO, UTC) the maker stops serving it, once it said so. */
  retiresAt?: string;
  /** The model the maker names in its place, when its list says one. */
  successor?: string;
}

/** What a source read: its usable models, and every id the list carries, usable here or not. */
export interface SourceRead {
  models: ScannedModel[];
  /** The list still carries these: a model in it is not gone, even when this server can't use it. */
  seen: ReadonlySet<string>;
}

export interface CatalogSource {
  provider: ProviderId;
  read(): Promise<SourceRead>;
}

export type ScanResult =
  | { provider: ProviderId; ok: true; models: ScannedModel[]; seen: ReadonlySet<string> }
  | { provider: ProviderId; ok: false; error: string };

/** Reads every source, each alone: one that fails never stops the others, and says why. */
export async function scanSources(sources: readonly CatalogSource[]): Promise<ScanResult[]> {
  return Promise.all(
    sources.map(async (source): Promise<ScanResult> => {
      try {
        const read = await source.read();
        return { provider: source.provider, ok: true, models: read.models, seen: read.seen };
      } catch (e) {
        return { provider: source.provider, ok: false, error: e instanceof Error ? e.message.slice(0, 200) : "failed" };
      }
    }),
  );
}

// ── OpenRouter's public list, read for each maker ───────────────────────────

/**
 * A maker's models in OpenRouter's list, and how its API writes their ids. The mapping is held to the catalog by
 * `catalog-scan.test.ts`: every catalog model of the maker that the list carries comes out under its catalog id.
 * DeepSeek and MiniMax are left out on purpose: their API ids (`deepseek-flash`, `MiniMax-M3`) aren't the list's
 * slugs (`deepseek-v4.1-flash-1214`, `minimax-m3`), so no id could be told apart from a wrong one.
 */
const MAKERS: readonly {
  provider: ProviderId;
  maker: string;
  idOf: (slug: string) => string;
  /** Variants of a model that another API serves (OpenAI's `-pro` is Responses-only): never taken as a model. */
  skip?: RegExp;
}[] = [
  { provider: "anthropic", maker: "anthropic", idOf: (slug) => slug.replace(/\./g, "-") },
  {
    provider: "openai",
    maker: "openai",
    idOf: (slug) => slug,
    skip: /-(pro|cyber|codex|audio|realtime|image|search|transcribe|tts|deep-research)(-|$)/,
  },
  { provider: "gemini", maker: "google", idOf: (slug) => slug, skip: /(preview|-exp|-live|-tts|-image)/ },
  { provider: "moonshot", maker: "moonshotai", idOf: (slug) => slug },
  { provider: "zai", maker: "z-ai", idOf: (slug) => slug },
];

/** The providers a source exists for. */
export const SCANNED_PROVIDERS: readonly ProviderId[] = MAKERS.map((m) => m.provider);

/** A model older than this when first seen is not "new": the scan doesn't bring in a maker's whole history. */
export const ADD_WITHIN_DAYS = 180;
const MIN_CONTEXT = 32_000;
const MAX_PER_MAKER = 500;
const MAX_LIST_BYTES = 20_000_000;
const ID = /^[a-z0-9][a-z0-9._-]{0,99}$/i;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);

/** "Anthropic: Claude Opus 5.5" is "Claude Opus 5.5": the pickers group by provider already. */
const labelOf = (name: string) => name.trim().replace(/^[^:]{1,40}:\s+/, "");

/**
 * One maker's models out of OpenRouter's list body (`GET /api/v1/models`). The list is outside data: a model that
 * doesn't look right (an odd id or name, a window under 32K, no tools, an answer that isn't text only, no sane
 * price) is left out of `models` but stays in `seen`, because the maker still lists it. Variants (`:batch`),
 * aliases (`~`) and models published more than `ADD_WITHIN_DAYS` ago are never added; the catalog's own ids are
 * always read, for their retirement.
 */
export function parseMakerModels(body: unknown, maker: (typeof MAKERS)[number], now = Date.now()): SourceRead {
  const data = obj(body)?.data;
  const models: ScannedModel[] = [];
  const seen = new Set<string>();
  const prefix = `${maker.maker}/`;
  for (const item of Array.isArray(data) ? data : []) {
    const m = obj(item);
    const full = m?.id;
    if (!m || typeof full !== "string" || !full.startsWith(prefix) || full.includes(":")) continue;
    const slug = full.slice(prefix.length);
    if (!ID.test(slug)) continue;
    const id = maker.idOf(slug);
    seen.add(id);
    if (models.length >= MAX_PER_MAKER) continue;
    const { name, context_length: window } = m;
    if (typeof name !== "string" || !name.trim() || name.length > 120) continue;
    if (typeof window !== "number" || !Number.isInteger(window) || window < MIN_CONTEXT) continue;
    if (!strings(m.supported_parameters).includes("tools")) continue;
    const outputs = strings(obj(m.architecture)?.output_modalities);
    if (outputs.length === 0 || outputs.some((o) => o !== "text")) continue;
    const pricing = pricingOf(m);
    if (!pricing) continue;
    const created =
      typeof m.created === "number" && m.created > 0 ? new Date(m.created * 1000).toISOString() : undefined;
    const inCatalog = Object.hasOwn(MODEL_CATALOG, id);
    if (!inCatalog) {
      if (maker.skip?.test(id)) continue;
      if (created && now - Date.parse(created) > ADD_WITHIN_DAYS * 86_400_000) continue;
    }
    const maxOut = obj(m.top_provider)?.max_completion_tokens;
    const params = strings(m.supported_parameters);
    const expires =
      typeof m.expiration_date === "string" && DAY.test(m.expiration_date) ? m.expiration_date : undefined;
    models.push({
      id,
      label: labelOf(name),
      contextWindow: window,
      ...(typeof maxOut === "number" && Number.isInteger(maxOut) && maxOut > 0 ? { maxOutputTokens: maxOut } : {}),
      prices: pricing.prices,
      ...(pricing.longContext ? { longContext: pricing.longContext } : {}),
      ...(maker.provider === "openai" && params.includes("reasoning_effort") ? { reasoning: true } : {}),
      ...(params.includes("structured_outputs") ? {} : { structuredOutput: false as const }),
      ...(created ? { createdAt: created } : {}),
      ...(expires ? { retiresAt: expires } : {}),
    });
  }
  return { models, seen };
}

/**
 * The sources over OpenRouter's public list: one read of the list for all of them, started by the first source that
 * asks and shared by the rest, so a scan makes one request. A failed read fails each source with the same reason.
 */
export function publicCatalogSources(f: typeof fetch = fetch, now = () => Date.now()): CatalogSource[] {
  let list: Promise<unknown> | undefined;
  const read = () =>
    (list ??= (async () => {
      const res = await f(`${OPENROUTER_API}/models?limit=1000`, {
        headers: ATTRIBUTION,
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`the list answered ${res.status}`);
      // It is outside data: far more than its few MB is not the list.
      if (Number(res.headers.get("content-length")) > MAX_LIST_BYTES) throw new Error("the list is too big");
      const text = await res.text();
      if (text.length > MAX_LIST_BYTES) throw new Error("the list is too big");
      return JSON.parse(text) as unknown;
    })());
  return MAKERS.map((maker) => ({
    provider: maker.provider,
    async read() {
      const parsed = parseMakerModels(await read(), maker, now());
      // An answer with nothing of the maker in it is a list that broke, not a maker that retired everything.
      if (parsed.seen.size === 0) throw new Error("the list had none of this maker's models");
      return parsed;
    },
  }));
}

/** Whether a source exists for the provider: without one, the static catalog is all there is. */
export const catalogSourceFor = (provider: ProviderId) => SCANNED_PROVIDERS.includes(provider);

// ── What a scan changes ─────────────────────────────────────────────────────

/** A model the scan keeps, as the database stores it. */
export interface ScanRow {
  id: string;
  provider: ProviderId;
  /** The model as the catalog holds it. For a retired catalog model this is the catalog's own entry. */
  info: ModelInfo;
  status: "active" | "retired";
  firstSeenAt: string;
  lastSeenAt: string;
  retiredAt: string | null;
  /** The model its choices move to, kept only when it is one this server can price and the same provider's. */
  successor: string | null;
}

export interface Reconciled {
  /** Every row to write: new, changed or seen again. */
  rows: ScanRow[];
  added: string[];
  retired: string[];
  /** Catalog and scanned models that came back after being retired. */
  restored: string[];
  /** Choices to move: a retired model and the one in its place. */
  moves: { from: string; to: string }[];
}

/** A scanned model that a list stops carrying for this long is taken as retired (a day's hiccup isn't). */
export const ABSENT_RETIRES_AFTER_DAYS = 3;

const infoOf = (m: ScannedModel, provider: ProviderId, firstSeenAt: string): ModelInfo => ({
  provider,
  label: m.label,
  prices: m.prices,
  ...(m.longContext ? { longContext: m.longContext } : {}),
  contextWindow: m.contextWindow,
  ...(m.maxOutputTokens ? { maxOutputTokens: m.maxOutputTokens } : {}),
  // Nothing is assumed of a model we haven't tried: no tier, no pick for routing, no fallback.
  serverSideFallback: false,
  ...(m.reasoning ? { reasoning: true } : {}),
  ...(m.structuredOutput === false ? { structuredOutput: false as const } : {}),
  scan: { firstSeenAt, ...(m.createdAt ? { createdAt: m.createdAt } : {}) },
});

/**
 * Decides what a scan changes, from what was stored and what each source read. A provider whose read failed (or that
 * has no source) changes nothing. Per provider that answered:
 * - a model the catalog doesn't have enters as active, and is "new" for `NEW_MODEL_DAYS` from the day it is first seen;
 * - a model the list says is retired by today (a catalog model too) is retired, with the successor the list named;
 * - a model stored active that the list stopped carrying for `ABSENT_RETIRES_AFTER_DAYS` is retired, with no successor;
 * - a retired model the list carries again is restored.
 * A successor counts only when it is a model of the same provider that is offered and not itself retired.
 */
export function reconcileScan(
  stored: readonly ScanRow[],
  results: readonly ScanResult[],
  now = new Date(),
): Reconciled {
  const at = now.toISOString();
  const byId = new Map(stored.map((r) => [r.id, r]));
  const changed = new Map<string, ScanRow>();
  const added: string[] = [];
  const retired: string[] = [];
  const restored: string[] = [];

  for (const result of results) {
    if (!result.ok) continue;
    const { provider } = result;
    for (const m of result.models) {
      const prev = byId.get(m.id);
      const inCatalog = Object.hasOwn(MODEL_CATALOG, m.id);
      const gone = m.retiresAt !== undefined && Date.parse(`${m.retiresAt}T00:00:00Z`) <= now.getTime();
      const base = inCatalog ? MODEL_CATALOG[m.id] : undefined;
      const info = base ?? infoOf(m, provider, prev?.firstSeenAt ?? at);
      const row = (status: ScanRow["status"]): ScanRow => ({
        id: m.id,
        provider,
        info,
        status,
        firstSeenAt: prev?.firstSeenAt ?? at,
        lastSeenAt: at,
        retiredAt: status === "retired" ? (prev?.retiredAt ?? at) : null,
        successor: status === "retired" ? (m.successor ?? null) : null,
      });
      if (gone) {
        if (prev?.status !== "retired") retired.push(m.id);
        changed.set(m.id, row("retired"));
      } else if (inCatalog) {
        // A catalog model stays as the catalog says; only coming back from a retirement is news.
        if (prev?.status === "retired") {
          restored.push(m.id);
          changed.set(m.id, row("active"));
        }
      } else {
        if (!prev) added.push(m.id);
        else if (prev.status === "retired") restored.push(m.id);
        changed.set(m.id, row("active"));
      }
    }
    for (const prev of stored) {
      if (prev.provider !== provider || prev.status !== "active" || result.seen.has(prev.id)) continue;
      if (now.getTime() - Date.parse(prev.lastSeenAt) < ABSENT_RETIRES_AFTER_DAYS * 86_400_000) continue;
      retired.push(prev.id);
      changed.set(prev.id, { ...prev, status: "retired", retiredAt: at, successor: null });
    }
  }

  const current = (id: string) => changed.get(id) ?? byId.get(id);
  const offered = (id: string, provider: ProviderId) => {
    const row = current(id);
    if (row) return row.provider === provider && row.status === "active";
    return Object.hasOwn(MODEL_CATALOG, id) && MODEL_CATALOG[id]?.provider === provider;
  };
  const moves: Reconciled["moves"] = [];
  for (const row of changed.values()) {
    if (row.status !== "retired") continue;
    if (row.successor && row.successor !== row.id && offered(row.successor, row.provider)) {
      moves.push({ from: row.id, to: row.successor });
    } else row.successor = null;
  }
  return { rows: [...changed.values()], added, retired, restored, moves };
}
