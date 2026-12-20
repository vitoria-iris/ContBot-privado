import { sql } from "drizzle-orm";
import { type Database, rowsOf } from "./client";

/**
 * A bounded read of every critical relation from migration 0000. The DO block runs on
 * both PostgreSQL and PGlite in one round trip and returns no customer data. Keep the
 * standalone updater's copy identical (deploy/update/doug-update.test.ts).
 */
export const INTEGRITY_SQL = `DO $integrity$
BEGIN
  PERFORM hash, created_at FROM drizzle.__drizzle_migrations LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Empty migration history'; END IF;
  PERFORM id, email FROM public.users LIMIT 1;
  PERFORM id, name FROM public.organizations LIMIT 1;
  PERFORM id, org_id FROM public.agents LIMIT 1;
  PERFORM id, org_id FROM public.channels LIMIT 1;
  PERFORM id, channel_id, created_at FROM public.messages LIMIT 1;
  PERFORM id, status FROM public.outbox LIMIT 1;
END
$integrity$;`;

export class DatabaseIntegrityError extends Error {
  constructor(cause: unknown) {
    super("Database integrity check failed", { cause });
    this.name = "DatabaseIntegrityError";
  }
}

/** Only a first boot can have no tables. Neither an update nor a restored copy gets that exemption. */
export async function checkDatabaseIntegrity(db: Database, allowFresh = false): Promise<"fresh" | "ok"> {
  try {
    if (allowFresh) {
      const [catalog] = rowsOf<{ fresh: boolean }>(
        await db.execute(sql`
        select to_regclass('drizzle.__drizzle_migrations') is null
          and not exists (select from pg_catalog.pg_tables where schemaname = 'public') as fresh
      `),
      );
      if (catalog?.fresh) return "fresh";
    }
    await db.execute(sql.raw(INTEGRITY_SQL));
    return "ok";
  } catch (error) {
    throw new DatabaseIntegrityError(error);
  }
}
