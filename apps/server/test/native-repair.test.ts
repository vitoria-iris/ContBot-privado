import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDatabase, DatabaseIntegrityError, pgliteUrl, sql } from "@contobot/db";
import { createLogger } from "../src/logger";
import { checkNativeDatabase, type RepairSteps, recoverNativeRepair, repairNativeDatabase } from "../src/native-repair";
import { prepareDatabase } from "../src/start";

// "Reparar banco" on the built-in database, on real PGlite folders (docs/adr/doug-0216-database-integrity-and-repair.md).
// One folder is migrated once and copied for each test, so a test opens at most two databases at a time.

let root = "";
const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0)) rmSync(dir, { recursive: true, force: true });
  root = "";
});

async function openFolder(db: string) {
  return createDatabase({ url: pgliteUrl(db), poolMax: 1 });
}

/** A data folder (`db/`, `backups/`) with a migrated database and one row to find again. */
async function makeFolder() {
  root = mkdtempSync(join(tmpdir(), "agentes-repair-"));
  roots.push(root);
  const files = { db: join(root, "db"), backups: join(root, "backups") };
  const database = await openFolder(files.db);
  try {
    await prepareDatabase(database, createLogger("error"), true);
    await database.db.execute(sql`insert into organizations (name) values ('Acme')`);
  } finally {
    await database.close();
  }
  return files;
}

async function organizationNames(db: string): Promise<string[]> {
  const database = await openFolder(db);
  try {
    const rows = (await database.db.execute(sql`select name from organizations order by name`)) as unknown as {
      rows?: { name: string }[];
    };
    return (rows.rows ?? (rows as unknown as { name: string }[])).map((r) => r.name);
  } finally {
    await database.close();
  }
}

const repairFolders = (backups: string) => readdirSync(backups).filter((name) => name.startsWith("repair-"));

test("a healthy database passes the check, and a repair rebuilds it from its backup keeping every row", async () => {
  const files = await makeFolder();
  await checkNativeDatabase(files.db);

  const commit = await repairNativeDatabase(files);
  const [name] = repairFolders(files.backups);
  const work = join(files.backups, name ?? "");
  // The backup is a file, and the original database stays whole beside it.
  expect(readFileSync(join(work, "backup.sql"), "utf8")).toContain("Acme");
  expect(existsSync(join(work, "original"))).toBe(true);
  expect(existsSync(`${files.db}.repair`)).toBe(true);

  // Until the first successful start commits it, the swap is only a record: the next start would roll it back.
  commit();
  expect(existsSync(`${files.db}.repair`)).toBe(false);
  expect(existsSync(join(work, "started"))).toBe(true);
  expect(await organizationNames(files.db)).toEqual(["Acme"]);
  expect(await organizationNames(join(work, "original"))).toEqual(["Acme"]);
}, 120_000);

test("a database that lost a critical table is refused, and a repair cannot make up what is gone: nothing changes", async () => {
  const files = await makeFolder();
  const database = await openFolder(files.db);
  try {
    await database.db.execute(sql`alter table channels rename to channels_held`);
  } finally {
    await database.close();
  }
  await expect(checkNativeDatabase(files.db)).rejects.toBeInstanceOf(DatabaseIntegrityError);

  // The rebuilt copy has the same hole, so it fails the check and never takes the original's place.
  await expect(repairNativeDatabase(files)).rejects.toBeInstanceOf(DatabaseIntegrityError);
  expect(existsSync(`${files.db}.repair`)).toBe(false);
  expect(await organizationNames(files.db)).toEqual(["Acme"]);
  // The attempt's backup stays for whoever looks at it.
  const [name] = repairFolders(files.backups);
  expect(readFileSync(join(files.backups, name ?? "", "backup.sql"), "utf8")).toContain("channels_held");
}, 120_000);

test("a failure while restoring leaves the original and the backup in place", async () => {
  const files = await makeFolder();
  const steps: RepairSteps = {
    dump: (folder) => import("@contobot/db").then((db) => db.dumpPglite(folder)),
    restore: async () => {
      throw new Error("disk full");
    },
    check: async () => {},
  };
  await expect(repairNativeDatabase(files, steps)).rejects.toThrow("disk full");
  expect(existsSync(`${files.db}.repair`)).toBe(false);
  expect(await organizationNames(files.db)).toEqual(["Acme"]);
  const [name] = repairFolders(files.backups);
  expect(readFileSync(join(files.backups, name ?? "", "backup.sql"), "utf8")).toContain("Acme");
}, 120_000);

test("a repair killed after the swap is rolled back by the next start, with the attempt kept", async () => {
  const files = await makeFolder();
  await repairNativeDatabase(files); // never committed: the server did not come up
  const [name] = repairFolders(files.backups);
  const work = join(files.backups, name ?? "");

  recoverNativeRepair(files);
  expect(existsSync(`${files.db}.repair`)).toBe(false);
  expect(existsSync(join(work, "failed"))).toBe(true);
  expect(existsSync(join(work, "rolled-back"))).toBe(true);
  expect(await organizationNames(files.db)).toEqual(["Acme"]);

  // Killed between moving the original aside and putting the copy in: the original comes back to an empty place.
  const again = await makeFolder();
  const commit = await repairNativeDatabase(again);
  void commit;
  const [other] = repairFolders(again.backups);
  const dir = join(again.backups, other ?? "");
  rmSync(again.db, { recursive: true, force: true });
  recoverNativeRepair(again);
  expect(await organizationNames(again.db)).toEqual(["Acme"]);
  expect(existsSync(join(dir, "original"))).toBe(false);
}, 180_000);

test("a repair record that names something else is refused, never followed", () => {
  root = mkdtempSync(join(tmpdir(), "agentes-repair-"));
  roots.push(root);
  const files = { db: join(root, "db"), backups: join(root, "backups") };
  mkdirSync(files.db, { recursive: true });
  writeFileSync(`${files.db}.repair`, "../../etc");
  expect(() => recoverNativeRepair(files)).toThrow("Invalid database repair record");
});
