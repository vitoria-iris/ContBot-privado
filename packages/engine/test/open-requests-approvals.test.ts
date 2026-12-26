import { afterEach, describe, expect, test } from "bun:test";
import { schema } from "@contobot/db";
import {
  createAgent,
  createChannel,
  NEW_AGENT_DEFAULTS,
  OPEN_APPROVALS_LIMIT,
  openDm,
  openRequestsBlock,
  openRequestsOf,
  openRequestsWithApprovalsOf,
} from "../src";
import { type Fixture, setup } from "./fixtures";

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const HOUR = 3600_000;

/** An approval card of `agentId` in `channelId`, asked `minutesAgo`. */
async function card(opts: {
  agentId?: string;
  channelId?: string;
  title: string;
  minutesAgo: number;
  status?: "pending" | "approved" | "refused" | "expired" | "canceled";
  expiresIn?: number;
}) {
  const [row] = await f.db
    .insert(schema.approvals)
    .values({
      orgId: f.org.id,
      agentId: opts.agentId ?? f.agent.id,
      channelId: opts.channelId ?? f.general.id,
      threadRootId: opts.channelId ?? f.general.id,
      toolUseId: `tu-${opts.title}`,
      tool: "github_merge_pull_request",
      scope: "",
      params: {},
      actionHash: `h-${opts.title}`,
      title: opts.title,
      status: opts.status ?? "pending",
      expiresAt: new Date(Date.now() + (opts.expiresIn ?? HOUR)),
      createdAt: new Date(Date.now() - opts.minutesAgo * 60_000),
    })
    .returning({ id: schema.approvals.id });
  return row?.id as string;
}

const read = (channelId = f.general.id) => openRequestsWithApprovalsOf(f.db, f.org.id, f.agent.id, channelId);

describe("the agent's approval cards in # Your open requests", () => {
  test("its pending cards from any conversation, newest first", async () => {
    f = await setup();
    const ops = await createChannel(f.db, f.owner.id, f.org.id, { name: "ops" });
    const older = await card({ title: "Merge PR #1", minutesAgo: 30 });
    const newer = await card({ title: "Deploy api", minutesAgo: 5, channelId: ops.id });

    const rows = await read();
    expect(rows.map((r) => r.id)).toEqual([newer, older]);
    const block = openRequestsBlock(rows) ?? "";
    expect(block).toContain(`- ${newer}: an approval card, "Deploy api", in #ops`);
    expect(block).toContain(`- ${older}: an approval card, "Merge PR #1", in #general`);
    expect(block.indexOf(newer)).toBeLessThan(block.indexOf(older));
    expect(block).toContain("You can't withdraw one from another conversation");
    // Nothing to withdraw: the withdraw rule is said only with requests that can be.
    expect(block).not.toContain("withdraw the request at once");
    // `withdraw_request` and the other readers still see only what can be withdrawn.
    expect(await openRequestsOf(f.db, f.org.id, f.agent.id, f.general.id)).toEqual([]);
  });

  test(`at most ${OPEN_APPROVALS_LIMIT}, the newest`, async () => {
    f = await setup();
    const ids: string[] = [];
    for (let i = 0; i < OPEN_APPROVALS_LIMIT + 3; i++)
      ids.push(await card({ title: `Card ${i}`, minutesAgo: 100 - i }));
    const rows = await read();
    expect(rows).toHaveLength(OPEN_APPROVALS_LIMIT);
    expect(rows.map((r) => r.id)).toEqual(ids.slice(-OPEN_APPROVALS_LIMIT).reverse());
  });

  test("decided, canceled and expired cards are left out", async () => {
    f = await setup();
    const open = await card({ title: "Open", minutesAgo: 1 });
    await card({ title: "Approved", minutesAgo: 2, status: "approved" });
    await card({ title: "Refused", minutesAgo: 3, status: "refused" });
    await card({ title: "Canceled", minutesAgo: 4, status: "canceled" });
    await card({ title: "Expired", minutesAgo: 5, status: "expired" });
    await card({ title: "Past its time", minutesAgo: 6, expiresIn: -60_000 });
    expect((await read()).map((r) => r.id)).toEqual([open]);
  });

  test("a private conversation's card shows neither its title nor where, but in that conversation", async () => {
    f = await setup();
    const secret = await createChannel(f.db, f.owner.id, f.org.id, { name: "board-salaries", visibility: "private" });
    const dm = await openDm(f.db, f.owner.id, f.org.id, { agentId: f.agent.id });
    const inPrivate = await card({ title: "Pay Ana's raise", minutesAgo: 2, channelId: secret.id });
    const inDm = await card({ title: "Email the lawyer", minutesAgo: 1, channelId: dm.id });

    const fromGeneral = await read();
    const block = openRequestsBlock(fromGeneral) ?? "";
    expect(block).toContain(`- ${inDm}: an approval card, in a private conversation`);
    expect(block).toContain(`- ${inPrivate}: an approval card, in a private conversation`);
    for (const leak of ["Pay Ana", "board-salaries", "Email the lawyer", "in a DM"]) expect(block).not.toContain(leak);
    // Masked in the database's answer itself, not only in the line.
    for (const r of fromGeneral)
      expect(r).toMatchObject({ what: "", channelName: "", channelId: null, privateChannel: true });

    // In the private channel itself the people there see the card: nothing is masked.
    const here = openRequestsBlock(await read(secret.id)) ?? "";
    expect(here).toContain(`- ${inPrivate}: an approval card, "Pay Ana's raise", in #board-salaries`);
    expect(here).toContain(`- ${inDm}: an approval card, in a private conversation`);
  });

  test("another agent's cards never show", async () => {
    f = await setup();
    const other = await createAgent(f.db, f.owner.id, f.org.id, { name: "Ops", handle: "ops" }, NEW_AGENT_DEFAULTS);
    const mine = await card({ title: "Mine", minutesAgo: 2 });
    await card({ title: "Theirs", minutesAgo: 1, agentId: other.id });
    const rows = await read();
    expect(rows.map((r) => r.id)).toEqual([mine]);
    expect(openRequestsBlock(rows)).not.toContain("Theirs");
  });

  test("with none, no block", async () => {
    f = await setup();
    expect(openRequestsBlock(await read())).toBeNull();
  });
});
