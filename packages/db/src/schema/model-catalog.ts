import { sql } from "drizzle-orm";
import { check, index, integer, jsonb, pgTable, text, timestamp } from "drizzle-orm/pg-core";

/**
 * The models the daily scan of the makers' public lists learned beyond the static catalog, and the ones it saw retired
 * (docs/adr/doug-0218-daily-model-scan.md): one row per model id for the whole installation, no tenant's, so no
 * `org_id`. Read at boot, so a restart keeps what a scan learned even if the lists are down. A retired catalog model
 * has a row too, marking it retired: the catalog's own entry is never changed. Created by `EXTRA_COLUMNS`, outside the
 * numbered migrations.
 */
export const instanceModelCatalog = pgTable(
  "instance_model_catalog",
  {
    modelId: text().primaryKey(),
    provider: text().notNull(),
    /** The model as `ModelInfo` in `@contobot/providers` holds it (prices, window, limits). */
    info: jsonb().notNull(),
    /** `active` or `retired`. */
    status: text().notNull().default("active"),
    firstSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    retiredAt: timestamp({ withTimezone: true }),
    /** A retired model's successor: where its choices moved. Only a model of the same provider that is offered. */
    successor: text(),
  },
  (t) => [index("instance_model_catalog_provider").on(t.provider, t.status)],
);

/**
 * When the lists were last scanned and what each provider answered: one row for the whole installation. The scan runs
 * when this says a day has passed. Created by `EXTRA_COLUMNS`.
 */
export const instanceModelScan = pgTable(
  "instance_model_scan",
  {
    id: integer().primaryKey().default(1),
    scannedAt: timestamp({ withTimezone: true }),
    /** By provider: `ok` with how many models it listed, or `failed` with a short reason. Never a key or a body. */
    results: jsonb().notNull().default({}),
  },
  (t) => [check("instance_model_scan_one_row", sql`${t.id} = 1`)],
);
