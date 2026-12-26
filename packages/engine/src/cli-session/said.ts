import { createHash } from "node:crypto";

/**
 * What "# This turn" already told a CLI session is not told again (docs/adr/doug-0068-agent-as-cli-session.md, addendum
 * 2026-12-24). A resumed session keeps every turn it read, so how to answer the person and where the conversation is
 * only grow it. Each is said once, again when its words change, and named in the turn's first line while it still holds.
 * Only the blocks marked `standing` count: a line for one turn ("Small talk: answer now…") is always written.
 */

/** The first line of "# This turn". */
export const THIS_TURN_INTRO = "What is true now, for this turn (it replaces what earlier turns said here):";

/** A block of the turn that holds until it changes: what the turn's first line calls it, and its text. */
export interface StandingText {
  name: string;
  text: string;
}

export interface Said {
  /** The words last given under each name. */
  standing?: Record<string, string>;
  /** The built-in guides last named for a turn. */
  guides?: string;
}

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** The turn's fixed part without the standing blocks the session already read, and what it knows after it. */
export function unsaid(
  head: string,
  standing: readonly StandingText[],
  before: Said | undefined,
): { head: string; said: Said } {
  const known: Record<string, string> = { ...before?.standing };
  const still: string[] = [];
  let left = head;
  for (const block of standing) {
    const text = block.text.trim();
    // A block the clip cut is no longer whole: it stays as it is, and isn't counted as said.
    if (!text || !left.includes(`\n\n${text}`)) continue;
    const hash = hashOf(text);
    if (known[block.name] === hash) {
      left = left.replace(`\n\n${text}`, () => "");
      still.push(block.name);
    } else known[block.name] = hash;
  }
  if (still.length > 0) left = left.replace(THIS_TURN_INTRO, () => stillHolds(still));
  return { head: left, said: { standing: known } };
}

const stillHolds = (names: string[]) =>
  `What is true now, replacing what earlier turns said here. Unchanged: ${names.join(", ")}.`;
