import type { ProviderError } from "./types";

/** Fields a request can't go without: a refusal that names one of them is the call's own failure. */
const KEEP = new Set([
  "model",
  "messages",
  "input",
  "contents",
  "stream",
  "max_tokens",
  "max_output_tokens",
  "max_completion_tokens",
]);

/**
 * The Chat Completions effort retry already maps `reasoning_effort` to a value the endpoint takes
 * (`effortRefusal` in `openrouter.ts`). Dropping it here would skip that mapping.
 */
const HANDLED_ELSEWHERE = new Set(["reasoning_effort"]);

const NAMED = [
  /unknown parameter[:\s]+['"`]?([a-zA-Z0-9_.]+)/i,
  /unrecognized request argument(?: supplied)?[:\s]+['"`]?([a-zA-Z0-9_.]+)/i,
  /unexpected keyword argument ['"`]?([a-zA-Z0-9_.]+)/i,
  /extra inputs are not permitted[:\s]+['"`]?([a-zA-Z0-9_.]+)/i,
  /['"`]([a-zA-Z0-9_.]+)['"`]\s+(?:is|was) (?:an? )?(?:unknown|unexpected|unsupported|not (?:supported|allowed|permitted))/i,
  /(?:unsupported|unknown|unexpected) (?:parameter|argument|field|property)[:\s]+['"`]?([a-zA-Z0-9_.]+)/i,
  /parameter ['"`]?([a-zA-Z0-9_.]+)['"`]? is not supported/i,
  /['"`]?([a-zA-Z0-9_.]+)['"`]?\s*:\s*extra inputs are not permitted/i,
  /unknown field ['"`]?([a-zA-Z0-9_.]+)/i,
];

const SIZE =
  /payload too large|request (?:entity )?too large|content too large|request too large|image.{0,40}(?:too large|exceed)|(?:payload|request|body|file|image).{0,30}too large|too large.{0,30}(?:payload|request|body|image|file)/i;

const wordsOf = (status: number | undefined, text: string) => `${status ?? ""} ${text}`.slice(0, 4000);

/**
 * The request parameter a 400/422 named as unknown or unsupported, or null when the refusal is about something else
 * (docs/adr/doug-0220-tolerant-provider-send.md).
 */
export function refusedParameter(status: number | undefined, text: string): string | null {
  if (status !== 400 && status !== 422) return null;
  const words = text.slice(0, 2000);
  // The value refused (`'medium' is not supported`) is not a field to drop: the effort mapping handles it.
  if (/reasoning_effort/i.test(words)) return null;
  for (const pattern of NAMED) {
    const name = pattern.exec(words)?.[1]?.replace(/^['"`]|['"`]$/g, "");
    if (!name) continue;
    const key = name.split(".")[0] ?? name;
    if (KEEP.has(name) || KEEP.has(key) || HANDLED_ELSEWHERE.has(name) || HANDLED_ELSEWHERE.has(key)) return null;
    return name;
  }
  return null;
}

/** The provider refused the call for the size of the payload or of a picture, before anything streamed. */
export function sizeRefusal(
  error: Pick<ProviderError, "status" | "message" | "said" | "partial"> | { status?: number; text: string },
): boolean {
  if ("partial" in error && error.partial) return false;
  const status = error.status;
  if (status === 413) return true;
  if (status !== undefined && status !== 400 && status !== 422) return false;
  const words = "text" in error ? error.text : `${error.said ?? ""} ${error.message}`;
  return SIZE.test(wordsOf(status, words)) && !/too many tools|context length|maximum context/i.test(words);
}

/** JSON body without `name` (a dotted path walks objects). Null when the body isn't JSON or the field isn't there. */
export function dropRequestParam(body: unknown, name: string): string | null {
  if (typeof body !== "string" || !body) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const path = name.split(".").filter(Boolean);
  if (path.length === 0) return null;
  const root = parsed as Record<string, unknown>;
  let cursor: Record<string, unknown> = root;
  for (let i = 0; i < path.length - 1; i++) {
    const next = cursor[path[i] ?? ""];
    if (!next || typeof next !== "object" || Array.isArray(next)) return null;
    cursor = next as Record<string, unknown>;
  }
  const last = path[path.length - 1] ?? "";
  if (!(last in cursor)) return null;
  delete cursor[last];
  return JSON.stringify(root);
}
