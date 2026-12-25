import type { Logger } from "../logger";
import { OPERATOR_API_PREFIX } from "./app";

/** What a proxy adds to what it passes on. A caller on the private network opens the connection itself and sends none. */
const PROXY_HEADERS = [
  "forwarded",
  "via",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-port",
  "x-forwarded-server",
  "x-original-forwarded-for",
  "x-real-ip",
  "cf-connecting-ip",
  "true-client-ip",
] as const;

const isOperatorPath = (pathname: string) =>
  pathname === OPERATOR_API_PREFIX || pathname.startsWith(`${OPERATOR_API_PREFIX}/`);

/**
 * The operator API on the server's main port, for a host that forwards a single port per service
 * (`OPERATOR_API_INTERNAL_HOST`, docs/adr/doug-0226-operator-api-internal-host.md). Answers null for everything it
 * doesn't take, which then goes on to the app as if the operator API weren't there: only a request for that exact
 * private name, on the operator API's own path, that no proxy passed on, reaches it, and the token is asked as always.
 *
 * Read before `settleForwardedHeaders`, which removes the headers this looks at.
 */
export function internalOperatorApi(
  internalHost: string,
  operator: (req: Request) => Response | Promise<Response>,
  log: Logger,
) {
  let warned = false;
  return (req: Request): Response | Promise<Response> | null => {
    if (req.headers.get("host")?.toLowerCase() !== internalHost) return null;
    if (!isOperatorPath(new URL(req.url).pathname)) return null;
    const proxied = PROXY_HEADERS.find((name) => req.headers.has(name));
    if (proxied) {
      // Once, with the header's name alone: tells a network that adds one apart from a wrong address.
      if (!warned) log.warn("operator API: a proxied request for the internal host was not taken", { header: proxied });
      warned = true;
      return null;
    }
    return operator(req);
  };
}
