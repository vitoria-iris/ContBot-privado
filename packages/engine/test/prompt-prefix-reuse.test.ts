import { afterEach, expect, test } from "bun:test";
import { and, eq, schema } from "@dougbot/db";
import { laidOut, type ModelRequest, systemText } from "@dougbot/providers";
import {
  drainOutbox,
  openDm,
  postPersonMessage,
  runUsageDetail,
  updateChannel,
} from "../src";
import { PROMPT_SECTIONS } from "../src/prompt-snapshots";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;

afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

type StoredSection = { text: string; sha256: string };
type SnapshotRow = {
  epoch: string;
  createdAt: Date;
  sections: Record<string, StoredSection>;
};

function serializedRequest(request: ModelRequest): Buffer {
  const sent = laidOut(request);
  const system =
    typeof sent.system === "string"
      ? sent.system
      : sent.system.map((block) => ({ text: block.text, cache: block.cache === true }));
  const parts: Buffer[] = [
    Buffer.from("tools\0"),
    Buffer.from(JSON.stringify(sent.tools ?? [])),
    Buffer.from("\0system\0"),
    Buffer.from(JSON.stringify(system)),
  ];
  for (const message of sent.messages) {
    parts.push(Buffer.from(`\0message:${message.role}\0`));
    parts.push(Buffer.from(JSON.stringify(message.content)));
  }
  return Buffer.concat(parts);
}

function commonPrefixBytes(a: Buffer, b: Buffer): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i++;
  return i;
}

function measuredReplies(texts: string[]) {
  let previous: Buffer | null = null;
  const state: { commonBytes: number; totalBytes: number; gain: number | null } = {
    commonBytes: 0,
    totalBytes: 0,
    gain: null,
  };
  const reply = (request: ModelRequest, call: number) => {
    const sent = serializedRequest(request);
    const totalTokens = Math.max(1, Math.ceil(sent.length / 4));
    let cacheReadTokens = 0;
    if (previous) {
      state.commonBytes = commonPrefixBytes(previous, sent);
      state.totalBytes = sent.length;
      state.gain = state.commonBytes / state.totalBytes;
      cacheReadTokens = Math.min(totalTokens, Math.ceil(state.commonBytes / 4));
    }
    previous = sent;
    const text = texts[call - 1] ?? `resposta ${call}`;
    return {
      chunks: [text],
      usage: {
        inputTokens: totalTokens - cacheReadTokens,
        outputTokens: Math.max(1, Math.ceil(text.length / 4)),
        cacheReadTokens,
        cacheWriteTokens: 0,
      },
    };
  };
  return { reply, state };
}

function requestText(request: ModelRequest): string {
  const sent = laidOut(request);
  const parts = typeof sent.system === "string" ? [sent.system] : sent.system.map((block) => block.text);
  for (const message of sent.messages) {
    if (typeof message.content === "string") parts.push(message.content);
    else {
      for (const block of message.content) {
        if (block.type === "text") parts.push(block.text);
      }
    }
  }
  return parts.join("\n");
}

