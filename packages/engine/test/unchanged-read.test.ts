import { afterEach, describe, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import {
  createWebToolSource,
  drainOutbox,
  forgetUnchangedReads,
  grantScopes,
  postPersonMessage,
  readContentHash,
  reuseUnchangedRead,
  type ToolContext,
  unchangedReadNote,
} from "../src";
import { type Fixture, setup } from "./fixtures";
import { connectedComputer } from "./machine-fixtures";

const RUN = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OTHER = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

afterEach(() => {
  forgetUnchangedReads(RUN);
  forgetUnchangedReads(OTHER);
});

const file = (content: string) => ({ content });

describe("an unchanged read", () => {
  test("the same file, page or excerpt is a short note the second time; a change sends the new content", () => {
    const first = reuseUnchangedRead({
      runId: RUN,
      tool: "read_file",
      input: { path: "notes.md" },
      toolUseId: "call-1",
      output: file(`notes.md (40 bytes)\n${"hello world ".repeat(20)}`),
    });
    expect(first.content).toContain("hello world");
    const again = reuseUnchangedRead({
      runId: RUN,
      tool: "read_file",
      input: { path: "notes.md" },
      toolUseId: "call-2",
      output: file(first.content),
    });
    expect(again.content).toBe(
      unchangedReadNote({
        tool: "read_file",
        input: { path: "notes.md" },
        hash: readContentHash(first),
        chars: first.content.length,
        of: "call-1",
      }),
    );
    expect(again.content).not.toContain("hello world");
    expect(again.data?.unchangedRead).toMatchObject({ of: "call-1", chars: first.content.length });
    expect((again.data?.unchangedRead as { savedChars: number } | undefined)?.savedChars).toBeGreaterThan(0);

    const changed = reuseUnchangedRead({
      runId: RUN,
      tool: "read_file",
      input: { path: "notes.md" },
      toolUseId: "call-3",
      output: file(`notes.md (40 bytes)\n${"changed text ".repeat(20)}`),
    });
    expect(changed.content).toContain("changed text");
    expect(changed.data?.unchangedRead).toBeUndefined();
  });

  test("the match is the content hash, not the path: another file with the same bytes is sent whole", () => {
    const body = `same bytes\n${"x".repeat(200)}`;
    reuseUnchangedRead({
      runId: RUN,
      tool: "read_file",
      input: { path: "a.md" },
      toolUseId: "a1",
      output: file(body),
    });
    const other = reuseUnchangedRead({
      runId: RUN,
      tool: "read_file",
      input: { path: "b.md" },
      toolUseId: "b1",
      output: file(body),
    });
    expect(other.content).toBe(body);
  });

  test("an excerpt is its own read; a missing or failed read is never treated as unchanged", () => {
    const excerpt = `Page: https://ex.example/\n${"line of the excerpt ".repeat(15)}`;
    reuseUnchangedRead({
      runId: RUN,
      tool: "web_fetch",
      input: { url: "https://ex.example/", find: "excerpt" },
      toolUseId: "e1",
      output: file(excerpt),
    });
    const sameExcerpt = reuseUnchangedRead({
      runId: RUN,
      tool: "web_fetch",
      input: { url: "https://ex.example/", find: "excerpt" },
      toolUseId: "e2",
      output: file(excerpt),
    });
    expect(sameExcerpt.content).toContain("Same excerpt");
    const whole = reuseUnchangedRead({
      runId: RUN,
      tool: "web_fetch",
      input: { url: "https://ex.example/" },
      toolUseId: "e3",
      output: file(excerpt),
    });
    expect(whole.content).toBe(excerpt);

    const missing = reuseUnchangedRead({
      runId: RUN,
      tool: "read_file",
      input: { path: "gone.md" },
      toolUseId: "m1",
      output: { content: "No file gone.md.", isError: true },
    });
    expect(missing).toEqual({ content: "No file gone.md.", isError: true });
    const stillMissing = reuseUnchangedRead({
      runId: RUN,
      tool: "read_file",
      input: { path: "gone.md" },
      toolUseId: "m2",
      output: { content: "No file gone.md.", isError: true },
    });
    expect(stillMissing.content).toBe("No file gone.md.");
  });

  test("another run, a forgotten earlier result, or a tool outside the reads sends the content whole", () => {
    const body = `page\n${"content ".repeat(30)}`;
    reuseUnchangedRead({
      runId: RUN,
      tool: "browser_read",
      input: {},
      toolUseId: "p1",
      output: file(body),
    });
    expect(
      reuseUnchangedRead({
        runId: OTHER,
        tool: "browser_read",
        input: {},
        toolUseId: "p2",
        output: file(body),
      }).content,
    ).toBe(body);

    forgetUnchangedReads(RUN, ["p1"]);
    expect(
      reuseUnchangedRead({
        runId: RUN,
        tool: "browser_read",
        input: {},
        toolUseId: "p3",
        output: file(body),
      }).content,
    ).toBe(body);

    const listed = "a.md\nb.md\n".repeat(20);
    reuseUnchangedRead({
      runId: RUN,
      tool: "list_files",
      input: {},
      toolUseId: "l1",
      output: file(listed),
    });
    expect(
      reuseUnchangedRead({
        runId: RUN,
        tool: "list_files",
        input: {},
        toolUseId: "l2",
        output: file(listed),
      }).content,
    ).toBe(listed);
  });
});

let f: Fixture;
afterEach(async () => {
  await f?.machineHub?.stop();
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

async function runCtx(): Promise<ToolContext> {
  const msg = await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
    body: "@dev oi",
  });
  await drainOutbox(f.db, f.handlers);
  const [run] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.triggerMessageId, msg.id));
  if (!run) throw new Error("no run");
  return {
    db: f.db,
    orgId: f.org.id,
    agentId: f.agent.id,
    runId: run.id,
    channelId: f.general.id,
    threadRootId: run.threadRootId,
    triggerMessageId: msg.id,
  };
}

