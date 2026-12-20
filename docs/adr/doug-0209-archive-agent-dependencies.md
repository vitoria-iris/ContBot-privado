# doug-0209 — Archiving an agent says who takes its work

Accepted 2026-12-20. Changes how an agent is archived from the apps (ADR 0137's Undo and ADR 0082's delete are
unchanged).

Archiving an agent used to let its work go on its own: its routines kept their agent and stopped firing, it left every
task it was on (ADR 0188), the channels it led or browsed for fell back to none (doug-0097), and its open approvals
waited for an agent that would never act on them. Nobody was asked, and nothing said what had been left without an
owner.

## Decision

Before an agent is archived from the app, the server lists what would be left without it, in four groups
(`agentArchiveDependencies` in `packages/engine/src/agent-archive.ts`, `GET …/agents/{agentId}/archive-dependencies`):

- **Routines**: its routines that can still run (not finished, and a widget's only while it is on a schedule).
- **Tasks**: open tasks (`todo`, `in_progress`, `in_review`) it is assigned to.
- **Channels**: channels where it is the lead or the browser agent. A plain membership, a DM included, confers no
  responsibility and is not listed.
- **Approvals**: its approvals still waiting, and approved ones scheduled to run later.

Each item comes with its id and title, or with neither when the person can't open it (a private task, channel, board or
approval): it is counted, never named. The list carries a `revision`, a hash of what it holds.

The person decides each group with something in it (`POST …/agents/{agentId}/archive`):

- Routines go to another active agent (`updateRoutine`, with its permission and audience checks) or are paused with
  the reason `agent_archived` and their open runs stopped. A routine's agent is required, so "no owner" is a pause,
  never a routine without an agent.
- Tasks go to another active agent or a person, replacing the archived agent among the assignees (`updateIssue`), or
  are left without it.
- Channels get another active agent as lead and/or browser, which joins the channel if needed, or fall back to none.
- Open approvals are canceled. An approval is bound to the run, tool call and credentials that asked for it: handing it
  to another agent would grant that agent an authority nobody gave it, so the only choice is to end them consciously.

A group left out refuses the archive with `agent.dependencies_required` and the groups missing; a different revision
(the work changed since it was read) with `agent.dependencies_changed`; a replacement that is the agent itself or not
an active agent with `agent.invalid_replacement`. Everything runs in one transaction with the agent's row locked and
the archive's audit entry (`archiveAgent`'s `review`, `resolveAgentDependencies`), so either all of it happens or none.

`DELETE …/agents/{agentId}` without `purge` archives through the same check with no decisions: it archives an agent
with nothing outstanding and refuses one with work, so an older app can't archive blindly. An agent's own settings
proposal to archive itself does the same: with outstanding work it is refused and the person archives from the agent's
page.

Who may archive an agent is unchanged (`requireAgentManager`).

## Review on web and mobile

The web dialog (`apps/web/src/components/ArchiveAgentDialog.tsx`) and the phone screen
(`apps/mobile/src/features/agents/AgentArchiveScreen.tsx`) share the choices and submission rules in
`packages/client/src/lib/agent-archive.ts` and `use-agent-archive.ts`. They show all four counts, including zeros,
and link every item the person can open. They ask for a decision only in groups with work and name any missing
decisions on submit. Groups containing private items the person cannot reassign offer only the explicit option
to leave them without a replacement. A failed read, even a refresh, blocks submission until the list loads.

Decisions belong to the revision the person saw. If the work changes, the person reviews it again before confirming.
The archive audit records the submitted plan. Only the reviewed open tasks and active channel roles change.
Events about changes to the work wait for the transaction to commit.

Every call to `archiveAgent` checks the work, including creation undo with permission already checked. Undoing
a team first takes back the routines and channels on the card in the same transaction. Work acquired outside
the card blocks the undo until someone resolves it.

Restoring an archived agent doesn't give its work back. What moved stays moved, and a paused routine stays paused.
