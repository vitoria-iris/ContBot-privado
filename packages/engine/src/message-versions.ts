/*
 * Editing one's last message and sending it again, with the earlier versions behind arrows
 * (docs/adr/doug-0223-message-versions.md).
 *
 * The version off the screen leaves the tables everything reads: its messages, run steps, questions, handed-on
 * requests and long works move into `message_versions.snapshot`, its runs are emptied (the row stays, for the
 * accounting) and what was learned only from it is archived. No prompt, summary, search, router or kept session
 * needs a filter: there is nothing there to read. Showing it again puts the same rows back; nothing is queued,
 * so nothing is ever sent twice.
 */
import type { PubSub } from "@contobot/adapters";
import { type Database, type Executor, eq, rowsOf, type SQL, schema, sql } from "@contobot/db";
import { TOOL_CALL } from "./agent-audit";
import { stopRun } from "./cancel";
import { postRefusal, requireChannelAccess } from "./channels";
import { sessionClosedSince } from "./conversation-sessions";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "./errors";
import { publishChannelEvent } from "./events";
import type { Judge } from "./judge";
import { MAX_MESSAGE_LENGTH, type Message, messageView, postPersonMessage, sentWithClientId } from "./messages";
import { can } from "./organizations";
import { enqueue } from "./outbox";
import { isTerminal } from "./runs";
import { enqueueIndex } from "./search";
import { closedRefusal } from "./standing";

const { messages, agentRuns, messageVersions } = schema;

/** The run's error when the message it answers was edited: it ends without a word. */
export const MESSAGE_EDITED = "message_edited";
/** Job: what a run still at work wrote after its version left the screen goes after it. */
export const VERSIONS_SWEEP_JOB = "message_versions.sweep";
const SWEEP_AFTER_MS = 60_000;
/** A claim older than this was left by a request that died half way. */
const CLAIM_MS = 60_000;
const DONE_MAX = 40;
const DONE_LINE_MAX = 300;

type Row = Record<string, unknown>;

export interface VersionSnapshot {
  messages: Row[];
  steps: Row[];
  questions: Row[];
  consultations: Row[];
  works: Row[];
  /** What each run held before it was emptied. */
  runs: { id: string; transcript: unknown; workId: string | null }[];
  /** Memories and summaries archived with it. */
  memories: string[];
}

export interface VersionsMeta {
  groupId: string;
  number: number;
  count: number;
}

export const versionsOf = (meta: Record<string, unknown> | null | undefined): VersionsMeta | null => {
  const v = meta?.versions as Partial<VersionsMeta> | undefined;
  return typeof v?.groupId === "string" && typeof v.number === "number" && typeof v.count === "number"
    ? (v as VersionsMeta)
    : null;
};

/** Messages whose words aren't a person's own typed text, or that something else hangs on. */
const NOT_EDITABLE = ["voice", "media", "routine", "notice", "liveRef", "panelSession", "issueId"] as const;

const ids = (list: Iterable<string>): SQL => sql`${`{${[...list].join(",")}}`}::uuid[]`;
const json = (value: unknown): SQL => sql`${JSON.stringify(value)}::jsonb`;
const parsed = <T>(value: unknown): T => (typeof value === "string" ? JSON.parse(value) : value) as T;

interface Deps {
  db: Database;
  pubsub: PubSub;
  judge?: Judge;
}

