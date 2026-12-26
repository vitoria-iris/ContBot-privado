import { and, desc, type Executor, eq, gt, isNull, rowsOf, schema, sql } from "@contobot/db";
import { UUID } from "./authority";
import { cutText } from "./format";

const { agentQuestions, approvals, browserHandoffs, channels, messages, secretRequests } = schema;

/** What `openRequestsOf` lists and `withdraw_request` takes back. */
export type AskedKind = "browser" | "desktop" | "secret" | "question";
/** Those and the agent's approval cards, read only for "# Your open requests". */
export type OpenRequestKind = AskedKind | "approval";

/**
 * A request for a person an agent made and nobody answered yet: help on one of its screens, a secret, a question, or
 * (only in `openRequestsWithApprovalsOf`) an approval card.
 */
export interface OpenRequest<K extends OpenRequestKind = AskedKind> {
  id: string;
  kind: K;
  /** What it asked, in its words. */
  what: string;
  runId: string | null;
  channelName: string;
  channelKind: string;
  createdAt: Date;
  /** Where it was asked: this conversation, but for approvals, which may come from any; null when masked. */
  channelId: string | null;
  /**
   * An approval from another conversation that is a DM or a channel not open to the whole workspace (private or
   * isolated): its title and channel came back empty from the database, and the line says only "in a private
   * conversation". Always false for the rest, asked here.
   */
  privateChannel: boolean;
  /** An approval card asked in this conversation: it may be withdrawn from here. */
  here?: boolean;
}

/**
 * The agent's open requests in one conversation: asked help counts only while nobody took control (then it is the
 * person's turn, not the agent's to take back). Scoped to the run's channel, like its other blocks: another
 * conversation's requests are neither listed nor withdrawable from here (people there may not see this one).
 */
function openRequestQueries(db: Executor, orgId: string, agentId: string, channelId: string) {
  const now = new Date();
  const place = {
    channelName: channels.name,
    channelKind: sql<string>`${channels.kind}::text`.as("channel_kind"),
    channelId: sql<string | null>`${channels.id}`.as("channel_id"),
    // Asked in this conversation: never masked, the people here see it.
    privateChannel: sql<boolean>`false`.as("private_channel"),
  };
  return {
    handoffs: db
      .select({
        id: browserHandoffs.id,
        kind: sql<OpenRequestKind>`${browserHandoffs.screen}::text`.as("kind"),
        what: sql<string>`${browserHandoffs.instructions}`.as("what"),
        runId: sql<string | null>`${browserHandoffs.runId}`.as("run_id"),
        createdAt: browserHandoffs.createdAt,
        ...place,
      })
      .from(browserHandoffs)
      .innerJoin(messages, and(eq(messages.orgId, browserHandoffs.orgId), eq(messages.id, browserHandoffs.id)))
      .innerJoin(channels, eq(channels.id, messages.channelId))
      .where(
        and(
          eq(browserHandoffs.orgId, orgId),
          eq(browserHandoffs.agentId, agentId),
          eq(messages.channelId, channelId),
          eq(browserHandoffs.kind, "ask"),
          sql`(${browserHandoffs.status} = 'pending' or (${browserHandoffs.status} = 'active' and ${browserHandoffs.controllerUserId} is null))`,
          gt(browserHandoffs.expiresAt, now),
        ),
      ),
    secrets: db
      .select({
        id: secretRequests.id,
        kind: sql<OpenRequestKind>`'secret'`.as("kind"),
        what: sql<string>`${secretRequests.name} || ': ' || ${secretRequests.purpose}`.as("what"),
        runId: sql<string | null>`${secretRequests.runId}`.as("run_id"),
        createdAt: secretRequests.createdAt,
        ...place,
      })
      .from(secretRequests)
      .innerJoin(channels, eq(channels.id, secretRequests.channelId))
      .where(
        and(
          eq(secretRequests.orgId, orgId),
          eq(secretRequests.agentId, agentId),
          eq(secretRequests.channelId, channelId),
          eq(secretRequests.status, "pending"),
          gt(secretRequests.expiresAt, now),
        ),
      ),
    questions: db
      .select({
        id: agentQuestions.id,
        kind: sql<OpenRequestKind>`'question'`.as("kind"),
        what: sql<string>`${agentQuestions.text}`.as("what"),
        runId: sql<string | null>`${agentQuestions.runId}`.as("run_id"),
        createdAt: agentQuestions.createdAt,
        ...place,
      })
      .from(agentQuestions)
      .innerJoin(channels, eq(channels.id, agentQuestions.channelId))
      .where(
        and(
          eq(agentQuestions.orgId, orgId),
          eq(agentQuestions.agentId, agentId),
          eq(agentQuestions.channelId, channelId),
          eq(agentQuestions.status, "open"),
          gt(agentQuestions.expiresAt, now),
        ),
      ),
    /** Its approval cards asked in this conversation, the ones `withdraw_request` may take back from it. */
    approvals: db
      .select({
        id: approvals.id,
        kind: sql<OpenRequestKind>`'approval'`.as("kind"),
        what: sql<string>`${approvals.title}`.as("what"),
        runId: sql<string | null>`${approvals.runId}`.as("run_id"),
        createdAt: approvals.createdAt,
        ...place,
      })
      .from(approvals)
      .innerJoin(channels, and(eq(channels.orgId, approvals.orgId), eq(channels.id, approvals.channelId)))
      .where(
        and(
          eq(approvals.orgId, orgId),
          eq(approvals.agentId, agentId),
          eq(approvals.channelId, channelId),
          eq(approvals.status, "pending"),
          gt(approvals.expiresAt, now),
        ),
      ),
  };
}

