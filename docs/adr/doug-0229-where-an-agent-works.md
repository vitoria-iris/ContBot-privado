# doug-0229: Where an agent works

Status: accepted (2026-12-26). This instance's own.

## Context

Every agent has one computer (doug-0228). While it was offline a run waited for it and a routine waited without saying
anything. The server's computer and the API model could have done part of the work, and the person couldn't say which
they preferred.

## Decision

1. **Each agent has a place to work** (`agents.work_place`), set on its page by its owner or whoever manages it:
   «Seu computador primeiro» (the server as reserve), «Só o seu computador», «No servidor», «Ele escolhe». «Ele
   escolhe», also what an agent with nothing set does, keeps the behaviour from before. The right hand has no setting.
2. **"Your computer"** is the agent's computer when it is a connected one, else one its owner connected. **"The server"**
   is the workspace's own computer when there is one, else the API model alone (`packages/engine/src/work-place.ts`).
3. **Every answer is told where it works**: a "# Where you work" block says whether the computer is connected, its
   operating system and what the server lacks (the screen, the logins and the files). A run that resumes reads it as it is
   now, and every tool call asks where it goes again: a computer that comes and goes needs no new session.
4. **Computer first, computer away**: the run goes on the server without waiting, and its first sentence says what was
   left out. **Only the computer, away** (after the short wait any call gives a computer that just dropped): the agent
   says so and the run ends with `computer_offline`, with no model call. A routine says it where it reports, once until a
   run of it gets through, and it doesn't count toward the failures that pause it.
5. **The computer drops mid-run**: the call that fails says how to go on. When the computer itself was doing the
   thinking, «computer first» goes on from the server only if nothing was done yet, and otherwise ends saying what was
   done, so an action is never repeated. «Only the computer» stops.
6. **Missions** keep their computer: the stop of «only your computer» doesn't apply to them.

## Consequences

- With no computer on the server and no API key, «computer first» has nowhere to go and says so, like «only».
- No migration: the column is in `EXTRA_COLUMNS`.