/** Everything that came of a message: what it started, what that posted, and what was said after it. */
async function collect(db: Executor, m: Message, editor: string) {
  const messageIds = new Set<string>([m.id]);
  const runIds = new Set<string>();
  const since = m.createdAt.toISOString();
  // `created_at` to the millisecond, as a JS date has it: the message itself is never left out.
  const after = sql`date_trunc('milliseconds', created_at) >= ${since}::timestamptz`;
  for (;;) {
    const before = messageIds.size + runIds.size;
    const found = rowsOf<{ id: string }>(
      await db.execute(sql`
        select r.id from agent_runs r where r.org_id = ${m.orgId}::uuid
          and (r.trigger_message_id = any(${ids(messageIds)}) or r.stretch_id = any(${ids(messageIds)}))
        union
        -- Runs that read one of these while at work, or were answered by it.
        select s.run_id from agent_run_steps s where s.org_id = ${m.orgId}::uuid and s.kind = 'context'
          and s.data ? 'steeredMessageIds'
          and s.data->'steeredMessageIds' ?| ${`{${[...messageIds].join(",")}}`}::text[]
        union
        select q.run_id from agent_questions q join messages a on a.org_id = q.org_id
          and a.meta->>'answersQuestionId' = q.id::text
        where q.org_id = ${m.orgId}::uuid and a.id = any(${ids(messageIds)})
        union
        select c.target_run_id from agent_consultations c
        where c.org_id = ${m.orgId}::uuid and c.asker_run_id = any(${ids(runIds)}) and c.target_run_id is not null`),
    );
    for (const r of found) runIds.add(r.id);
    const posted = rowsOf<{ id: string }>(
      await db.execute(sql`
        select id from messages where org_id = ${m.orgId}::uuid and ${after}
          and (author_user_id is null or author_user_id = ${editor})
          and (stretch_id = any(${ids(messageIds)}) or thread_id = any(${ids(messageIds)})
            or agent_run_id = any(${ids(runIds)}))
        union
        select id from messages where org_id = ${m.orgId}::uuid and channel_id = ${m.channelId}::uuid and ${after}
          and thread_id is not distinct from ${m.threadId}::uuid and author_user_id = ${editor}
        union
        select c.message_id from agent_consultations c
        where c.org_id = ${m.orgId}::uuid and c.asker_run_id = any(${ids(runIds)})`),
    );
    for (const p of posted) messageIds.add(p.id);
    if (messageIds.size + runIds.size === before) return { messageIds, runIds };
  }
}

/** Another person spoke after it: their words stay, and what they answered stays with them. */
async function othersSpoke(db: Executor, m: Message, editor: string, messageIds: Set<string>) {
  const rows = rowsOf(
    await db.execute(sql`select 1 from messages where org_id = ${m.orgId}::uuid and channel_id = ${m.channelId}::uuid
      and author_type = 'person' and author_user_id is distinct from ${editor}
      and date_trunc('milliseconds', created_at) > ${m.createdAt.toISOString()}::timestamptz
      and (thread_id is not distinct from ${m.threadId}::uuid or thread_id = any(${ids(messageIds)})) limit 1`),
  );
  return rows.length > 0;
}

async function assertMovable(db: Database, m: Message, editor: string) {
  const { messageIds } = await collect(db, m, editor);
  if (await othersSpoke(db, m, editor, messageIds))
    throw new ConflictError("Someone else wrote after this message", "message.version_others");
  if (await sessionClosedSince(db, m.orgId, m.channelId, m.createdAt))
    throw new ConflictError("A new session started after this message", "message.version_session");
}

/** What those runs really did, in a line each: said to the agent so it isn't done again. */
async function doneBy(db: Executor, orgId: string, runIds: Set<string>): Promise<string[]> {
  if (runIds.size === 0) return [];
  const rows = rowsOf<{ line: string }>(
    await db.execute(sql`
      select coalesce(details->>'title', target_id) || ' (' || target_id || ') ' || coalesce(details->>'input', '') as line
      from audit_log where org_id = ${orgId}::uuid and run_id = any(${ids(runIds)}) and action = ${TOOL_CALL}
        and outcome = 'ok' and details->>'kind' not in ('read', 'directory', 'pass', 'self', 'here', 'hand_off')
      union all
      select coalesce(nullif(summary, ''), tool) || ' (' || tool || ')' from team_actions
      where org_id = ${orgId}::uuid and run_id = any(${ids(runIds)})`),
  );
  return rows.map((r) => (r.line.length > DONE_LINE_MAX ? `${r.line.slice(0, DONE_LINE_MAX)}…` : r.line));
}

