# Skip approvals in a conversation

This instance's own. It builds on ADR 0015, ADR 0173 and doug-0162 (approvals in words).

## Context

"Never ask" (ADR 0173) is set on an agent or a workspace: every conversation, every person, every routine. "Aprovar
sempre" is per kind of call, and a spoken yes covers the kinds that already had a card. Nothing let a person say "for
this conversation, stop asking me" without also loosening everyone else's and the agent's own work.

## Decision

A person can turn on "skip approvals" in their own direct message with an agent (`approval_skips`, one row per person
and conversation). There it lifts the card of the calls they ask for, above a floor. It stays on until they turn it off.

**Who and where.** Only a direct message between that person and the agent, threads included: never a channel, a task or
a file's conversation, where others give the agent work. Only someone who decides the agent's approvals (its owner, or
`approve_actions`): otherwise the mode would be a way around them. Only at the level "only what is risky": an agent that
always asks keeps asking, and one that never asks has nothing to skip. Only runs a person is behind, never a routine's,
the agent's own or an integration's.

**The floor.** A call keeps its card when it (`skipFloor` in the Tool Gateway, words in `approval-floor.ts`):

- asks by choice (`request_approval`, `request_permission`, a draft a person sends), is set to ask every time on its
  connection, or has someone else deciding it (`approvers`, a mission, a mailbox);
- pays (also the purchase gate, doug-0080), carries a credential, or puts Vault keys in a command;
- by the names of what it runs, deletes, pays, touches sign-in details or security settings;
- is what `alwaysAsks` names (merge, deploy, rollback, release, and what runs whatever its input says);
- can't be read: SQL, a tool that doesn't say which actions it runs, a screen, a shell;
- was asked for by the agent itself with `why`.

It fails closed: a word that only looks like one of these costs a card, never an action.

**The workspace still decides.** What holds a call for a person is applied first and the mode never touches it: a
mandatory approval, the data catalog's sensitive source, DLP set to ask (doug-0136, doug-0152). Refusals (domains,
recipients, scopes, run policy, budget) come before as ever.

**Administrator.** `organization_settings.skip_approvals`: unset, it is off in a team's workspace and on in a personal
one (ADR 0159). Owners and administrators change it. Turning it off stops and forgets every conversation's, so turning
it on again brings none back. Both changes are audited.

**Visible.** A line stays over the message box with "Turn off" for as long as it is on (web and phone), the shield beside
the model says what passes and what doesn't, every call that ran without its card says "Allowed: approvals were skipped"
in its step, and its `tool.call` audit row carries `approvalsSkipped`.

## Consequences

- What goes ahead is mostly sending, posting, creating and editing. A run that read outside content can do those without
  a card too, as under "Never ask": the person chooses it knowing that.
- The computer's own command rules (what it holds for a person) are unchanged.
- A connected tool whose name says nothing and isn't set to always ask passes if it asked at all; an administrator who
  wants it held sets it to ask every time, or requires approval for it in the workspace's rules.
