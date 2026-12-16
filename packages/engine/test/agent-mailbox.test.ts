import { afterEach, expect, test } from "bun:test";
import {
  AGENT_MAIL_HEADERS,
  AgentMailSignatureError,
  createFakeEmailSender,
  createMemoryBlobStore,
  signAgentMail,
} from "@dougbot/adapters";
import { and, eq, schema } from "@dougbot/db";
import {
  agentMailAddressTaken,
  agentMailAgentPart,
  agentMailboxView,
  agentMailNameFrom,
  ConflictError,
  createAgent,
  createAgentMailAdapter,
  createAgentMailbox,
  createOrganization,
  hasAgentMailboxesElsewhere,
  listAgentMail,
  moveAgentMailboxes,
  readAgentMail,
  receiveAgentMail,
  removeAgentMailbox,
  restoreAgentMailRoutine,
} from "../src";
import { addUser } from "./fixtures";
import { type MailFixture, mailSetup, runContext } from "./mail-fixtures";

const SECRET = "k".repeat(40);
const DOMAIN = "agents.example.com";

let m: MailFixture;
afterEach(async () => {
  await m?.f.close();
  m = undefined as never;
});

async function setupAgentMail() {
  m = await mailSetup();
  const email = createFakeEmailSender();
  const blobs = createMemoryBlobStore();
  m.mail.agentMail = createAgentMailAdapter({ db: m.f.db, blobs, email, domain: DOMAIN, secret: SECRET });
  const deps = { ...m.deps, routines: { db: m.f.db, pubsub: m.f.pubsub, mail: m.mail } };
  return { email, blobs, deps };
}

const enc = (s: string) => new TextEncoder().encode(s);

function delivery(to: string, mime: string, id = crypto.randomUUID()) {
  const body = enc(mime);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const headers = new Headers({
    [AGENT_MAIL_HEADERS.timestamp]: timestamp,
    [AGENT_MAIL_HEADERS.delivery]: id,
    [AGENT_MAIL_HEADERS.to]: to,
    [AGENT_MAIL_HEADERS.from]: "ana@acme.com",
    [AGENT_MAIL_HEADERS.signature]: signAgentMail(SECRET, timestamp, id, to, body),
  });
  return { headers, body };
}

const mime = (subject: string, text = "Can you send the quote?") =>
  [
    'From: "Ana" <ana@acme.com>',
    `To: x@${DOMAIN}`,
    `Subject: ${subject}`,
    "Message-ID: <q1@acme.com>",
    "Date: Thu, 03 Dec 2026 10:00:00 +0000",
    "",
    text,
  ].join("\r\n");