const merged = (done: string[], more: string[]) => [...new Set([...done, ...more])].slice(0, DONE_MAX);

/**
 * Moves a version's rows out of what is read, into `into` (empty, or what an earlier move of it took). Returns what
 * it holds now and the messages that left.
 */
async function move(
  tx: Executor,
  orgId: string,
  channelId: string,
  into: VersionSnapshot,
  messageIds: Set<string>,
  runIds: Set<string>,
) {
  const all = ids(messageIds);
  const runs = ids(runIds);
  const take = async (query: SQL) => rowsOf<{ row: unknown }>(await tx.execute(query)).map((r) => parsed<Row>(r.row));
  const steps = await take(
    sql`delete from agent_run_steps as t where t.org_id = ${orgId}::uuid and t.run_id = any(${runs}) returning to_jsonb(t) as row`,
  );
  const questions = await take(
    sql`delete from agent_questions as t where t.org_id = ${orgId}::uuid and t.run_id = any(${runs}) returning to_jsonb(t) as row`,
  );
  const consultations = await take(
    sql`delete from agent_consultations as t where t.org_id = ${orgId}::uuid and t.asker_run_id = any(${runs}) returning to_jsonb(t) as row`,
  );
  const held = rowsOf<{ id: string; transcript: unknown; work_id: string | null }>(
    await tx.execute(sql`select id, transcript, work_id from agent_runs
      where org_id = ${orgId}::uuid and id = any(${runs}) and (transcript is not null or work_id is not null)`),
  ).map((r) => ({ id: r.id, transcript: r.transcript === null ? null : parsed(r.transcript), workId: r.work_id }));
  const works = await take(
    sql`delete from agent_works as t where t.org_id = ${orgId}::uuid and t.anchor_message_id = any(${all}) returning to_jsonb(t) as row`,
  );
  await tx.execute(sql`update agent_runs set transcript = null, brain_session_id = null, work_id = null,
    pending_message_ids = '{}', after_message_ids = '{}' where org_id = ${orgId}::uuid and id = any(${runs})`);
  const rows = await take(
    sql`delete from messages as t where t.org_id = ${orgId}::uuid and t.id = any(${all}) returning to_jsonb(t) as row`,
  );

  // Learned only from it (a summary that took any of it): out until it is shown again.
  const archived = rowsOf<{ id: string }>(
    await tx.execute(sql`update context_items set status = 'archived', updated_at = now()
      where org_id = ${orgId}::uuid and status = 'active' and cardinality(source_ids) > 0
        and (source_ids <@ ${all} or (kind in ('thread_summary', 'period_summary') and source_ids && ${all}))
      returning id`),
  ).map((r) => r.id);
  for (const id of archived) await enqueueIndex(tx, { orgId, kind: "context_item", sourceId: id });
  await tx.execute(sql`delete from search_documents where org_id = ${orgId}::uuid and (
    (kind = 'message' and source_id = any(${all})) or (kind = 'context_item' and source_id = any(${ids(archived)})))`);
  await tx.execute(sql`delete from notifications where org_id = ${orgId}::uuid
    and source->>'messageId' = any(${`{${[...messageIds].join(",")}}`}::text[])`);

  // No kept session or frozen prompt of this conversation saw only what stays: they all start over.
  await tx.execute(sql`delete from agent_cli_sessions where org_id = ${orgId}::uuid
    and conversation = any(${ids([channelId, ...messageIds])})`);
  await tx.execute(sql`delete from prompt_snapshots where org_id = ${orgId}::uuid and channel_id = ${channelId}::uuid`);
  await tx.execute(sql`update agent_runs set brain_session_id = null
    where org_id = ${orgId}::uuid and channel_id = ${channelId}::uuid and brain_session_id is not null`);

  return {
    snapshot: {
      messages: [...into.messages, ...rows],
      steps: [...into.steps, ...steps],
      questions: [...into.questions, ...questions],
      consultations: [
        ...into.consultations,
        ...consultations.map((c) => (c.status === "open" ? { ...c, status: "failed" } : c)),
      ],
      works: [...into.works, ...works],
      runs: [...into.runs, ...held.filter((h) => !into.runs.some((r) => r.id === h.id))],
      memories: [...new Set([...into.memories, ...archived])],
    } satisfies VersionSnapshot,
    removed: rows.map((r) => r.id as string),
  };
}

