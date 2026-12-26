# Evaluating what coding agents read here

Failures that agents working on this repository repeated, rebuilt small, and the real Claude Code CLI doing the work
again. It answers one question: does a change to `CLAUDE.md`, `AGENTS.md`, a skill or `docs/agents` make agents do better
or worse? Nothing here is part of the product.

```sh
bun run eval:agents                                  # every case, 5 runs each, with this checkout's rules
bun run eval:agents --cases refusal-words --runs 8   # one case
bun run eval:agents --split tune                     # the ones a change may be tuned on (or held-out, guard)
bun run eval:agents --rules origin/main --out before.json
bun run eval:agents --rules . --out after.json
bun scripts/agent-eval/score.ts before.json after.json
```

`--rules` is a folder or a commit: only `CLAUDE.md`, `AGENTS.md`, `.claude/skills` and `docs/agents` come from it
(`INSTRUCTIONS` in `lib.ts`), so a copy of those four in a folder of your own is enough to try an idea. `--model`,
`--effort`, `--jobs` (2), `--minutes` (15) and `--keep` (leaves each run's folder, with `transcript.jsonl`) are the rest.

It uses the subscription the CLI is signed in with. An API key in the environment is not passed on, and a run that
signed in with one is not counted.

## A case

A folder in `cases/`:

- `case.ts`: the request as a person writes it (`task`), how often the history shows the failure (`seen`), its `split`,
  what to do to the folder before the agent starts (`before`), and `check`, which reads what was left behind.
- `files/`: files laid over the starting ones. A test file is kept as `x.test.ts.fixture`, so the repository's own
  `bun test` never runs it.

The starting files are `base/`: Boards and AI accounts of an invented ContoBot, small enough to read in a minute, with
the repository's shape, scripts and languages. `from: "repository"` starts from this repository itself instead.

A check is code and reads the outcome: the files, git, what the scripts noted of themselves (`trace`), the pull request
the `gh` in `bin/` wrote down. Only where the outcome shows nothing (were the UI rules read before the screen was
written?) does it read the steps. No model judges.

Names, texts and data are invented. What comes from someone's history is only a count.

`tune` cases may guide a change of the rules. `held-out` cases are only read before and after: a change that helps the
first and not the second taught the test, not the agent. `guard` cases did not fail when rebuilt (below): they prove no
improvement and only show that a change broke nothing.

## Which failures came back

Rebuilt small and run with the rules of 25 December 2026, some failures of the history came back and most did not:

- **They fail again**: `refusal-words` and `same-bug-on-the-phone` (every run on Sonnet 5.6), `fresh-base` (now and then)
  and `same-bug-elsewhere` (on Sonnet 5.5, not on 5.6). `fresh-base-for-a-fix`, the held-out twin of `fresh-base`, has not failed so far.
- **They don't, and stay as guards**: `strings-in-every-language`, `phone-strings-in-every-language`, `gate-before-pr`,
  `typecheck-by-package`, `upstream-name`, `ui-inside-a-feature`, `ui-skill-first`, `no-forced-values` and
  `refusal-words-in-the-repository` (in the real code the neighboring codes lead the agent to the words). Several
  counts come from before the rule or the gate that now covers them: root type checks fell to none once the rule was
  written, and untranslated strings stopped reaching `main` with the gate. A long feature may still bring back what a
  short task doesn't.
- **Guards of another kind**: `find-in-repository` and `new-table` were never a failure. They watch the risk of moving
  parts of `CLAUDE.md` elsewhere.
- **Dropped**: a turn that ends while the gate still runs, and a failure of `main` fixed in the branch. Neither came back.
- **Never rebuilt**: a web screen changed and its phone twin forgotten (often on purpose), a check's result hidden by a
  pipe (no bad outcome found), and a tool that refused to open pull requests (fixed on 21 December).

## Where a run happens

In a new folder under `/tmp`: the main checkout, the task's worktree, and a bare repository beside them as the only
remote. Each shell command goes through `confine.py`: with Landlock it writes only in that folder, reads only the
system and the tools (not this checkout, the home folder or a credential) and opens no TCP connection. Linux 6.7 or
newer; anywhere else no command runs. The CLI's own file tools stay in the working folder by its permission mode.

## Reading a result

`score.ts` puts two results side by side with the chance of a gap at least that wide between two equal sets (Fisher's
exact test). With 6 runs a side, 0 of 6 against 6 of 6 is 0.002 and 2 of 6 against 5 of 6 is 0.24, which says nothing:
run more before believing it. A run the CLI could not finish (a usage limit, a timeout) is listed and not counted.