test("an agent gets its own address, and each message that arrives wakes it through its routine", async () => {
  const { deps, blobs } = await setupAgentMail();
  const owner = m.f.owner.id;
  const org = m.f.org.id;
  const agent = m.f.agent.id;
  const before = await agentMailboxView(deps, owner, org, agent);
  // Every address carries the workspace's part, from its name ("Acme"): the agent's handle before it.
  expect(before).toMatchObject({ available: true, domain: DOMAIN, sends: true, mailbox: null, workspacePart: "acme" });
  expect(before.suggested).toBe(`dev.acme@${DOMAIN}`);

  const view = await createAgentMailbox(deps, owner, org, agent, { local: "Vendas", routine: { name: "Novo e-mail" } });
  const address = `vendas.acme@${DOMAIN}`;
  expect(view.mailbox).toMatchObject({ address, unread: 0, routine: { active: true } });
  // One address per server and one mailbox per agent.
  await expect(createAgentMailbox(deps, owner, org, agent)).rejects.toBeInstanceOf(ConflictError);
  const [routine] = await m.f.db
    .select()
    .from(schema.routines)
    .where(eq(schema.routines.id, view.mailbox?.routine?.id ?? ""));
  expect(routine?.name).toBe("Novo e-mail");

  // A message to the address: kept, and handed to the routine (one queued run).
  const first = delivery(address, mime("Quote"));
  const got = await receiveAgentMail({ db: m.f.db, mail: m.mail }, first.headers, first.body);
  expect(got).toMatchObject({ outcome: "stored", fired: 1 });
  // The Worker retrying the same delivery: kept once, nothing fired again.
  expect(await receiveAgentMail({ db: m.f.db, mail: m.mail }, first.headers, first.body)).toMatchObject({
    outcome: "duplicate",
  });
  // A second message while the run waits joins it.
  const second = delivery(address, mime("Quote, again"));
  expect(await receiveAgentMail({ db: m.f.db, mail: m.mail }, second.headers, second.body)).toMatchObject({
    outcome: "stored",
    fired: 0,
  });
  const runs = await m.f.db
    .select()
    .from(schema.routineRuns)
    .where(eq(schema.routineRuns.routineId, routine?.id ?? ""));
  expect(runs).toHaveLength(1);
  const event = runs[0]?.event as { type: string; messages: { subject: string }[]; summary: string };
  expect(event.type).toBe("email.received");
  expect(event.messages.map((x) => x.subject)).toEqual(["Quote", "Quote, again"]);
  expect(event.summary).toContain(`2 new emails in ${address}`);
  expect(event.summary).toContain("mail_vendasacme_read");

  // An address nobody has: the Worker bounces it. A bad signature: refused.
  const stranger = delivery(`nobody.acme@${DOMAIN}`, mime("Hi"));
  expect(await receiveAgentMail({ db: m.f.db, mail: m.mail }, stranger.headers, stranger.body)).toEqual({
    outcome: "unknown",
    fired: 0,
  });
  const forged = delivery(address, mime("Hi"));
  forged.headers.set(AGENT_MAIL_HEADERS.signature, "v1=00");
  await expect(receiveAgentMail({ db: m.f.db, mail: m.mail }, forged.headers, forged.body)).rejects.toBeInstanceOf(
    AgentMailSignatureError,
  );

  // Who manages the agent sees what arrived; opening one marks it read.
  const listed = await listAgentMail(deps, owner, org, agent);
  expect(listed.map((x) => x.subject)).toEqual(["Quote, again", "Quote"]);
  expect((await agentMailboxView(deps, owner, org, agent)).mailbox?.unread).toBe(2);
  const opened = await readAgentMail(deps, owner, org, agent, listed[1]?.id ?? "");
  expect(opened.text).toBe("Can you send the quote?");
  expect((await agentMailboxView(deps, owner, org, agent)).mailbox?.unread).toBe(1);
  expect(blobs.objects.size).toBe(2);

  // Taken away: messages, routine and access go, and the address is free again.
  await removeAgentMailbox(deps, owner, org, agent);
  expect((await agentMailboxView(deps, owner, org, agent)).mailbox).toBeNull();
  expect(await m.f.db.select().from(schema.agentMailMessages)).toHaveLength(0);
  expect(blobs.objects.size).toBe(0);
  const [gone] = await m.f.db
    .select()
    .from(schema.routines)
    .where(eq(schema.routines.id, routine?.id ?? ""));
  expect(gone?.deletedAt).not.toBeNull();
  expect(
    await m.f.db
      .select()
      .from(schema.agentScopes)
      .where(
        and(eq(schema.agentScopes.agentId, agent), eq(schema.agentScopes.connectionId, view.mailbox?.accountId ?? "")),
      ),
  ).toHaveLength(0);
  expect((await createAgentMailbox(deps, owner, org, agent, { local: "vendas" })).mailbox?.address).toBe(address);
});

test("the agent reads its mailbox with the mail tools and its reply goes out as its address, in the thread", async () => {
  const { deps, email } = await setupAgentMail();
  const view = await createAgentMailbox(deps, m.f.owner.id, m.f.org.id, m.f.agent.id, { local: "doug" });
  const address = view.mailbox?.address ?? "";
  const d = delivery(address, mime("Orçamento", "Olá, pode mandar o orçamento?"));
  const got = await receiveAgentMail({ db: m.f.db, mail: m.mail }, d.headers, d.body);
  if (got.outcome !== "stored") throw new Error("not stored");

  const ctx = await runContext(m.f);
  const call = (name: string, input: Record<string, unknown>) =>
    m.tools.invoke(ctx, { toolUseId: `tu_${Math.random()}`, name, input });
  const found = await call("mail_dougacme_search", {});
  if (found.type !== "result") throw new Error("expected a result");
  expect(found.output.content).toContain(`id: ${got.messageId}`);
  const read = await call("mail_dougacme_read", { message_id: got.messageId });
  if (read.type !== "result") throw new Error("expected a result");
  expect(read.output.content).toContain("Olá, pode mandar o orçamento?");

  // The provider behind the tools: a reply keeps the thread and goes out as the agent's address.
  const { openMailProvider } = await import("../src");
  const box = await openMailProvider(m.deps, m.f.org.id, view.mailbox?.accountId ?? "");
  await box.send({ to: ["ana@acme.com"], cc: [], bcc: [], subject: "", text: "Segue!", inReplyTo: got.messageId });
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]).toMatchObject({
    to: ["ana@acme.com"],
    subject: "Re: Orçamento",
    text: "Segue!",
    headers: { "In-Reply-To": "<q1@acme.com>", References: "<q1@acme.com>" },
  });
  expect(email.sent[0]?.from).toContain(`<${address}>`);
  expect((await box.search({ folder: "sent" })).map((x) => x.subject)).toEqual(["Re: Orçamento"]);
  // INBOX, as routines name it, is the inbox.
  expect(await box.search({ folder: "INBOX" })).toHaveLength(1);
});

