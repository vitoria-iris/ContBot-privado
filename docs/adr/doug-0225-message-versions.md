# Editing one's last message, with the earlier versions behind arrows

Status: accepted (24 December 2026). This instance's own.

## Context

A message had one body. A person who wrote the wrong thing could only write another message under it, and the agent
kept reading both.

## Decision

1. The pencil is on the person's last message of a conversation or thread, on the web and the phone, while nobody else
   wrote after it and no new session started after it. Only their own typed words are editable: not a voice note, a
   GIF, a routine or notice, a comment on a file or a message that hangs on something else.
2. Sending again is a new message through the usual path, so mentions and the router decide who answers from the new
   words. It takes the old files and reply. A second send with the same client id answers with the first.
3. The version off the screen is moved, not marked. Its messages, run steps, questions, handed-on requests and long
   works leave their tables for `message_versions.snapshot`; its runs keep their row (for the accounting) with no
   transcript and no kept session; memories and summaries learned only from it are archived; its search documents and
   notifications go; the conversation's CLI sessions and frozen prompts start over. Prompts, summaries, search and the
   router need no filter, since there is nothing there to read.
4. What it started stops without a word (`message_edited`), and a sweep a minute later takes what a stopping run still
   wrote.
5. The arrows under the message put the other version's rows back and take the current ones out. Nothing is queued, so
   nothing is sent again.
6. What a hidden version really did (e-mail sent, routine made: its `tool.call` and `team_actions` rows) is told to the
   agent as done, not to be repeated. The audit log and the usage records stay as they were.

## Limits

- Editing is refused once another person wrote after the message: their words answer it.
- Files, tasks, routines and pages the old version made stay where they are. Only memories and summaries leave.
- Skills learned from the old version stay.
- An app that was offline when the change happened shows the old rows until it reads the conversation again.