const empty = (): VersionSnapshot => ({
  messages: [],
  steps: [],
  questions: [],
  consultations: [],
  works: [],
  runs: [],
  memories: [],
});

/** Takes the version on screen off it: its work stops, then its rows leave. */
async function hide(deps: Deps, m: Message, editor: string, versionId: string) {
  const { db } = deps;
  const first = await collect(db, m, editor);
  await db.transaction(async (tx) => {
    // Nothing of it is handed on to another run, and nothing that came back for it wakes anyone.
    await tx.execute(sql`update agent_runs set
      pending_message_ids = coalesce((select array_agg(x) from unnest(pending_message_ids) x where x <> all(${ids(first.messageIds)})), '{}'),
      after_message_ids = coalesce((select array_agg(x) from unnest(after_message_ids) x where x <> all(${ids(first.messageIds)})), '{}')
      where org_id = ${m.orgId}::uuid and (pending_message_ids && ${ids(first.messageIds)} or after_message_ids && ${ids(first.messageIds)})`);
    await tx.execute(sql`update agent_consultations set reported_at = now(), status = case when status = 'open' then 'failed' else status end
      where org_id = ${m.orgId}::uuid and asker_run_id = any(${ids(first.runIds)})`);
    await tx.execute(sql`delete from outbox where org_id = ${m.orgId}::uuid and status = 'pending'
      and (payload->>'messageId' = any(${`{${[...first.messageIds].join(",")}}`}::text[])
        or payload->>'runId' = any(${`{${[...first.runIds].join(",")}}`}::text[]))
      and kind <> 'search.index'`);
  });
  const active = first.runIds.size
    ? await db
        .select()
        .from(agentRuns)
        .where(sql`${agentRuns.orgId} = ${m.orgId}::uuid and ${agentRuns.id} = any(${ids(first.runIds)})`)
    : [];
  for (const run of active.filter((r) => !isTerminal(r.status))) {
    await stopRun(deps, m.orgId, run, null, { type: "system", reason: MESSAGE_EDITED }).catch((error) => {
      // It ended on its own meanwhile.
      if ((error as { code?: string }).code !== "run_finished") throw error;
    });
  }
  // Again: what stopping them, or a last step, added.
  const last = await collect(db, m, editor);
  const messageIds = new Set([...first.messageIds, ...last.messageIds]);
  const runIds = new Set([...first.runIds, ...last.runIds]);
  return db.transaction(async (tx) => {
    const done = await doneBy(tx, m.orgId, runIds);
    const moved = await move(tx, m.orgId, m.channelId, empty(), messageIds, runIds);
    await tx.execute(sql`update message_versions set snapshot = ${json(moved.snapshot)}, done = ${json(done)},
      run_ids = ${ids(runIds)} where id = ${versionId}::uuid`);
    for (const id of moved.removed) await enqueueIndex(tx, { orgId: m.orgId, kind: "message", sourceId: id });
    await enqueue(tx, {
      orgId: m.orgId,
      kind: VERSIONS_SWEEP_JOB,
      payload: { versionId },
      runAt: new Date(Date.now() + SWEEP_AFTER_MS),
    });
    return moved.removed;
  });
}