function updateBlock(request: ModelRequest): string | null {
  const sent = laidOut(request);
  const texts = typeof sent.system === "string" ? [sent.system] : sent.system.map((block) => block.text);
  for (const message of sent.messages) {
    if (typeof message.content === "string") texts.push(message.content);
    else {
      for (const block of message.content) {
        if (block.type === "text") texts.push(block.text);
      }
    }
  }
  for (const text of texts) {
    const at = text.indexOf("# Update");
    if (at === -1) continue;
    const from = text.slice(at);
    const next = from.slice(1).search(/\n# /);
    return next === -1 ? from : from.slice(0, next + 1);
  }
  return null;
}

function count(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

async function postDm(dmId: string, body: string) {
  return postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, dmId, { body });
}

async function snapshotRows(channelId: string): Promise<SnapshotRow[]> {
  return f.db
    .select({
      epoch: schema.promptSnapshots.epoch,
      createdAt: schema.promptSnapshots.createdAt,
      sections: schema.promptSnapshots.sections,
    })
    .from(schema.promptSnapshots)
    .where(
      and(
        eq(schema.promptSnapshots.orgId, f.org.id),
        eq(schema.promptSnapshots.agentId, f.agent.id),
        eq(schema.promptSnapshots.channelId, channelId),
      ),
    );
}

async function modelCallSteps(runId: string) {
  const rows = await f.db
    .select({ data: schema.agentRunSteps.data })
    .from(schema.agentRunSteps)
    .where(
      and(
        eq(schema.agentRunSteps.runId, runId),
        eq(schema.agentRunSteps.orgId, f.org.id),
        eq(schema.agentRunSteps.kind, "model_call"),
      ),
    )
    .orderBy(schema.agentRunSteps.seq);
  return rows.map((row) => row.data as Record<string, unknown>);
}

async function runOfMessage(messageId: string) {
  const [run] = await f.db
    .select()
    .from(schema.agentRuns)
    .where(and(eq(schema.agentRuns.orgId, f.org.id), eq(schema.agentRuns.triggerMessageId, messageId)));
  if (!run) throw new Error("no run");
  return run;
}

test("first run freezes sections; the next reuses the prefix byte for byte and sends a change only in # Update", async () => {
  const meter = measuredReplies(["primeira resposta", "segunda resposta"]);
  f = await setup({ reply: meter.reply });
  expect(f.provider.supportsPromptCache).toBeUndefined();
  Object.assign(f.provider, { supportsPromptCache: true });

  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: "Assunto antigo" });
  const firstBody = `Detalhes iniciais da conversa. ${"Contexto estável para o prefixo. ".repeat(40)}`;
  const firstMessage = await postDm(dm.id, firstBody);
  await drainOutbox(f.db, f.handlers);

  expect(f.provider.calls).toHaveLength(1);
  const firstRequest = laidOut(f.provider.calls[0]!.request);
  const rows = await snapshotRows(dm.id);
  expect(rows).toHaveLength(1);
  const row = rows[0]!;
  expect(row.epoch.length).toBeGreaterThan(0);
  expect((row.sections as Record<string, StoredSection> | undefined)?.constructor).toBe(Object);
  expect(Object.keys(row.sections).sort()).toEqual([...PROMPT_SECTIONS].sort());
  expect(Object.keys(row.sections)).toHaveLength(PROMPT_SECTIONS.length);
  for (const key of PROMPT_SECTIONS) {
    const entry = row.sections[key]!;
    expect(typeof entry.text).toBe("string");
    expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
  }
  expect(row.sections.where?.text).toContain("Assunto antigo");
  expect(systemText(firstRequest.system)).toContain("Assunto antigo");

  const firstRun = await runOfMessage(firstMessage.id);
  const firstStep = (await modelCallSteps(firstRun.id))[0];
  if (!firstStep) throw new Error("no first model_call step");
  expect(firstStep.prefixReused).toBe(false);
  expect(firstStep.epoch).toBe(row.epoch);
  expect(new Set(firstStep.prefix_changed as string[])).toEqual(new Set(PROMPT_SECTIONS));
  expect(firstStep.cacheHitRate).toBe(0);

  const newTopic = "Prioridade nova";
  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: newTopic });
  const secondBody = "E agora?";
  const secondMessage = await postDm(dm.id, secondBody);
  await drainOutbox(f.db, f.handlers);

  expect(f.provider.calls).toHaveLength(2);
  const secondRequest = laidOut(f.provider.calls[1]!.request);

  expect(secondRequest.tools).toEqual(firstRequest.tools);
  expect(systemText(secondRequest.system)).toBe(systemText(firstRequest.system));
  const secondSystem = systemText(secondRequest.system);
  expect(secondSystem).toContain("Assunto antigo");
  expect(secondSystem).not.toContain(newTopic);

  const firstMessageText = JSON.stringify(firstRequest.messages[0]?.content);
  const secondMessageText = JSON.stringify(secondRequest.messages[0]?.content);
  expect(secondMessageText).toContain(JSON.stringify(firstBody));
  expect(firstMessageText).toContain(JSON.stringify(firstBody));
  const allSecond = requestText(secondRequest);
  expect(allSecond).toContain("primeira resposta");
  expect(allSecond).toContain(secondBody);
  expect(secondRequest.messages.length).toBeGreaterThanOrEqual(3);

  expect(requestText(firstRequest)).not.toContain("# Update");
  const update = updateBlock(secondRequest);
  expect(update).not.toBeNull();
  expect(update!).toContain("# Update");
  expect(update!).toContain(newTopic);
  expect(count(allSecond, "# Update")).toBe(1);
  expect(count(allSecond, newTopic)).toBe(1);
  expect(count(allSecond, "Assunto antigo")).toBe(1);
  expect(count(allSecond, "# Where you are")).toBe(1);

  const rowsAfter = await snapshotRows(dm.id);
  expect(rowsAfter).toHaveLength(1);
  expect(rowsAfter[0]!.epoch).toBe(row.epoch);
  expect(rowsAfter[0]!.createdAt.getTime()).toBe(row.createdAt.getTime());
  expect(rowsAfter[0]!.sections).toEqual(row.sections);

  expect(meter.state.gain).not.toBeNull();
  expect(meter.state.gain!).toBeGreaterThan(0.7);

  const secondRun = await runOfMessage(secondMessage.id);
  const secondStep = (await modelCallSteps(secondRun.id))[0];
  if (!secondStep) throw new Error("no second model_call step");
  expect(secondStep.prefixReused).toBe(true);
  expect(secondStep.prefix_changed).toEqual(["where"]);
  expect(secondStep.epoch).toBe(row.epoch);
  expect(secondStep.cacheHitRate).toBeGreaterThan(0.7);

  const detail = await runUsageDetail(f.db, f.owner.id, f.org.id, secondRun.id);
  expect(detail.run.cacheHitRate).toBeGreaterThan(0.7);
  expect(detail.calls).toHaveLength(1);
  expect(detail.calls[0]!.cacheReadTokens).toBeGreaterThan(0);
  expect(detail.calls[0]!.cacheHitRate).toBeCloseTo(detail.run.cacheHitRate!, 12);
  expect(detail.calls[0]!.cacheHitRate).toBeGreaterThan(0.7);
});

