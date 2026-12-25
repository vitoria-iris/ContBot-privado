# Suspending a member, and ending their sessions in one workspace

Status: accepted (2026-12-25).

## Context

A workspace's administrator could only remove a member, which moves their agents on and drops their rules, or ask the
server's operator to block the whole account. Neither pauses a person in one workspace, and nothing let an
administrator end someone else's sessions.

## Decision

**Suspension** is a state of the membership (`organization_members.suspended_at`, `suspended_by_user_id`). A suspended
member reads as no member (`getMembership` returns null, `maySql` grants nothing, `memberInUse` leaves them out of who
can be asked or notified). Nothing of theirs is deleted. Their routines are skipped (`creator_suspended`) and their AI
apps are refused without being revoked, so reactivating gives everything back.

**Ending sessions** is a cutoff on the membership (`sessions_ended_at`). A sign-in belongs to the account, not to a
workspace, so deleting sessions would sign the person out everywhere. Instead a session created at or before the
cutoff is refused that workspace and no other. A session minted from another (desktop, the phone's browser sign-in)
keeps the source's creation date, so it can't step over the cutoff. AI apps and personal tokens connected to the
workspace are revoked. Someone who belongs to no other workspace has their sessions and push devices deleted.

Columns are added at boot (`EXTRA_COLUMNS`), as the rest of this instance's own schema.

Both, and reactivating, need `manage_members` and someone below the actor (owners: `manage_owners`), never oneself.
The last active owner can't be suspended. Audit actions: `member.suspended`, `member.reactivated`,
`member.signed_out`.

## What a refused client sees

| Where | Suspended | Session ended |
| --- | --- | --- |
| `/api/app/organizations/{orgId}/*` | 403 `membership.suspended` | 403 `membership.signed_out` |
| Realtime socket | frame `membership_suspended`, close 4405 | frame `session_ended`, close 4401 |
| Live files | close 4405, no reconnect | close 1001 |
| Desktop and terminal streams | close 4403 | close 4403 |
| A new socket | upgrade refused (403) | upgrade refused (403) |

`GET /api/app/me` leaves a held workspace out of `organizations` and lists it in `heldWorkspaces` with the reason.

Admin routes: `POST /api/app/organizations/{orgId}/members/{userId}/suspend`, `/reactivate`, `/sign-out`.

## Not covered

Connected computers (the runner's pairing) are the workspace's machines, not sessions, and neither action touches
them: a person's computer is disconnected on its own page. A live voice call already under way isn't cut.
