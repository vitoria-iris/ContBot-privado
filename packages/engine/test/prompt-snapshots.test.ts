import { afterEach, beforeEach, expect, test } from "bun:test";
import { type Database, rowsOf, schema, sql } from "@contobot/db";
import { createTestDatabase } from "@contobot/db/testing";
import { sha256 } from "../src/crypto";
import { PROMPT_SECTIONS, type PromptSections, promptSnapshot } from "../src/prompt-snapshots";

let db: Database;
let closeDb: () => Promise<void>;

beforeEach(async () => {
  const handle = await createTestDatabase();
  db = handle.db;
  closeDb = handle.close;
});

afterEach(async () => {
  await closeDb();
});

async function seedIds() {
  const suffix = crypto.randomUUID().slice(0, 8);
  const [org] = await db
    .insert(schema.organizations)
    .values({ name: `Acme ${suffix}` })
    .returning();
  if (!org) throw new Error("org not created");
  const [agent] = await db
    .insert(schema.agents)
    .values({ orgId: org.id, name: `Dev ${suffix}`, handle: `dev-${suffix}`, model: "claude-sonnet-5-5" })
    .returning();
  if (!agent) throw new Error("agent not created");
  const [channel] = await db
    .insert(schema.channels)
    .values({ orgId: org.id, name: `general-${suffix}` })
    .returning();
  if (!channel) throw new Error("channel not created");
  return { orgId: org.id, agentId: agent.id, channelId: channel.id };
}

function makeSections(overrides: Partial<PromptSections> = {}): PromptSections {
  return {
    how_you_work: "How you work base",
    org: "Org base",
    instructions: "Instructions base",
    capabilities: "Capabilities base",
    team: "Team base",
    skills: "Skills base",
    where: "Where base",
    memory: "Memory base",
    wiki: "Wiki base",
    summary: "Summary base",
    ...overrides,
  };
}

type Row = {
  epoch: string;
  created_at: Date | string;
  sections: Record<string, { text: string; sha256: string }>;
};

async function readRow(threadRootId: string): Promise<Row | undefined> {
  const result = await db.execute(
    sql`select epoch, created_at, sections from prompt_snapshots where thread_root_id = ${threadRootId}`,
  );
  return rowsOf<Row>(result)[0];
}

function storedSectionsOf(sections: PromptSections) {
  return Object.fromEntries(
    PROMPT_SECTIONS.map((key) => [key, { text: sections[key], sha256: sha256(sections[key]) }]),
  );
}

function timeOf(value: Date | string): number {
  return (value instanceof Date ? value : new Date(value)).getTime();
}

test("first call stores the snapshot, and a valid hit reuses it without rewriting or repeating unchanged lines", async () => {
  const base = { ...(await seedIds()), threadRootId: crypto.randomUUID(), epoch: "e1" };
  const original = makeSections();

  const first = await promptSnapshot(db, { ...base, sections: original });
  expect(first).toEqual({ sections: original, reused: false, changed: [...PROMPT_SECTIONS] });
  const row = await readRow(base.threadRootId);
  expect(row?.epoch).toBe("e1");
  expect(row?.sections).toEqual(storedSectionsOf(original));
  const createdAt = timeOf(row?.created_at as Date);

  const same = await promptSnapshot(db, { ...base, sections: original });
  expect(same).toEqual({ sections: original, reused: true, changed: [] });
  const unchanged = await readRow(base.threadRootId);
  expect(timeOf(unchanged?.created_at as Date)).toBe(createdAt);
  expect(unchanged?.sections).toEqual(row?.sections);

  const changedTeam = makeSections({ team: "Team base\n@iris joined" });
  const second = await promptSnapshot(db, { ...base, sections: changedTeam });
  expect(second).toEqual({
    sections: original,
    reused: true,
    changed: ["team"],
    update: "# Update\n\n## team\n+ @iris joined",
  });
  const afterHit = await readRow(base.threadRootId);
  expect(timeOf(afterHit?.created_at as Date)).toBe(createdAt);
  expect(afterHit?.sections).toEqual(row?.sections);

  const changedMore = makeSections({ team: "Team base\n@iris joined", memory: "Memory base\nnew fact" });
  const third = await promptSnapshot(db, { ...base, sections: changedMore });
  expect(third.reused).toBe(true);
  expect(third.sections).toEqual(original);
  expect(third.changed).toEqual(["team", "memory"]);
  expect(third.update).toBe("# Update\n\n## team\n+ @iris joined\n\n## memory\n+ new fact");
  expect(third.update).not.toContain("Team base");
  expect(third.update).not.toContain("Memory base");

  const repeated = await promptSnapshot(db, { ...base, sections: changedMore });
  expect(repeated).toEqual(third);
  expect((await readRow(base.threadRootId))?.sections).toEqual(row?.sections);
});

