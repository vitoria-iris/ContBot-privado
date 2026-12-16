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

/**
 * The selection's `text` with what sits inside a line (a mention, a link's pill) back on that line: a browser reads
 * a selection with a line break on each side of an inline box, where the screen has none.
 */
export function onItsLine(text: string, selection: Selection | null): string {
  if (!selection?.rangeCount) return text;
  const range = selection.getRangeAt(0);
  const around = range.commonAncestorContainer;
  if (!(around instanceof Element)) return text;
  let out = text;
  let from = 0;
  for (const el of around.querySelectorAll<HTMLElement>("*")) {
    if (!range.intersectsNode(el) || !/^inline-/.test(getComputedStyle(el).display)) continue;
    const words = el.textContent?.trim();
    if (!words) continue;
    const at = out.indexOf(words, from);
    if (at < 0) continue;
    const before = out[at - 1] === "\n" ? at - 1 : at;
    const end = at + words.length;
    out = out.slice(0, before) + words + out.slice(out[end] === "\n" ? end + 1 : end);
    from = before + words.length;
  }
  return out;
}
