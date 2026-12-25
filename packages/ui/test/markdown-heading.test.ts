import { describe, expect, test } from "bun:test";
import { headingOf, parseMarkdown } from "../src/markdown";
import { mulberry32 } from "../testing/property";

// The rules as single expressions: what reads a line now is held to them, and they are too slow to run on a long one.
const TITLE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const TITLE_WITH_WORDS = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const FENCE = /^\s*```\s*([\w+#.-]*)[^`]*$/;

const lineOf = (rand: () => number, pieces: readonly string[], most: number) => {
  let line = "";
  for (let k = Math.floor(rand() * most); k > 0; k--) line += pieces[Math.floor(rand() * pieces.length)];
  return line;
};

describe("a line's heading and fence", () => {
  test("the heading is the one the whole rule reads", () => {
    const pieces = [..."####   \t\u00a0\ufeff\r\n\u2028\u2029abé*", "# ", "## ", " #"];
    const rand = mulberry32(5);
    for (let n = 0; n < 80_000; n++) {
      const line = (n % 4 ? "#" : "") + lineOf(rand, pieces, 12);
      for (const [rule, needsWords] of [
        [TITLE, false],
        [TITLE_WITH_WORDS, true],
      ] as const) {
        const m = rule.exec(line);
        const want = m ? { level: (m[1] as string).length, text: m[2] as string } : null;
        const got = headingOf(line, needsWords);
        if (got?.level !== want?.level || got?.text !== want?.text) expect({ line, got }).toEqual({ line, got: want });
      }
    }
  });

  test("a title of marks or spaces alone", () => {
    expect(headingOf("# ")).toEqual({ level: 1, text: "" });
    expect(headingOf("# ##")).toEqual({ level: 1, text: "" });
    expect(headingOf("# ", true)).toBeNull();
    expect(headingOf("# ##", true)).toEqual({ level: 1, text: "#" });
    expect(headingOf("#   ", true)).toEqual({ level: 1, text: " " });
    expect(headingOf("# a\u2028b")).toBeNull();
    expect(headingOf("####### a")).toBeNull();
  });

  test("the fence is the one the whole rule reads", () => {
    const pieces = [..."```  \t\u00a0\u2028ts#+.-é", "```", "```", "```ts"];
    const rand = mulberry32(9);
    for (let n = 0; n < 40_000; n++) {
      const line = lineOf(rand, pieces, 9);
      const m = FENCE.exec(line);
      const block = parseMarkdown(line)[0];
      const got = block?.type === "code" ? block.lang : null;
      if (got !== (m ? m[1] : null)) expect({ line, got }).toEqual({ line, got: m ? (m[1] as string) : null });
    }
  });

  test("a message of 100,000 characters with a long run of spaces is read at once", () => {
    const spaces = " ".repeat(100_000);
    const started = performance.now();
    expect(parseMarkdown(`# a${spaces}b`)).toEqual([{ type: "heading", level: 1, text: `a${spaces}b` }]);
    expect(parseMarkdown(`# ${"# ".repeat(50_000)}b`)[0]?.type).toBe("heading");
    expect(parseMarkdown(`\`\`\`${spaces}\``)[0]?.type).toBe("paragraph");
    // Tried from each space, 2,000 of them alone took seconds.
    expect(performance.now() - started).toBeLessThan(4000);
  });
});
