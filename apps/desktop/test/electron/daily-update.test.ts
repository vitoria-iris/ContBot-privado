import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { provideApi } from "../../electron/main/api";
import {
  brasiliaClock,
  dailyDue,
  dailyLook,
  loadSchedule,
  scheduleOf,
  setSchedule,
} from "../../electron/main/daily-update";

/** docs/adr/doug-0174-contobot-daily-update.md */

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "daily-update-"));
  provideApi({ app: { getPath: () => dir } } as never);
});
afterEach(() => {
  provideApi(null);
  rmSync(dir, { recursive: true, force: true });
});

// 10:05 in Brasília.
const AT_TEN = new Date("2026-12-14T13:05:00Z");

const deps = (now: Date, available = true, busy = false) => {
  const installs: number[] = [];
  return {
    installs,
    deps: {
      now: () => now,
      available: async () => available,
      busy: () => busy,
      install: async () => installs.push(1),
    },
  };
};

test("Brasília's clock and the day's window, whatever the computer's own time zone", () => {
  expect(brasiliaClock(new Date("2026-12-15T02:00:00Z"))).toEqual({ day: "2026-12-14", minute: 23 * 60 });
  const on = { on: true, at: "10:00" };
  expect(dailyDue(on, null, new Date("2026-12-14T12:59:00Z"))).toBe(false);
  expect(dailyDue(on, null, AT_TEN)).toBe(true);
  expect(dailyDue(on, "2026-12-14", AT_TEN)).toBe(false);
  expect(dailyDue(on, null, new Date("2026-12-14T15:00:00Z"))).toBe(false);
  expect(dailyDue({ on: false, at: "10:00" }, null, AT_TEN)).toBe(false);
});

test("on at 10:00 until the page hands the server's schedule over; only a real schedule is taken", () => {
  expect(loadSchedule()).toEqual({ on: true, at: "10:00", day: null });
  expect(scheduleOf({ on: true, at: "7h" })).toBeNull();
  expect(scheduleOf({ on: "yes", at: "07:00" })).toBeNull();
  setSchedule({ on: true, at: "07:30" });
  expect(loadSchedule()).toEqual({ on: true, at: "07:30", day: null });
});

test("at its hour with a new version: the update runs once that day, with nobody asked", async () => {
  const first = deps(AT_TEN);
  expect(await dailyLook(first.deps)).toBe("started");
  expect(first.installs).toHaveLength(1);
  expect(JSON.parse(readFileSync(join(dir, "contobot-daily-update.json"), "utf8")).day).toBe("2026-12-14");
  expect(await dailyLook(deps(new Date("2026-12-14T13:30:00Z")).deps)).toBe("not_due");
  expect(await dailyLook(deps(new Date("2026-12-15T13:00:00Z")).deps)).toBe("started");
});

test("nothing new, an update already running, or off: nothing started", async () => {
  expect(await dailyLook(deps(AT_TEN, false).deps)).toBe("nothing_new");
  expect(await dailyLook(deps(new Date("2026-12-15T13:05:00Z"), true, true).deps)).toBe("busy");
  setSchedule({ on: false, at: "10:00" });
  const off = deps(new Date("2026-12-16T13:05:00Z"));
  expect(await dailyLook(off.deps)).toBe("not_due");
  expect(off.installs).toHaveLength(0);
});
