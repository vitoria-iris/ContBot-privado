# A Google Drive account limited to chosen folders

Status: accepted (23 December 2026). This instance's own.

## Context

The native Google Workspace connector (ADR doug-0099) asks for the full `drive` scope, and its Drive tools reach all of
My Drive and every shared drive. Google has no OAuth scope for "these folders", so a smaller reach has to be ours.

## Decision

1. Each Google connection may be limited to up to 50 folders of its My Drive, kept in `vault_drive_scopes`
   (`EXTRA_COLUMNS`). No rows means the whole Drive, so accounts connected before this change behave as they did.
2. The limit is enforced in the Drive tools, before the call that reads or changes anything
   (`connectors/native/google/drive-fence.ts`): the file's parents are walked up to a chosen folder, and whatever can't
   be proved to be inside is refused. Subfolders are included.
   - Creating needs a parent inside: nothing is made at the root.
   - Moving needs the file and the target inside, the parents it leaves are read from Google, and a chosen folder
     itself isn't moved.
   - Search results are checked file by file, so a query written to escape its clauses changes nothing. Up to 100
     folders under the chosen ones are also named in the query. Shared drives are left out.
3. The chosen folders are written into each Drive tool's description, so the agent knows before it tries.
4. The choice is checked at Google when saved (a folder of this account's My Drive, never the root). Who may change the
   connection may change it. It is audited by count, never by folder name.
5. It stays through "Reconectar" and is copied when the connection is taken to another workspace (ADR 9002).
   Disconnecting ends it: a new connection starts with the whole Drive.

## Limits

- The connection is every agent's from the moment it is made; the choice holds from when it is saved.
- It limits the Drive tools only. Gmail and Calendar of the same account are unchanged, as is Google Drive through
  Composio or any other server.
- A search with more than 100 folders inside the chosen ones reads at most five pages of the whole Drive per call and
  answers with the next page's token.
- The phone app has no editor for it yet.
