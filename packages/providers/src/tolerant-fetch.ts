import { watchedFetch } from "./first-byte";
import { dropRequestParam, refusedParameter, sizeRefusal } from "./param-refusal";

const errorText = async (res: Response) => {
  try {
    return await res.text();
  } catch {
    return "";
  }
};

const replay = (res: Response, text: string) =>
  new Response(text, { status: res.status, statusText: res.statusText, headers: res.headers });

const withoutContentLength = (headers: RequestInit["headers"]): RequestInit["headers"] => {
  if (!headers) return headers;
  const next = new Headers(headers);
  if (!next.has("content-length")) return headers;
  next.delete("content-length");
  return next;
};

/**
 * `http` that, on a 400/422 naming an unknown or unsupported parameter, drops that field and sends the request once
 * more (docs/adr/doug-0220-tolerant-provider-send.md). A size refusal is never retried here: the same payload would
 * fail again. Transient failures (network, 5xx, 429) stay with the SDK's own retries.
 */
export function tolerantFetch(base: typeof fetch = fetch): typeof fetch {
  const http = watchedFetch(base);
  return (async (input: string | URL | Request, init: RequestInit = {}) => {
    const first = await http(input, init);
    if (first.ok) return first;
    const text = await errorText(first);
    if (sizeRefusal({ status: first.status, text })) return replay(first, text);
    const param = refusedParameter(first.status, text);
    if (!param) return replay(first, text);
    const next = dropRequestParam(init.body, param);
    if (!next) return replay(first, text);
    return http(input, { ...init, headers: withoutContentLength(init.headers), body: next });
  }) as typeof fetch;
}
