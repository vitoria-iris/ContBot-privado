import { and, type Database, eq, inArray, rowsOf, schema, sql } from "@contobot/db";
import { runAuthorityById } from "./authority";
import type { KanbanActor, KanbanCardView } from "./kanban";
import { RONDA_DUE_SOON_MS, RONDA_KANBAN_STALE_HOURS } from "./ronda-changes";
import { seenEventKeys } from "./routine-events";
import { fireRoutineEvent } from "./routines";

const { routineRuns, routines } = schema;

async function isUnattendedAgentChange(
  db: Database,
  orgId: string,
  actor: KanbanActor & { runId?: string },
): Promise<boolean> {
  if (actor.type === "person") return false;
  if (actor.runId) {
    const auth = await runAuthorityById(db, orgId, actor.runId).catch(() => null);
    return auth?.kind !== "person";
  }
  const [activeRoutine] = await db
    .select({ id: routineRuns.id })
    .from(routineRuns)
    .innerJoin(routines, eq(routines.id, routineRuns.routineId))
    .where(
      and(
        eq(routineRuns.orgId, orgId),
        eq(routines.agentId, actor.agentId),
        inArray(routineRuns.status, ["starting", "started"]),
      ),
    )
    .limit(1);
  return Boolean(activeRoutine);
}

/**
 * Fires `kanban.card_created` when a card is created by a person (or a person-backed agent run).
 * Isolated in `kanban-events.ts` to keep `kanban.ts` conflict-free.
 */
export async function fireKanbanCardCreated(
  deps: { db: Database },
  actor: KanbanActor & { runId?: string },
  orgId: string,
  card: KanbanCardView,
): Promise<number> {
  if (await isUnattendedAgentChange(deps.db, orgId, actor)) return 0;
  return fireRoutineEvent(
    deps,
    orgId,
    "kanban.card_created",
    {
      summary: `New Kanban card "${card.title}" (card ${card.id}, board ${card.boardId}, list ${card.listId})`,
      cardId: card.id,
      boardId: card.boardId,
      listId: card.listId,
      title: card.title,
      due: card.due,
    },
    { dedupeKey: `kanban.card_created:${card.id}` },
  ).catch(() => 0);
}

/**
 * Fires `kanban.card_moved` when a card moves to another list, and `kanban.card_updated` when its content changes.
 */
export async function fireKanbanCardUpdated(
  deps: { db: Database },
  actor: KanbanActor & { runId?: string },
  orgId: string,
  before: {
    id: string;
    boardId: string;
    listId: string;
    title: string;
    description: string;
    due: string | null;
    done: boolean;
  },
  after: KanbanCardView,
): Promise<number> {
  if (await isUnattendedAgentChange(deps.db, orgId, actor)) return 0;
  let fired = 0;
  const moved = before.listId !== after.listId;
  if (moved) {
    fired += await fireRoutineEvent(
      deps,
      orgId,
      "kanban.card_moved",
      {
        summary: `Kanban card "${after.title}" moved from list ${before.listId} to ${after.listId} (card ${after.id})`,
        cardId: after.id,
        boardId: after.boardId,
        fromListId: before.listId,
        toListId: after.listId,
        title: after.title,
        due: after.due,
      },
      { dedupeKey: `kanban.card_moved:${after.id}:${after.listId}:${after.updatedAt}` },
    ).catch(() => 0);
  }
  const contentChanged =
    before.title !== after.title ||
    before.description !== after.description ||
    before.due !== after.due ||
    before.done !== after.done ||
    !moved;
  if (contentChanged) {
    fired += await fireRoutineEvent(
      deps,
      orgId,
      "kanban.card_updated",
      {
        summary: `Kanban card "${after.title}" updated (card ${after.id}, board ${after.boardId})`,
        cardId: after.id,
        boardId: after.boardId,
        listId: after.listId,
        title: after.title,
        due: after.due,
        done: after.done,
      },
      { dedupeKey: `kanban.card_updated:${after.id}:${after.updatedAt}` },
    ).catch(() => 0);
  }
  return fired;
}

/**
 * Time-based sweep for `kanban.card_due_soon` (next 24–48h) and `kanban.card_stale` (unmoved > threshold hours),
 * reading `stage_entered_at` and `stale_after_hours` defensively via `to_jsonb`. Only queries organizations that have
 * an active routine listening to the corresponding event, and uses window-scoped `dedupeKey`s so it never fires twice;
 * the cards every listening routine already got are skipped before firing (`seenEventKeys`).
 */
