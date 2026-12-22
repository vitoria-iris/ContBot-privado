import { MODEL_SEND_IMAGE_BYTES, sameModelImages, withModelImages } from "./model-images";
import { sizeRefusal } from "./param-refusal";
import { type ModelProvider, type ModelRequest, ProviderError } from "./types";

/** After a size refusal, pictures go once more at half the usual target. */
const SIZE_RETRY_BYTES = Math.floor(MODEL_SEND_IMAGE_BYTES / 2);

const tooLarge = (error: ProviderError) =>
  new ProviderError(
    "the provider refused the request because it was too large",
    false,
    error.status ?? 413,
    error.partial,
    error.said ?? error.message,
  );

/**
 * A provider that shrinks pictures before the call and, when the provider refuses the payload for its size, tries
 * once with smaller pictures (docs/adr/doug-0220-tolerant-provider-send.md). The same request is never sent again.
 */
export function withTolerantProvider(inner: ModelProvider): ModelProvider {
  return {
    id: inner.id,
    ...(inner.supportsPromptCache ? { supportsPromptCache: true as const } : {}),
    async stream(request, options) {
      const prepared = await withModelImages(request);
      try {
        return await inner.stream(prepared, options);
      } catch (error) {
        if (!(error instanceof ProviderError) || !sizeRefusal(error)) throw error;
        const smaller = await withModelImages(prepared, SIZE_RETRY_BYTES);
        if (sameModelImages(prepared, smaller)) throw tooLarge(error);
        try {
          return await inner.stream(smaller, options);
        } catch (again) {
          if (again instanceof ProviderError && sizeRefusal(again)) throw tooLarge(again);
          throw again;
        }
      }
    },
    ...(inner.countTokens
      ? {
          async countTokens(request: ModelRequest, options: Parameters<NonNullable<ModelProvider["countTokens"]>>[1]) {
            const count = inner.countTokens;
            if (!count) throw new Error("countTokens missing");
            return count(await withModelImages(request), options);
          },
        }
      : {}),
  };
}
