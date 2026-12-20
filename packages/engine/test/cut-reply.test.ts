import { afterEach, describe, expect, test } from "bun:test";
import { and, asc, eq, schema } from "@contobot/db";
import { type ModelRequest, systemText, textOf } from "@contobot/providers";
import type { FakeReply } from "@contobot/providers/testing";
import { drainOutbox, grantScopes, postPersonMessage } from "../src";
import {
  CONTINUE_NOTE,
  continuationMessages,
  joinedContent,
  MAX_CONTINUATIONS,
  seamedDeltas,
  seamOf,
} from "../src/brains/cut-reply";
import { type Fixture, setup } from "./fixtures";
import { ALL_GITHUB_SCOPES, fakeGithub } from "./tool-fixtures";

/** A reply the output limit cut, taken up again (docs/adr/doug-0208-cut-replies.md). */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const post = (body: string) =>
  postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body });

/** The agent's turns (the run's model calls), apart from any other call through the gateway. */
const isContinuation = (r: ModelRequest) => textOf(r.messages.at(-1)?.content ?? "") === CONTINUE_NOTE;
const isAgentTurn = (r: ModelRequest) => systemText(r.system).includes("Answer briefly.");
const agentCalls = () => f.provider.calls.filter((c) => isAgentTurn(c.request));
/** The last message whole, tool results included. */
const lastOf = (r: ModelRequest) => JSON.stringify(r.messages.at(-1)?.content ?? "");

async function onlyRun() {
  const [run] = await f.db.select().from(schema.agentRuns);
  if (!run) throw new Error("no run");
  const steps = await f.db
    .select()
    .from(schema.agentRunSteps)
    .where(eq(schema.agentRunSteps.runId, run.id))
    .orderBy(asc(schema.agentRunSteps.seq));
  return { run, steps };
}