/** Job: what a run stopping with its version still wrote goes after it. A version back on screen is left alone. */
export async function sweepHiddenVersion(db: Database, orgId: string, versionId: string) {
  await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(messageVersions)
      .where(sql`${messageVersions.id} = ${versionId}::uuid and ${messageVersions.orgId} = ${orgId}::uuid`)
      .for("update");
    if (!row?.snapshot) return;
    const snapshot = row.snapshot as unknown as VersionSnapshot;
    const runIds = new Set(row.runIds);
    if (runIds.size === 0) return;
    const strays = rowsOf<{ id: string }>(
      await tx.execute(
        sql`select id from messages where org_id = ${orgId}::uuid and agent_run_id = any(${ids(runIds)})`,
      ),
    ).map((r) => r.id);
    const done = merged(row.done, await doneBy(tx, orgId, runIds));
    const moved = await move(tx, orgId, row.channelId, snapshot, new Set(strays), runIds);
    await tx.execute(
      sql`update message_versions set snapshot = ${json(moved.snapshot)}, done = ${json(done)} where id = ${versionId}::uuid`,
    );
  });
}

/** Puts a version's rows back as they were. Nothing is queued: what it did is done, what it waited for is over. */
async function restore(tx: Executor, orgId: string, snapshot: VersionSnapshot) {
  const users = new Set(rowsOf<{ id: string }>(await tx.execute(sql`select id from users`)).map((u) => u.id));
  const agents = new Set(
    rowsOf<{ id: string }>(await tx.execute(sql`select id from agents where org_id = ${orgId}::uuid`)).map((a) => a.id),
  );
  // An author deleted since: no one's, as the foreign key would have left it.
  const rows = snapshot.messages.map((m) => ({
    ...m,
    author_user_id: users.has(m.author_user_id as string) ? m.author_user_id : null,
    author_agent_id: agents.has(m.author_agent_id as string) ? m.author_agent_id : null,
  }));
  const put = async (table: string, list: Row[], where = sql`true`) => {
    if (list.length === 0) return;
    await tx.execute(sql`insert into ${sql.identifier(table)}
      select * from jsonb_populate_recordset(null::${sql.identifier(table)}, ${json(list)}) v where ${where}
      on conflict do nothing`);
  };
  await put("messages", rows);
  await put("agent_works", snapshot.works, sql`exists (select 1 from agents a where a.id = v.agent_id)`);
  for (const run of snapshot.runs) {
    await tx.execute(sql`update agent_runs set transcript = ${run.transcript === null ? sql`null` : json(run.transcript)},
      work_id = (select w.id from agent_works w where w.id = ${run.workId}::uuid)
      where org_id = ${orgId}::uuid and id = ${run.id}::uuid`);
  }
  const hasRun = (column: string) => sql`exists (select 1 from agent_runs r where r.id = v.${sql.identifier(column)})`;
  await put("agent_run_steps", snapshot.steps, hasRun("run_id"));
  await put("agent_questions", snapshot.questions, hasRun("run_id"));
  await put("agent_consultations", snapshot.consultations, hasRun("asker_run_id"));
  if (snapshot.memories.length > 0) {
    await tx.execute(sql`update context_items set status = 'active', updated_at = now()
      where org_id = ${orgId}::uuid and id = any(${ids(snapshot.memories)}) and status = 'archived'`);
    for (const id of snapshot.memories) await enqueueIndex(tx, { orgId, kind: "context_item", sourceId: id });
  }
  for (const m of rows) await enqueueIndex(tx, { orgId, kind: "message", sourceId: (m as Row).id as string });
}

