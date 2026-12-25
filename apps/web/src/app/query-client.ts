import { ApiError, sessionEnded } from "@contobot/client/boot";
import { LiveQueryClient } from "@contobot/client/lib/live-query-client";
import { MutationCache, QueryCache } from "@tanstack/react-query";

/**
 * Queries show their errors inline; a
 * 401 anywhere means the session ended (back to sign-in); every failed write
 * gets a toast in the person's words.
 */
export function createQueryClient(handlers: {
  onUnauthorized: () => void;
  onMutationError: (message: string) => void;
  /** A failed write in the person's words (`errorText`). */
  describeError: (error: unknown) => string | Promise<string>;
}) {
  // Suspended or signed out of this workspace (docs/adr/doug-0226-suspend-a-member.md): `me` without it says so.
  const heldHere = (error: unknown) => {
    if (error instanceof ApiError && error.code.startsWith("membership.")) {
      void client.invalidateQueries({ queryKey: ["me"] });
    }
  };
  const client: LiveQueryClient = new LiveQueryClient({
    defaultOptions: {
      queries: {
        retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
        refetchOnWindowFocus: false,
      },
    },
    queryCache: new QueryCache({
      onError: (error) => {
        if (sessionEnded(error)) handlers.onUnauthorized();
        else heldHere(error);
      },
    }),
    mutationCache: new MutationCache({
      onError: (error, _vars, _ctx, mutation) => {
        if (sessionEnded(error)) return handlers.onUnauthorized();
        heldHere(error);
        // Mutations that show their own inline error opt out with `meta: { silent: true }`.
        if (mutation.meta?.silent) return;
        void Promise.resolve(handlers.describeError(error)).then(handlers.onMutationError);
      },
    }),
  });
  return client;
}
