# doug-0209 — A part of the agent that didn't load is said under the reply

Accepted 2026-12-20. Extends [doug-0046](doug-0046-conversation-without-technique.md) for what a reply shows.

A run reads several optional parts of the agent before its first model call: the workspace's and group's
instructions (and the agent's own), memory (team memory, retrieval, rules), skills, connected apps and the agent's
computer. Before, a read that failed or hung was swallowed (`.catch(() => "")`): the agent answered without that part
and nobody knew why it forgot a rule, a skill or an app.

Each of those reads now goes through `PartLoads` (`packages/engine/src/part-loads.ts`), one per run:

- `read(part, load, fallback, timeoutMs)` returns the fallback on an error or after 5 s, and records the part with a
  closed reason: `unavailable`, `timeout`, `access`, `reconnect`, `offline` or `missing`. The error's text is never
  kept, since it can hold a credential or someone's content. A late rejection after the timeout is ignored.
- One issue per part (`report`): a second failure of the same part keeps the most actionable reason (`reconnect`
  over `unavailable`), so five apps down make one note.
- Only reads that may fall back go through it. Authorization, the run's own rows, tool execution and the model call
  never do: a task that fails after its tools loaded is the task's failure, not a load notice.
- Apps: the connector source reports for a connection only when this agent holds access to it (`holdsConnection` or
  the workspace-wide grant), so another agent's broken app says nothing here. A sign-in that stopped is `reconnect`.
  A listing is retried at once on a new message even inside its negative cache window; calls within one turn still
  share that window.
- Computer: the hub's status (`offline` unless it sleeps on purpose, `missing` when the row is gone).

The run keeps the issues on its transcript (`Transcript.loadIssues`, across waits) and posts them on its reply as
`meta.loadIssues`, an empty list when everything loaded. When any part is missing the model reads
`# Incomplete context for this reply` (`PartLoads.guidance`): answer with what loaded and, where the request depends
on what is missing, say exactly what could not be checked or done.

The apps decide what to show from those snapshots alone (`activeLoadNotes` in
`packages/client/src/lib/part-loads.ts`): per conversation, thread and agent, a part stays under the first reply that
reported it until a later reply's snapshot leaves it out, and an empty snapshot clears the note. Messages without a
snapshot (acknowledgements, cards, older servers) change nothing. So a lasting failure is one note, not one per
message, and the note goes away on the reply after it recovers. Web `components/PartLoadLine.tsx` and phone
`features/chat/PartLoadLine.tsx` draw one muted line naming each part and reason with a link to the screen that fixes
it (the agent's instructions, memory, skills, connectors, computer).

Nothing asks the person to retry: the next message reads every part again.
