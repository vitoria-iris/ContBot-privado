import { describe, expect, test } from "bun:test";
import {
  CONTEXT_LIMITS,
  catalogModelOf,
  contextLimitsFor,
  contextWindowOf,
  costNanoUsd,
  createModelProviders,
  LONG_CACHE_WRITE,
  MODEL_CATALOG,
  type ModelInfo,
  maxCostNanoUsd,
  PROVIDERS,
  toolLimitOf,
} from "@contobot/providers";
import { CODING_PLANS, claudeCodeModel, isOpencodeFreeModel, speedFits } from "@contobot/providers/plans";
import { brainModelForTier } from "../src/auto-model";
import {
  brainModelId,
  brainModelOptions,
  CLAUDE_CODE_MODELS,
  defaultBrainModel,
  normalizeBrainModel,
} from "../src/brain-settings";
import { BRAIN_KINDS } from "../src/brains/types";
import { contextBudgetTokens } from "../src/context-budget";
import { CLAUDE_HARNESS, HARNESS_BLOCK_MAX_CHARS, harnessBlock, harnessFor } from "../src/harness";
import { cacheLifeMs } from "../src/prompt-cache-ttl";

/**
 * Every Claude model the catalog offers, checked against the rules each engine (harness) actually applies:
 * the work harness, the API model brain and its adapter, Claude Code, context limits, output caps, cache
 * prices and whether images and tools go through. A Claude row that falls outside a rule fails here.
 */

const ENGINE_MAX_OUTPUT = 16_000;
const ENGINE_MAX_OUTPUT_CAP = 128_000;
const CLAUDE_CACHE_MIN_TOKENS = 512;

const bareId = (id: string) => {
  const colon = id.indexOf(":");
  return colon >= 0 ? id.slice(colon + 1) : id;
};

const isClaudeCatalogModel = (id: string, model: ModelInfo) =>
  model.provider === "anthropic" || /^claude[-.]/i.test(bareId(id)) || /^Claude\b/.test(model.label);

const claudeModels = (): [string, ModelInfo][] =>
  Object.entries(MODEL_CATALOG).filter(([id, model]) => isClaudeCatalogModel(id, model));

const usage = (inputTokens: number, outputTokens: number, cacheReadTokens = 0, cacheWriteTokens = 0) => ({
  inputTokens,
  outputTokens,
  cacheReadTokens,
  cacheWriteTokens,
});

const fail = (id: string, engine: string, rule: string): never => {
  throw new Error(`${id} is outside the ${engine} engine: ${rule}`);
};