test("a provider without prompt-cache support writes no snapshot and keeps the normal flow", async () => {
  f = await setup({ reply: (_request, call) => ({ chunks: [`resposta normal ${call}`] }) });
  expect(f.provider.supportsPromptCache).toBeUndefined();

  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: "Assunto inicial" });
  const first = await postDm(dm.id, "Primeira pergunta");
  await drainOutbox(f.db, f.handlers);
  expect(f.provider.calls).toHaveLength(1);
  expect(await snapshotRows(dm.id)).toHaveLength(0);

  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: "Assunto novo" });
  const second = await postDm(dm.id, "Segunda pergunta");
  await drainOutbox(f.db, f.handlers);
  expect(f.provider.calls).toHaveLength(2);
  expect(await snapshotRows(dm.id)).toHaveLength(0);
  expect(f.provider.calls.length).toBe(2);

  const secondRequest = laidOut(f.provider.calls[1]!.request);
  expect(systemText(secondRequest.system)).toContain("Assunto novo");
  expect(requestText(secondRequest)).not.toContain("# Update");
  expect(requestText(laidOut(f.provider.calls[0]!.request))).not.toContain("# Update");

  const firstRun = await runOfMessage(first.id);
  const secondRun = await runOfMessage(second.id);
  expect((await modelCallSteps(firstRun.id)).length).toBeGreaterThan(0);
  expect((await modelCallSteps(secondRun.id)).length).toBeGreaterThan(0);

  const replies = await f.db
    .select({ body: schema.messages.body })
    .from(schema.messages)
    .where(and(eq(schema.messages.orgId, f.org.id), eq(schema.messages.channelId, dm.id)));
  expect(replies.map((m) => m.body)).toEqual(
    expect.arrayContaining(["resposta normal 1", "resposta normal 2"]),
  );
});

test("a changed stored epoch rebuilds the snapshot with fresh sections and no # Update", async () => {
  f = await setup({ reply: (_request, call) => ({ chunks: [`ok ${call}`] }) });
  Object.assign(f.provider, { supportsPromptCache: true });

  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: "Tópico inicial" });
  await postDm(dm.id, "Aquece");
  await drainOutbox(f.db, f.handlers);
  const before = (await snapshotRows(dm.id))[0]!;

  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: "Tópico reconstruído" });
  await f.db
    .update(schema.promptSnapshots)
    .set({ epoch: "epoch-antigo" })
    .where(
      and(
        eq(schema.promptSnapshots.orgId, f.org.id),
        eq(schema.promptSnapshots.agentId, f.agent.id),
        eq(schema.promptSnapshots.channelId, dm.id),
      ),
    );

  const second = await postDm(dm.id, "Depois da troca de epoch");
  await drainOutbox(f.db, f.handlers);
  expect(f.provider.calls).toHaveLength(2);
  const request = laidOut(f.provider.calls[1]!.request);
  const text = requestText(request);
  expect(systemText(request.system)).toContain("Tópico reconstruído");
  expect(text).not.toContain("Tópico inicial");
  expect(text).not.toContain("# Update");
  expect(count(text, "# Where you are")).toBe(1);

  const after = (await snapshotRows(dm.id))[0]!;
  expect(after.epoch).not.toBe("epoch-antigo");
  expect(after.epoch).toBe(before.epoch);
  expect(after.sections.where?.text).toContain("Tópico reconstruído");

  const run = await runOfMessage(second.id);
  const step = (await modelCallSteps(run.id))[0]!;
  expect(step.prefixReused).toBe(false);
  expect(step.prefix_changed).toContain("where");
  expect(step.epoch).toBe(before.epoch);
});

