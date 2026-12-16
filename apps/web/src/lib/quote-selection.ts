import { INLINE, MENTION } from "@dougbot/ui/markdown";

/** Word joiner: no width, never a line break. After an `@`, it keeps the words on screen and calls nobody. */
const WORD_JOINER = "⁠";
const MARKS = new RegExp(INLINE.source, "g");

/** The marks a line would lose to formatting (`__init__`, `**kwargs**`): words selected on screen are already plain. */
const losesMarks = (line: string) => [...line.matchAll(MARKS)].some((m) => !/^https?:/.test(m[0]));

/**
 * Words selected in a message as a Markdown quote, read back exactly as they were on screen: every line is the
 * quote's, a line whose own characters would read as formatting (code) is inline code, and an `@name` in it is only
 * text, so quoting what someone was told doesn't call them again.
 */
export function quoteSelection(text: string): string {
  return text
    .trim()
    .split(/\r\n?|\n/)
    .map((line) => {
      const shown = !line.includes("`") && losesMarks(line) ? line.replace(/^(\s*)(.*?)(\s*)$/, "$1`$2`") : line;
      const words = shown.replace(
        MENTION,
        (found, before: string) => `${before}@${WORD_JOINER}${found.slice(before.length + 1)}`,
      );
      return words.trim() ? `> ${words}` : ">";
    })
    .join("\n");
}

/** A draft with a quote after what it already holds, and an empty paragraph under it for the answer. */
export const withQuote = (draft: string, quote: string) =>
  `${draft.trim() ? `${draft.trimEnd()}\n\n` : ""}${quote}\n\n`;