/** The person's own message on screen, checked and claimed so two requests never move it at once. */
async function claim(deps: Deps, userId: string, orgId: string, channelId: string, messageId: string) {
  const { db } = deps;
  const access = await requireChannelAccess(db, userId, orgId, channelId);
  const closed = closedRefusal(access.membership.standing);
  if (closed) throw closed;
  if (!can(access.membership, "post")) throw postRefusal(access.workspace);
  const [m] = await db
    .select()
    .from(messages)
    .where(
      sql`${messages.id} = ${messageId}::uuid and ${messages.orgId} = ${orgId}::uuid
        and ${messages.channelId} = ${channelId}::uuid and ${messages.deletedAt} is null`,
    );
  if (!m) throw new NotFoundError("Message not found");
  if (m.authorUserId !== userId) throw new ForbiddenError("Only its author edits a message", "message.version_author");
  if (m.origin !== "app" || NOT_EDITABLE.some((key) => m.meta[key] != null))
    throw new ValidationError("This message can't be edited", "message.not_editable");
  await assertMovable(db, m, userId);
  const claimed = rowsOf(
    await db.execute(sql`update messages set meta = meta || jsonb_build_object('versioning', ${Date.now()}::bigint)
      where org_id = ${orgId}::uuid and id = ${messageId}::uuid
        and coalesce((meta->>'versioning')::bigint, 0) < ${Date.now() - CLAIM_MS}::bigint returning 1`),
  );
  if (claimed.length === 0) throw new ConflictError("This message is being changed", "message.version_busy");
  const { versioning: _, ...meta } = m.meta;
  return { message: { ...m, meta } as Message, channel: access.channel };
}

const release = (db: Database, orgId: string, messageId: string) =>
  db.execute(
    sql`update messages set meta = meta - 'versioning' where org_id = ${orgId}::uuid and id = ${messageId}::uuid`,
  );

async function announce(deps: Deps, m: Message, removed: string[]) {
  await publishChannelEvent(deps.pubsub, {
    type: "message.versions",
    channelId: m.channelId,
    threadId: m.threadId,
    removed,
  });
}

/** Swaps what is on screen: `target` comes back after the current version leaves. */
async function show(deps: Deps, current: Message, userId: string, target: number) {
  const { db } = deps;
  const group = versionsOf(current.meta) as VersionsMeta;
  const [from] = await db
    .select()
    .from(messageVersions)
    .where(sql`${messageVersions.orgId} = ${current.orgId}::uuid and ${messageVersions.groupId} = ${group.groupId}::uuid
      and ${messageVersions.number} = ${group.number}`);
  const [to] = await db
    .select()
    .from(messageVersions)
    .where(sql`${messageVersions.orgId} = ${current.orgId}::uuid and ${messageVersions.groupId} = ${group.groupId}::uuid
      and ${messageVersions.number} = ${target}`);
  if (!from || !to?.snapshot) throw new NotFoundError("Version not found");
  const removed = await hide(deps, current, userId, from.id);
  await db.transaction(async (tx) => {
    await restore(tx, current.orgId, to.snapshot as unknown as VersionSnapshot);
    await tx.execute(
      sql`update messages set meta = (meta - 'versioning') || ${json({
        versions: { groupId: group.groupId, number: target, count: group.count },
      })} where org_id = ${current.orgId}::uuid and id = ${to.messageId}::uuid`,
    );
    await tx.execute(
      sql`update message_versions set snapshot = null, done = '[]', run_ids = '{}' where id = ${to.id}::uuid`,
    );
  });
  await announce(deps, current, removed);
  return to.messageId;
}

/** The arrows: shows version `number` of the message on screen. */
export async function showMessageVersion(
  deps: Deps,
  userId: string,
  orgId: string,
  channelId: string,
  messageId: string,
  number: number,
): Promise<{ messageId: string }> {
  const { message } = await claim(deps, userId, orgId, channelId, messageId);
  try {
    const group = versionsOf(message.meta);
    if (!group || number < 1 || number > group.count) throw new NotFoundError("Version not found");
    if (number === group.number) return { messageId };
    return { messageId: await show(deps, message, userId, number) };
  } finally {
    await release(deps.db, orgId, messageId);
  }
}

/**
 * The pencil: the person's last message, with other words, sent again as a new version. What the old words started
 * stops; the new ones call whoever they call, as any message does.
 */
