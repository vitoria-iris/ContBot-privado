# doug-0228: Every new agent works on a computer someone chose

Status: accepted (2026-12-25). This instance's own.

## Context

An agent could be made with no computer: "Criar agente" never asked, the workspace's own computer was taken where there
was one, and otherwise the agent had none. It answered from the API and stopped at the first command, browser page or
file, and the person learned about it then.

## Decision

1. **A computer is required to create an agent**, on every way of making one: Criar agente (dialog, page and phone), a
   card proposed in the chat, a ready-made team, the import, the Marketplace, agents brought from another workspace, the
   X agent and the onboarding's team. An agent that will think with an API key needs one too: no exception.
2. **With one computer it is already chosen**, and shown. **With several nothing is chosen** until the person says
   which, except the computer of the plan they start from, or the one a proposal's plan is on. **With none, creating is
   locked** and the place says so, with "Conectar computador".
3. **Which computers**: the ones the person could move the agent to afterwards (`agentComputerPick`,
   `setAgentComputerTarget`). A member gives an agent their own computer or the server's, never a colleague's.
4. **The workspace's own computer still on its way counts** (external provisioning, ADR 0056 §10): the agent is made with
   none and takes it when it connects.
5. **The AI is one of that computer's.** The plans offered are the ones signed in there, and choosing an AI never moves
   the agent to another computer.
6. **The server decides.** `createAgent` is the one door, and asks `newAgentComputer`
   (`packages/engine/src/new-agent-computer.ts`). The routes say the choice with `withAgentComputer`. A request that says
   none is taken when there is a single computer (so an older phone app keeps working there), else refused:
   `agent.computer_required` (400) with several, `agent.no_computer` (409) with none. Teams, templates and imports ask
   before anything is made. When the right hand approves a new agent for someone and the computer isn't known, the card
   goes back to that person.
7. **The right hand is exempt**: it is made with the workspace, before any computer.
8. **Screens with no computer field ask first**: `useChooseComputer` (web) and `chooseComputer` (phone). A single
   computer is taken without a question. Tests on each side hold every screen and route that makes agents to it.

## Consequences

- Agents already here with no computer stay as they are.
- A new workspace connects a computer before its first ready-made team. The onboarding's team step can still be skipped.
- An older phone app in a workspace with several computers can't create agents until it is updated; it shows the
  server's reason.
- `startServer` turns the rule on, so the engine's and the server's tests make agents with no computer unless they turn
  it on themselves.
