import { afterEach, expect, test } from "bun:test";
import { schema } from "@contobot/db";
import { laidOut } from "@contobot/providers";
import { drainOutbox, openDm, postPersonMessage } from "../src";
import { type ContextBlock, HISTORY_ANCHOR_WINDOW } from "../src/context";
import { freezePrompt, promptSectionsOf, withFrozenPrompt } from "../src/frozen-prompt";
import { type Fixture, setup } from "./fixtures";

let f: Fixture | undefined;

afterEach(async () => {
  await f?.close();
  f = undefined;
});

const blocks = (over: { team?: string; where?: string; perMessage?: string } = {}): ContextBlock[] => [
  { section: "how_you_work", text: "# Conduct" },
  { section: "org", text: "# Org", cache: true },
  { section: "instructions", text: "You are Dev" },
  { section: "team", conversation: true, text: over.team ?? "# Your team\n@iris" },
  {
    section: "skills",
    cache: true,
    text: "# Skills\nown\nmatched",
    apiSplit: { system: "# Skills\nown", notes: "matched" },
  },
  { text: "# Computer" },
  { turn: true, text: "# Now\n10:00" },
  {
    turn: true,
    section: "where",
    text: `${over.where ?? "# Where you are\n#ops"}${over.perMessage ?? ""}`,
    ...(over.perMessage ? { perMessage: over.perMessage } : {}),
  },
  { turn: true, found: true, text: "# What you know (memory)\nfact" },
];

const systemOf = (b: readonly { text: string }[]) =>
  (b as ContextBlock[]).filter((x) => !x.turn && !x.found).map((x) => x.text);
const notesOf = (b: readonly { text: string }[]) =>
  (b as ContextBlock[]).filter((x) => x.turn || x.found).map((x) => x.text);

test("without a frozen prompt the run's blocks go as they were built", () => {
  const built = blocks();
  expect(withFrozenPrompt(built, undefined)).toEqual(built);
});

test("sections go once, in their fixed order; what follows the message and what was found stay in the turn", () => {
  const built = blocks({ perMessage: "\n@bia also got this message." });
  expect(promptSectionsOf(built).where).toBe("# Where you are\n#ops");
  const sent = withFrozenPrompt(built, { epoch: "e", reused: false, changed: [] }) as ContextBlock[];
  expect(systemOf(sent)).toEqual([
    "# Conduct",
    "# Org",
    "You are Dev",
    "# Your team\n@iris",
    "# Skills\nown",
    "# Where you are\n#ops",
    "# Computer",
  ]);
  expect(notesOf(sent)).toEqual([
    "# Now\n10:00",
    "# What you know (memory)\nfact",
    "matched",
    "@bia also got this message.",
  ]);
  expect(sent.filter((b) => b.cache).map((b) => b.text)).toEqual(["# Org", "# Skills\nown"]);
});

test("a section gone or new since the snapshot keeps the system's bytes and travels in the update", async () => {
  f = await setup();
  const key = {
    orgId: f.org.id,
    agentId: f.agent.id,
    channelId: f.general.id,
    threadRootId: f.general.id,
    model: "m",
    credentialId: null,
    personId: f.owner.id,
  };
  const first = await freezePrompt(f.db, { ...key, system: blocks() });
  if (!first) throw new Error("no frozen prompt");
  const gone = blocks().filter((b) => b.section !== "team");
  const second = await freezePrompt(f.db, { ...key, system: gone });
  if (!second) throw new Error("no frozen prompt");
  expect(second).toMatchObject({ epoch: first.epoch, reused: true, changed: ["team"] });
  const sent = withFrozenPrompt(gone, second);
  expect(systemOf(sent)).toEqual(systemOf(withFrozenPrompt(blocks(), first)));
  expect(notesOf(sent)[0]).toContain("## team\n- # Your team\n- @iris");
  // As a run that resumes reads it back from its row: the same request.
  expect(withFrozenPrompt(JSON.parse(JSON.stringify(gone)), JSON.parse(JSON.stringify(second)))).toEqual(sent);
});

test("another person's run never reads the snapshot written for the first one", async () => {
  f = await setup();
  const key = {
    orgId: f.org.id,
    agentId: f.agent.id,
    channelId: f.general.id,
    threadRootId: f.general.id,
    model: "m",
    credentialId: null,
  };
  await freezePrompt(f.db, { ...key, personId: f.owner.id, system: blocks({ team: "# Your team\n@private-agent" }) });
  const system = blocks({ team: "# Your team" });
  const other = await freezePrompt(f.db, { ...key, personId: Bun.randomUUIDv7(), system });
  if (!other) throw new Error("no frozen prompt");
  expect(other.reused).toBe(false);
  expect(JSON.stringify(withFrozenPrompt(system, other))).not.toContain("@private-agent");
  expect(await f.db.select().from(schema.promptSnapshots)).toHaveLength(1);
});

test("blocks with no sections (a transcript written before) freeze nothing", async () => {
  f = await setup();
  const frozen = await freezePrompt(f.db, {
    orgId: f.org.id,
    agentId: f.agent.id,
    channelId: f.general.id,
    threadRootId: f.general.id,
    model: "m",
    credentialId: null,
    personId: null,
    system: [{ text: "# Conduct" }],
  });
  expect(frozen).toBeNull();
  expect(await f.db.select().from(schema.promptSnapshots)).toHaveLength(0);
});

test("a long thread keeps its start between runs and never reads fewer messages than before", async () => {
  f = await setup({ reply: (_r, call) => ({ chunks: [`r${call}`] }) });
  Object.assign(f.provider, { supportsPromptCache: true });
  const fx = f;
  const dm = await openDm(fx.db, fx.owner.id, fx.org.id, { agentId: fx.agent.id });
  const deps = { db: fx.db, pubsub: fx.pubsub };
  const root = await postPersonMessage(deps, fx.owner.id, fx.org.id, dm.id, { body: "root" });
  await drainOutbox(fx.db, fx.handlers);
  // One id in ten marks an anchor here: the same one stands in the window for the three runs.
  const at = Date.now() - 60_000;
  await fx.db.insert(schema.messages).values(
    Array.from({ length: 60 }, (_, i) => ({
      id: `${Bun.randomUUIDv7().slice(0, -6)}${(i % 10 === 5 ? 5 : 6).toString(16).padStart(6, "0")}`,
      orgId: fx.org.id,
      channelId: dm.id,
      threadId: root.id,
      authorType: "person" as const,
      authorUserId: fx.owner.id,
      body: `old ${i}.`,
      createdAt: new Date(at + i * 100),
    })),
  );
  const starts: string[] = [];
  for (let i = 0; i < 3; i++) {
    await postPersonMessage(deps, fx.owner.id, fx.org.id, dm.id, { body: `ask ${i}`, threadId: root.id });
    await drainOutbox(fx.db, fx.handlers);
    const request = fx.provider.calls.filter((c) => c.request.notes).at(-1)?.request; // not the summary's call
    if (!request) throw new Error("no call");
    const text = JSON.stringify(laidOut(request).messages);
    const shown = [...new Set(text.match(/old \d+\./g))];
    starts.push(shown[0] ?? "");
    expect(shown.length).toBeLessThanOrEqual(30 + HISTORY_ANCHOR_WINDOW);
    expect(shown.length + 2 * i + 1).toBeGreaterThanOrEqual(30);
  }
  expect(new Set(starts).size).toBe(1);
  expect(starts[0]).not.toBe("");
});