export async function editMessage(
  deps: Deps,
  userId: string,
  orgId: string,
  channelId: string,
  messageId: string,
  input: { body: string; clientId?: string | null },
) {
  const { db } = deps;
  // A resend of an edit that already went: the message it wrote, and nothing else happens.
  const resent = input.clientId ? await sentWithClientId(db, orgId, userId, input.clientId) : null;
  if (resent) return messageView(resent);
  const body = input.body.trim();
  if (body.length > MAX_MESSAGE_LENGTH) throw new ValidationError("Message is too long", "message.too_long");
  const { message: m } = await claim(deps, userId, orgId, channelId, messageId);
  try {
    const files = (m.meta.artifacts as { id: string }[] | undefined)?.map((a) => a.id) ?? [];
    if (!body && files.length === 0) throw new ValidationError("Write a message", "message.empty");
    const later = rowsOf(
      await db.execute(sql`select 1 from messages where org_id = ${orgId}::uuid and channel_id = ${channelId}::uuid
        and author_user_id = ${userId} and thread_id is not distinct from ${m.threadId}::uuid
        and date_trunc('milliseconds', created_at) > ${m.createdAt.toISOString()}::timestamptz limit 1`),
    );
    if (later.length > 0) throw new ConflictError("Only your last message can be edited", "message.not_last");

    const previous = versionsOf(m.meta);
    const groupId = previous?.groupId ?? m.id;
    const count = previous?.count ?? 1;
    const current = previous?.number ?? 1;
    const [row] = await db
      .insert(messageVersions)
      .values({ orgId, channelId, threadId: m.threadId, groupId, number: current, messageId: m.id })
      .onConflictDoUpdate({
        target: [messageVersions.groupId, messageVersions.number],
        set: { messageId: m.id },
      })
      .returning();
    if (!row) throw new Error("The version wasn't kept");
    const removed = await hide(deps, m, userId, row.id);
    await announce(deps, m, removed);
    const versions = { groupId, number: count + 1, count: count + 1 };
    try {
      const replyTo = (m.meta.replyTo as { id?: string } | undefined)?.id;
      const view = await postPersonMessage(deps, userId, orgId, channelId, {
        body,
        threadId: m.threadId,
        clientId: input.clientId,
        replyTo,
        attachments: files.length ? files : undefined,
        page: m.meta.page as never,
        fromBrowser: m.meta.fromBrowser === true,
        meta: { versions },
      });
      await db
        .insert(messageVersions)
        .values({ orgId, channelId, threadId: m.threadId, groupId, number: count + 1, messageId: view.id });
      return view;
    } catch (error) {
      // Not sent: what was on screen comes back.
      const [kept] = await db.select().from(messageVersions).where(eq(messageVersions.id, row.id));
      if (kept?.snapshot) {
        await db.transaction(async (tx) => {
          await restore(tx, orgId, kept.snapshot as unknown as VersionSnapshot);
          await tx.execute(
            sql`update message_versions set snapshot = null, done = '[]', run_ids = '{}' where id = ${row.id}::uuid`,
          );
        });
        await announce(deps, m, []);
      }
      throw error;
    }
  } finally {
    await release(db, orgId, messageId);
  }
}

/**
 * What versions off the screen really did in this conversation, for the agent's context; null when nothing.
 */
export async function doneInOtherVersions(
  db: Executor,
  orgId: string,
  channelId: string,
  threadRootId: string,
): Promise<string | null> {
  const rows = await db
    .select({ done: messageVersions.done })
    .from(messageVersions)
    .where(sql`${messageVersions.orgId} = ${orgId}::uuid and ${messageVersions.channelId} = ${channelId}::uuid
      and (${messageVersions.threadId} is null or ${messageVersions.threadId} = ${threadRootId}::uuid)
      and ${messageVersions.snapshot} is not null`)
    .orderBy(messageVersions.createdAt);
  const done = merged(
    [],
    rows.flatMap((r) => r.done),
  );
  if (done.length === 0) return null;
  return [
    "# Already done before the person edited their message",
    "The person rewrote an earlier message and sent it again. Before that, these actions were really carried out (the rest of that exchange isn't shown to you):",
    ...done.map((line) => `- ${line}`),
    "They happened. Don't repeat them (no second e-mail, message, routine, task or file). If what is asked now needs something else, say what already exists and change that.",
  ].join("\n");
}