/** How many of its approval cards the agent reads, newest first. */
export const OPEN_APPROVALS_LIMIT = 8;

/**
 * The agent's own approval cards still waiting on a decision, from any conversation of the workspace: pending and not
 * expired (decided, canceled and expired ones have another status or a past `expires_at`), the newest
 * `OPEN_APPROVALS_LIMIT`. The agent reads them so it doesn't ask again for an action already waiting on a person; it
 * takes one back only from the conversation it asked it in (`openRequestHere`), and nothing about deciding them
 * changes.
 */
function openApprovalsQuery(db: Executor, orgId: string, agentId: string, channelId: string) {
  // A DM, a private channel or an isolated one, other than this conversation: the people here may not see it, so
  // neither its name nor the card's title leaves the database; the agent reads only that one waits there.
  const masked = sql`(${channels.id} <> ${channelId} and (${channels.kind} = 'dm' or ${channels.visibility} <> 'public' or ${channels.isolated}))`;
  const ranked = db
    .select({
      id: approvals.id,
      kind: sql<OpenRequestKind>`'approval'`.as("kind"),
      what: sql<string>`case when ${masked} then '' else ${approvals.title} end`.as("what"),
      runId: sql<string | null>`${approvals.runId}`.as("run_id"),
      // Named apart: a derived table needs unique column names (`approvals.id` and `channels.id`, its `kind` and ours).
      createdAt: sql<Date>`${approvals.createdAt}`.mapWith(approvals.createdAt).as("created_at"),
      channelName: sql<string>`case when ${masked} then '' else ${channels.name} end`.as("channel_name"),
      channelKind: sql<string>`case when ${masked} then 'private' else ${channels.kind}::text end`.as("channel_kind"),
      channelId: sql<string | null>`case when ${masked} then null else ${channels.id} end`.as("channel_id"),
      privateChannel: sql<boolean>`${masked}`.as("private_channel"),
    })
    .from(approvals)
    .innerJoin(channels, and(eq(channels.orgId, approvals.orgId), eq(channels.id, approvals.channelId)))
    .where(
      and(
        eq(approvals.orgId, orgId),
        eq(approvals.agentId, agentId),
        eq(approvals.status, "pending"),
        gt(approvals.expiresAt, new Date()),
        isNull(channels.deletedAt),
      ),
    )
    .orderBy(desc(approvals.createdAt), desc(approvals.id))
    .limit(OPEN_APPROVALS_LIMIT)
    .as("open_approvals");
  return db.select().from(ranked);
}

/** Whether the agent has any open request in this conversation: one query, asked on every tool listing. */
export async function hasOpenRequest(db: Executor, orgId: string, agentId: string, channelId: string) {
  const q = openRequestQueries(db, orgId, agentId, channelId);
  const [row] = rowsOf<{ open: boolean }>(
    await db.execute(
      sql`select (exists(${q.handoffs}) or exists(${q.secrets}) or exists(${q.questions}) or exists(${q.approvals})) as open`,
    ),
  );
  return row?.open === true;
}

/** The agent's open requests in this conversation (`openRequestQueries`), oldest first. */
export async function openRequestsOf(
  db: Executor,
  orgId: string,
  agentId: string,
  channelId: string,
): Promise<OpenRequest[]> {
  // One statement: `withdraw_request` and the parked asks read it (packages/engine/test/budget-queries).
  const q = openRequestQueries(db, orgId, agentId, channelId);
  // Never an approval: those come only through `openRequestsWithApprovalsOf`.
  const rows = (await q.handoffs.unionAll(q.secrets).unionAll(q.questions)) as OpenRequest[];
  return rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
}

/**
 * The open requests in this conversation (`openRequestsOf`, oldest first), then the agent's approval cards from the
 * whole workspace (`openApprovalsQuery`, newest first): what "# Your open requests" reads. One statement, like
 * `openRequestsOf`: it is read before the model call on every turn with tools.
 */