export async function sweepKanbanRoutineEvents(
  deps: { db: Database },
  options: { now?: Date; defaultStaleHours?: number } = {},
): Promise<{ dueSoon: number; stale: number }> {
  const now = options.now ?? new Date();
  const defaultStaleHours = options.defaultStaleHours ?? RONDA_KANBAN_STALE_HOURS;

  const activeOrgs = await deps.db
    .selectDistinct({ orgId: routines.orgId, event: routines.event })
    .from(routines)
    .where(
      and(
        eq(routines.active, true),
        sql`${routines.deletedAt} is null`,
        eq(routines.triggerType, "event"),
        inArray(routines.event, ["kanban.card_due_soon", "kanban.card_stale"]),
      ),
    );
  if (activeOrgs.length === 0) return { dueSoon: 0, stale: 0 };

  const orgIds = [...new Set(activeOrgs.map((r) => r.orgId))];
  const wantsDueSoon = new Set(activeOrgs.filter((r) => r.event === "kanban.card_due_soon").map((r) => r.orgId));
  const wantsStale = new Set(activeOrgs.filter((r) => r.event === "kanban.card_stale").map((r) => r.orgId));

  const orgArray = `{${orgIds.join(",")}}`;
  const cards = rowsOf<{
    id: string;
    org_id: string;
    board_id: string;
    board_name: string;
    list_id: string;
    list_name: string;
    title: string;
    due: string | null;
    done: boolean;
    updated_at: string | Date;
    stage_entered_at: string | Date;
    stale_after_hours: number | string | null;
  }>(
    await deps.db.execute(sql`select c.id, c.org_id, c.board_id, b.name as board_name, c.list_id, l.name as list_name,
        c.title, c.due, c.done, c.updated_at,
        coalesce((to_jsonb(c)->>'stage_entered_at')::timestamptz, c.updated_at) as stage_entered_at,
        coalesce(
          (to_jsonb(c)->>'stale_after_hours')::numeric,
          (to_jsonb(l)->>'stale_after_hours')::numeric,
          (to_jsonb(b)->>'stale_after_hours')::numeric
        ) as stale_after_hours
      from kanban_cards c
      join kanban_lists l on l.id = c.list_id
      join kanban_boards b on b.id = c.board_id
      where c.org_id = any(${orgArray}::uuid[])
        and c.done = false`),
  );

  const found: {
    orgId: string;
    event: "kanban.card_due_soon" | "kanban.card_stale";
    key: string;
    payload: { summary: string; [key: string]: unknown };
  }[] = [];
  const nowMs = now.getTime();

  for (const c of cards) {
    if (wantsDueSoon.has(c.org_id) && c.due) {
      const dueEnd = Date.parse(`${c.due}T23:59:59Z`);
      if (dueEnd >= nowMs && dueEnd <= nowMs + RONDA_DUE_SOON_MS) {
        found.push({
          orgId: c.org_id,
          event: "kanban.card_due_soon",
          key: `kanban.card_due_soon:${c.id}:${c.due}`,
          payload: {
            summary: `Kanban card "${c.title}" in [${c.board_name} / ${c.list_name}] is due on ${c.due} (card ${c.id})`,
            cardId: c.id,
            boardId: c.board_id,
            boardName: c.board_name,
            listId: c.list_id,
            listName: c.list_name,
            title: c.title,
            due: c.due,
          },
        });
      }
    }
    if (wantsStale.has(c.org_id)) {
      const stageAt =
        c.stage_entered_at instanceof Date ? c.stage_entered_at.getTime() : new Date(c.stage_entered_at).getTime();
      const hours =
        c.stale_after_hours !== null && Number(c.stale_after_hours) > 0
          ? Number(c.stale_after_hours)
          : defaultStaleHours;
      if (nowMs - stageAt >= hours * 3_600_000) {
        const stageWindow = Math.floor(stageAt / 1000);
        found.push({
          orgId: c.org_id,
          event: "kanban.card_stale",
          key: `kanban.card_stale:${c.id}:${c.list_id}:${stageWindow}`,
          payload: {
            summary: `Kanban card "${c.title}" in [${c.board_name} / ${c.list_name}] has been stalled for over ${hours}h (card ${c.id})`,
            cardId: c.id,
            boardId: c.board_id,
            boardName: c.board_name,
            listId: c.list_id,
            listName: c.list_name,
            title: c.title,
            staleHours: hours,
          },
        });
      }
    }
  }

  const seen = await seenEventKeys(
    deps.db,
    found.map(({ orgId, event, key }) => ({ orgId, event, key })),
  );
  let dueSoon = 0;
  let stale = 0;
  for (const { orgId, event, key, payload } of found) {
    if (seen.has(key)) continue;
    const fired = await fireRoutineEvent(deps, orgId, event, payload, { dedupeKey: key }).catch(() => 0);
    if (event === "kanban.card_due_soon") dueSoon += fired;
    else stale += fired;
  }

  return { dueSoon, stale };
}
