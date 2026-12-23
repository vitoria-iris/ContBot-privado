import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { api } from "./api";

/**
 * The daily update on this computer (docs/adr/doug-0174-contobot-daily-update.md): the app updates itself from GitHub's
 * main (github-update.ts) once a day at the hour the installation's owner set in the app, on Brasília's clock, the
 * same schedule the server keeps (`packages/engine/src/auto-update.ts`, whose rules these repeat: the app can't load
 * the engine). The page hands the schedule over when it asks about the update (`contobotUpdate`); until it has, the
 * default holds: on, at 10:00. Nothing is asked of the person: a build that fails keeps the app as it is and says so.
 */

export type DailySchedule = { on: boolean; at: string };
export const DEFAULT_SCHEDULE: DailySchedule = { on: true, at: "10:00" };
const ZONE = "America/Sao_Paulo";
/** How late after its hour the day's update still starts: a Mac asleep at 10:00 updates when it wakes that morning. */
const WINDOW_MIN = 120;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** How often the clock is looked at. */
export const DAILY_TICK_MS = 60_000;

type Saved = DailySchedule & { day: string | null };

/** The day ("YYYY-MM-DD") and the minute of that day `now` is on Brasília's clock. */
export function brasiliaClock(now: Date): { day: string; minute: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: ZONE,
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

/** Whether today's update is due at `now`, `lastDay` being the day it last looked. */
export function dailyDue(schedule: DailySchedule, lastDay: string | null, now: Date): boolean {
  if (!schedule.on || !TIME.test(schedule.at)) return false;
  const { day, minute } = brasiliaClock(now);
  if (day === lastDay) return false;
  const start = Number(schedule.at.slice(0, 2)) * 60 + Number(schedule.at.slice(3, 5));
  return minute >= start && minute < start + WINDOW_MIN;
}

/** A schedule as the page sent it, checked; null for anything else. */
export function scheduleOf(raw: unknown): DailySchedule | null {
  if (!raw || typeof raw !== "object") return null;
  const { on, at } = raw as Record<string, unknown>;
  return typeof on === "boolean" && typeof at === "string" && TIME.test(at) ? { on, at } : null;
}

const path = () => join(api().app.getPath("userData"), "contobot-daily-update.json");

export function loadSchedule(): Saved {
  try {
    const raw = JSON.parse(readFileSync(path(), "utf8")) as Record<string, unknown>;
    const schedule = scheduleOf(raw) ?? DEFAULT_SCHEDULE;
    return { ...schedule, day: typeof raw.day === "string" ? raw.day : null };
  } catch {
    return { ...DEFAULT_SCHEDULE, day: null };
  }
}

function save(saved: Saved): void {
  try {
    writeFileSync(path(), JSON.stringify(saved));
  } catch {
    // Kept in memory only until the next start.
  }
}

/** The page's schedule (the server's). A new hour later today still runs today. */
export function setSchedule(next: DailySchedule): void {
  const saved = loadSchedule();
  if (saved.on === next.on && saved.at === next.at) return;
  save({ ...next, day: null });
}

export type DailyDeps = {
  now?: () => Date;
  /** Whether GitHub's main has a version for this app (github-update.ts `availableMainUpdate`). */
  available: () => Promise<boolean>;
  /** Whether an update is being built now. */
  busy: () => boolean;
  /** The update, with nobody to ask. */
  install: () => Promise<unknown>;
};

/** One look: when the day's hour has come, the day is spent first, then the update runs if there is one. */
export async function dailyLook(deps: DailyDeps): Promise<"not_due" | "nothing_new" | "busy" | "started"> {
  const now = deps.now?.() ?? new Date();
  const saved = loadSchedule();
  if (!dailyDue(saved, saved.day, now)) return "not_due";
  save({ ...saved, day: brasiliaClock(now).day });
  if (deps.busy()) return "busy";
  if (!(await deps.available())) return "nothing_new";
  void deps.install();
  return "started";
}

let timer: ReturnType<typeof setInterval> | null = null;

/** Started once with the app (main.ts). */
export function startDailyUpdate(deps: DailyDeps): void {
  if (timer) return;
  timer = setInterval(() => void dailyLook(deps).catch(() => {}), DAILY_TICK_MS);
  timer.unref?.();
}
