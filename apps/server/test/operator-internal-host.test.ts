import { afterAll, beforeAll, expect, test } from "bun:test";
import { connect } from "node:net";
import { createLogger, type Logger } from "../src/logger";
import { createOperatorApp } from "../src/operator/app";
import { internalOperatorApi } from "../src/operator/internal-host";
import { createTestServer, type TestServer } from "./harness";

const TOKEN = "operator-test-token-".padEnd(48, "x");
const INTERNAL = "contobot-396a96:3000";
const ORGS = "/api/operator/v1/orgs";

let t: TestServer;
let server: ReturnType<typeof Bun.serve>;
const warnings: unknown[] = [];

beforeAll(async () => {
  t = await createTestServer({ env: { OPERATOR_API_TOKEN: TOKEN, OPERATOR_API_INTERNAL_HOST: INTERNAL } });
  const log = createLogger("error");
  const operator = createOperatorApp(
    { db: t.db, config: t.config, version: "test", log, pubsub: t.adapters.pubsub, hub: t.engine.machineHub },
    TOKEN,
  );
  const watched = { ...log, warn: (...said: unknown[]) => void warnings.push(said) } as unknown as Logger;
  const take = internalOperatorApi(INTERNAL, (r) => operator.fetch(r), watched);
  server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: (r) => take(r) ?? new Response("the app", { status: 404 }),
  });
});
afterAll(async () => {
  await server?.stop(true);
  await t?.close();
});

/** Bytes written by hand: `fetch` would tidy the path and the `Host` that these tests are about. */
function raw(target: string, headers: Record<string, string>, extra: string[] = []) {
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const lines = Object.entries({ connection: "close", ...headers }).map(([k, v]) => `${k}: ${v}`);
    const socket = connect(server.port as number, "127.0.0.1", () =>
      socket.write([`GET ${target} HTTP/1.1`, ...lines, ...extra, "", ""].join("\r\n")),
    );
    let text = "";
    socket.on("data", (chunk) => {
      text += chunk;
    });
    socket.on("end", () =>
      resolve({ status: Number(text.split(" ")[1]), body: text.split("\r\n\r\n").slice(1).join() }),
    );
    socket.on("error", reject);
  });
}
const authorization = `Bearer ${TOKEN}`;

test("the panel, on the private name with the token, is answered", async () => {
  const r = await raw(ORGS, { host: INTERNAL, authorization });
  expect(r.status).toBe(200);
  expect((await raw(ORGS, { host: INTERNAL.toUpperCase(), authorization })).status).toBe(200);
});

test("the private name alone opens nothing: the token is asked as always", async () => {
  expect((await raw(ORGS, { host: INTERNAL })).status).toBe(401);
  expect((await raw(ORGS, { host: INTERNAL, authorization: "Bearer wrong" })).status).toBe(401);
});

test("on the public name, or any other, the API isn't there even with the token", async () => {
  for (const host of [
    "contobot.guara.me",
    "contobot-396a96",
    "contobot-396a96:3001",
    `${INTERNAL}.evil.test`,
    "127.0.0.1",
  ]) {
    const r = await raw(ORGS, { host, authorization });
    expect([host, r.status, r.body]).toEqual([host, 404, expect.stringContaining("the app")]);
  }
});

test("a public entrance that passed the private name on is told apart by the header it adds", async () => {
  for (const header of ["X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Proto", "Forwarded", "Via", "X-Real-IP"]) {
    const r = await raw(ORGS, { host: INTERNAL, authorization, [header]: "1.2.3.4" });
    expect([header, r.status]).toEqual([header, 404]);
  }
  expect(warnings).toHaveLength(1);
  expect(JSON.stringify(warnings)).not.toContain(TOKEN);
});

test("the private name said twice, or in the request line with a public Host, is not enough", async () => {
  const twice = await raw(ORGS, { host: "contobot.guara.me", authorization }, [`Host: ${INTERNAL}`]);
  expect(twice.status).not.toBe(200);
  const absolute = await raw(`http://${INTERNAL}${ORGS}`, { host: "contobot.guara.me", authorization });
  expect(absolute.status).not.toBe(200);
});

test("every other path on the private name goes on to the app", async () => {
  for (const path of ["/", "/api/health", "/api/operator/v10/orgs", "/api/operator"]) {
    expect((await raw(path, { host: INTERNAL, authorization })).body).toContain("the app");
  }
});
