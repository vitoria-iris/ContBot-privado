import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTestDatabase } from "@contobot/db/testing";
import {
  autoUpdateDue,
  autoUpdateSchedule,
  resetServerUpdateCache,
  runDailyUpdate,
  type ServerUpdateDeps,
  serverUpdateView,
  setAutoUpdateSchedule,
  UPDATE_FOLDER,
  zonedClock,
} from "../src";

/** docs/adr/doug-0174-contbot-daily-update.md */

const OLD = "1".repeat(40);
const NEW = "2".repeat(40);

let handle: Awaited<ReturnType<typeof createTestDatabase>>;
let files: string;
beforeEach(async () => {
  resetServerUpdateCache();
  handle = await createTestDatabase();
  files = await mkdtemp(join(tmpdir(), "auto-update-"));
  await mkdir(join(files, UPDATE_FOLDER), { recursive: true });
});
afterEach(async () => {
  await handle.close();
  await rm(files, { recursive: true, force: true });
});

const put = (name: string, body: unknown) => writeFile(join(files, UPDATE_FOLDER, name), JSON.stringify(body));
/** ContBot's updater: building from Git, its branch at `commit`. */
const gitUpdater = async (at: Date, commit = NEW) => {
  await put("agent", { at: at.toISOString(), source: "git", branch: "main" });
  await put("source", { at: at.toISOString(), commit, behind: 2, changes: ["Chat: faster", 'Say "hi"'] });
};
const neverFetch = (async () => {
  throw new Error("no network in this test");
}) as unknown as typeof fetch;
const deps = (now: Date): ServerUpdateDeps => ({
  filesDir: files,
  commit: OLD,
  image: undefined,
  sourceUrl: "https://github.com/vitoria-iris/ContBot-privado",
  fetch: neverFetch,
  now: () => now,
});

// 10:05 in Brasília (UTC-3, no daylight saving time since 2019).
const AT_TEN = new Date("2026-12-14T13:05:00Z");

test("the clock is Brasília's wherever the server runs", () => {
  expect(zonedClock(new Date("2026-12-14T13:00:00Z"))).toEqual({ day: "2026-12-14", minute: 600 });
  expect(zonedClock(new Date("2026-12-15T01:30:00Z"))).toEqual({ day: "2026-12-14", minute: 22 * 60 + 30 });
});

test("due once a day, from its hour to two hours after, and never when off", () => {
  const on = { on: true, at: "10:00" };
  expect(autoUpdateDue(on, null, new Date("2026-12-14T12:59:00Z"))).toBe(false);
  expect(autoUpdateDue(on, null, new Date("2026-12-14T13:00:00Z"))).toBe(true);
  expect(autoUpdateDue(on, "2026-12-13", AT_TEN)).toBe(true);
  expect(autoUpdateDue(on, "2026-12-14", AT_TEN)).toBe(false);
  expect(autoUpdateDue(on, null, new Date("2026-12-14T15:00:00Z"))).toBe(false);
  expect(autoUpdateDue({ on: false, at: "10:00" }, null, AT_TEN)).toBe(false);
  expect(autoUpdateDue({ on: true, at: "25:00" }, null, AT_TEN)).toBe(false);
});

test("on at 10:00 by default; the owner's change is kept and refuses a time that isn't one", async () => {
  expect(await autoUpdateSchedule(handle.db)).toMatchObject({ on: true, at: "10:00" });
  await setAutoUpdateSchedule(handle.db, { on: false, at: "07:30" });
  expect(await autoUpdateSchedule(handle.db)).toMatchObject({ on: false, at: "07:30" });
  await expect(setAutoUpdateSchedule(handle.db, { on: true, at: "7h" })).rejects.toThrow("auto_update.bad_time");
});

test("the Git updater's branch is what the card offers, without asking GitHub or a registry", async () => {
  await gitUpdater(AT_TEN);
  const view = await serverUpdateView(deps(AT_TEN));
  expect(view).toMatchObject({ current: OLD, latest: NEW, available: true, behind: 2, updater: true });
  expect(view.changes).toEqual(["Chat: faster", 'Say "hi"']);
  await gitUpdater(AT_TEN, OLD);
  expect(await serverUpdateView(deps(AT_TEN))).toMatchObject({ available: false, behind: null, changes: [] });
});

test("at its hour with something new: the updater is asked once that day", async () => {
  await gitUpdater(AT_TEN);
  expect((await runDailyUpdate(handle.db, deps(new Date("2026-12-14T12:00:00Z")))).outcome).toBe("not_due");
  const first = await runDailyUpdate(handle.db, deps(AT_TEN));
  expect(first.outcome).toBe("requested");
  expect(JSON.parse(await readFile(join(files, UPDATE_FOLDER, "request"), "utf8"))).toMatchObject({ to: NEW });
  await rm(join(files, UPDATE_FOLDER, "request"));
  expect((await runDailyUpdate(handle.db, deps(new Date("2026-12-14T13:30:00Z")))).outcome).toBe("not_due");
  const tomorrow = new Date("2026-12-15T13:01:00Z");
  await gitUpdater(tomorrow);
  expect((await runDailyUpdate(handle.db, deps(tomorrow))).outcome).toBe("requested");
});

test("nothing new, or no updater on the machine: nothing asked, and the day is still spent", async () => {
  await gitUpdater(AT_TEN, OLD);
  expect((await runDailyUpdate(handle.db, deps(AT_TEN))).outcome).toBe("nothing_new");
  expect((await autoUpdateSchedule(handle.db)).day).toBe("2026-12-14");

  const later = new Date("2026-12-15T13:05:00Z");
  await put("source", { at: later.toISOString(), commit: NEW, behind: 1, changes: [] });
  await put("agent", { at: new Date("2026-12-15T10:00:00Z").toISOString(), source: "git" });
  expect((await runDailyUpdate(handle.db, deps(later))).outcome).toBe("no_updater");
});

test("off, or changed to a later hour today: follows the owner's schedule", async () => {
  await gitUpdater(AT_TEN);
  await setAutoUpdateSchedule(handle.db, { on: false, at: "10:00" });
  expect((await runDailyUpdate(handle.db, deps(AT_TEN))).outcome).toBe("not_due");
  await setAutoUpdateSchedule(handle.db, { on: true, at: "14:00" });
  expect((await runDailyUpdate(handle.db, deps(AT_TEN))).outcome).toBe("not_due");
  const atTwo = new Date("2026-12-14T17:00:00Z");
  await gitUpdater(atTwo);
  expect((await runDailyUpdate(handle.db, deps(atTwo))).outcome).toBe("requested");
});
