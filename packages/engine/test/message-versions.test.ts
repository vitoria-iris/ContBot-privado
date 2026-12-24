import { afterEach, describe, expect, test } from "bun:test";
import { and, asc, eq, schema } from "@contobot/db";
import {
  buildRunContext,
  drainOutbox,
  editMessage,
  openPersonAgentDm,
  postPersonMessage,
  searchForUser,
  showMessageVersion,
  versionsOf,
} from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/** Editing one's last message, with the earlier versions behind arrows (docs/adr/doug-0223-message-versions.md). */

let f = undefined as unknown as Fixture;
afterEach(async () => {
  const open = f;
  f = undefined as unknown as Fixture;
  await open?.close();
});

const deps = () => ({ db: f.db, pubsub: f.pubsub });
const tick = () => new Promise((r) => setTimeout(r, 15));
const run = async () => {
  await drainOutbox(f.db, f.handlers);
  await drainOutbox(f.db, f.handlers);
};

async function dm() {
  f = await setup({
    reply: (request) => {
      const last = JSON.stringify(request.messages.at(-1));
      return { chunks: [last.includes("ALPHA") ? "Resposta ALPHA-REPLY." : "Resposta BETA-REPLY."] };
    },
  });
  return (await openPersonAgentDm(f.db, f.org.id, f.owner.id, f.agent.id)).id;
}

const say = (channelId: string, body: string) =>
  postPersonMessage(deps(), f.owner.id, f.org.id, channelId, { body });

const shown = async (channelId: string) =>
  (
    await f.db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.channelId, channelId))
      .orderBy(asc(schema.messages.createdAt), asc(schema.messages.id))
  ).map((m) => m.body);

const runsOf = (messageId: string) =>
  f.db
    .select()
    .from(schema.agentRuns)
    .where(and(eq(schema.agentRuns.orgId, f.org.id), eq(schema.agentRuns.triggerMessageId, messageId)));

/** What a run of this message reads: the whole request's words. */
async function contextOf(messageId: string) {
  const [r] = await runsOf(messageId);
  if (!r) throw new Error("no run");
  const built = await buildRunContext(f.db, r, f.agent, { maxMessages: 30 });
  return JSON.stringify([built.system, built.messages]);
}