test("a deleted routine can be made again, and a bad address is refused", async () => {
  const { deps } = await setupAgentMail();
  const { owner, org, agent } = { owner: m.f.owner.id, org: m.f.org.id, agent: m.f.agent.id };
  // A dot would let the agent's part pass for another workspace's: refused.
  await expect(createAgentMailbox(deps, owner, org, agent, { local: "rosa.globex" })).rejects.toMatchObject({
    code: "agent_mail.invalid_address",
  });
  const view = await createAgentMailbox(deps, owner, org, agent, { local: "ops" });
  await m.f.db
    .update(schema.routines)
    .set({ deletedAt: new Date() })
    .where(eq(schema.routines.id, view.mailbox?.routine?.id ?? ""));
  expect((await agentMailboxView(deps, owner, org, agent)).mailbox?.routine).toBeNull();
  expect((await restoreAgentMailRoutine(deps, owner, org, agent)).mailbox?.routine?.active).toBe(true);
});

test("the agent's part: letters, digits, hyphens, underscores, no dot; the workspace's from its name", () => {
  expect(agentMailAgentPart("Rosa")).toBe("rosa");
  expect(agentMailAgentPart("rosa_2-b")).toBe("rosa_2-b");
  expect(agentMailAgentPart("a")).toBe("a");
  expect(agentMailAgentPart("rosa.acme")).toBeNull();
  expect(agentMailAgentPart("-a")).toBeNull();
  expect(agentMailAgentPart("a b")).toBeNull();
  expect(agentMailAgentPart("x".repeat(33))).toBeNull();
  expect(agentMailNameFrom("Zim Content")).toBe("zimcontent");
  expect(agentMailNameFrom("Padaria São João")).toBe("padariasaojoao");
  expect(agentMailNameFrom("株式会社")).toBeNull();
});

test("two workspaces with the same name both have their Dev: the second's part is numbered, and kept", async () => {
  const { deps } = await setupAgentMail();
  const first = await createAgentMailbox(deps, m.f.owner.id, m.f.org.id, m.f.agent.id, { local: "dev" });
  expect(first.mailbox?.address).toBe(`dev.acme@${DOMAIN}`);
  // Another account's workspace, also called Acme, with its own Doug.
  const bia = await addUser(m.f.db, "bia");
  const { organization: other } = await createOrganization(m.f.db, bia.id, { name: "Acme" });
  const [doug] = await m.f.db.select().from(schema.agents).where(eq(schema.agents.orgId, other.id));
  if (!doug) throw new Error("no right hand");
  const view = await agentMailboxView(deps, bia.id, other.id, doug.id);
  expect(view.workspacePart).toBe("acme2");
  const second = await createAgentMailbox(deps, bia.id, other.id, doug.id, { local: "dev" });
  expect(second.mailbox?.address).toBe(`dev.acme2@${DOMAIN}`);
  // Renamed later, the workspace keeps its part: the addresses don't move.
  await m.f.db.update(schema.organizations).set({ name: "Globex" }).where(eq(schema.organizations.id, other.id));
  await removeAgentMailbox(deps, bia.id, other.id, doug.id);
  expect((await agentMailboxView(deps, bia.id, other.id, doug.id)).workspacePart).toBe("acme2");
});

