# doug-0172: The workspace's folders (QGs) in the conversations sidebar

Status: accepted, 12 December 2026. This instance's own.

## Context

ContBot's design (`design/contbot.pen`, page "ContBot – Telas", screens 1, 4 and 5) draws the conversations sidebar as
a tree: the workspace on top with its loose agents and channels, then folders ("QG Design", "QG Design System",
"QG Código"), each holding agents and channels and, optionally, folders of its own. A folder opens and closes, shows
how many things it holds, and is arranged by dragging. Its menu offers: new subfolder, new agent here, new channel
here, rename, color, move to…, archive.

What exists does not fit:

- `channel_categories` (ADR 0080) groups channels only, one level deep. Agents have no place in it.
- A person's own folders (`organization_members.sidebar_items`, `SidebarView.folders`) belong to that person. The QGs
  are the team's structure: everyone sees the same tree.

## Decision

Two tables, created by `EXTRA_COLUMNS` (`packages/db/src/client.ts`) like every table of this instance's own features,
schema in `packages/db/src/schema/workspace-folders.ts`:

- `workspace_folders`: `org_id`, `parent_id` (null: on the workspace's top level), `name` (unique among its siblings,
  ignoring case), `color` (`#rrggbb`, null: the default), `position` among its siblings, `archived_at`.
- `workspace_folder_items`: which folder holds an agent or a channel (`kind` `agent` | `channel`, `item_id`) and its
  `position` there. One place per item: the primary key is `(org_id, kind, item_id)`. An item with no row is loose,
  on the top level.

Rules, in `packages/engine/src/workspace-folders.ts`:

- Everyone in the workspace reads the tree (`read`). Only owners and administrators change it (`administrator`): the
  owner's decision of 12 December 2026, since one person's arrangement is everyone's.
- The tree says ids and names of folders, and only ids of what they hold. Each app shows of it only the agents and
  channels its person already sees; a folder whose contents the person can't see shows empty.
- Folders nest at most `WORKSPACE_FOLDER_DEPTH` levels (3), and a folder never moves into itself or one of its own folders.
- Archiving never deletes: the folder leaves the tree, what it held goes back to the top level and its subfolders go
  up to its own parent.
- An agent or channel that is deleted or archived simply stops being shown; its row is left as it is.
- Every change sends the org broadcast `folders.layout` with no names in it, and the apps read the tree again.

## Consequences

- The web's sidebar draws the tree from `GET …/folders` and the conversations it already lists
  (`apps/web/src/components/lab/QgTree.tsx`, client `packages/client/src/workspace-folders`). It takes Todas at rest
  once the workspace has a folder: before that, the list and the sectors stay as they were, and owners and
  administrators make the first folder from the sidebar's "+" ("Nova pasta do workspace"). A search, a filter, Não
  lidas or a category is still the list. The phone keeps its list until it draws the tree in a step of its own.
- Owners and administrators move things by hand (a row or a folder dropped onto a folder, or between two rows: the
  browser's drag and drop, with a line where it lands and a plate on a folder it goes into) and by the menus: a
  folder's own (new subfolder, new agent or channel in it, rename, color, move to, archive) and "Mover para pasta" on
  a row's menu, for the keys and a finger.
- `channel_categories` stays for the classic sidebar; nothing moves between the two.
- A workspace reset erases both tables (`RESET_ERASES`), like the rest of the workspace's arrangement of work.

## Addendum, 15 December 2026: the folders on a phone

Conversas on a phone draws the same tree, only to open and close it: arranging it stays in the sidebar of a wide window.

- The site at a phone's width has no sidebar, so its list (`HomeRoster`) draws the sidebar's own tree (`QgTree` with
  `readOnly`) under the Doug. What is in a folder is not repeated in Clientes or Grupos. Grupos closes by its title,
  remembered like the sidebar's sections, and open it lists every group: there is no other list of them there.
- The phone app draws it from the conversations it already lists (`workspaceTree` in
  `apps/mobile/src/features/chats/workspace-tree.ts`). On Todas the loose conversations come first, then the folders,
  then the loose groups in a section that closes. With no folder the list stays as it was.
- A closed folder, and a closed Grupos, say that something is unread in them.