const call = async (ctx: ToolContext, name: string, input: Record<string, unknown>) => {
  const outcome = await f.tools?.invoke(ctx, { toolUseId: crypto.randomUUID(), name, input });
  if (outcome?.type !== "result") throw new Error(`expected a result, got ${outcome?.type}`);
  return outcome.output;
};

describe("reads through the gateway", () => {
  test("read_file: unchanged is a note, a change is the new text, a missing file is the error", async () => {
    f = await setup({ machines: true, reply: () => ({ chunks: ["ok"] }) });
    await connectedComputer(f);
    const ctx = await runCtx();
    const body = `Relatório da semana\n${"linha do arquivo. ".repeat(25)}`;
    expect((await call(ctx, "write_file", { path: "notes.md", content: body })).isError).toBeFalsy();

    const first = await call(ctx, "read_file", { path: "notes.md" });
    expect(first.content).toContain("Relatório da semana");
    const again = await call(ctx, "read_file", { path: "notes.md" });
    expect(again.content).toContain("Same file as your earlier read");
    expect(again.content).not.toContain("Relatório da semana");
    expect(again.data?.unchangedRead).toMatchObject({ chars: first.content.length });
    expect(first.content).toContain("Relatório da semana");

    expect((await call(ctx, "write_file", { path: "notes.md", content: `${body}\nnova linha` })).isError).toBeFalsy();
    const changed = await call(ctx, "read_file", { path: "notes.md" });
    expect(changed.content).toContain("nova linha");
    expect(changed.content).not.toContain("Same file");

    const missing = await call(ctx, "read_file", { path: "gone.md" });
    expect(missing.isError).toBe(true);
    expect(missing.content).toContain("gone.md");
    const missingAgain = await call(ctx, "read_file", { path: "gone.md" });
    expect(missingAgain.isError).toBe(true);
    expect(missingAgain.content).not.toContain("Same file");
    forgetUnchangedReads(ctx.runId);
  });

  test("read_artifact: the same Drive file is a note; a new version is sent whole; a missing id is the error", async () => {
    f = await setup({ artifactTools: true, reply: () => ({ chunks: ["ok"] }) });
    await grantScopes(
      f.db,
      f.org.id,
      f.agent.id,
      ["drive:read", "drive:write"].map((scope) => ({ connectionId: null, scope })),
    );
    const ctx = await runCtx();
    const html = `<p>Ata</p><p>${"ponto da reunião. ".repeat(30)}</p>`;
    const made = await call(ctx, "create_artifact", { title: "Ata", kind: "html", html });
    const id = (made.data as { artifact: { id: string } }).artifact.id;

    const first = await call(ctx, "read_artifact", { artifact_id: id });
    expect(first.content).toContain("ponto da reunião");
    const again = await call(ctx, "read_artifact", { artifact_id: id });
    expect(again.content).toContain("Same file as your earlier read");
    expect(again.content).not.toContain("ponto da reunião");

    const excerpt = await call(ctx, "read_artifact", { artifact_id: id, offset: 10 });
    expect(excerpt.content).toContain("ponto da reunião");
    const excerptAgain = await call(ctx, "read_artifact", { artifact_id: id, offset: 10 });
    expect(excerptAgain.content).toContain("Same excerpt as your earlier read");

    await call(ctx, "update_artifact", {
      artifact_id: id,
      note: "novo ponto",
      html: `${html}<p>novo ponto</p>`,
    });
    const changed = await call(ctx, "read_artifact", { artifact_id: id });
    expect(changed.content).toContain("novo ponto");

    const gone = await call(ctx, "read_artifact", { artifact_id: "00000000-0000-4000-8000-000000000000" });
    expect(gone.isError).toBe(true);
    expect(gone.content).not.toContain("Same file");
    forgetUnchangedReads(ctx.runId);
  });

  test("web_fetch: the same page or excerpt is a note; a changed page is sent whole; a failed fetch is the error", async () => {
    let body = `<h1>Preços</h1>${Array.from({ length: 40 }, (_, i) => `<p>item da tabela ${i + 1}.</p>`).join("")}`;
    let status = 200;
    f = await setup({
      reply: () => ({ chunks: ["ok"] }),
      toolSources: [
        createWebToolSource({
          fetch: async () => new Response(body, { status, headers: { "content-type": "text/html" } }),
          resolveHost: async () => ["93.184.216.34"],
        }),
      ],
    });
    const ctx = await runCtx();
    const first = await call(ctx, "web_fetch", { url: "https://shop.example.com/" });
    expect(first.content).toContain("Preços");
    const again = await call(ctx, "web_fetch", { url: "https://shop.example.com/" });
    expect(again.content).toContain("Same page as your earlier read");
    expect(again.content).not.toContain("item da tabela");

    const excerpt = await call(ctx, "web_fetch", { url: "https://shop.example.com/", lines: "1-30" });
    expect(excerpt.content).toContain("item da tabela");
    const excerptAgain = await call(ctx, "web_fetch", { url: "https://shop.example.com/", lines: "1-30" });
    expect(excerptAgain.content).toContain("Same excerpt as your earlier read");

    body = `<h1>Preços</h1>${Array.from({ length: 40 }, (_, i) => `<p>item da tabela ${i + 1}.</p>`).join("")}<p>novo preço</p>`;
    const changed = await call(ctx, "web_fetch", { url: "https://shop.example.com/" });
    expect(changed.content).toContain("novo preço");

    status = 404;
    const failed = await call(ctx, "web_fetch", { url: "https://shop.example.com/" });
    expect(failed.isError).toBe(true);
    expect(failed.content).not.toContain("Same page");
    forgetUnchangedReads(ctx.runId);
  });
});
