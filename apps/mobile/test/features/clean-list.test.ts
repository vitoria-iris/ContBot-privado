import { describe, expect, test } from "bun:test";
import {
  drawerPlaceIds,
  favoriteRows,
  filedKeysOf,
  folderIsOpen,
  looseAgentRows,
  mentionQuery,
  moreActionIds,
  planLimitBars,
  sortConversations,
  toggleFolderOpen,
  unreadChannelIds,
} from "../../src/features/chats/clean-list";
import type { ConversationRow } from "../../src/features/chats/logic";

const agent = (id: string, name: string, at: string | null, unread = 0): ConversationRow => ({
  kind: "dm",
  key: `d:${id}`,
  channelId: `ch-${id}`,
  with: { type: "agent", id, name, handle: id },
  last: null,
  at,
  unread,
  working: false,
});

const channel = (id: string, name: string, at: string | null, unread = 0): ConversationRow => ({
  kind: "channel",
  key: `c:${id}`,
  channelId: id,
  name,
  displayName: null,
  icon: null,
  topic: "",
  categoryId: null,
  last: null,
  at,
  unread,
  mentions: 0,
});

describe("Conversas clean list", () => {
  test("favorites keep pin order and the right hand first", () => {
    const rows = [agent("b", "Bia", "2"), agent("a", "Ada", "1"), channel("g", "geral", "3")];
    expect(favoriteRows(rows, ["a:b", "c:g"], "a").map((r) => r.key)).toEqual(["d:a", "d:b", "c:g"]);
  });

  test("loose agents leave out folders and favorites", () => {
    const rows = [agent("a", "Ada", "1"), agent("b", "Bia", "2")];
    const filed = filedKeysOf([{ kind: "agent", itemId: "a" }]);
    expect(looseAgentRows(rows, filed, new Set(["a:b"])).map((r) => r.key)).toEqual([]);
    expect(looseAgentRows(rows, new Set(), new Set()).map((r) => r.key)).toEqual(["d:a", "d:b"]);
  });

  test("folders start closed and toggle", () => {
    expect(folderIsOpen([], "f1")).toBe(false);
    expect(folderIsOpen(toggleFolderOpen([], "f1"), "f1")).toBe(true);
  });

  test("sort by latest or name", () => {
    const rows = [agent("a", "Ada", "1"), agent("b", "Bia", "3")];
    expect(sortConversations(rows, "latest").map((r) => r.key)).toEqual(["d:b", "d:a"]);
    expect(sortConversations(rows, "name").map((r) => r.key)).toEqual(["d:a", "d:b"]);
  });

  test("@ starts a topic; unread ids skip empty channels", () => {
    expect(mentionQuery("@Ada")).toEqual({ mention: true, words: "Ada" });
    expect(mentionQuery("relatorio")).toEqual({ mention: false, words: "relatorio" });
    expect(unreadChannelIds([agent("a", "Ada", "1", 2), channel("g", "geral", "1", 0)])).toEqual(["ch-a"]);
  });

  test("more actions omit what the person cannot do", () => {
    expect(moreActionIds({ canAgent: false, canFolder: false, canChannel: true, archived: 0 })).toEqual([
      "channel",
      "sort",
      "read",
    ]);
    expect(moreActionIds({ canAgent: true, canFolder: true, canChannel: true, archived: 2 })).toContain("archived");
  });

  test("drawer leaves hidden tools out; plan bars use remaining percent, never invented numbers", () => {
    expect(drawerPlaceIds(["wiki"])).not.toContain("wiki");
    expect(drawerPlaceIds()).toContain("usage");
    const bars = planLimitBars([
      {
        key: "m:claude",
        label: "Claude",
        machineName: "Mac",
        mine: true,
        kind: "claude_code",
        provider: "anthropic",
        signedOut: false,
        usage: {
          windows: [{ kind: "week", usedPercent: 36, agents: null }],
          limited: false,
          source: "probe" as const,
          at: new Date().toISOString(),
        },
      },
      {
        key: "m:empty",
        label: "Empty",
        machineName: "Mac",
        mine: true,
        kind: "codex",
        provider: "openai",
        signedOut: false,
        usage: null,
      },
    ]);
    expect(bars[0]?.remaining).toBe(64);
    expect(bars[1]?.remaining).toBeNull();
  });
});
