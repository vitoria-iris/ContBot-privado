# Right-hand token usage

Measured on this installation's production database, 14–21 December 2026 (`usage_records`, `agent_runs`,
`routine_runs`, `jev_judgments`). No message text was read. "Prompt tokens" below means
`input_tokens + cache_read_tokens + cache_write_tokens`: on a person's plan the CLI reports most of the context as
cache, so input tokens alone understate the run.

## What is measured

| Source | What it records |
| --- | --- |
| `usage_records` | One row per model call: agent, run, provider, model, input/output/cache tokens, `billed_to` |
| `agent_runs` | Conversation vs background, turns, brain, stored transcript (system text size) |
| `routine_runs` | Ronda slots: skipped (`ronda_nothing` / `ronda_quiet`), opening, started run |
| `jev_judgments` | Judge kinds (`ronda_worth`, `tool_groups`, `follow_through`, …); no `auto_model` rows in this window |

Period: first usage row 2026-12-14 01:14 UTC, last 2026-12-21 03:08 UTC. Three workspaces, three right hands, four
members. Plan usage is billed as `plan` (`cost_nano_usd` 0); the only dollar cost on the right hand in this window is
Jev.

## Totals (right hand vs other agents)

| Who | Calls | Input tokens | Cache read | Prompt tokens | Output tokens |
| --- | ---: | ---: | ---: | ---: | ---: |
| Right hand | 347 | 5.00 M | 39.58 M | 45.46 M | 0.32 M |
| Other agents | 1 372 | 7.26 M | 109.48 M | 125.21 M | 0.97 M |

The right hand is 20% of calls and 27% of prompt tokens. Almost all of its agent calls ran on a person's plan
(Codex, Antigravity, Claude Code, OpenCode). `requested_model` never differed from `model`. No `billed_to = house`
row. Fallback to another account or the house key did not show up in this window.

## By mechanism (right hand)

Prompt tokens joined to the run:

| Mechanism | Runs | Prompt tokens | Avg prompt / run | Avg tool calls (max) |
| --- | ---: | ---: | ---: | ---: |
| Conversation (DM + mention) | 47 | 20.33 M | 433 k | 7.1 (29) |
| Ronda, day's opening | 19 | 16.37 M | 861 k | 17.6 (61) |
| Ronda, later slot that ran | 24 | 7.71 M | 321 k | 17.0 (57) |
| Other background (widget, …) | 3 | 1.03 M | 345 k | 13.0 (33) |
| Judge / no run (Jev) | — | 0.02 M input | — | — |

Ronda together: **24.08 M** prompt tokens (53% of the right hand). Conversation: 20.33 M (45%). Judge: 199 Jev calls,
538 k input tokens, about US$ 0.023.

Ronda slots in the same window: 181 slots, **135 skipped** as `ronda_nothing` (no model), **0** as `ronda_quiet`.
The gate already avoids most hourly looks. What remains expensive is every opening (always runs) and every slot
where something changed.

Each ronda run started a new CLI session (46 background runs, 46 sessions). Conversation reused some sessions
(47 runs, 40 sessions).

Stored system text (JSON length of `transcript.system`): conversation ~38 k characters on average, ronda ~55–59 k.
A real ronda system included `# Your cards` (~4.1 k), `# Starting the team` (~1.0 k), `# Using their own AI plan
here` (~0.9 k) and a conversation `# Where you are` that says to answer every message.

Every right-hand run in this window recorded Automático as large / high, with the reason "Plan brain keeps a fixed
flagship model…". That is ADR doug-0093, not a per-turn judge. `jev_judgments` has no `auto_model` rows. On Codex and
Antigravity the context step often stored no effort; Claude Code sometimes stored `opus`.

## Confirmed vs hypothesis

**Confirmed**

- Usage is recorded per call, with `run_id`, so ronda vs conversation can be split.
- The ronda is on by default, hourly 08:00–20:00; the opening always runs.
- Most hourly slots cost nothing (`ronda_nothing`).
- When a ronda does run, it is a full plan-brain loop with ~17 tool calls on average (up to 61) and a new session.
- The live right-hand prompt is rebuilt every run; a ronda was carrying conversation-only sections.
- Judge cost is small next to the agent runs.
- Fallback / house key did not contribute in this window.

**Hypothesis, not proved here**

- Cutting tool calls on the ronda will cut prompt tokens roughly in proportion, because later calls still carry
  hundreds of thousands of tokens (opening call 3 averaged ~1.0 M).
- A cheaper ronda model, or a default of three times a day instead of hourly, would save more; both are product
  choices and were not changed.
- Conversation prompt size (~38 k characters of system text, ~7 tool calls on average) is the next bucket after the ronda.

## What changed

ADR 9005 addendum of 2026-12-21: the ronda prompt drops the conversation-only sections, and the brief starts from
the change list instead of touring every client. Conversation and the ronda switch are unchanged.

Expected saving, estimated from the same week: the omitted sections are ~6–7 k characters of a ~55 k system text
(~10% of the stored prompt). The larger hoped-for saving is fewer tool calls (today ~17 per ronda on average, up to
61, vs ~7 in conversation). If a ronda made half as many calls, ronda prompt tokens could fall on the order of 30–40%
of the 24 M measured here. That second figure is an estimate, not a post-change measurement: this branch has not been
deployed.

## How to measure again

```sql
-- Prompt tokens and tool calls of the right hand per run, split by mechanism, in the last 7 days.
WITH rh AS (
  SELECT id FROM agents WHERE builtin = 'right_hand'
),
per_run AS (
  SELECT
    r.id,
    CASE
      WHEN rr.id IS NOT NULL AND (rt.target ->> 'ronda') = 'true' THEN
        CASE WHEN (rr.event ->> 'opening') = 'true' THEN 'ronda_opening' ELSE 'ronda_hourly' END
      WHEN r.background THEN 'other_background'
      ELSE 'conversation'
    END AS mechanism,
    coalesce(u.calls, 0) AS calls,
    coalesce(u.prompt_tokens, 0) AS prompt_tokens,
    coalesce(t.tool_calls, 0) AS tool_calls
  FROM agent_runs r
  JOIN rh ON rh.id = r.agent_id
  LEFT JOIN routine_runs rr ON rr.agent_run_id = r.id
  LEFT JOIN routines rt ON rt.id = rr.routine_id
  LEFT JOIN (
    SELECT
      run_id,
      count(*) AS calls,
      sum(input_tokens + cache_read_tokens + cache_write_tokens) AS prompt_tokens
    FROM usage_records
    WHERE run_id IS NOT NULL
    GROUP BY run_id
  ) u ON u.run_id = r.id
  LEFT JOIN (
    SELECT run_id, count(*)::int AS tool_calls
    FROM agent_run_steps
    WHERE kind = 'tool_call'
    GROUP BY run_id
  ) t ON t.run_id = r.id
  WHERE r.created_at >= now() - interval '7 days'
)
SELECT
  mechanism,
  count(*) AS runs,
  sum(calls) AS calls,
  sum(prompt_tokens) AS prompt_tokens,
  round(avg(prompt_tokens)::numeric, 0) AS avg_prompt_per_run,
  round(avg(tool_calls)::numeric, 1) AS avg_tool_calls,
  max(tool_calls) AS max_tool_calls
FROM per_run
GROUP BY 1
ORDER BY prompt_tokens DESC;
```

The same split as above: `usage_records` for tokens, `routine_runs.code` for skipped slots, `agent_run_steps` with
`kind = 'tool_call'` for how widely a run looked.
