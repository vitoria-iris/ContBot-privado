# doug-0219: A file, page or excerpt read again is not sent whole when it has not changed

Status: accepted, 2026-12-21. This instance's own.

## Context

An agent often reads the same file, page or excerpt more than once in a run: to check a detail, after a write, or
because the conversation asked again. Each read used to put the whole text in the next model call, even when the
bytes were the same as the last time. That spends input tokens without giving the model anything it does not already
have in the earlier tool result.

A prompt cache between calls (ADR 0050) and a prefix reused across runs are a different saving: they keep a stable
prompt prefix. They do not stop a repeated read from adding the same page or file again. Browser reads already send
only what changed on the same page (`screen/read-delivery.ts`); file reads, Drive reads and `web_fetch` did not.

## Decision

**1. Where.** After a built-in read answers, the Tool Gateway (`reuseUnchangedRead` in `unchanged-read.ts`) hashes
what the model would see (the result text and any pictures). The key is the run, the tool and the call's input
(path, address, offset, `find`, `section`, `lines`). The match is that hash, never the path or the address alone.

**2. What the model gets.** The first successful read of that key in the run is unchanged. A later read whose hash
matches gets a short note: the same file, page or excerpt as the earlier tool call, the character count and a short
hash, and that the earlier result still holds the content. The earlier full result stays in the run. A hash that
differs sends the new content whole and becomes the one remembered.

**3. What is never reused.** An error, an empty result, a tool outside the read list, another run, a result shorter
than the note, and a remembered read whose earlier full result was cut or removed to fit the window
(`forgetUnchangedReads` from the executor). A missing file or a failed fetch keeps its own error.

**4. What stays as it was.** Outbound tracking and a routine's read digest still see the full result. The prompt
cache, the prefix across runs, and tools that are not these reads are untouched. Browser reads that already send a
delta keep that path; an identical full page read again is the gateway's note.

**5. Tools.** Files: `read_file`, `read_artifact`, `read_document`, `read_spreadsheet`, `read_presentation`,
`read_canvas`, `read_skill_file`. Pages: `web_fetch`, `web_crawl`, `browser_read`, `person_browser_read`,
`desktop_read`, `read_wiki_page`. An excerpt is the same tool with `offset`, `section`, `find`, `lines` or
`selector`. A computer brain's own `Read` (Claude Code, Codex) does not go through this gateway.

## Consequences

A repeated unchanged read costs a short note instead of the whole text. The saving is the characters not sent
(about three characters per token). The agent can still answer from the earlier result while it is in view; once
that result leaves the window, the next read sends the content again.
