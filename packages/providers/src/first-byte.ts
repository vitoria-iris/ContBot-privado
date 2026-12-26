import { AsyncLocalStorage } from "node:async_hooks";
import { type ModelProvider, ProviderError } from "./types";

/**
 * How long a provider has to send the first event of its reply (docs/adr/doug-0229-first-byte-deadline.md):
 * `quick` for OpenAI's Responses and Gemini, which say they started within seconds; `slow` for the rest, which may
 * think in silence.
 */
export const FIRST_BYTE_MS = { quick: 30_000, slow: 180_000 } as const;
/** A large request takes longer to be read: one more second per this many bytes of it. */
const BYTES_PER_EXTRA_SECOND = 32 * 1024;

/** The attempt under way, as the adapters' HTTP calls see it. */
interface Attempt {
  /** The resend: its requests go on a new connection. */
  fresh: boolean;
  /** A request of `bytes` goes out: its deadline runs from now. */
  sending(bytes: number): void;
  /** Nothing is being waited for: a failed request, before the SDK's own backoff. */
  idle(): void;
}

const attempts = new AsyncLocalStorage<Attempt>();

const sizeOf = (body: RequestInit["body"]) =>
  typeof body === "string" ? Buffer.byteLength(body) : body instanceof Uint8Array ? body.byteLength : 0;

/** `http` that runs the deadline of the attempt it is called in; outside one it is `http` itself. */
export function watchedFetch(http: typeof fetch = fetch): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const attempt = attempts.getStore();
    if (!attempt) return http(input, init);
    attempt.sending(sizeOf(init?.body));
    try {
      const res = await http(input, attempt.fresh ? { ...init, keepalive: false } : init);
      if (!res.ok) attempt.idle();
      return res;
    } catch (error) {
      attempt.idle();
      throw error;
    }
  }) as typeof fetch;
}

/**
 * A provider whose call, when nothing of a reply arrives by its deadline, is dropped and sent once more on a new
 * connection. A reply that started (`StreamOptions.onStart`) is never cut nor sent again. The adapter's HTTP goes
 * through `watchedFetch`, which starts the clock.
 */
export function withFirstByteDeadline(inner: ModelProvider, baseMs: number): ModelProvider {
  return {
    ...inner,
    async stream(request, options) {
      for (let fresh = false; ; fresh = true) {
        const late = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        let started = false;
        const idle = () => clearTimeout(timer);
        const attempt: Attempt = {
          fresh,
          sending(bytes) {
            idle();
            if (started) return;
            const extra = Math.floor(bytes / BYTES_PER_EXTRA_SECOND) * 1000;
            timer = setTimeout(() => late.abort(), baseMs + extra);
          },
          idle,
        };
        const signal = request.signal ? AbortSignal.any([request.signal, late.signal]) : late.signal;
        try {
          return await attempts.run(attempt, () =>
            inner.stream(
              { ...request, signal },
              {
                ...options,
                onStart() {
                  started = true;
                  idle();
                  options.onStart?.();
                },
              },
            ),
          );
        } catch (error) {
          if (!late.signal.aborted || started || request.signal?.aborted) throw error;
          if (fresh) throw new ProviderError("the model sent nothing before its deadline, sent twice", true, 408);
        } finally {
          idle();
        }
      }
    },
  };
}