test("changing an immutable section rebuilds from the current sections and resets the snapshot", async () => {
  const seeded = await seedIds();
  for (const key of ["how_you_work", "org", "instructions", "summary"] as const) {
    const base = { ...seeded, threadRootId: crypto.randomUUID(), epoch: "e1" };
    await promptSnapshot(db, { ...base, sections: makeSections() });
    const current = makeSections({ [key]: `${key} changed` } as Partial<PromptSections>);
    const rebuilt = await promptSnapshot(db, { ...base, sections: current });
    expect(rebuilt).toEqual({ sections: current, reused: false, changed: [key] });
    expect((await readRow(base.threadRootId))?.sections).toEqual(storedSectionsOf(current));
    const next = await promptSnapshot(db, { ...base, sections: current });
    expect(next).toEqual({ sections: current, reused: true, changed: [] });
  }
});

test("memory and wiki additions travel as updates, but removing any line rebuilds the whole snapshot", async () => {
  const base = { ...(await seedIds()), threadRootId: crypto.randomUUID(), epoch: "e1" };
  const start = makeSections({ memory: "a\nb\nc", wiki: "w1\nw2\nw2" });
  await promptSnapshot(db, { ...base, sections: start });

  const added = makeSections({ memory: "a\nb\nc\nd", wiki: "w1\nw2\nw2" });
  const update = await promptSnapshot(db, { ...base, sections: added });
  expect(update.reused).toBe(true);
  expect(update.sections).toEqual(start);
  expect(update.changed).toEqual(["memory"]);
  expect(update.update).toBe("# Update\n\n## memory\n+ d");

  const removedMemory = makeSections({ memory: "b\nc\nd", wiki: "w1\nw2\nw2" });
  const rebuilt = await promptSnapshot(db, { ...base, sections: removedMemory });
  expect(rebuilt).toEqual({ sections: removedMemory, reused: false, changed: ["memory"] });
  expect((await readRow(base.threadRootId))?.sections).toEqual(storedSectionsOf(removedMemory));
  const hit = await promptSnapshot(db, { ...base, sections: removedMemory });
  expect(hit).toEqual({ sections: removedMemory, reused: true, changed: [] });

  const removedWikiDuplicate = makeSections({ memory: "a\nb\nc", wiki: "w1\nw2" });
  const wikiFallback = await promptSnapshot(db, { ...base, sections: removedWikiDuplicate });
  expect(wikiFallback).toEqual({ sections: removedWikiDuplicate, reused: false, changed: ["memory", "wiki"] });
  expect((await readRow(base.threadRootId))?.sections).toEqual(storedSectionsOf(removedWikiDuplicate));

  const wikiAdd = await promptSnapshot(db, {
    ...base,
    sections: makeSections({ memory: "a\nb\nc", wiki: "w1\nw2\nw3" }),
  });
  expect(wikiAdd.reused).toBe(true);
  expect(wikiAdd.changed).toEqual(["wiki"]);
  expect(wikiAdd.update).toBe("# Update\n\n## wiki\n+ w3");
});