test("the news that a message arrived carries the message: its text and its attachments' names", async () => {
  const { deps } = await setupAgentMail();
  const view = await createAgentMailbox(deps, m.f.owner.id, m.f.org.id, m.f.agent.id, { local: "contas" });
  const address = view.mailbox?.address ?? "";
  const body = `Olá! ${"Segue o detalhe do pedido. ".repeat(40)}Fim do pedido.`;
  const raw = [
    'From: "Ana" <ana@acme.com>',
    `To: ${address}`,
    "Subject: Pedido",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="b"',
    "",
    "--b",
    "Content-Type: text/plain; charset=utf-8",
    "",
    body,
    "--b",
    'Content-Type: application/pdf; name="pedido.pdf"',
    'Content-Disposition: attachment; filename="pedido.pdf"',
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from("%PDF").toString("base64"),
    "--b--",
    "",
  ].join("\r\n");
  const d = delivery(address, raw);
  expect(await receiveAgentMail({ db: m.f.db, mail: m.mail }, d.headers, d.body)).toMatchObject({ fired: 1 });
  const [run] = await m.f.db
    .select()
    .from(schema.routineRuns)
    .where(eq(schema.routineRuns.routineId, view.mailbox?.routine?.id ?? ""));
  const summary = (run?.event as { summary: string } | undefined)?.summary ?? "";
  expect(body.length).toBeGreaterThan(1000);
  expect(summary).toContain("Fim do pedido.");
  expect(summary).toContain("Attachments: pedido.pdf");
});

const OLD = "mail.relay.example";

/** A mailbox with one message and its routine at the domain the server had before, then the server at its own. */
async function movedSetup() {
  const { deps, blobs, email } = await setupAgentMail();
  const own = m.mail.agentMail;
  m.mail.agentMail = createAgentMailAdapter({ db: m.f.db, blobs, email, domain: OLD, secret: SECRET });
  const view = await createAgentMailbox(deps, m.f.owner.id, m.f.org.id, m.f.agent.id, { local: "mapa" });
  const old = view.mailbox?.address ?? "";
  expect(old).toBe(`mapa.acme@${OLD}`);
  const d = delivery(old, mime("Before"));
  const kept = await receiveAgentMail({ db: m.f.db, mail: m.mail }, d.headers, d.body);
  if (kept.outcome !== "stored") throw new Error("not stored");
  return { deps, email, old, view, kept, useOwnDomain: () => (m.mail.agentMail = own) };
}

const accountRow = async (id: string) => {
  const [row] = await m.f.db.select().from(schema.mailAccounts).where(eq(schema.mailAccounts.id, id));
  if (!row) throw new Error("no mailbox");
  return row;
};

const moves = () =>
  m.f.db.select().from(schema.auditLog).where(eq(schema.auditLog.action, "mail_account.addresses_changed"));

test("a mailbox moves to the server's own domain with its messages, access and routine, once", async () => {
  const { deps, email, old, view, kept, useOwnDomain } = await movedSetup();
  const { owner, org, agent } = { owner: m.f.owner.id, org: m.f.org.id, agent: m.f.agent.id };
  const accountId = view.mailbox?.accountId ?? "";
  const { mailAgentPolicies, agentScopes, mailWatches } = schema;
  await m.f.db.update(mailAgentPolicies).set({ fromAddress: old }).where(eq(mailAgentPolicies.accountId, accountId));
  const access = () =>
    Promise.all([
      m.f.db.select().from(agentScopes).where(eq(agentScopes.connectionId, accountId)),
      m.f.db.select().from(mailWatches).where(eq(mailWatches.accountId, accountId)),
    ]);
  const before = await access();
  expect(before[0].length).toBeGreaterThan(0);
  expect(before[1]).toHaveLength(1);

  useOwnDomain();
  const now = `mapa.acme@${DOMAIN}`;
  expect(await moveAgentMailboxes(m.f.db, DOMAIN)).toEqual({ moved: [{ accountId, from: old, to: now }], failed: [] });
  const after = await agentMailboxView(deps, owner, org, agent);
  expect(after.mailbox).toEqual({ ...view.mailbox, address: now, unread: 1 } as never);
  expect((await listAgentMail(deps, owner, org, agent)).map((x) => x.id)).toEqual([kept.messageId]);
  expect(await access()).toEqual(before);
  const [policy] = await m.f.db.select().from(mailAgentPolicies).where(eq(mailAgentPolicies.accountId, accountId));
  expect(policy?.fromAddress).toBe(now);

  // Again: nothing to do, nothing written.
  const row = await accountRow(accountId);
  expect(row.formerAddresses).toEqual([old]);
  expect(await moveAgentMailboxes(m.f.db, DOMAIN)).toEqual({ moved: [], failed: [] });
  expect(await accountRow(accountId)).toEqual(row);
  expect(await moves()).toHaveLength(1);

  // Both addresses receive, and the routine still has its messages.
  const toNew = delivery(now, mime("New address"));
  const got = await receiveAgentMail({ db: m.f.db, mail: m.mail }, toNew.headers, toNew.body);
  if (got.outcome !== "stored") throw new Error("not stored");
  const toOld = delivery(old, mime("Old address").replace(`To: x@${DOMAIN}`, `To: ${old}, bia@acme.com`));
  const late = await receiveAgentMail({ db: m.f.db, mail: m.mail }, toOld.headers, toOld.body);
  if (late.outcome !== "stored") throw new Error("not stored");
  const runs = await m.f.db.select().from(schema.routineRuns);
  const heard = runs.flatMap((r) => (r.event as { messages: { subject: string }[] }).messages.map((x) => x.subject));
  expect(heard).toEqual(["Before", "New address", "Old address"]);

  // The agent's tools keep their names; a reply to all leaves the old address out and goes out from the new one.
  await m.f.db
    .update(mailAgentPolicies)
    .set({ fromAddress: null, sendWithoutAsking: true, allowedRecipients: ["@acme.com"] })
    .where(eq(mailAgentPolicies.accountId, accountId));
  const ctx = await runContext(m.f);
  const reply = await m.tools.invoke(ctx, {
    toolUseId: "tu_reply",
    name: "mail_mapaacme_reply",
    input: { message_id: late.messageId, body: "Segue!", reply_all: true },
  });
  if (reply.type !== "result") throw new Error("expected a result");
  expect(reply.output.content).toContain(`from ${now}`);
  expect(email.sent).toHaveLength(1);
  expect(email.sent[0]).toMatchObject({ to: ["ana@acme.com"], cc: ["bia@acme.com"] });
  expect(email.sent[0]?.from).toContain(`<${now}>`);

  // Back at the old domain, the mailbox has its own address again.
  expect((await moveAgentMailboxes(m.f.db, OLD)).moved).toEqual([{ accountId, from: now, to: old }]);
});