async function agentReplies() {
  const rows = await f.db
    .select()
    .from(schema.messages)
    .where(and(eq(schema.messages.channelId, f.general.id), eq(schema.messages.authorAgentId, f.agent.id)));
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

describe("the seam between a cut reply and its continuation", () => {
  test("what the continuation writes again of the words before it is left out, a chance repeat is kept", () => {
    const before = "O relatório mostra que as vendas de outubro cresceram";
    expect(seamOf(before, "as vendas de outubro cresceram 12% sobre setembro.")).toBe(
      "as vendas de outubro cresceram".length,
    );
    expect(seamOf(before, " 12% sobre setembro.")).toBe(0);
    // Two letters in common are chance, not a repeat.
    expect(seamOf("casa", "asado")).toBe(0);
    // Leading whitespace before the repeat goes with it.
    expect(seamOf(before, "\n de outubro cresceram 12%")).toBe("\n de outubro cresceram".length);
  });

  test("streamed, the repeat is held back until it is known, then the rest flows as it comes", () => {
    const out: string[] = [];
    const before = "Primeiro passo: abrir a planilha de custos";
    const seam = seamedDeltas(before, (t) => out.push(t));
    seam.push("abrir a planilha ");
    seam.push("de custos e somar");
    expect(out).toEqual([]);
    seam.end();
    seam.push(" a coluna B.");
    expect(out.join("")).toBe(" e somar a coluna B.");
  });

  test("the continuation reads the words so far as its own, then the note; nothing written: the same request", () => {
    const messages = [{ role: "user" as const, content: "escreva" }];
    expect(continuationMessages(messages, "")).toBe(messages);
    expect(continuationMessages(messages, "Era uma vez")).toEqual([
      ...messages,
      { role: "assistant", content: [{ type: "text", text: "Era uma vez" }] },
      { role: "user", content: CONTINUE_NOTE },
    ]);
  });

  test("the joined reply keeps the last call's other blocks; a cut one loses its tool calls", () => {
    const thinking = { type: "opaque" as const, provider: "anthropic", data: { type: "thinking" } };
    const call = { type: "tool_use" as const, id: "t1", name: "github_get_pr", input: { repo: "a" } };
    const last = [thinking, { type: "text" as const, text: "fim." }, call];
    expect(joinedContent(last, "começo e fim.", false)).toEqual([
      thinking,
      { type: "text", text: "começo e fim." },
      call,
    ]);
    expect(joinedContent(last, "começo e fim.", true)).toEqual([thinking, { type: "text", text: "começo e fim." }]);
    // No text in the last call: the words go before its call.
    expect(joinedContent([call], "começo", false)).toEqual([{ type: "text", text: "começo" }, call]);
  });
});

describe("a run whose reply the output limit cut", () => {
  test("is taken up again with more room and posted whole, without the part written twice", async () => {
    const parts: FakeReply[] = [
      { chunks: ["A primeira parte do relatório fala ", "das vendas de outubro e"], stopReason: "max_tokens" },
      // Goes back a little before going on: the repeat is left out.
      { chunks: ["das vendas de outubro e ", "de novembro, que"], stopReason: "max_tokens" },
      { chunks: [" cresceram 12%."] },
    ];
    let n = 0;
    f = await setup({
      reply: (r) => (isAgentTurn(r) ? (parts[n++] ?? { chunks: ["?"] }) : { chunks: ["ok"] }),
    });
    await post("@dev escreve o relatório");
    await drainOutbox(f.db, f.handlers);

    const calls = agentCalls();
    expect(calls).toHaveLength(3);
    // More room each time.
    expect(calls.map((c) => c.request.maxTokens)).toEqual([1000, 2000, 4000]);
    expect(calls.map((c) => isContinuation(c.request))).toEqual([false, true, true]);
    // The continuation reads the words so far as its own, then the note; the history is otherwise the same.
    const second = calls[1]?.request.messages ?? [];
    expect(second.at(-2)).toEqual({
      role: "assistant",
      content: [{ type: "text", text: "A primeira parte do relatório fala das vendas de outubro e" }],
    });
    expect(second.slice(0, -2)).toEqual(calls[0]?.request.messages ?? []);
    expect(textOf(calls[2]?.request.messages.at(-2)?.content ?? "")).toBe(
      "A primeira parte do relatório fala das vendas de outubro e de novembro, que",
    );

    const [reply] = await agentReplies();
    expect(reply?.body).toBe(
      "A primeira parte do relatório fala das vendas de outubro e de novembro, que cresceram 12%.",
    );
    const { run, steps } = await onlyRun();
    expect(run.status).toBe("done");
    // The note never stays in the transcript: the reply is one message.
    const kept = (run.transcript as { messages: { role: string; content: unknown }[] }).messages;
    expect(JSON.stringify(kept)).not.toContain("cut off by the output limit");
    const modelCalls = steps.filter((s) => s.kind === "model_call");
    expect(modelCalls).toHaveLength(1);
    expect(modelCalls[0]?.data).toMatchObject({ stopReason: "end_turn", cut: { continuations: 2, incomplete: false } });
    expect(steps.find((s) => s.kind === "message")?.data).toMatchObject({ truncated: false });
  });

  test(`after ${MAX_CONTINUATIONS} continuations it stops, posts what it has and says it is incomplete`, async () => {
    let n = 0;
    f = await setup({
      reply: (r) => (isAgentTurn(r) ? { chunks: [`parte ${++n}; `], stopReason: "max_tokens" } : { chunks: ["ok"] }),
    });
    await post("@dev escreve tudo");
    await drainOutbox(f.db, f.handlers);

    expect(agentCalls()).toHaveLength(1 + MAX_CONTINUATIONS);
    const [reply] = await agentReplies();
    expect(reply?.body).toBe("parte 1; parte 2; parte 3; parte 4;");
    const { steps } = await onlyRun();
    expect(steps.find((s) => s.kind === "model_call")?.data).toMatchObject({
      stopReason: "max_tokens",
      cut: { continuations: MAX_CONTINUATIONS, incomplete: true },
    });
    expect(steps.find((s) => s.kind === "message")?.data).toMatchObject({ truncated: true });
  });

  test("a tool call the cut reached never runs; the call made whole on the continuation runs once", async () => {
    const gh = fakeGithub();
    let n = 0;
    f = await setup({
      toolSources: [gh.source],
      reply: (r) => {
        if (!isAgentTurn(r)) return { chunks: ["ok"] };
        if (lastOf(r).includes("github_get_pr ok")) return { chunks: ["O PR 42 está aberto."] };
        n++;
        // Cut inside the call: its input is half written.
        if (n === 1)
          return {
            chunks: ["Vou abrir o PR. "],
            toolUses: [{ name: "github_get_pr", input: { repo: "acme/" } }],
            stopReason: "max_tokens",
          };
        return { chunks: [], toolUses: [{ name: "github_get_pr", input: { repo: "acme/app", pr: 42 } }] };
      },
    });
    await grantScopes(f.db, f.org.id, f.agent.id, ALL_GITHUB_SCOPES);
    await post("@dev como está o PR 42?");
    await drainOutbox(f.db, f.handlers);

    expect(gh.executed).toEqual([{ tool: "github_get_pr", input: { repo: "acme/app", pr: 42 } }]);
    const { run, steps } = await onlyRun();
    expect(run.status).toBe("done");
    const toolCalls = steps.filter((s) => s.kind === "tool_call");
    expect(toolCalls).toHaveLength(1);
    // The half-written call is nowhere in the transcript.
    const kept = JSON.stringify((run.transcript as { messages: unknown[] }).messages);
    expect(kept).not.toContain('"repo":"acme/"');
    expect(steps.find((s) => s.kind === "model_call")?.data).toMatchObject({
      cut: { continuations: 1, incomplete: false },
    });
  });

  test("cut inside a tool call every time, with nothing written: the call never runs and the run fails saying why", async () => {
    const gh = fakeGithub();
    f = await setup({
      toolSources: [gh.source],
      reply: (r) =>
        isAgentTurn(r)
          ? { chunks: [], toolUses: [{ name: "github_get_pr", input: { repo: "acme/" } }], stopReason: "max_tokens" }
          : { chunks: ["ok"] },
    });
    await grantScopes(f.db, f.org.id, f.agent.id, ALL_GITHUB_SCOPES);
    await post("@dev olha o PR 42");
    await drainOutbox(f.db, f.handlers);

    expect(gh.executed).toEqual([]);
    expect(agentCalls()).toHaveLength(1 + MAX_CONTINUATIONS);
    const { run, steps } = await onlyRun();
    expect(run.status).toBe("failed");
    expect(run.error).toBe("reply_truncated");
    expect(steps.filter((s) => s.kind === "tool_call")).toEqual([]);
    expect(steps.find((s) => s.kind === "model_call")?.data).toMatchObject({
      cut: { continuations: MAX_CONTINUATIONS, incomplete: true, droppedCall: "github_get_pr" },
    });
  });

  test("a reply the limit didn't cut makes one call and carries no mark", async () => {
    f = await setup({ reply: (r) => ({ chunks: [isAgentTurn(r) ? "Tudo certo." : "ok"] }) });
    await post("@dev tudo bem?");
    await drainOutbox(f.db, f.handlers);
    expect(agentCalls()).toHaveLength(1);
    const { steps } = await onlyRun();
    expect(steps.find((s) => s.kind === "model_call")?.data).not.toHaveProperty("cut");
  });
});
