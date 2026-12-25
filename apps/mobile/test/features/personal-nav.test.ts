import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// A personal workspace on the phone (ADR 0159): the same screens and data, only what is in sight and its words change.
const ROOT = join(import.meta.dir, "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

describe("the tabs of a personal workspace", () => {
  test("Threads are never a place of their own: their old addresses land on Tarefas (ADR doug-0018)", () => {
    const tabs = read("app/(app)/(tabs)/_layout.tsx");
    expect(tabs).not.toContain('name: "threads"');
    const route = read("app/(app)/conversations/[kind].tsx");
    expect(route).toContain('return <Redirect href={kind === "threads" ? "/issues" : "/"} />;');
    expect(read("app/(app)/threads.tsx")).toContain('<Redirect href="/issues" />');
    expect(read("src/features/issues/MissionsScreen.tsx")).toContain("<PushedLargeTitle");
    const me = read("src/features/me/MeScreen.tsx");
    expect(me).not.toContain('open("/conversations/threads")');
  });
});

describe("Conversas in a personal workspace", () => {
  test("channels are group conversations, and a quiet #general stays out while the person is alone", () => {
    const chats = read("src/features/chats/ChatsScreen.tsx");
    expect(chats).toContain("withoutQuietGeneral(rows, hideGeneral).filter(loose)");
    expect(chats).toContain('t("shell.channelsPersonal")');
    // The rule itself lives with the lab's source of conversations, which the home and its lists share.
    expect(read("src/features/chats/useLabSource.ts")).toContain(
      "isPersonal(org) && ![...memberById.keys()].some((id) => id !== meId)",
    );
    const list = read("src/features/chats/ConversationListScreen.tsx");
    expect(list).toContain("withoutQuietGeneral(withRightHand(list.rows, rightHandOf(dir.agents)), hideGeneral)");
    expect(list).toContain('kind === "channels" && personal');
  });
});