test("epoch, expiry, and a future date rebuild; a hit just under 24h still reuses", async () => {
  const seeded = await seedIds();
  const epoch = { ...seeded, threadRootId: crypto.randomUUID(), epoch: "e1" };
  await promptSnapshot(db, { ...epoch, sections: makeSections() });
  const changedEpoch = makeSections({ team: "Team base\nguest" });
  const reset = await promptSnapshot(db, { ...epoch, epoch: "e2", sections: changedEpoch });
  expect(reset).toEqual({ sections: changedEpoch, reused: false, changed: ["team"] });
  const epochRow = await readRow(epoch.threadRootId);
  expect(epochRow?.epoch).toBe("e2");
  expect(epochRow?.sections).toEqual(storedSectionsOf(changedEpoch));

  const expired = { ...seeded, threadRootId: crypto.randomUUID(), epoch: "e1" };
  await promptSnapshot(db, { ...expired, sections: makeSections() });
  await db.execute(
    sql`update prompt_snapshots set created_at = now() - interval '24 hours 1 second' where thread_root_id = ${expired.threadRootId}`,
  );
  const oldTime = timeOf((await readRow(expired.threadRootId))?.created_at as Date);
  const expiredResult = await promptSnapshot(db, { ...expired, sections: makeSections() });
  expect(expiredResult).toEqual({ sections: makeSections(), reused: false, changed: [] });
  const afterExpiry = await readRow(expired.threadRootId);
  expect(timeOf(afterExpiry?.created_at as Date)).toBeGreaterThan(oldTime);
  expect(afterExpiry?.sections).toEqual(storedSectionsOf(makeSections()));

  await db.execute(
    sql`update prompt_snapshots set created_at = now() - interval '23 hours 59 minutes' where thread_root_id = ${expired.threadRootId}`,
  );
  const stillFresh = await promptSnapshot(db, { ...expired, sections: makeSections() });
  expect(stillFresh).toEqual({ sections: makeSections(), reused: true, changed: [] });

  const future = { ...seeded, threadRootId: crypto.randomUUID(), epoch: "e1" };
  await promptSnapshot(db, { ...future, sections: makeSections() });
  await db.execute(
    sql`update prompt_snapshots set created_at = now() + interval '1 hour' where thread_root_id = ${future.threadRootId}`,
  );
  const futureResult = await promptSnapshot(db, { ...future, sections: makeSections() });
  expect(futureResult).toEqual({ sections: makeSections(), reused: false, changed: [] });
  expect(timeOf((await readRow(future.threadRootId))?.created_at as Date)).toBeLessThanOrEqual(Date.now() + 1000);
});

test("corrupted snapshots (shape, keys, text, or any hash) rebuild with every section and repair the row", async () => {
  const base = { ...(await seedIds()), threadRootId: crypto.randomUUID(), epoch: "e1" };
  const original = makeSections();
  await promptSnapshot(db, { ...base, sections: original });
  const valid = storedSectionsOf(original);

  const corruptions: unknown[] = [
    [],
    {},
    { ...valid, extra: { text: "x", sha256: sha256("x") } },
    { ...valid, memory: "not an object" },
    { ...valid, memory: { text: "Memory base" } },
    { ...valid, memory: { text: "Memory base", sha256: sha256("Memory base"), extra: true } },
    { ...valid, memory: { text: 5, sha256: sha256("5") } },
    { ...valid, memory: { text: "Memory base", sha256: "bad-hash" } },
    { ...valid, memory: { text: "tampered", sha256: sha256("Memory base") } },
    (() => {
      const missing = { ...valid } as Record<string, unknown>;
      delete missing.wiki;
      return missing;
    })(),
  ];

  for (const corrupted of corruptions) {
    await db.execute(
      sql`update prompt_snapshots set sections = ${JSON.stringify(corrupted)}::jsonb where thread_root_id = ${base.threadRootId}`,
    );
    const current = makeSections({ team: "Team base\nnew" });
    const result = await promptSnapshot(db, { ...base, sections: current });
    expect(result).toEqual({ sections: current, reused: false, changed: [...PROMPT_SECTIONS] });
    expect((await readRow(base.threadRootId))?.sections).toEqual(storedSectionsOf(current));
  }
});