describe("editing a message", () => {
  test("the new words are answered and the old version is nowhere to be read, until shown again", async () => {
    const channel = await dm();
    const first = await say(channel, "ALPHA manda o relatório");
    await run();
    expect(await shown(channel)).toEqual(["ALPHA manda o relatório", "Resposta ALPHA-REPLY."]);
    await tick();

    const edited = await editMessage(deps(), f.owner.id, f.org.id, channel, first.id, {
      body: "BETA manda a planilha",
      clientId: "edit-1",
    });
    expect(versionsOf(edited.meta)).toMatchObject({ number: 2, count: 2 });
    await run();
    expect(await shown(channel)).toEqual(["BETA manda a planilha", "Resposta BETA-REPLY."]);
    const context = await contextOf(edited.id);
    expect(context).toContain("BETA");
    expect(context).not.toContain("ALPHA");
    const found = await searchForUser(f.context, f.owner.id, f.org.id, { text: "ALPHA" });
    expect(JSON.stringify(found)).not.toContain("ALPHA");

    // The same request again (a lost response) writes and starts nothing.
    const again = await editMessage(deps(), f.owner.id, f.org.id, channel, first.id, {
      body: "BETA manda a planilha",
      clientId: "edit-1",
    });
    expect(again.id).toBe(edited.id);
    expect(await runsOf(edited.id)).toHaveLength(1);

    const back = await showMessageVersion(deps(), f.owner.id, f.org.id, channel, edited.id, 1);
    expect(back.messageId).toBe(first.id);
    expect(await shown(channel)).toEqual(["ALPHA manda o relatório", "Resposta ALPHA-REPLY."]);
    // Showing a version queues no run: nothing is done twice.
    await run();
    expect(await shown(channel)).toEqual(["ALPHA manda o relatório", "Resposta ALPHA-REPLY."]);
    expect(await runsOf(first.id)).toHaveLength(1);
  });

  test("an answer still on its way to the old words stops without a word", async () => {
    const channel = await dm();
    const first = await say(channel, "ALPHA conta até dez");
    const [old] = await runsOf(first.id);
    await tick();
    const edited = await editMessage(deps(), f.owner.id, f.org.id, channel, first.id, { body: "BETA conta até dois" });
    await run();
    expect(await shown(channel)).toEqual(["BETA conta até dois", "Resposta BETA-REPLY."]);
    const [after] = await f.db.select().from(schema.agentRuns).where(eq(schema.agentRuns.id, old!.id));
    expect(after?.status).toBe("canceled");
    expect(await runsOf(edited.id)).toHaveLength(1);
  });

  test("an answer already being written is cut: no half reply, no stop note, one new run", async () => {
    const gate = Promise.withResolvers<void>();
    const writing = Promise.withResolvers<void>();
    f = await setup({
      reply: (request) => {
        if (JSON.stringify(request.messages).includes("BETA")) return { chunks: ["Resposta BETA-REPLY."] };
        writing.resolve();
        return { chunks: ["Começo ALPHA ", "e fim ALPHA."], hold: gate.promise };
      },
    });
    const channel = (await openPersonAgentDm(f.db, f.org.id, f.owner.id, f.agent.id)).id;
    const first = await say(channel, "ALPHA escreve um texto longo");
    const working = drainOutbox(f.db, f.handlers);
    await writing.promise;
    await editMessage(deps(), f.owner.id, f.org.id, channel, first.id, { body: "BETA só o título" });
    gate.resolve();
    await working;
    await run();
    expect(await shown(channel)).toEqual(["BETA só o título", "Resposta BETA-REPLY."]);
  });

  test("a memory learned only from the old version leaves and comes back; what was done is told", async () => {
    const channel = await dm();
    const first = await say(channel, "ALPHA manda o e-mail pro cliente");
    await run();
    const [old] = await runsOf(first.id);
    const [memory] = await f.db
      .insert(schema.contextItems)
      .values({
        orgId: f.org.id,
        kind: "fact",
        scopeType: "agent",
        scopeId: f.agent.id,
        agentId: f.agent.id,
        content: "O cliente prefere ALPHA",
        sourceIds: [first.id],
      })
      .returning();
    await f.db.insert(schema.teamActions).values({
      orgId: f.org.id,
      agentId: f.agent.id,
      runId: old!.id,
      channelId: channel,
      source: "tool",
      tool: "send_email",
      summary: "E-mail enviado para cliente@exemplo.com",
    });
    await tick();
    const status = async () =>
      (await f.db.select().from(schema.contextItems).where(eq(schema.contextItems.id, memory!.id)))[0]?.status;

    const edited = await editMessage(deps(), f.owner.id, f.org.id, channel, first.id, { body: "BETA espera" });
    expect(await status()).toBe("archived");
    const context = await contextOf(edited.id);
    expect(context).toContain("E-mail enviado para cliente@exemplo.com");
    expect(context).not.toContain("prefere ALPHA");

    await showMessageVersion(deps(), f.owner.id, f.org.id, channel, edited.id, 1);
    expect(await status()).toBe("active");
  });

  test("only the author's last message, and never over another person's words", async () => {
    const channel = await dm();
    const first = await say(channel, "ALPHA um");
    await tick();
    await say(channel, "BETA dois");
    await expect(editMessage(deps(), f.owner.id, f.org.id, channel, first.id, { body: "x" })).rejects.toMatchObject({
      code: "message.not_last",
    });

    const other = await addMember(f.db, f.org.id, "member", "bia");
    const general = f.general.id;
    await f.db.insert(schema.channelMembers).values({ orgId: f.org.id, channelId: general, userId: other.id });
    const mine = await postPersonMessage(deps(), f.owner.id, f.org.id, general, { body: "bom dia" });
    await tick();
    await postPersonMessage(deps(), other.id, f.org.id, general, { body: "oi" });
    await expect(editMessage(deps(), f.owner.id, f.org.id, general, mine.id, { body: "x" })).rejects.toMatchObject({
      code: "message.version_others",
    });
    await expect(editMessage(deps(), other.id, f.org.id, general, mine.id, { body: "x" })).rejects.toMatchObject({
      code: "message.version_author",
    });
  });
});
