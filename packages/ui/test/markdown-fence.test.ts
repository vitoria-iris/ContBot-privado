import { describe, expect, test } from "bun:test";
import { parseMarkdown } from "../src/markdown";

/** The rule before: the whole line at once. Kept as the reference the new one is held to. */
const BEFORE = /^\s*```\s*([\w+#.-]*)[^`]*$/;

describe("the line that opens a code block", () => {
  test("random lines open the same blocks, in the same language, as the rule before", () => {
    const pieces = ["```", "`", " ", "  ", "\t", "\u2028", "ts", "c#", "c++", "title=a.ts", ":", "é", "a-b.c"];
    let seed = 7;
    const next = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    let opened = 0;
    for (let i = 0; i < 20_000; i++) {
      const words = Array.from({ length: next(7) }, () => pieces[next(pieces.length)] as string);
      const line = (next(2) ? "```" : "") + words.join("");
      const was = line.match(BEFORE);
      const [block] = parseMarkdown(`${line}\nbody\n\`\`\``);
      const is = block?.type === "code" ? block.lang : null;
      if (was) opened++;
      expect([line, is]).toEqual([line, was ? (was[1] ?? "") : null]);
    }
    expect(opened).toBeGreaterThan(1000);
  });

  test("a long line that only looks like one is read at once", () => {
    for (const filler of [" ", "a", " a"]) {
      const line = `\`\`\`${filler.repeat(100_000 / filler.length)}\``;
      const start = performance.now();
      parseMarkdown(line);
      expect(performance.now() - start).toBeLessThan(500);
    }
  });
});