test("the update limit counts the header: exactly 2000 chars is emitted, 2001 rebuilds without truncating", async () => {
  const base = { ...(await seedIds()), threadRootId: crypto.randomUUID(), epoch: "e1" };
  const original = makeSections();
  await promptSnapshot(db, { ...base, sections: original });

  const atLimit = "x".repeat(1980);
  const acceptedSections = makeSections({ team: `Team base\n${atLimit}` });
  const accepted = await promptSnapshot(db, { ...base, sections: acceptedSections });
  expect(accepted.reused).toBe(true);
  expect(accepted.update?.length).toBe(2000);
  expect(accepted.update).toBe(`# Update\n\n## team\n+ ${atLimit}`);
  expect((await readRow(base.threadRootId))?.sections).toEqual(storedSectionsOf(original));

  const overLimit = "y".repeat(1981);
  const overSections = makeSections({ team: `Team base\n${overLimit}` });
  const rebuilt = await promptSnapshot(db, { ...base, sections: overSections });
  expect(rebuilt).toEqual({ sections: overSections, reused: false, changed: ["team"] });
  expect(rebuilt.sections.team).toBe(overSections.team);
  expect((await readRow(base.threadRootId))?.sections).toEqual(storedSectionsOf(overSections));
});

test("line diffs preserve order and duplicates and omit unchanged lines", async () => {
  const base = { ...(await seedIds()), threadRootId: crypto.randomUUID(), epoch: "e1" };
  const original = makeSections({ team: "keep\ndup\ndup\nold", where: "a\na\nb" });
  await promptSnapshot(db, { ...base, sections: original });

  const current = makeSections({ team: "keep\ndup\nnew1\ndup\nnew2", where: "a\nb" });
  const result = await promptSnapshot(db, { ...base, sections: current });
  expect(result.reused).toBe(true);
  expect(result.changed).toEqual(["team", "where"]);
  expect(result.update).toBe("# Update\n\n## team\n- old\n+ new1\n+ new2\n\n## where\n- a");
  expect(result.update).not.toContain("keep");
  expect(result.update).not.toContain("dup");

  const reordered = await promptSnapshot(db, {
    ...base,
    sections: makeSections({ team: "old\ndup\ndup\nkeep", where: "a\na\nb" }),
  });
  expect(reordered.reused).toBe(true);
  expect(reordered.changed).toEqual(["team"]);
  expect(reordered.update).toContain("- keep");
  expect(reordered.update).toContain("+ keep");
  expect(reordered.update).toContain("- dup");
  expect(reordered.update).toContain("+ dup");
});

test("database failure in the cache returns the complete current sections and never throws", async () => {
  const base = { ...(await seedIds()), threadRootId: crypto.randomUUID(), epoch: "e1" };
  const current = makeSections();
  const broken = {
    execute: async () => {
      throw new Error("cache database down");
    },
  } as unknown as Database;
  await expect(promptSnapshot(broken, { ...base, sections: current })).resolves.toEqual({
    sections: current,
    reused: false,
    changed: [...PROMPT_SECTIONS],
  });

  let calls = 0;
  const readFailsWriteWorks = {
    execute: async () => {
      calls++;
      if (calls === 1) throw new Error("read failed");
      return db.execute(sql`select 1`);
    },
  };
  const skippedRead = await promptSnapshot(readFailsWriteWorks as unknown as Database, { ...base, sections: current });
  expect(skippedRead).toEqual({ sections: current, reused: false, changed: [...PROMPT_SECTIONS] });
  expect(calls).toBe(2);
});