test("a corrupted snapshot row is discarded and rebuilt with fresh sections and no # Update", async () => {
  f = await setup({ reply: (_request, call) => ({ chunks: [`ok ${call}`] }) });
  Object.assign(f.provider, { supportsPromptCache: true });

  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: "Tópico válido" });
  await postDm(dm.id, "Aquece");
  await drainOutbox(f.db, f.handlers);
  const before = (await snapshotRows(dm.id))[0]!;

  await f.db
    .update(schema.promptSnapshots)
    .set({
      sections: {
        where: { text: "Seção corrompida", sha256: "nao-e-um-hash" },
      } as Record<string, StoredSection>,
    })
    .where(
      and(
        eq(schema.promptSnapshots.orgId, f.org.id),
        eq(schema.promptSnapshots.agentId, f.agent.id),
        eq(schema.promptSnapshots.channelId, dm.id),
      ),
    );

  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: "Tópico após corrupção" });
  const second = await postDm(dm.id, "Depois da corrupção");
  await drainOutbox(f.db, f.handlers);

  const request = laidOut(f.provider.calls[1]!.request);
  const text = requestText(request);
  expect(systemText(request.system)).toContain("Tópico após corrupção");
  expect(text).not.toContain("Seção corrompida");
  expect(text).not.toContain("# Update");

  const after = (await snapshotRows(dm.id))[0]!;
  expect(after.epoch).toBe(before.epoch);
  expect(Object.keys(after.sections).sort()).toEqual([...PROMPT_SECTIONS].sort());
  expect(after.sections.where?.text).toContain("Tópico após corrupção");
  for (const key of PROMPT_SECTIONS) {
    const entry = after.sections[key]!;
    expect(typeof entry.text).toBe("string");
    expect(entry.sha256).toMatch(/^[0-9a-f]{64}$/);
  }

  const run = await runOfMessage(second.id);
  const step = (await modelCallSteps(run.id))[0]!;
  expect(step.prefixReused).toBe(false);
  expect(step.prefix_changed).toContain("where");
});

test("a mutable change too large for an update falls back to fresh content without # Update and stores it", async () => {
  f = await setup({ reply: (_request, call) => ({ chunks: [`ok ${call}`] }) });
  Object.assign(f.provider, { supportsPromptCache: true });

  const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: "Pequeno" });
  await postDm(dm.id, "Aquece");
  await drainOutbox(f.db, f.handlers);
  const before = (await snapshotRows(dm.id))[0]!;

  const longTopic = `Tópico longo ${"detalhe ".repeat(400)}`;
  await updateChannel(f.db, f.owner.id, f.org.id, dm.id, { topic: longTopic });
  const second = await postDm(dm.id, "Depois do tópico longo");
  await drainOutbox(f.db, f.handlers);

  const request = laidOut(f.provider.calls[1]!.request);
  const text = requestText(request);
  expect(systemText(request.system)).toContain(longTopic);
  expect(text).not.toContain("# Update");
  expect(count(text, "# Where you are")).toBe(1);

  const after = (await snapshotRows(dm.id))[0]!;
  expect(after.sections.where?.text).toContain(longTopic);
  expect(after.sections.where?.text).not.toContain("Pequeno");
  expect(after.epoch).toBe(before.epoch);

  const secondRun = await runOfMessage(second.id);
  const secondStep = (await modelCallSteps(secondRun.id))[0]!;
  expect(secondStep.prefixReused).toBe(false);
  expect(secondStep.prefix_changed).toContain("where");

  const third = await postDm(dm.id, "Sem mudança agora");
  await drainOutbox(f.db, f.handlers);
  const thirdRequest = laidOut(f.provider.calls[2]!.request);
  expect(systemText(thirdRequest.system)).toBe(systemText(request.system));
  expect(requestText(thirdRequest)).not.toContain("# Update");
  const thirdRun = await runOfMessage(third.id);
  const thirdStep = (await modelCallSteps(thirdRun.id))[0]!;
  expect(thirdStep.prefixReused).toBe(true);
  expect(thirdStep.prefix_changed).toEqual([]);
});
