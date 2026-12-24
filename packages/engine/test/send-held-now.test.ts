import { afterEach, expect, test } from "bun:test";
import { eq, schema } from "@contobot/db";
import { NotFoundError, postPersonMessage, sendMessageNow, setWorkspaceBusyMessageMode } from "../src";
import { addMember, type Fixture, setup } from "./fixtures";

/** "Enviar agora" on a held message (docs/adr/doug-0091-steer-like-lab.md, addendum 2026-12-24). */

let f: Fixture;
afterEach(async () => {
  const current = f;
  f = undefined as unknown as Fixture;
  await current?.close();
});

const ask = (body: string) =>
  postPersonMessage({ db: f.db, pubsub: f.pubsub }, f.owner.id, f.org.id, f.general.id, { body });
const send = (messageId: string, userId = f.owner.id) =>
  sendMessageNow({ db: f.db, pubsub: f.pubsub }, userId, f.org.id, messageId);
const runs = () => f.db.select().from(schema.agentRuns);
const bodyMeta = async (id: string) => (await f.db.select().from(schema.messages).where(eq(schema.messages.id, id)))[0];

/** The agent working on a first request, with the workspace holding what comes next for after it. */
async function working() {
  f = await setup();
  await setWorkspaceBusyMessageMode(f.db, f.owner.id, f.org.id, "queue");
  await ask("@dev faz o relatório");
  const [run] = await runs();
  if (!run) throw new Error("no run");
  await f.db.update(schema.agentRuns).set({ status: "running", startedAt: new Date() });
  return run.id;
}

test("a message left for after the task goes into the run now, which goes on", async () => {
  const runId = await working();
  const held = await ask("@dev e manda em PDF");
  expect((await runs())[0]).toMatchObject({ pendingMessageIds: [], afterMessageIds: [held.id] });
  const events = f.listen(f.general.id);

  expect(await send(held.id)).toEqual({ sent: true });

  const all = await runs();
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({ id: runId, status: "running", pendingMessageIds: [held.id], afterMessageIds: [] });
  expect(events).toContainEqual(expect.objectContaining({ type: "agent.run.steered", runId, now: true }));
  const message = await bodyMeta(held.id);
  expect(message).toMatchObject({ body: "@dev e manda em PDF", meta: { steerNow: true } });

  // Pressed twice: still once in the inbox.
  await send(held.id);
  expect((await runs())[0]?.pendingMessageIds).toEqual([held.id]);
});

test("without the press it stays for after the task", async () => {
  await working();
  const held = await ask("@dev e manda em PDF");
  expect((await runs())[0]).toMatchObject({ pendingMessageIds: [], afterMessageIds: [held.id] });
});

test("nothing holds it any more: nothing changes", async () => {
  await working();
  const held = await ask("@dev e manda em PDF");
  await f.db.update(schema.agentRuns).set({ status: "done", afterMessageIds: [held.id] });
  expect(await send(held.id)).toEqual({ sent: false });
  expect((await runs())[0]?.afterMessageIds).toEqual([held.id]);
  expect((await bodyMeta(held.id))?.meta.steerNow).toBeUndefined();
});

test("only who wrote it sends it", async () => {
  await working();
  const held = await ask("@dev e manda em PDF");
  const other = await addMember(f.db, f.org.id, "admin", "Bia");
  await expect(send(held.id, other.id)).rejects.toThrow(NotFoundError);
  expect((await runs())[0]?.afterMessageIds).toEqual([held.id]);
});
