# doug-0209 — A routine that repeats the same work becomes a proved script

Accepted 2026-12-20. Extends [doug-0197](doug-0197-routine-scripts.md) and [0053](0053-routines-unattended-work.md).

doug-0197 replays a routine's opening reads, but the model still runs every firing: it reads the results, decides and
writes the report. When a scheduled routine does exactly the same thing on every firing (the same reads, the same
answers, the same note or the same silence), that model call spends AI without deciding anything.

## Decision

A routine can now be promoted to a **proved script**: a small declarative program, versioned per routine, that
runs with no model call while the world it reads stays the same, and hands the firing back to the prompt as soon as
it doesn't.

1. **Observation.** When a prompt run of a scheduled routine ends, `observePrompt`
   (`packages/engine/src/proven-script.ts`) looks at its whole trail, not only the prefix. The run qualifies when
   every call was a built-in, successful, bounded read from a short allowlist (tasks, boards, calendar, Drive,
   dashboards), plus at most one plain `hand_off` with no mention or credential in it, and nothing needed an
   approval. Only a fingerprint goes into `routine_runs.script.sample` (the routine's key, the agent's standing
   profile and a digest of the reads, their answers and the result). No read result or program is stored there.
   The profile (`scriptProfile`) covers everything that changes how the agent works without editing the routine:
   instructions, role, goal, common and group instructions, the workspace context, scopes and approvals level.
2. **Offer.** When the two newest firings are finished prompt runs whose samples are equal, the routine's view
   offers promotion to whoever manages it (`script.offer` in `GET …/routines`). A routine that hasn't repeated
   itself gets no offer.
3. **Proof.** `POST …/routines/{routineId}/script` `{action: "promote", testRunId}` (`setRoutineScript` in
   `routines.ts`). The manager picks a firing and never sends code. The server rebuilds both runs from their stored
   trails and checks they still match their samples and the current profile. The agent's review model then writes
   the script as JSON: it may refer only to the numbered reads it was shown, in order, plus the record and message.
   It can't name a tool, an input or any code. The script is then replayed offline against the newest run (held out),
   with no live tool and no delivery, and saved only if the replay's digest equals that run's digest exactly. The
   version row (`routine_scripts`: `program`, `proof` with `sourceRunId`, `testRunId`, `expected`, `actual`, the
   reads and whether it reports) is written under the routine's lock, after the firings and the latest version are
   checked again. The audit log gets `routine.script_promoted`. A failed proof is `routine.script_unproved` (409)
   and changes nothing.
4. **Execution.** On a firing of the routine, before memory, tool selection, status lines or any judge, the executor
   calls `tryProvenScript` (`run-proven-script.ts`). It re-checks the saved digest, the routine's key, the agent's
   profile and that the firing is still open. Then it runs each read through the Tool Gateway (scopes, approval
   rules, guardrails and DLP as for any call) and compares each answer's hash with the proved one. Only when every
   read matches does it send the proved message through `hand_off`, once, guarded in the hand-off transaction by
   the active version and its exact text. The firing then closes as done with `brain: "script"` and
   `script: {version}`. No model is called.
5. **Fallback.** A changed routine or agent (`changed`), a missing gateway (`unavailable`), a failed read or
   delivery (`failed`) and a different answer (`diverged`) all leave the firing to the ordinary prompt in the same
   run. The attempt is recorded on the firing (`script: {version, fallback}`) and as a `provenScript` context step,
   and the version is turned off so the next firings use the prompt until a new proof. If the delivery had already
   committed before a failure was seen, the firing is not run again.
6. **Visible and reversible.** The routine's panel shows the version in use, when it was proved, what it checks and
   whether it posts. Each run in the history says when it ran by script or fell back, and why. "Voltar ao prompt"
   (`{action: "disable", version}`) turns the version off (`routine.script_disabled` in the audit) and keeps its
   evidence. The routine itself is unchanged.

Versions belong to the routine (`UNIQUE (org_id, routine_id, version)`). A workspace reset erases them with the
routines' runs.

## What stays the same

The prompt path is never removed: it is the fallback, and every firing without an active version runs it. Event,
webhook, ronda and widget routines keep their current paths, since their input changes on each firing. A script never
runs code, never acts beyond the one proved note, and can only become active through a proof.

## Measuring

A scripted firing records no usage row and no model step. Compare `routine_runs.brain = 'script'` firings with the
prompt firings of the same routine.
