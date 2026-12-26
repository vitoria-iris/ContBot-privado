import { afterEach, beforeEach, expect, test } from "bun:test";
import { readZip } from "@contobot/engine";
import { type Browser, browser, createTestServer, ORIGIN, seedOrg, signUp, type TestServer } from "./harness";

let t: TestServer;
beforeEach(async () => {
  t = await createTestServer();
});
afterEach(() => t.close());

const upload = (b: Browser, path: string, file: File, title: string) => {
  const form = new FormData();
  form.set("file", file);
  form.set("title", title);
  return t.app.request(path, { method: "POST", headers: { cookie: b.cookie(), origin: ORIGIN }, body: form });
};

test("the Drive's files come as one zip, in their folders, without the trash", async () => {
  const owner = browser(t);
  await signUp(owner, "owner@example.com");
  const { orgId } = await seedOrg(owner);
  const base = `/api/app/organizations/${orgId}`;
  const add = async (name: string, text: string) => {
    const res = await upload(owner, `${base}/artifacts/files`, new File([text], name), name);
    expect(res.status).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  const a = await add("nota.txt", "um");
  await add("nota.txt", "dois");
  const gone = await add("lixo.txt", "fora");
  expect((await owner(`${base}/artifacts/${gone}`, { method: "DELETE" })).status).toBeLessThan(300);
  const folder = await owner(`${base}/drive-folders`, { json: { name: "Clientes" } });
  const { id: folderId } = (await folder.json()) as { id: string };
  expect((await owner(`${base}/drive/file`, { json: { ids: [a], folderId } })).status).toBe(200);

  const summary = await owner(`${base}/export/drive/summary`);
  expect(await summary.json()).toEqual({ files: 2, bytes: 6, tooLarge: false });

  const res = await owner(`${base}/export/drive`);
  expect(res.status).toBe(200);
  expect(res.headers.get("content-type")).toBe("application/zip");
  expect(res.headers.get("content-disposition")).toMatch(
    /^attachment; filename="dougbot-drive-\d{4}-\d{2}-\d{2}\.zip"/,
  );
  const entries = readZip(new Uint8Array(await res.arrayBuffer()), { maxFiles: 10, maxBytes: 1000 });
  const text = new TextDecoder();
  expect(Object.fromEntries(entries.map((e) => [e.path, text.decode(e.data)]))).toEqual({
    "Clientes/nota.txt": "um",
    "nota.txt": "dois",
  });

  const anon = browser(t);
  expect((await anon(`${base}/export/drive`)).status).toBe(401);
  expect((await anon(`${base}/export/drive/summary`)).status).toBe(401);
  const stranger = browser(t);
  await signUp(stranger, "other@example.com").catch(() => {});
  expect((await stranger(`${base}/export/drive`)).status).toBeGreaterThanOrEqual(400);
});
