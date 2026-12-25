import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chatTitleWidthLeft } from "../../src/features/chat/title-room";

const src = (file: string) => readFileSync(join(import.meta.dir, "..", "..", file), "utf8");

describe("phase 1: FloatingMenu and streamlined Chat popovers", () => {
  test("FloatingMenu supports landscape modal, Android-guarded BackHandler, anchors, and GONE_MS post-dismiss execution", () => {
    const menu = src("src/ui/FloatingMenu.tsx");
    expect(menu).toContain('supportedOrientations={["portrait", "landscape"]}');
    expect(menu).toContain('"top-center"');
    expect(menu).toContain('"top-right"');
    expect(menu).toContain('"bottom-left"');
    expect(menu).toContain("const GONE_MS = 80;");
    expect(menu).toContain("after.current = item.onPress;");
    expect(menu).toContain('if (!open || Platform.OS !== "android") return;');
    expect(menu).not.toContain("boxShadow");
  });

  test("ChatScreen wires FloatingMenu for agent pill, composer plus, and header options", () => {
    const chat = src("src/features/chat/ChatScreen.tsx");
    expect(chat).toContain("<FloatingMenu");
    expect(chat).toContain('menu === "agent"');
    expect(chat).toContain('menu === "plus"');
    expect(chat).toContain('menu === "options"');
    expect(chat).toContain("chevron={Boolean(dmAgentId)}");
    expect(chat).toContain('openPopover("agent")');
    expect(chat).toContain('openPopover("plus")');
    expect(chat).toContain('openPopover("options")');
    expect(chat).toContain("openAgentInfo(dmAgentId)");
  });

  test("ChatTitle uses left-aligned width outside iOS and guards chevron on wide room", () => {
    expect(chatTitleWidthLeft(390, 3)).toBe(182);
    const title = src("src/features/chat/ChatTitle.tsx");
    expect(title).toContain("chatTitleWidthLeft");
    expect(title).toContain("maxW >= 120");
  });
});
