# doug-0199 — A work harness per model family

Accepted 2026-12-20. Extends [0098](doug-0098-agent-communication-policy.md) and [0097](0097-continuation-controller.md); read with
[0050](0050-stable-prompt-prefix.md) (the prompt prefix a conversation keeps).

Every agent read the same rules of work whatever model thought for it. "Automático" already picks the model by task
(`auto-model.ts`), but not the way that model is told to work: how to go about a request, how long a reply runs, how it
checks itself before it delivers. Families differ in what they need said, so one text is the average of none.

## Decision

A **harness profile** per model family (`packages/engine/src/harness.ts`): a short block of working rules, a reply size
and shape, and a self-check level. Two profiles ship, `claude` and `gpt`. A model no profile matches gets
`DEFAULT_HARNESS`, which adds nothing, so it reads what it always read and is never checked.

- **Selection** is by the model a turn really runs on, after "Automático" and any stand-in or failover (`harnessFor`):
  the model id (a catalog id, a CLI alias, a routed `vendor/model` or `commandcode:` id) first; with no model named, the
  brain's own program (`claude_code`, `codex`). The choice is made again at every turn, so a run that changes family
  changes harness with it. `auto-model.ts`'s choice of model is untouched: it only informs the family.
- **The prompt**: the block is a stable system block (`# How you work (for the model you run on)`), placed after the last
  stable block and before the turn's own, so a conversation's cached prefix keeps its order (`syncHarness`; it carries no
  `section`, so `frozen-prompt.ts` lays it out with the other unsectioned blocks). It says it refines and never overrides
  `# Conduct`, approvals, tool rules or the agent's own instructions, and stays under `HARNESS_BLOCK_MAX_CHARS`. Tools,
  event formats and safety checks are not touched.
- **The self-check** (`selfCheck`, in `executor.ts` at the turn's end): when a reply is about to end the run, the
  profile may hold it once and ask the agent to check it against a short list. A `light` profile asks after real work
  (`minCalls` calls of its own) or when the code sees a flaw (`reviewReply`: past `maxWords × 1.5`, or a blank left such
  as `TODO` or `[...]`); a `strict` profile asks after any work. The reply is held like a give-up judged untried: nobody
  has seen it, it is posted as it is if the agent adds nothing, and replaced by the corrected one if it writes again.
  At most `maxPasses` (one) per run, never in an agents' DM, a mission, a routine, a run at its turn cap or a pure CLI
  session.
- **Observable**: the run's `context` steps carry `harness` (profile, what picked it, level, model) when it is chosen or
  changes, `harnessCheck: { asked, profile, findings, calls }` when a check is asked, and `harnessCheck: { done, revised }`
  when the reply after it is read. The record holds a hash of the draft, never its words.
- **Off switch**: `EngineDeps.harness: false` (the control arm of the eval). No environment variable.

## What is measured, and what is not claimed

The profiles are hypotheses. Their contents come from how each family is known to behave, not from a result of ours; the
first `maxWords` and `minCalls` are starting points to tune with data. A figure published for another product's harness
is not ours and is not used here.

`bun run eval:harness` (`eval/harness-ab.ts`) runs the behavior cases twice on the same model, harness on and off, and
`eval/harness-compare.ts` compares passed runs, median time per run, cost and model calls, naming the cases that differ.
It will not call a difference under 30 runs per arm, nor one inside the noise band (about two standard errors of the
difference), so raise `--repeat`. The self-check's own cost shows as extra model calls in the comparison.

## Adding a profile

One object in `HARNESS_PROFILES` (`harness.ts`): an `id`, `matches(model)`, optionally the `brains` whose program is the
family, the `work` lines, the `reply` size and style, and the `verify` level, checklist, `minCalls` and `maxPasses`.
Nothing in the executor changes. Add its cases to `test/harness.test.ts` (selection, block size) and measure it with
`bun run eval:harness --model <id> --repeat 5`.

## Consequences

An extra model call on replies a profile holds for its check (one per run at most, only after work or on a found flaw).
A model switched mid-run reads the new family's block from its next call, which moves that call's cache prefix once.
