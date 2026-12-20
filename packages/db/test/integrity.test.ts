import { expect, test } from "bun:test";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { checkDatabaseIntegrity, type Database, DatabaseIntegrityError, sql } from "../src";
import { createTestDatabase } from "./pglite";

test("only a first start can initialize an empty database, never a partial schema", async () => {
  const pg = new PGlite();
  try {
    const db = drizzle(pg) as unknown as Database;
    expect(await checkDatabaseIntegrity(db, true)).toBe("fresh");
    await expect(checkDatabaseIntegrity(db)).rejects.toBeInstanceOf(DatabaseIntegrityError);
    await pg.exec("create table users(id text)");
    await expect(checkDatabaseIntegrity(db, true)).rejects.toBeInstanceOf(DatabaseIntegrityError);
  } finally {
    await pg.close();
  }
});

test("a migrated database is readable, a missing critical relation fails even though the connection works", async () => {
  const { db, close } = await createTestDatabase();
  try {
    expect(await checkDatabaseIntegrity(db)).toBe("ok");
    await db.execute(sql`alter table channels rename to channels_held`);
    await db.execute(sql`select 1`);
    await expect(checkDatabaseIntegrity(db, true)).rejects.toBeInstanceOf(DatabaseIntegrityError);
  } finally {
    await close();
  }
});
