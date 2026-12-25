import { describe, expect, test } from "bun:test";
import { CHAT_RHYTHM, CHAT_STYLES } from "@contobot/client/lib/chat-look";
import { rowFrame } from "../../src/features/chat/logic";

const read = (rel: string) => Bun.file(new URL(`../../src/features/${rel}`, import.meta.url).pathname).text();

describe("one rhythm, the web's numbers (chat-rhythm-css.test.ts holds them to the sheet)", () => {
  test("from what shows to what shows: a row gives its plate's room back, whatever stands next to it", () => {
    for (const style of CHAT_STYLES) {
      const { part, turn, block } = CHAT_RHYTHM[style];
      for (const gap of [part, turn]) {
        const above = rowFrame(block, turn);
        const row = rowFrame(block, gap);
        // Row under a row: the plate under the first, its given-back room, the second's top and its plate.
        expect(above.paddingVertical + above.marginBottom + row.marginTop + row.paddingVertical).toBe(gap);
        // Row under a line, which has no plate.
        expect(row.marginTop + row.paddingVertical).toBe(gap);
        // A line under a row, at `gap`: the row ends on what shows.
        expect(above.paddingVertical + above.marginBottom).toBe(0);
      }
    }
  });
});

describe("the long work's card", () => {
  test("one row of at most three actions; sharing with everyone is in the task's menu", async () => {
    const line = await read("chat/WorkLine.tsx");
    expect(line).toContain("const MAX_ACTIONS = 3;");
    expect(line).toContain(".slice(0, MAX_ACTIONS)");
    expect(line).not.toContain("ShareAction");
    expect(line).toContain("export function useShareWork(");
    const screen = await read("issues/IssueScreen.tsx");
    expect(screen).toContain("const shareWork = useShareWork(i);");
    expect(screen).toContain('label: t("work.shareEveryone")');
    // On the task's screen it stands on the screen's margin and card gap, under the work card.
    expect(screen).toContain("<IssueWorkLine issue={i} style={styles.section} />");
    expect(screen).toContain("section: { marginHorizontal: 16, marginTop: 12 },");
  });
});
