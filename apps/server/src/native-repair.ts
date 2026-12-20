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
} from "@dougbot/db";

/** Read only. In particular a restored dump must still belong to this build's migration history. */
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
const marker = (files: Files) => `${files.db}.repair`;

/** Under the server lock, before opening db. A killed process must never let the next boot create an empty db. */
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
 * Even opening PGlite can write recovery files. Work only on a cold copy, under both locks.
 * Keep all attempts outside the rotating backup names. Only the first successful start commits the swap.
 */
export async function repairNativeDatabase(files: Files) {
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
    writeFileSync(backup, await dumpPglite(source), { mode: 0o600, flag: "wx", flush: true });
    await restorePglite(candidate, readFileSync(backup, "utf8"));
    await checkNativeDatabase(candidate);
    syncFolder(work);
    writeFileSync(marker(files), work.slice(files.backups.length + 1), { mode: 0o600, flag: "wx", flush: true });
    renameSync(files.db, join(work, "original"));
    renameSync(candidate, files.db);
    return () => renameSync(marker(files), join(work, "started"));
  } finally {
    unlock();
  }
}
