import { describe, expect, test } from "bun:test";
import type { Message } from "../src/api/types";
import { guessReceipt, type ReceiptsState, seedReceipt, seedReceipts } from "../src/realtime/receipts";

/** The rule: each message in turn on the whole state. `seedReceipts` must give the same with one copy of it. */
function oneByOne(state: ReceiptsState, messages: readonly Message[], before?: ReceiptsState): ReceiptsState {
  let next = state;
  for (const m of messages) next = seedReceipt(next, m, before !== undefined && next[m.id] === before[m.id]);
  return next;
}

/** Repeatable random numbers. */
function randomFrom(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const chance = (p: number) => next() < p;
  const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
  const some = <T>(list: readonly T[], p = 0.4): T[] => list.filter(() => chance(p));
  return { chance, pick, some };
}
type Random = ReturnType<typeof randomFrom>;

const AGENTS = ["ada", "theo", "atlas"];
const RUNS = ["r1", "r2", "r3"];
const STATUSES = ["queued", "running", "waiting_input", "waiting_approval", "done", "failed", "canceled"];

const serverReceipts = ({ chance, pick, some }: Random) => ({
  seenBy: some(AGENTS),
  pickedBy: some(AGENTS),
  handled: some(AGENTS).map((agentId) => ({
    agentId,
    runId: pick([...RUNS, null]),
    status: pick(STATUSES),
    ...(chance(0.2) ? { reason: "no_ai" } : {}),
    ...(chance(0.3) ? { outage: true } : {}),
    ...(chance(0.3) ? { quota: pick([{}, { until: "2030-01-01T00:00:00Z" }]) } : {}),
    ...(chance(0.2) ? { computer: pick(["queued", "away", "line"]) } : {}),
    ...(chance(0.2) ? { usage: pick(["plan", "budget"]) } : {}),
    ...(chance(0.2) ? { passed: true } : {}),
    ...(chance(0.3) ? { errorCode: "run.our_error", ...(chance(0.5) ? { errorParams: { a: "b" } } : {}) } : {}),
  })),
  ...(chance(0.2) ? { noAi: true } : {}),
  ...(chance(0.2) ? { platformCap: true } : {}),
  ...(chance(0.3) ? { blocked: some(AGENTS) } : {}),
  ...(chance(0.3) ? { referenced: some(AGENTS) } : {}),
  ...(chance(0.3) ? { decidedBy: "rule" } : {}),
  ...(chance(0.2) ? { reason: "mention_needed" } : {}),
});

const messageOf = (random: Random, id: string) =>
  ({
    id,
    channelId: "c1",
    threadId: null,
    body: "x",
    author: random.chance(0.95) ? { type: random.chance(0.7) ? "person" : "agent", id: "u1" } : undefined,
    mentionedAgentIds: random.chance(0.8) ? random.some(AGENTS) : undefined,
    meta: random.chance(0.3) ? { referencedAgentIds: random.some(AGENTS) } : {},
    ...(random.chance(0.7) ? { receipts: serverReceipts(random) } : {}),
  }) as unknown as Message;

const pageOf = (random: Random, size: number) =>
  Array.from({ length: size }, () => messageOf(random, `m${random.pick([1, 2, 3, 4, 5, 6, 7, 8])}`));

/** A state as a session leaves it: earlier reads, guesses never confirmed and messages being routed. */
function stateOf(random: Random): ReceiptsState {
  let state = oneByOne({}, pageOf(random, random.pick([0, 3, 8])));
  if (random.chance(0.5)) state = guessReceipt(state, random.pick(["m1", "m9"]), random.some(AGENTS));
  if (random.chance(0.3)) state = { ...state, m2: { ...(state.m2 ?? { routed: false, agents: [] }), picking: true } };
  return state;
}

/** Counts whole copies of a state: `{ ...state }` asks for its keys once. */
function counted(state: ReceiptsState) {
  const seen = { copies: 0 };
  const proxy = new Proxy(state, {
    ownKeys: (target) => {
      seen.copies += 1;
      return Reflect.ownKeys(target);
    },
  });
  return { proxy, seen };
}

describe("a read of messages", () => {
  test("gives what each message in turn gave, repeated messages and earlier states included", () => {
    let changed = 0;
    let kept = 0;
    for (let seed = 1; seed <= 6000; seed++) {
      const random = randomFrom(seed);
      const state = stateOf(random);
      // Asked before something changed, with nothing changed since, or an open with no earlier state.
      const before = random.pick([undefined, state, stateOf(random), { ...state, m1: undefined } as never]);
      const page = pageOf(random, random.pick([0, 1, 4, 12]));
      // The same read seeded again, as the page does each time its list changes.
      if (random.chance(0.2)) page.push(...page);
      const was = structuredClone(state);

      const expected = oneByOne(state, page, before);
      const got = seedReceipts(state, page, before);

      expect(got).toStrictEqual(expected);
      expect(Object.keys(got)).toEqual(Object.keys(expected));
      expect(state).toStrictEqual(was);
      // The same objects stay the same, the state included: what draws them compares by identity.
      expect(got === state).toBe(expected === state);
      for (const id of Object.keys(state)) expect(got[id] === state[id]).toBe(expected[id] === state[id]);
      if (got === state) kept += 1;
      else changed += 1;
    }
    expect(changed).toBeGreaterThan(1000);
    expect(kept).toBeGreaterThan(500);
  });

  test("copies the receipts of the other conversations once a page, and never when nothing changed", () => {
    const random = randomFrom(7);
    const others = Object.fromEntries(
      Array.from({ length: 300 }, (_, i) => [`other${i}`, { routed: true, agents: [] }]),
    ) as ReceiptsState;
    const page = Array.from({ length: 100 }, (_, i) => messageOf(random, `m${i}`));

    const opened = counted(others);
    const after = seedReceipts(opened.proxy, page);
    expect(opened.seen.copies).toBe(1);
    expect(after.other7).toBe(others.other7 as never);

    const again = counted(after);
    expect(seedReceipts(again.proxy, page)).toBe(again.proxy);
    expect(again.seen.copies).toBe(0);
  });
});
