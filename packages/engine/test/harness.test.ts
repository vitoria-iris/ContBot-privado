import { afterEach, describe, expect, test } from "bun:test";
import { asc, eq, schema } from "@contobot/db";
import {
  CLAUDE_HARNESS,
  checkOutcome,
  createAgent,
  createCredential,
  DEFAULT_HARNESS,
  draftHash,
  drainOutbox,
  GPT_HARNESS,
  HARNESS_BLOCK_MAX_CHARS,
  HARNESS_HEADING,
  HARNESS_PROFILES,
  type HarnessProfile,
  harnessBlock,
  harnessFor,
  modelKey,
  postPersonMessage,
  replyWords,
  reviewReply,
  selfCheck,
  syncHarness,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

describe("the profile follows the model's family", () => {
  test("Claude ids, aliases and routed ids pick the Claude profile", () => {
    for (const model of [
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
      "commandcode:claude-opus-5-5",
      "anthropic/claude-sonnet-5-5",
      "claude-opus-5-5[1m]",
      "opus",
      "sonnet",
      "haiku",
    ])
      expect(harnessFor({ model }).profile.id, model).toBe("claude");
  });

  test("GPT ids and Codex models pick the GPT profile", () => {
    for (const model of [
      "gpt-6.2-sol",
      "gpt-6-luna",
      "commandcode:gpt-6.1-sol",
      "openai/gpt-6.3-astra",
      "gpt-6.1-codex",
    ])
      expect(harnessFor({ model }).profile.id, model).toBe("gpt");
  });

  test("a model no profile knows falls to the default, which adds nothing", () => {
    for (const model of ["deepseek-flash", "gemini-3.5-flash-lite", "kimi-k3.1-pro", "", "   ", "custom:abc:m"])
      expect(harnessFor({ model }).profile, model).toBe(DEFAULT_HARNESS);
    expect(harnessFor({}).by).toBe("default");
    expect(harnessFor({ model: null, brain: "model" }).profile).toBe(DEFAULT_HARNESS);
    expect(harnessBlock(DEFAULT_HARNESS)).toBeNull();
    expect(
      selfCheck({ profile: DEFAULT_HARNESS, state: undefined, reply: `TODO ${"word ".repeat(900)}`, calls: 9 }),
    ).toBeNull();
  });

  test("a computer brain on its program's default model is told by the brain; one with a model by the model", () => {
    expect(harnessFor({ model: undefined, brain: "claude_code" })).toMatchObject({ by: "brain" });
    expect(harnessFor({ model: "auto", brain: "codex" }).profile.id).toBe("gpt");
    expect(harnessFor({ model: "opus", brain: "claude_code" }).by).toBe("model");
    expect(harnessFor({ brain: "opencode" }).profile).toBe(DEFAULT_HARNESS);
    // The model wins over the brain: Claude Code pointed at a GPT-named model reads the GPT profile.
    expect(harnessFor({ model: "gpt-6.1-codex", brain: "claude_code" }).profile.id).toBe("gpt");
  });

  test("a profile that throws on an odd id never breaks the choice", () => {
    const broken: HarnessProfile = {
      ...CLAUDE_HARNESS,
      id: "broken",
      matches: () => {
        throw new Error("boom");
      },
    };
    expect(harnessFor({ model: "claude-opus-5-5" }, [broken, GPT_HARNESS]).profile).toBe(DEFAULT_HARNESS);
  });

  test("a new family is one more entry, tried in order, with nothing else changed", () => {
    const gemini: HarnessProfile = {
      id: "gemini",
      matches: (m) => modelKey(m).startsWith("gemini"),
      work: ["Cite the source of every figure."],
      reply: { maxWords: 120, style: "Plain." },
      verify: { level: "light", checklist: ["Is it sourced?"], minCalls: 1, maxPasses: 1 },
    };
    const profiles = [...HARNESS_PROFILES, gemini];
    expect(harnessFor({ model: "gemini-3.5-flash-lite" }, profiles).profile.id).toBe("gemini");
    expect(harnessFor({ model: "claude-opus-5-5" }, profiles).profile.id).toBe("claude");
    expect(harnessBlock(gemini)).toContain("Cite the source of every figure.");
  });
});

describe("the block a profile adds", () => {
  test("every real profile's block says its work, its reply size and stays within its budget", () => {
    for (const profile of [CLAUDE_HARNESS, GPT_HARNESS]) {
      const block = harnessBlock(profile) ?? "";
      expect(block.startsWith(HARNESS_HEADING)).toBe(true);
      expect(block).toContain(`about ${profile.reply.maxWords} words`);
      for (const rule of profile.work) expect(block).toContain(rule);
      expect(block).toContain("never overrides # Conduct");
      expect(block.length).toBeLessThanOrEqual(HARNESS_BLOCK_MAX_CHARS);
    }
  });

  test("the two profiles differ: that is the point of having two", () => {
    expect(harnessBlock(CLAUDE_HARNESS)).not.toBe(harnessBlock(GPT_HARNESS));
    expect(CLAUDE_HARNESS.verify.level).not.toBe(GPT_HARNESS.verify.level);
  });

  test("syncHarness puts the block before the turn's blocks, swaps it with the model and drops it for an unknown one", () => {
    const t = {
      system: [{ text: "# Conduct" }, { text: "# Your team" }, { text: "# Now", turn: true }],
      harness: undefined as import("../src").HarnessState | undefined,
    };
    const first = syncHarness(t, { model: "claude-opus-5-5", brain: "model", enabled: true });
    expect(first?.profile.id).toBe("claude");
    expect(t.system.map((b) => b.text.split("\n")[0])).toEqual(["# Conduct", "# Your team", HARNESS_HEADING, "# Now"]);
    // Same model again: nothing to do, nothing recorded.
    expect(syncHarness(t, { model: "claude-opus-5-5", brain: "model", enabled: true })).toBeNull();
    // Another family replaces it, never stacks.
    expect(syncHarness(t, { model: "gpt-6.2-sol", brain: "model", enabled: true })?.profile.id).toBe("gpt");
    expect(t.system.filter((b) => b.text.startsWith(HARNESS_HEADING))).toHaveLength(1);
    expect(t.system.find((b) => b.text.startsWith(HARNESS_HEADING))?.text).toContain("Split the request");
    // A model with no profile leaves none.
    syncHarness(t, { model: "deepseek-flash", brain: "model", enabled: true });
    expect(t.system.some((b) => b.text.startsWith(HARNESS_HEADING))).toBe(false);
    expect(t.harness?.profile).toBe("default");
  });

  test("switched off, no model reads a block", () => {
    const t = { system: [{ text: "# Conduct" }], harness: undefined };
    syncHarness(t, { model: "claude-opus-5-5", brain: "model", enabled: false });
    expect(t.system).toHaveLength(1);
  });
});

describe("the self-check", () => {
  const claude = CLAUDE_HARNESS;

  test("code sees a reply too long for its profile, and blanks left in it; code blocks and short replies pass", () => {
    expect(reviewReply("Done. The report is ready.", claude)).toEqual([]);
    expect(reviewReply("word ".repeat(claude.reply.maxWords * 2), claude)).toEqual(["too_long"]);
    expect(reviewReply(`\`\`\`\n${"code ".repeat(900)}\n\`\`\`\nDone.`, claude)).toEqual([]);
    expect(reviewReply("Total: TODO", claude)).toEqual(["placeholder"]);
    expect(reviewReply("Dear [...], thanks", claude)).toEqual(["placeholder"]);
    expect(reviewReply("The todo list is empty.", claude)).toEqual([]);
    expect(replyWords("a b\n```\nx y z\n```\nc")).toBe(3);
  });

  test("light asks only after real work or a finding; strict asks after any work", () => {
    const ask = (profile: HarnessProfile, calls: number, reply = "All set.") =>
      selfCheck({ profile, state: undefined, reply, calls });
    expect(ask(CLAUDE_HARNESS, 0)).toBeNull();
    expect(ask(CLAUDE_HARNESS, 1)).toBeNull();
    expect(ask(CLAUDE_HARNESS, 2)).not.toBeNull();
    expect(ask(CLAUDE_HARNESS, 0, "Total: TODO")?.findings).toEqual(["placeholder"]);
    expect(ask(GPT_HARNESS, 0)).toBeNull();
    expect(ask(GPT_HARNESS, 1)).not.toBeNull();
  });

  test("the nudge holds the reply back, lists the profile's checks and the findings, and offers to let it go as it is", () => {
    const asked = selfCheck({ profile: GPT_HARNESS, state: undefined, reply: "Total: TODO", calls: 3 });
    expect(asked?.nudge).toContain("Not posted yet");
    for (const [i, line] of GPT_HARNESS.verify.checklist.entries()) expect(asked?.nudge).toContain(`${i + 1}. ${line}`);
    expect(asked?.nudge).toContain("blank left to fill");
    expect(asked?.nudge).toContain("end your turn without any text");
  });

  test("once per run: the budget of passes is the profile's", () => {
    const state = { profile: "claude", model: "claude-opus-5-5", asked: 1 };
    expect(selfCheck({ profile: CLAUDE_HARNESS, state, reply: "x TODO", calls: 5 })).toBeNull();
    expect(
      selfCheck({ profile: CLAUDE_HARNESS, state: { ...state, asked: 0 }, reply: "x TODO", calls: 5 }),
    ).not.toBeNull();
  });

  test("an empty draft is never checked, and the record keeps a hash, not the words", () => {
    expect(selfCheck({ profile: GPT_HARNESS, state: undefined, reply: "  ", calls: 4 })).toBeNull();
    const hash = draftHash("The  total is\n42.");
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
    expect(hash).toBe(draftHash("The total is 42."));
    const state = { profile: "gpt", model: "gpt-6-sol", asked: 1, draft: hash };
    expect(checkOutcome(state, "The total is 42.")).toEqual({ revised: false });
    expect(checkOutcome(state, "The total is 43.")).toEqual({ revised: true });
    expect(checkOutcome(state, "")).toEqual({ revised: false });
  });
});

const systemOf = (request: { system: unknown }) => JSON.stringify(request.system);

describe("a run reads the harness of its model", () => {
  test("a Claude agent reads the Claude block, once, in the system prompt, and the run records it", async () => {
    f = await setup({ harness: true, reply: () => ({ chunks: ["Pronto."] }) });
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body: "@dev oi" });
    await drainOutbox(f.db, f.handlers);
    const system = systemOf(f.provider.calls[0]?.request ?? { system: "" });
    expect(system).toContain(HARNESS_HEADING);
    expect(system.split(HARNESS_HEADING)).toHaveLength(2);
    expect(system).toContain("Lead with the result");
    expect(system).not.toContain("Split the request");
    const [run] = await f.db.select().from(schema.agentRuns);
    const steps = await f.db
      .select()
      .from(schema.agentRunSteps)
      .where(eq(schema.agentRunSteps.runId, run?.id ?? ""))
      .orderBy(asc(schema.agentRunSteps.seq));
    const recorded = steps.map((s) => (s.data as { harness?: unknown } | null)?.harness).filter(Boolean);
    expect(recorded).toEqual([{ profile: "claude", by: "model", verify: "light", model: "claude-sonnet-5-5" }]);
  });

  test("a GPT agent reads the GPT block, not the Claude one", async () => {
    f = await setup({ harness: true, reply: () => ({ chunks: ["Pronto."] }) });
    await createCredential(f.db, f.keyWrapper, f.owner.id, f.org.id, {
      provider: "openai",
      label: "openai",
      apiKey: "sk-proj-openai-9999",
      makeDefault: true,
    });
    const gpt = await createAgent(f.db, f.owner.id, f.org.id, { name: "Gpt", handle: "gpt" }, { model: "gpt-6-sol" });
    await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, agentId: gpt.id });
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body: "@gpt oi" });
    await drainOutbox(f.db, f.handlers);
    const system = systemOf(f.openaiProvider.calls[0]?.request ?? { system: "" });
    expect(system).toContain("Split the request");
    expect(system).not.toContain("Lead with the result");
  });

  test("a model with no profile reads the prompt it always read", async () => {
    f = await setup({ harness: true, reply: () => ({ chunks: ["Pronto."] }) });
    await createCredential(f.db, f.keyWrapper, f.owner.id, f.org.id, {
      provider: "deepseek",
      label: "ds",
      apiKey: "sk-deepseek-9999",
      makeDefault: true,
    });
    const ds = await createAgent(f.db, f.owner.id, f.org.id, { name: "Ds", handle: "ds" }, { model: "deepseek-flash" });
    await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: f.general.id, agentId: ds.id });
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body: "@ds oi" });
    await drainOutbox(f.db, f.handlers);
    const call = f.provider.calls.find((c) => c.request.model === "deepseek-flash");
    expect(call).toBeDefined();
    expect(systemOf(call?.request ?? { system: "" })).not.toContain(HARNESS_HEADING);
  });

  test("switched off, the Claude agent reads no harness and is never checked", async () => {
    f = await setup({ harness: false, reply: () => ({ chunks: ["Total: TODO"] }) });
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body: "@dev oi" });
    await drainOutbox(f.db, f.handlers);
    expect(systemOf(f.provider.calls[0]?.request ?? { system: "" })).not.toContain(HARNESS_HEADING);
    expect(f.provider.calls).toHaveLength(1);
  });
});

