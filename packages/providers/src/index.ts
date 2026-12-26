import { createAnthropicProvider } from "./anthropic";
import { PROVIDERS, type ProviderInfo } from "./catalog";
import { createCommandCodeProvider } from "./commandcode";
import { createCustomProvider } from "./custom";
import { FIRST_BYTE_MS, withFirstByteDeadline } from "./first-byte";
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
export * from "./first-byte";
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
 * Every adapter drops and sends once more a call with no reply by its deadline (docs/adr/doug-0229-first-byte-deadline.md).
 */
export function createModelProviders(
  options: { endpointFetch?: typeof fetch; version?: string; endpointMaxRetries?: number; fetch?: typeof fetch } = {},
): Record<string, ModelProvider> {
  const catalogFetch = tolerantFetch(options.fetch);
  const adapter = (id: string, p: ProviderInfo): ModelProvider => {
    if (p.protocol === "custom")
      return createCustomProvider({
        fetch: options.endpointFetch,
        version: options.version,
        maxRetries: options.endpointMaxRetries,
      });
    return withTolerantProvider(
      p.protocol === "chat"
        ? createOpenRouterProvider({ compatible: { id, baseURL: p.baseURL ?? "" }, fetch: catalogFetch })
        : p.protocol === "openai"
          ? createOpenAIProvider({ fetch: catalogFetch })
          : p.protocol === "gemini"
            ? createGeminiProvider({ fetch: catalogFetch })
            : p.protocol === "openrouter"
              ? createOpenRouterProvider({ fetch: catalogFetch })
              : p.protocol === "commandcode"
                ? createCommandCodeProvider({ fetch: catalogFetch })
                : p.protocol === "opendesign"
                  ? createOpenDesignProvider({ fetch: catalogFetch })
                  : createAnthropicProvider({ id, baseURL: p.baseURL, compat: p.compat, fetch: catalogFetch }),
    );
  };
  return Object.fromEntries(
    (Object.entries(PROVIDERS) as [string, ProviderInfo][]).map(([id, p]) => {
      const quick = p.protocol === "openai" || p.protocol === "gemini";
      return [id, withFirstByteDeadline(adapter(id, p), quick ? FIRST_BYTE_MS.quick : FIRST_BYTE_MS.slow)];
    }),
  );
}
export * from "./bytes";
