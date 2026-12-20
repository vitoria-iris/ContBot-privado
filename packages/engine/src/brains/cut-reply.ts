import type { ContentBlock, ModelMessage } from "@contobot/providers";

/**
 * A reply cut by the output limit (`stopReason: "max_tokens"`), taken up again (docs/adr/doug-0208-cut-replies.md):
 * the model brain asks again with more room, the words already written in the conversation and a note to go on from
 * where they stopped, at most `MAX_CONTINUATIONS` times. What it writes is joined to them without the part it wrote
 * again (`seamOf`). A tool call the cut reached is never kept: its input may be half written.
 */

/** Times one reply is taken up again after the output limit cut it. */
export const MAX_CONTINUATIONS = 3;

/** The output room of the `n`th call of a reply (0: the first): twice the last one's, within what the model allows. */
export const continuationRoom = (base: number, n: number) => base * 2 ** n;

/** Read by the model on a continuation only: it is never kept in the transcript. */
export const CONTINUE_NOTE =
  "[Your previous reply was cut off by the output limit. Continue it from exactly where it stopped: start with the very next characters, without repeating anything already written and without saying that you are continuing. If you were in the middle of a tool call, make that call again, whole.]";

/** How far back the start of a continuation is compared with the end of the words before it. */
export const SEAM_WINDOW = 600;
/** Shorter than this, a repeat may be chance ("a", "de "): it is kept. */
const MIN_SEAM = 12;

/**
 * How many characters at the start of `after` repeat the end of `before` (the model went back a little before going
 * on), leading whitespace included: they are left out. 0 when nothing long enough repeats.
 */
export function seamOf(before: string, after: string): number {
  const trimmed = after.trimStart();
  const lead = after.length - trimmed.length;
  const most = Math.min(SEAM_WINDOW, before.length, trimmed.length);
  for (let k = most; k >= MIN_SEAM; k--) {
    if (before.endsWith(trimmed.slice(0, k))) return lead + k;
  }
  return 0;
}

/**
 * The deltas of a continuation as they stream, without what repeats the words before it: its first `SEAM_WINDOW`
 * characters are held until they show how much repeats, then the rest flows. `end` lets out what is still held.
 */
export function seamedDeltas(before: string, emit: (text: string) => void) {
  let held = "";
  let open = true;
  const letOut = () => {
    if (!open) return;
    open = false;
    const rest = held.slice(seamOf(before, held));
    held = "";
    if (rest) emit(rest);
  };
  return {
    push(text: string) {
      if (!open) {
        emit(text);
        return;
      }
      held += text;
      if (held.length >= SEAM_WINDOW + MIN_SEAM) letOut();
    },
    end: letOut,
  };
}

/** The conversation of a continuation: the words written so far as the model's, then the note. */
export function continuationMessages(messages: ModelMessage[], written: string): ModelMessage[] {
  // Nothing written yet (it was cut while thinking or inside its first call): the same request with more room.
  if (!written) return messages;
  return [
    ...messages,
    { role: "assistant", content: [{ type: "text", text: written }] },
    { role: "user", content: CONTINUE_NOTE },
  ];
}

/**
 * The reply as one message: the last call's blocks with its text replaced by all the words written (`text`) at the
 * place of its first text block, or before its first tool call. `cut`: the last call was cut too, and its tool calls
 * are dropped (the last one's input may be half written, and none of them runs on a cut reply).
 */
export function joinedContent(last: ContentBlock[], text: string, cut: boolean): ContentBlock[] {
  const out: ContentBlock[] = [];
  let placed = false;
  const place = () => {
    if (placed) return;
    placed = true;
    if (text) out.push({ type: "text", text });
  };
  for (const block of last) {
    if (block.type === "text") {
      place();
      continue;
    }
    if (block.type === "tool_use") {
      place();
      if (cut) continue;
    }
    out.push(block);
  }
  place();
  return out;
}

/** What a reply's continuations came to, kept on its `model_call` step. */
export interface CutReply {
  /** Calls made after the first one. */
  continuations: number;
  /** Still cut after the last one: the reply is incomplete. */
  incomplete: boolean;
  /** A tool call the last cut reached, never run (its name). */
  droppedCall?: string;
  /** A continuation failed: the reply stops at the words before it. */
  failed?: true;
}
