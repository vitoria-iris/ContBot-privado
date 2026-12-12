import { index, integer, pgTable, primaryKey, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth";
import { organizations } from "./tenancy";

/**
 * The workspace's folders (QGs) in the conversations sidebar (docs/adr/doug-0172-workspace-folders.md): the same tree
 * for everyone, arranged by owners and administrators. Created by `EXTRA_COLUMNS` (`packages/db/src/client.ts`),
 * outside the numbered migrations, as every table of this instance's own features.
 */
export const workspaceFolders = pgTable(
  "workspace_folders",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The folder it sits in; null: the workspace's top level. */
    parentId: uuid(),
    /** As people typed it; unique among its siblings, ignoring case (checked by the engine). */
    name: text().notNull(),
    /** "#rrggbb"; null: the sidebar's default. */
    color: text(),
    /** Order among its siblings, from 0. */
    position: integer().notNull().default(0),
    createdByUserId: text().references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Archived: out of the tree, its contents moved out first. Never deleted. */
    archivedAt: timestamp({ withTimezone: true }),
  },
  (t) => [index("workspace_folders_org").on(t.orgId, t.parentId, t.position)],
);

export type WorkspaceFolderItemKind = "agent" | "channel";

/** Which folder holds an agent or a channel. One place per item; no row: loose, on the top level. */
export const workspaceFolderItems = pgTable(
  "workspace_folder_items",
  {
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    folderId: uuid()
      .notNull()
      .references(() => workspaceFolders.id, { onDelete: "cascade" }),
    kind: text().$type<WorkspaceFolderItemKind>().notNull(),
    itemId: uuid().notNull(),
    /** Order inside its folder, from 0. */
    position: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.orgId, t.kind, t.itemId] }),
    index("workspace_folder_items_folder").on(t.folderId, t.position),
  ],
);
