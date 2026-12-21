import { endpointPricesFromUsd, endpointPricesToUsd, type listCredentials } from "@contobot/engine";
import { contextWindowOf, isRetiredModel, listedModels } from "@contobot/providers";
import type { z } from "@hono/zod-openapi";
import { iso } from "./context";
import type { EndpointModel } from "./schemas";

type ModelIn = z.infer<typeof EndpointModel>;
type CredentialRow = Awaited<ReturnType<typeof listCredentials>>[number];

export const modelIn = ({ prices, check: _check, ...m }: ModelIn) => ({
  ...m,
  ...(prices ? { prices: endpointPricesFromUsd(prices) } : {}),
});
export const modelOut = ({ prices, ...m }: NonNullable<CredentialRow["endpoint"]>["models"][number]) => ({
  ...m,
  ...(prices ? { prices: endpointPricesToUsd(prices) } : {}),
});

/**
 * The context window, in tokens, of each model a key of this provider opens: the catalog's, and what the daily scan
 * learned (docs/adr/doug-0218-daily-model-scan.md). OpenRouter's long list is left to `GET /models`: its good picks only.
 */
const contextWindowsOf = (provider: string) =>
  Object.fromEntries(
    listedModels()
      .filter(([id, m]) => m.provider === provider && m.pick !== false && !isRetiredModel(id))
      .map(([id]) => [id, contextWindowOf(id)]),
  );

/** A credential as the API shows it: dates as text, an endpoint's prices per million tokens, its models' windows. */
export const credentialOut = ({ endpoint, ...r }: CredentialRow) => ({
  ...r,
  ...(endpoint
    ? { endpoint: { ...endpoint, models: endpoint.models.map(modelOut) } }
    : { contextWindows: contextWindowsOf(r.provider) }),
  createdAt: r.createdAt.toISOString(),
  revokedAt: iso(r.revokedAt),
});
