import { expect, test } from "bun:test";
import { createServer, request } from "node:http";
import { signIn } from "../../electron/main/account-loopback";

test("Claude only opens after binding and accepts one matching browser request", async () => {
  const busy = createServer();
  await new Promise<void>((resolve) => busy.listen(0, "127.0.0.1", resolve));
  const address = busy.address();
  if (!address || typeof address === "string") throw Error();
  const port = address.port;
  const raw = `https://claude.com/cai/oauth/authorize?state=s&redirect_uri=http://localhost:${port}/callback`;
  const controller = new AbortController();
  let opened = 0;
  const open = async () => {
    opened++;
  };
  try {
    expect(await signIn(raw, open, controller.signal)).toEqual({ fallback: "port_busy" });
    expect(await signIn(raw.replace("localhost", "example.com"), open, controller.signal)).toEqual({
      fallback: "invalid",
    });
    expect(opened).toBe(0);
    await new Promise<void>((resolve) => busy.close(() => resolve()));
    const ready = Promise.withResolvers<void>();
    const result = signIn(raw, async () => ready.resolve(), controller.signal);
    await ready.promise;
    const send = (path: string, method = "GET", host = `localhost:${port}`) =>
      new Promise<number | undefined>((resolve, reject) => {
        request({ hostname: "127.0.0.1", port, path, method, headers: { Host: host } }, (res) => {
          res.resume();
          resolve(res.statusCode);
        })
          .on("error", reject)
          .end();
      });
    const path = "/callback?code=test&state=s";
    expect(await send(path, "POST")).toBe(404);
    expect(await send(path, "GET", "example.com")).toBe(404);
    expect(await send(path.replace("callback", "wrong"))).toBe(404);
    expect(await send(`${path}x`)).toBe(404);
    expect(await send(`${path}&state=s`)).toBe(404);
    expect(await send(path)).toBe(200);
    expect(await result).toEqual({ query: "code=test&state=s" });
    const next = signIn(raw, async () => controller.abort(), controller.signal);
    expect(await next).toEqual({ fallback: "cancelled" });
  } finally {
    busy.close();
    controller.abort();
  }
});
