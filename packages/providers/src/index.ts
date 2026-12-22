import { createAnthropicProvider } from "./anthropic";
import { PROVIDERS, type ProviderInfo } from "./catalog";
import { createCommandCodeProvider } from "./commandcode";
import { createCustomProvider } from "./custom";
import { createGeminiProvider } from "./gemini";
import { createOpenAIProvider } from "./openai";
import { createOpenDesignProvider } from "./opendesign";
import { createOpenRouterProvider } from "./openrouter";
import { withTolerantProvider } from "./tolerant";
import { tolerantFetch } from "./tolerant-fetch";
import type { ModelProvider } from "./types";

export * from "./anthropic";
export * from "./catalog";
export * from "./catalog-scan";
export * from "./commandcode";
export * from "./context-limits";
export * from "./custom";
export * from "./embeddings";
export * from "./gemini";
export * from "./key-check";
export * from "./model-images";
export * from "./openai";
export * from "./opendesign";
export * from "./openrouter";
export * from "./param-refusal";
export * from "./plan-prices";
export * from "./tolerant";
export * from "./tolerant-fetch";
export * from "./tool-limits";
export * from "./types";

/**
 * One adapter per entry of `PROVIDERS`, by the protocol it speaks: the server's defaults (modules may replace any).
 * `endpointFetch`: how calls reach workspaces' own endpoints (the server's guarded fetch on agentes.chat Cloud);
 * `version`: this server's, in the User-Agent an endpoint that asks for one gets.
 * `endpointMaxRetries`: extra tries of a workspace endpoint on a transient failure (network, 5xx, 429); default 2.
 * Catalog adapters shrink pictures and drop a refused parameter once (docs/adr/doug-0220-tolerant-provider-send.md).
 */
export function createModelProviders(
  options: { endpointFetch?: typeof fetch; version?: string; endpointMaxRetries?: number; fetch?: typeof fetch } = {},
): Record<string, ModelProvider> {
  const catalogFetch = tolerantFetch(options.fetch);
  const wrap = (provider: ModelProvider) => withTolerantProvider(provider);
  return Object.fromEntries(
    (Object.entries(PROVIDERS) as [string, ProviderInfo][]).map(([id, p]) => [
      id,
      p.protocol === "chat"
        ? wrap(createOpenRouterProvider({ compatible: { id, baseURL: p.baseURL ?? "" }, fetch: catalogFetch }))
        : p.protocol === "custom"
          ? createCustomProvider({
              fetch: options.endpointFetch,
              version: options.version,
              maxRetries: options.endpointMaxRetries,
            })
          : p.protocol === "openai"
            ? wrap(createOpenAIProvider({ fetch: catalogFetch }))
            : p.protocol === "gemini"
              ? wrap(createGeminiProvider({ fetch: catalogFetch }))
              : p.protocol === "openrouter"
                ? wrap(createOpenRouterProvider({ fetch: catalogFetch }))
                : p.protocol === "commandcode"
                  ? wrap(createCommandCodeProvider({ fetch: catalogFetch }))
                  : p.protocol === "opendesign"
                    ? wrap(createOpenDesignProvider({ fetch: catalogFetch }))
                    : wrap(createAnthropicProvider({ id, baseURL: p.baseURL, compat: p.compat, fetch: catalogFetch })),
    ]),
  );
}
export * from "./bytes";
