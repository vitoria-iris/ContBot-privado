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

The web's dialog (`apps/web/src/components/ArchiveAgentDialog.tsx`, rules in `packages/client/src/lib/agent-archive.ts`)
shows the four groups with their counts and links, a choice per group, and keeps Arquivar from archiving until every
group is decided, naming what is missing. When the list can't be read it archives nothing and offers to try again.

## Not changed

Undoing a team or a marketplace install and the right hand's Desfazer archive agents they just made, with the old
behaviour: they are undoing a creation, not retiring an agent with a history of work.

Restoring an archived agent doesn't give its work back: what moved stays moved, and a paused routine stays paused.

The phone app has no review screen yet: archiving an agent with work from it is refused with the error's words, and the
person decides on the web.