test("a new mailbox on the server's own domain is made there and never moved", async () => {
  const { deps } = await setupAgentMail();
  const view = await createAgentMailbox(deps, m.f.owner.id, m.f.org.id, m.f.agent.id, { local: "mapa" });
  expect(view.mailbox?.address).toBe(`mapa.acme@${DOMAIN}`);
  expect(await moveAgentMailboxes(m.f.db, DOMAIN)).toEqual({ moved: [], failed: [] });
  expect(await hasAgentMailboxesElsewhere(m.f.db, DOMAIN)).toBe(false);
});

test("a name taken at the new domain is numbered, and a former address is never another agent's", async () => {
  const { deps, old, view, useOwnDomain } = await movedSetup();
  const accountId = view.mailbox?.accountId ?? "";
  useOwnDomain();
  // Another agent took the same name on the new domain first, and a person connected the next one as their mailbox.
  const other = await createAgent(
    m.f.db,
    m.f.owner.id,
    m.f.org.id,
    { name: "Mapa", handle: "mapa" },
    { model: "claude-sonnet-5-5" },
  );
  const theirs = await createAgentMailbox(deps, m.f.owner.id, m.f.org.id, other.id, { local: "mapa" });
  const person = { orgId: m.f.org.id, provider: "imap", via: "imap", address: `mapa2.acme@${DOMAIN}` };
  await m.f.db.insert(schema.mailAccounts).values({ ...person, label: "", status: "active" });

  const { moved, failed } = await moveAgentMailboxes(m.f.db, DOMAIN);
  expect(failed).toEqual([]);
  expect(moved).toEqual([{ accountId, from: old, to: `mapa3.acme@${DOMAIN}` }]);
  expect((await accountRow(theirs.mailbox?.accountId ?? "")).address).toBe(`mapa.acme@${DOMAIN}`);
  expect((await listAgentMail(deps, m.f.owner.id, m.f.org.id, m.f.agent.id)).map((x) => x.subject)).toEqual(["Before"]);
  expect(await agentMailAddressTaken(m.f.db, old)).toBe(true);
  // Its mailbox taken away, the address is free again.
  await removeAgentMailbox(deps, m.f.owner.id, m.f.org.id, m.f.agent.id);
  expect(await agentMailAddressTaken(m.f.db, old)).toBe(false);
});

test("two replicas moving at once move each mailbox once", async () => {
  const { old, view } = await movedSetup();
  const both = await Promise.all([moveAgentMailboxes(m.f.db, DOMAIN), moveAgentMailboxes(m.f.db, DOMAIN)]);
  expect(both.flatMap((r) => r.moved)).toHaveLength(1);
  expect(both.flatMap((r) => r.failed)).toEqual([]);
  expect((await accountRow(view.mailbox?.accountId ?? "")).formerAddresses).toEqual([old]);
  expect(await moves()).toHaveLength(1);
});
