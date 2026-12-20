import { and, type Database, eq, isNull, ne, or, schema } from "@contobot/db";
import { requestServerUpdate, type ServerUpdateDeps, type ServerUpdateView, serverUpdateView } from "./server-update";

/**
 * The daily update (docs/adr/doug-0174-contbot-daily-update.md): on by default, once a day at the hour the
 * installation's owner chose (10:00 unless changed), always on Brasília's clock wherever the machine is. At that hour
 * the server leaves the same request the owner's button leaves, and only when its branch has something new and the
 * machine's updater answers; the updater waits for the agents' stopping point and goes back to the old version when
 * the new one doesn't come up. The desktop apps read the same schedule (`GET /api/app/auto-update`) and update
 * themselves at that hour.
 */

/** Every hour of the schedule is Brasília's. */
export const AUTO_UPDATE_ZONE = "America/Sao_Paulo" as const;
export const DEFAULT_AUTO_UPDATE_AT = "10:00";
/** How late after its hour the day's update still starts (a server down at the hour updates when it is back, not at night). */
export const AUTO_UPDATE_WINDOW_MIN = 120;

export type AutoUpdateSchedule = { on: boolean; at: string };

/** "HH:MM" on a 24-hour clock. */
export const AUTO_UPDATE_TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const minutesOf = (at: string) => Number(at.slice(0, 2)) * 60 + Number(at.slice(3, 5));

/** The day ("YYYY-MM-DD") and the minute of that day `now` is on Brasília's clock. */
export function zonedClock(now: Date, zone: string = AUTO_UPDATE_ZONE): { day: string; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, minute: Number(parts.hour) * 60 + Number(parts.minute) };
}

/**
 * Whether today's update is due at `now`: the schedule is on, today's hour has come and isn't more than
 * `AUTO_UPDATE_WINDOW_MIN` behind, and today hasn't been looked at yet (`lastDay`).
 */
export function autoUpdateDue(schedule: AutoUpdateSchedule, lastDay: string | null, now: Date): boolean {
  if (!schedule.on || !AUTO_UPDATE_TIME.test(schedule.at)) return false;
  const { day, minute } = zonedClock(now);
  if (lastDay === day) return false;
  const start = minutesOf(schedule.at);
  return minute >= start && minute < start + AUTO_UPDATE_WINDOW_MIN;
}

/** The installation's schedule; the default (on, at 10:00) before anyone changed it. */
export async function autoUpdateSchedule(db: Database): Promise<AutoUpdateSchedule & { day: string | null }> {
  const [row] = await db
    .select({
      on: schema.instanceTelemetry.autoUpdate,
      at: schema.instanceTelemetry.autoUpdateAt,
      day: schema.instanceTelemetry.autoUpdateDay,
    })
    .from(schema.instanceTelemetry)
    .where(eq(schema.instanceTelemetry.id, 1));
  return row ?? { on: true, at: DEFAULT_AUTO_UPDATE_AT, day: null };
}

/** The owner changed the schedule. A new hour later today still runs today: the day's mark is cleared. */
export async function setAutoUpdateSchedule(db: Database, schedule: AutoUpdateSchedule): Promise<AutoUpdateSchedule> {
  if (!AUTO_UPDATE_TIME.test(schedule.at)) throw new Error("auto_update.bad_time");
  const values = { autoUpdate: schedule.on, autoUpdateAt: schedule.at, autoUpdateDay: null };
  await db
    .insert(schema.instanceTelemetry)
    .values(values)
    .onConflictDoUpdate({ target: schema.instanceTelemetry.id, set: values });
  return { on: schedule.on, at: schedule.at };
}

export type DailyUpdateOutcome = "not_due" | "nothing_new" | "no_updater" | "busy" | "requested";

/**
 * One look of the daily update: when it is due, the day is marked first (one look a day, whatever it finds), then the
 * update is asked of the machine's updater if there is something new and nothing is already under way.
 */
export async function runDailyUpdate(
  db: Database,
  deps: ServerUpdateDeps,
  now: Date = deps.now?.() ?? new Date(),
): Promise<{ outcome: DailyUpdateOutcome; view?: ServerUpdateView }> {
  const schedule = await autoUpdateSchedule(db);
  if (!autoUpdateDue(schedule, schedule.day, now)) return { outcome: "not_due" };
  const { day } = zonedClock(now);
  await db.insert(schema.instanceTelemetry).values({}).onConflictDoNothing();
  // Taken in one statement: of several replicas, one looks.
  const col = schema.instanceTelemetry.autoUpdateDay;
  const marked = await db
    .update(schema.instanceTelemetry)
    .set({ autoUpdateDay: day })
    .where(and(eq(schema.instanceTelemetry.id, 1), or(isNull(col), ne(col, day))))
    .returning({ id: schema.instanceTelemetry.id });
  if (marked.length === 0) return { outcome: "not_due" };
  const view = await serverUpdateView(deps);
  if (!view.available) return { outcome: "nothing_new", view };
  if (!view.updater) return { outcome: "no_updater", view };
  if (view.state === "requested" || view.state === "updating") return { outcome: "busy", view };
  return { outcome: "requested", view: await requestServerUpdate(deps) };
}