export async function openRequestsWithApprovalsOf(
  db: Executor,
  orgId: string,
  agentId: string,
  channelId: string,
): Promise<OpenRequest<OpenRequestKind>[]> {
  const q = openRequestQueries(db, orgId, agentId, channelId);
  const rows: OpenRequest<OpenRequestKind>[] = await q.handoffs
    .unionAll(q.secrets)
    .unionAll(q.questions)
    .unionAll(openApprovalsQuery(db, orgId, agentId, channelId));
  const oldestFirst = (a: { createdAt: Date }, b: { createdAt: Date }) => a.createdAt.getTime() - b.createdAt.getTime();
  const asked = rows.filter((r) => r.kind !== "approval").sort(oldestFirst);
  const cards = rows.filter((r) => r.kind === "approval").sort((a, b) => oldestFirst(b, a));
  return [...asked, ...cards.map((c) => (c.channelId === channelId ? { ...c, here: true } : c))];
}

/** One of the agent's open requests `withdraw_request` may take back from this conversation. */
export async function openRequestHere(db: Executor, orgId: string, agentId: string, channelId: string, id: string) {
  const open = [
    ...(await openRequestsOf(db, orgId, agentId, channelId)),
    ...(await openRequestQueries(db, orgId, agentId, channelId).approvals),
  ];
  return open.find((r) => r.id === id);
}

const KIND_TEXT: Record<OpenRequestKind, string> = {
  browser: "help in your browser",
  desktop: "help on your desktop",
  secret: "a secret",
  question: "a question",
  approval: "an approval card",
};

/** One request as the agent reads it: id, what, where; a masked approval only that it waits in a private conversation. */
export const openRequestLine = (r: OpenRequest<OpenRequestKind>) =>
  r.privateChannel
    ? `- ${r.id}: ${KIND_TEXT[r.kind]}, in a private conversation`
    : `- ${r.id}: ${KIND_TEXT[r.kind]}, "${cutText(r.what, 200)}", ${r.channelKind === "dm" ? "in a DM" : `in #${r.channelName}`}${r.here ? ", asked here" : ""}`;

/** What the agent reads of its approval cards: people decide them; it may only take back one asked here. */
export const APPROVALS_RULE =
  "People decide these cards: don't ask again for an action already waiting on one, and don't repeat what a card in another conversation asks. You can't withdraw one from another conversation; one asked here that the person no longer wants, take it back with `withdraw_request`.";

export const WITHDRAW_REQUEST_TOOL = "withdraw_request";

export const WITHDRAW_RULE =
  "When the person picks another way, the need goes away, or you got what you needed another way, withdraw the request at once with `withdraw_request`: people stop waiting on it.";

/** "# Your open requests", read every turn; null with none. */
export function openRequestsBlock(rows: OpenRequest<OpenRequestKind>[]): string | null {
  if (rows.length === 0) return null;
  const asked = rows.filter((r) => r.kind !== "approval");
  const cards = rows.filter((r) => r.kind === "approval");
  return [
    "# Your open requests",
    ...(asked.length > 0
      ? ["What you asked people for and nobody answered yet:", ...asked.map(openRequestLine), WITHDRAW_RULE]
      : []),
    ...(cards.length > 0
      ? [
          `Your approval cards still waiting on a decision, from any conversation (the newest ${OPEN_APPROVALS_LIMIT}, newest first):`,
          ...cards.map(openRequestLine),
          APPROVALS_RULE,
        ]
      : []),
  ].join("\n");
}

/**
 * What a run reads, once, when it reached its answer with requests it made and stopped waiting on still open (a
 * person wrote meanwhile and it went on): it withdraws what it no longer needs, deterministically, without a judge.
 * "" with none.
 */
export function openRequestNudge(rows: OpenRequest[]): string {
  if (rows.length === 0) return "";
  return [
    "Your answer was posted. These requests of yours are still open, and people still see them waiting:",
    ...rows.map(openRequestLine),
    "If you no longer need one (the person chose another way, or you got it done otherwise), withdraw it now with `withdraw_request`. Either way, then end your turn without writing anything.",
  ].join("\n");
}

/** A wait that is help the agent withdrew: no result comes back for it. */
export async function isWithdrawnHandoff(db: Executor, orgId: string, waitId: string) {
  if (!UUID.test(waitId)) return false;
  const [row] = await db
    .select({ id: browserHandoffs.id })
    .from(browserHandoffs)
    .where(
      and(eq(browserHandoffs.orgId, orgId), eq(browserHandoffs.id, waitId), eq(browserHandoffs.status, "withdrawn")),
    );
  return Boolean(row);
}