describe("Claude catalog models against each engine", () => {
  test("the catalog offers Opus 5.6 and Sonnet 5.6 with provider, prices, window and cache", () => {
    expect(MODEL_CATALOG["claude-opus-5-6"]).toMatchObject({
      provider: "anthropic",
      label: "Claude Opus 5.6",
      prices: { input: 4000, output: 20000, cacheRead: 200, cacheWrite: 5000 },
      contextWindow: 1_000_000,
      maxOutputTokens: 128_000,
    });
    expect(MODEL_CATALOG["claude-sonnet-5-6"]).toMatchObject({
      provider: "anthropic",
      label: "Claude Sonnet 5.6",
      prices: { input: 2000, output: 10000, cacheRead: 100, cacheWrite: 2500 },
      contextWindow: 1_000_000,
      maxOutputTokens: 128_000,
    });
  });

  test("Claude Code offers Opus 5.6 and Sonnet 5.6 by their ids, and keeps its aliases on what they run", () => {
    const options = brainModelOptions("claude_code");
    expect(options.map((o) => [o.value, o.modelId, o.label])).toEqual([
      ["fable", "claude-fable-5-2", "Fable 5.2"],
      ["opus", "claude-opus-5-5", "Opus 5.5"],
      ["claude-opus-5-6", "claude-opus-5-6", "Opus 5.6"],
      ["sonnet", "claude-sonnet-5-5", "Sonnet 5.5"],
      ["claude-sonnet-5-6", "claude-sonnet-5-6", "Sonnet 5.6"],
      ["haiku", "claude-haiku-5-5", "Haiku 5.5"],
    ]);
    // Saved and run as chosen; an agent on an alias, on nothing or on Automático runs what it ran.
    for (const id of ["claude-opus-5-6", "claude-sonnet-5-6"]) {
      expect(normalizeBrainModel("claude_code", id)).toBe(id);
      expect(claudeCodeModel(undefined, id)).toBe(id);
      expect(brainModelId("claude_code", id)).toBe(id);
    }
    expect(normalizeBrainModel("claude_code", "claude-sonnet-5-5")).toBe("sonnet");
    expect(defaultBrainModel("claude_code")).toBe("sonnet");
    expect(brainModelId("claude_code", "opus")).toBe("claude-opus-5-5");
    expect(brainModelId("claude_code", null)).toBe("claude-sonnet-5-5");
    expect(brainModelForTier("claude_code", "large")).toBe("opus");
    expect(brainModelForTier("claude_code", "medium")).toBe("sonnet");
  });

  test("every Claude catalog model is inside every engine's rules", () => {
    const models = claudeModels();
    expect(models.map(([id]) => id)).toEqual(expect.arrayContaining(["claude-opus-5-6", "claude-sonnet-5-6"]));
    expect(models.length).toBeGreaterThanOrEqual(7);

    const adapters = createModelProviders();

    for (const [id, model] of models) {
      const window = model.contextWindow ?? contextWindowOf(id);
      const prices = model.prices;
      const provider = PROVIDERS[model.provider];
      if (!provider) fail(id, "catalog", `provider ${model.provider} is missing`);

      // Work harness: every Claude id, alias path and routed copy reads the Claude profile on every brain.
      if (harnessFor({ model: id }).profile.id !== "claude")
        fail(id, "work harness", "does not pick the Claude profile");
      for (const brain of BRAIN_KINDS) {
        if (harnessFor({ model: id, brain }).profile.id !== "claude")
          fail(id, brain, `does not pick the Claude profile on brain ${brain}`);
      }
      if (!CLAUDE_HARNESS.matches(id)) fail(id, "work harness", "CLAUDE_HARNESS.matches is false");
      const block = harnessBlock(CLAUDE_HARNESS);
      if (!block || block.length > HARNESS_BLOCK_MAX_CHARS)
        fail(id, "work harness", "the Claude block is missing or past its size");

      // Catalog prices the gateway needs before a call: input, output, cache read and 5-minute write.
      for (const [name, value] of Object.entries(prices)) {
        if (!Number.isInteger(value) || value <= 0) fail(id, "model brain", `${name} is not a positive integer`);
      }
      if (prices.cacheRead >= prices.input) fail(id, "model brain", "cache read is not cheaper than input");
      if (prices.cacheWrite < prices.input) fail(id, "model brain", "cache write is cheaper than input");
      if (model.provider === "anthropic") {
        if (prices.cacheWrite !== Math.round(prices.input * 1.25))
          fail(id, "model brain", "5-minute cache write is not 1.25 × input");
        if (LONG_CACHE_WRITE * prices.input < prices.cacheWrite)
          fail(id, "model brain", "1-hour cache write is below the 5-minute write");
      }
      if (model.longContext) {
        const long = model.longContext.prices;
        if (long.cacheWrite !== Math.round(long.input * 1.25) && model.provider === "anthropic")
          fail(id, "model brain", "long-context 5-minute cache write is not 1.25 × input");
      }
      expect(costNanoUsd(id, usage(1_000, 0))).toBe(1_000 * prices.input);
      expect(costNanoUsd(id, usage(0, 0, 1_000))).toBe(1_000 * prices.cacheRead);
      expect(costNanoUsd(id, usage(0, 0, 0, 1_000))).toBe(1_000 * prices.cacheWrite);
      expect(maxCostNanoUsd(id, 1_000, 0, true)).toBe(
        1_000 * Math.max(prices.cacheWrite, LONG_CACHE_WRITE * prices.input),
      );

      // Context: a window the pickers and CLI sessions can use, and room for the engine's default reply.
      if (!model.contextWindow) fail(id, "context", "no contextWindow in the catalog");
      if (window < CONTEXT_LIMITS[0])
        fail(id, "Claude Code", `window ${window} is under the ${CONTEXT_LIMITS[0]} floor`);
      if (contextLimitsFor(window).length === 0) fail(id, "context", "no context limit fits the window");
      if (contextWindowOf(id) !== window) fail(id, "context", "contextWindowOf does not return the catalog window");
      const outputCap = model.maxOutputTokens ?? ENGINE_MAX_OUTPUT;
      if (outputCap <= 0 || outputCap >= window) fail(id, "model brain", "output cap does not fit the window");
      if (model.maxOutputTokens !== undefined) {
        if (model.maxOutputTokens > ENGINE_MAX_OUTPUT_CAP && model.provider === "anthropic")
          fail(
            id,
            "model brain",
            `max output ${model.maxOutputTokens} is past the engine cap ${ENGINE_MAX_OUTPUT_CAP}`,
          );
        if (Math.min(ENGINE_MAX_OUTPUT, model.maxOutputTokens) !== ENGINE_MAX_OUTPUT)
          fail(id, "model brain", "the gateway would cap the default reply below the engine default");
      }
      if (contextBudgetTokens(window, Math.min(ENGINE_MAX_OUTPUT, outputCap)) <= 0)
        fail(id, "model brain", "no input budget remains after the default reply and the margin");
      if (window < CLAUDE_CACHE_MIN_TOKENS) fail(id, "cache", "window is under Claude's minimum cacheable prompt");

      // Adapter: protocol, prompt cache, tools, images.
      const adapter = adapters[model.provider];
      if (!adapter) fail(id, "model brain", `no adapter for ${model.provider}`);
      if (model.provider === "anthropic") {
        if (provider.protocol !== "anthropic")
          fail(id, "model brain", "first-party Claude is not on the Anthropic protocol");
        if (adapter?.supportsPromptCache !== true)
          fail(id, "model brain", "the Anthropic adapter does not cache prompts");
        if (toolLimitOf(id) !== null) fail(id, "model brain", "a tool-count cap is applied to first-party Claude");
        if (cacheLifeMs(id, undefined) !== 5 * 60_000) fail(id, "cache", "5-minute cache life is not 5 minutes");
        if (cacheLifeMs(id, "1h") !== 60 * 60_000) fail(id, "cache", "1-hour cache life is not 1 hour");
        if (model.leastThinking === "off" && /opus-5-6|sonnet-5-6/.test(id))
          fail(id, "model brain", "Opus 5.6 and Sonnet 5.6 cannot turn thinking off");
        // First-party Anthropic takes images: the adapter only strips them on a compat endpoint without `images`.
        if ("compat" in provider) fail(id, "model brain", "first-party Claude is marked as a compatible endpoint");
      }
      if (model.provider === "commandcode") {
        if (provider.protocol !== "commandcode") fail(id, "Command Code", "protocol is not commandcode");
        if (!bareId(id).startsWith("claude-")) fail(id, "Command Code", "Claude is not sent on Anthropic Messages");
      }
      if (model.provider === "opendesign") {
        if (provider.protocol !== "opendesign") fail(id, "OpenDesign", "protocol is not opendesign");
      }

      // Claude Code: a first-party Claude id is a stored model; copies on other lines are not Claude Code's.
      if (model.provider === "anthropic") {
        if (claudeCodeModel(undefined, id) !== id)
          fail(id, "Claude Code", "claudeCodeModel does not keep the catalog id");
        if (normalizeBrainModel("claude_code", id) === null)
          fail(id, "Claude Code", "normalizeBrainModel refuses the catalog id");
        if (catalogModelOf(`${id}[1m]`) !== id)
          fail(id, "Claude Code", "a [1m] CLI name does not map back to the catalog");
        if (harnessFor({ model: id, brain: "claude_code" }).profile.id !== "claude")
          fail(id, "Claude Code", "the Claude Code brain does not pick the Claude harness");
      } else if (claudeCodeModel(undefined, id) !== "sonnet") {
        fail(id, "Claude Code", "a non-first-party Claude copy is accepted as a Claude Code model");
      }

      // Other computer brains: Fast mode is ChatGPT-only and Claude is never on OpenCode's free tier.
      if (speedFits({ kind: "codex", model: id }))
        fail(id, "Codex", "a Claude catalog model is listed in ChatGPT Fast mode");
      if (isOpencodeFreeModel(id)) fail(id, "OpenCode", "a Claude catalog model is treated as OpenCode free tier");
    }

    // Claude Code's aliases still resolve to catalog rows that themselves pass the Claude harness.
    for (const option of CLAUDE_CODE_MODELS) {
      const row = option.modelId ? MODEL_CATALOG[option.modelId] : undefined;
      if (row?.provider !== "anthropic")
        fail(option.value, "Claude Code", `alias ${option.value} is not mapped to a first-party catalog row`);
      if (harnessFor({ model: option.modelId, brain: "claude_code" }).profile.id !== "claude")
        fail(option.value, "Claude Code", "alias catalog id does not pick the Claude harness");
    }

    // Any Claude model offered by a coding plan resolves to a catalog row and the Claude harness.
    for (const [planId, plan] of Object.entries(CODING_PLANS)) {
      for (const m of plan.claudeCode.models) {
        if (!/^claude[-.]/i.test(m.id)) continue;
        const catalogId = catalogModelOf(m.id);
        if (!catalogId || MODEL_CATALOG[catalogId]?.provider !== "anthropic")
          fail(m.id, `plan ${planId}`, "plan Claude model is not backed by an Anthropic catalog row");
        if (harnessFor({ model: m.id, brain: "claude_code" }).profile.id !== "claude")
          fail(m.id, `plan ${planId}`, "plan Claude model does not pick the Claude harness");
      }
    }
  });
});