describe("a run checks its reply before it delivers", () => {
  const stepsOf = async (runId: string) =>
    (
      await f.db
        .select()
        .from(schema.agentRunSteps)
        .where(eq(schema.agentRunSteps.runId, runId))
        .orderBy(asc(schema.agentRunSteps.seq))
    ).map((s) => s.data as Record<string, unknown>);

  const agentWords = async () =>
    (await f.db.select().from(schema.messages))
      .filter((m) => m.authorAgentId === f.agent.id)
      .map((m) => m.body)
      .filter(Boolean);

  test("a draft with a blank is held, the agent is asked once, and its corrected reply is the one posted", async () => {
    f = await setup({
      harness: true,
      reply: (_request, call) => ({ chunks: [call === 1 ? "Total: TODO" : "Total: 42"] }),
    });
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "@dev total?",
    });
    await drainOutbox(f.db, f.handlers);
    expect(f.provider.calls).toHaveLength(2);
    const second = JSON.stringify(f.provider.calls[1]?.request.messages);
    expect(second).toContain("Not posted yet");
    expect(second).toContain("blank left to fill");
    expect(await agentWords()).toEqual(["Total: 42"]);
    const [run] = await f.db.select().from(schema.agentRuns);
    expect(run?.status).toBe("done");
    const steps = await stepsOf(run?.id ?? "");
    expect(
      steps.find((s) => s.harnessCheck && (s.harnessCheck as { asked?: boolean }).asked)?.harnessCheck,
    ).toMatchObject({
      asked: true,
      profile: "claude",
      findings: ["placeholder"],
    });
    expect(steps.find((s) => (s.harnessCheck as { done?: boolean } | undefined)?.done)?.harnessCheck).toEqual({
      done: true,
      revised: true,
    });
    // The record never holds the reply.
    expect(JSON.stringify(steps)).not.toContain("Total: 42");
  });

  test("a clean reply with no work behind it goes straight out: no extra call", async () => {
    f = await setup({ harness: true, reply: () => ({ chunks: ["Tudo certo."] }) });
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body: "@dev oi" });
    await drainOutbox(f.db, f.handlers);
    expect(f.provider.calls).toHaveLength(1);
    expect(await agentWords()).toEqual(["Tudo certo."]);
  });

  test("when the agent adds nothing after the check, its draft is posted as it was", async () => {
    f = await setup({
      harness: true,
      reply: (_request, call) => ({ chunks: [call === 1 ? "Total: TODO" : ""] }),
    });
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "@dev total?",
    });
    await drainOutbox(f.db, f.handlers);
    expect(await agentWords()).toEqual(["Total: TODO"]);
    const [run] = await f.db.select().from(schema.agentRuns);
    expect(run?.status).toBe("done");
  });

  test("it asks once a run: a second draft with the same blank is not held again", async () => {
    f = await setup({ harness: true, reply: () => ({ chunks: ["Total: TODO"] }) });
    await postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, {
      body: "@dev total?",
    });
    await drainOutbox(f.db, f.handlers);
    expect(f.provider.calls).toHaveLength(2);
    expect((await agentWords()).at(-1)).toBe("Total: TODO");
  });
});
