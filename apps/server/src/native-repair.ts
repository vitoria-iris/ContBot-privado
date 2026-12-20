import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  assertMigrationsMatch,
  checkDatabaseIntegrity,
  createDatabase,
  dumpPglite,
  folderVersion,
  lockPgliteFolder,
  migrationsFolder,
  pgliteUrl,
  restorePglite,
  syncFolder,
} from "@contobot/db";

/**
 * "Reparar banco" for the built-in database (docs/adr/doug-0259-database-integrity-and-repair.md): a dump and restore
 * rebuilds every table, index and catalog from the rows that can still be read. It does not invent rows that are gone,
 * so a database that is missing data stays refused: the original is only replaced by a copy that passes the same check.
 */

/** Read only. A restored copy must also still belong to this build's migration history. */
export async function checkNativeDatabase(db: string) {
  const database = createDatabase({ url: pgliteUrl(db), poolMax: 1 });
  try {
    await checkDatabaseIntegrity(database.db);
    await assertMigrationsMatch(database.db, migrationsFolder);
  } finally {
    await database.close();
  }
}

type Files = { db: string; backups: string };
/** The record of a swap in progress: beside the database, so a killed process is found at the next start. */
const marker = (files: Files) => `${files.db}.repair`;

/** The steps that touch a database, replaceable in tests. */
export type RepairSteps = {
  dump: (folder: string) => Promise<string>;
  restore: (folder: string, dump: string) => Promise<void>;
  check: (folder: string) => Promise<void>;
};
const DEFAULT_STEPS: RepairSteps = { dump: dumpPglite, restore: restorePglite, check: checkNativeDatabase };

/**
 * Under the server lock, before the database opens. A repair that was killed after moving the original aside must
 * never let the next start create an empty database: the original goes back, and what the attempt made stays in its
 * folder under `backups/`.
 */
export function recoverNativeRepair(files: Files) {
  if (!existsSync(marker(files))) return;
  const name = readFileSync(marker(files), "utf8");
  if (!/^repair-[a-zA-Z0-9]+$/.test(name)) throw new Error("Invalid database repair record");
  const work = join(files.backups, name);
  const original = join(work, "original");
  const unlock = lockPgliteFolder(files.db);
  try {
    if (existsSync(original)) {
      if (existsSync(files.db)) renameSync(files.db, join(work, "failed"));
      renameSync(original, files.db);
    }
    if (!existsSync(files.db)) throw new Error("The original database is missing");
    renameSync(marker(files), join(work, "rolled-back"));
    console.warn(`Interrupted repair rolled back. Files kept in ${work}`);
  } finally {
    unlock();
  }
}

/**
 * The repair, on a cold copy and under the folder's lock:
 *  1. a copy of the database's files (`source`) and a SQL backup of that copy (`backup.sql`), both kept for good;
 *  2. the backup restored into a new folder (`candidate`) and checked like any start;
 *  3. only then the original moves to `original` and the candidate takes its place.
 * Everything before step 3 only adds files inside `backups/repair-*`: a failure there leaves the original untouched.
 * The swap is committed by the first successful start (the returned function); until then the next start rolls it back.
 * Nothing is ever deleted.
 */
export async function repairNativeDatabase(files: Files, steps: RepairSteps = DEFAULT_STEPS) {
  if (!folderVersion(files.db)) throw new Error("No database to repair");
  const unlock = lockPgliteFolder(files.db);
  try {
    mkdirSync(files.backups, { recursive: true, mode: 0o700 });
    const work = mkdtempSync(join(files.backups, "repair-"));
    const source = join(work, "source");
    const backup = join(work, "backup.sql");
    const candidate = join(work, "candidate");
    console.info(`Database repair files: ${work}`);
    cpSync(files.db, source, { recursive: true, errorOnExist: true, force: false });
    writeFileSync(backup, await steps.dump(source), { mode: 0o600, flag: "wx", flush: true });
    await steps.restore(candidate, readFileSync(backup, "utf8"));
    await steps.check(candidate);
    syncFolder(work);
    writeFileSync(marker(files), work.slice(files.backups.length + 1), { mode: 0o600, flag: "wx", flush: true });
    renameSync(files.db, join(work, "original"));
    renameSync(candidate, files.db);
    return () => renameSync(marker(files), join(work, "started"));
  } finally {
    unlock();
  }
}
