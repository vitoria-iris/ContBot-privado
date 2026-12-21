import { createServer } from "node:http";
import { claudeLoopback, validClaudeQuery } from "@contobot/adapters/claude-loopback";

type Result = { query: string } | { fallback: string };

export async function signIn(
  raw: string,
  open: (url: string) => Promise<unknown>,
  signal: AbortSignal,
): Promise<Result> {
  const target = claudeLoopback(raw);
  if (!target || signal.aborted) return { fallback: "invalid" };
  return new Promise((resolve) => {
    const server = createServer((req, res) => {
      const url = req.url ?? "";
      const i = url.indexOf("?");
      const query = url.slice(i + 1);
      res.setHeader("Connection", "close");
      res.setHeader("Cache-Control", "no-store");
      if (
        done ||
        req.method !== "GET" ||
        !["localhost", "127.0.0.1", "[::1]"].some((host) => req.headers.host === `${host}:${target.port}`) ||
        i < 0 ||
        url.slice(0, i) !== target.path ||
        !validClaudeQuery(query, target.state)
      ) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" }).end("Pronto, pode voltar ao ContoBot");
      finish({ query });
    });
    let done = false;
    const cancel = () => finish({ fallback: "cancelled" });
    const timer = setTimeout(cancel, 600000);
    function finish(value: Result) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      server.close();
      if ("fallback" in value) server.closeAllConnections();
      resolve(value);
    }
    signal.addEventListener("abort", cancel, { once: true });
    server.on("error", () => finish({ fallback: "port_busy" }));
    server.listen(target.port, "127.0.0.1", () => {
      if (done) {
        server.close();
        return;
      }
      void open(raw).catch(() => finish({ fallback: "open_failed" }));
    });
  });
}
