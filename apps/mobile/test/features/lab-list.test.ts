import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAKER_WORDS } from "../../../../packages/i18n/test/maker-words";
import { labHome, labKeyOf, pinnedKeys, splitUnreadLab, withoutPinnedLab } from "../../src/features/chats/lab-list";
import { type ConversationRow, homeLayout, toggleHomeCollapsed } from "../../src/features/chats/logic";
import {
  PINNED_CONTO_AVATAR,
  PINNED_CONTO_MIN_HEIGHT,
  PINNED_CONTO_RADIUS,
  pinnedContoSurface,
  pinnedContoWords,
  shouldShowPinnedConto,
} from "../../src/features/chats/pinned-conto";
import { groupSections, workspaceTree } from "../../src/features/chats/workspace-tree";

const dm = (
  type: "agent" | "person",
  id: string,
  at: string | null,
  channelId = `ch-${id}`,
  unread = 0,
): ConversationRow => ({
  kind: "dm",
  key: `d:${channelId}`,
  channelId,
  with: { type, id, name: id, handle: null },
  last: null,
  at,
  unread,
  working: false,
});
const group = (id: string, at: string | null): ConversationRow => ({
  kind: "channel",
  key: `c:${id}`,
  channelId: id,
  name: id,
  displayName: null,
  icon: null,
  topic: "",
  categoryId: null,
  last: null,
  at,
  unread: 0,
  mentions: 0,
});
const nameOf = (r: ConversationRow) => (r.kind === "dm" ? r.with.name : r.kind === "channel" ? r.name : "");
const NO_PINS = { agents: [], channels: [], people: [] };

describe("Conversas as one list (the web's lab shape)", () => {
  test("a row's key is the web's: a: an agent, p: a person, c: a group", () => {
    expect(labKeyOf(dm("agent", "ada", null))).toBe("a:ada");
    expect(labKeyOf(dm("person", "rosa", null))).toBe("p:rosa");
    expect(labKeyOf(group("g1", null))).toBe("c:g1");
    expect([...pinnedKeys({ agents: ["x"], people: ["y"], channels: ["z"] })]).toEqual(["a:x", "p:y", "c:z"]);
  });

  test("the ContoBot first, then the pins, then everything by its last message, newest on top", () => {
    const rows = [
      dm("agent", "doug", "2026-11-20T10:00:00Z"),
      dm("agent", "ada", "2026-11-25T10:00:00Z"),
      dm("person", "rosa", "2026-11-26T10:00:00Z"),
      group("g1", "2026-11-24T10:00:00Z"),
      group("g2", "2026-11-26T12:00:00Z"),
      dm("agent", "never", null),
    ];
    const home = labHome(rows, { ...NO_PINS, channels: ["g1"] }, [], "doug", nameOf);
    expect(home.pinned.map((r) => r.key)).toEqual(["a:doug", "c:g1"]);
    expect(home.rest.map((r) => r.key)).toEqual(["c:g2", "p:rosa", "a:ada", "a:never"]);
  });

  test("a DM row wins over the same agent's starter; a category is a chip over one list, pins stay on top", () => {
    const rows = [
      dm("agent", "ada", "2026-11-25T10:00:00Z"),
      dm("agent", "ada", null, ""),
      group("g1", "2026-11-24T10:00:00Z"),
      group("g2", "2026-11-23T10:00:00Z"),
    ];
    const folders = [
      { id: "f1", name: "Clientes", items: ["c:g1", "c:g2"] },
      { id: "f2", name: "Vazia", items: [] },
    ];
    const all = labHome(rows, { ...NO_PINS, channels: ["g2"] }, folders, undefined, nameOf);
    expect(all.pinned.map((r) => r.key)).toEqual(["c:g2"]);
    expect(all.rest.map((r) => [r.key, r.at])).toEqual([
      ["a:ada", "2026-11-25T10:00:00Z"],
      ["c:g1", "2026-11-24T10:00:00Z"],
    ]);
    const clients = labHome(rows, { ...NO_PINS, channels: ["g2"] }, folders, undefined, nameOf, "f1");
    expect(clients.pinned.map((r) => r.key)).toEqual(["c:g2"]);
    expect(clients.rest.map((r) => r.key)).toEqual(["c:g1"]);
    const empty = labHome(rows, NO_PINS, folders, undefined, nameOf, "f2");
    expect([...empty.pinned, ...empty.rest]).toEqual([]);
  });

  test("Conversas follows the web's rule for who gets it, drops the widgets, and pins ContoBot #1 above the list", () => {
    const screen = readFileSync(join(import.meta.dir, "../../src/features/chats/ChatsScreen.tsx"), "utf8");
    expect(screen).toContain("const lab = labShape(org);");
    expect(screen).toMatch(
      /\{summary \?\s*\(\s*<SectionErrorBoundary component="HomeWidgets" screen="\/">\s*<HomeWidgets \/>\s*<\/SectionErrorBoundary>\s*\) : null\}/,
    );
    expect(screen).toContain("shouldShowPinnedConto(");
    expect(screen).toContain("withoutPinnedLab(");
    expect(screen).toContain("<PinnedContoCard");
    expect(screen.indexOf("<PinnedContoCard")).toBeLessThan(screen.indexOf("{labView ?? cleanView}"));
    const menus = readFileSync(join(import.meta.dir, "../../src/features/chats/lab-menus.tsx"), "utf8");
    // The person's own categories, saved with their sidebar view, the same on every device.
    expect(menus).toContain("setView((now) => ({ ...now, folders: change(now.folders ?? []) }));");
  });

  test("ContoBot stays pinned #1 above unread rows in Todas and is never duplicated below", () => {
    expect(
      shouldShowPinnedConto({
        hasPinnedRow: true,
        pinnedUnread: 0,
        lab: true,
        unreadOnly: false,
        hasOpenFolder: false,
      }),
    ).toBe(true);
    expect(
      shouldShowPinnedConto({
        hasPinnedRow: true,
        pinnedUnread: 3,
        lab: true,
        unreadOnly: false,
        hasOpenFolder: false,
      }),
    ).toBe(true);
    expect(
      shouldShowPinnedConto({
        hasPinnedRow: true,
        pinnedUnread: 0,
        lab: false,
        unreadOnly: false,
        hasOpenFolder: false,
      }),
    ).toBe(true);
    expect(
      shouldShowPinnedConto({ hasPinnedRow: true, pinnedUnread: 0, lab: true, unreadOnly: true, hasOpenFolder: false }),
    ).toBe(false);
    expect(
      shouldShowPinnedConto({ hasPinnedRow: true, pinnedUnread: 2, lab: true, unreadOnly: true, hasOpenFolder: false }),
    ).toBe(true);
    expect(
      shouldShowPinnedConto({ hasPinnedRow: true, pinnedUnread: 1, lab: true, unreadOnly: false, hasOpenFolder: true }),
    ).toBe(false);
    expect(
      shouldShowPinnedConto({
        hasPinnedRow: false,
        pinnedUnread: 0,
        lab: true,
        unreadOnly: false,
        hasOpenFolder: false,
      }),
    ).toBe(false);

    const rows = [
      dm("agent", "doug", "2026-11-20T10:00:00Z", "ch-doug", 2),
      dm("agent", "ada", "2026-11-25T10:00:00Z", "ch-ada", 1),
      dm("person", "rosa", "2026-11-26T10:00:00Z", "ch-rosa", 0),
      group("g1", "2026-11-24T10:00:00Z"),
    ];
    const home = labHome(rows, { ...NO_PINS, channels: ["g1"] }, [], "doug", nameOf);
    expect(home.pinned.map((r) => r.key)).toEqual(["a:doug", "c:g1"]);

    const withoutDoug = withoutPinnedLab(home, "doug");
    expect(withoutDoug.pinned.map((r) => r.key)).toEqual(["c:g1"]);
    expect(withoutDoug.rest.map((r) => r.key)).toEqual(["p:rosa", "a:ada"]);

    const split = splitUnreadLab(withoutDoug.pinned, withoutDoug.rest);
    expect(split.unread.map((r) => r.key)).toEqual(["a:ada"]);
    expect(split.pinned.map((r) => r.key)).toEqual(["c:g1"]);
    expect(split.rest.map((r) => r.key)).toEqual(["p:rosa"]);
    const allBelow = [...split.unread, ...split.pinned, ...split.rest].map((r) => r.key);
    expect(allBelow).not.toContain("a:doug");
    expect(withoutPinnedLab(home, undefined)).toEqual(home);
  });

  test("PinnedContoCard uses compact green-tinted Liquid Glass and TabScreen shrinks Conversas large title", () => {
    expect(PINNED_CONTO_AVATAR).toBe(36);
    expect(PINNED_CONTO_MIN_HEIGHT).toBeGreaterThanOrEqual(56);
    expect(PINNED_CONTO_MIN_HEIGHT).toBeLessThanOrEqual(60);
    expect(PINNED_CONTO_RADIUS).toBeGreaterThanOrEqual(18);
    expect(PINNED_CONTO_RADIUS).toBeLessThanOrEqual(20);

    const dark = pinnedContoSurface("dark");
    const light = pinnedContoSurface("light");
    expect(dark.tint).toBe("rgba(51, 172, 162, 0.11)");
    expect(light.tint).toBe("rgba(51, 172, 162, 0.14)");
    expect(dark.rim.borderTopColor).toBe("rgba(51, 172, 162, 0.28)");
    expect(light.rim.borderTopColor).toBe("rgba(14, 124, 123, 0.22)");
    expect(dark.rim.borderTopColor).not.toBe(dark.rim.borderBottomColor);
    expect(light.rim.borderTopColor).not.toBe(light.rim.borderBottomColor);

    for (const lang of ["pt-BR", "en"]) {
      const w = pinnedContoWords(lang);
      for (const text of [w.tag, w.quietFallback, w.pinnedCue]) {
        expect(text.length).toBeGreaterThan(0);
        expect(text).not.toContain(";");
        expect(text).not.toContain("—");
        expect(MAKER_WORDS.test(text)).toBe(false);
      }
    }

    const card = readFileSync(join(import.meta.dir, "../../src/features/chats/PinnedContoCard.tsx"), "utf8");
    expect(card).toContain("<Glass");
    expect(card).toContain("liquid");
    expect(card).toContain("intensity={34}");
    expect(card).toContain("usePlateEdge()");
    expect(card).toContain("<AgentFace");
    expect(card).toContain("size={PINNED_CONTO_AVATAR}");
    expect(card).toContain("<PressScale");
    expect(card).toContain("to={0.98}");
    expect(card).toContain("contentStyle={styles.pressContent}");
    expect(card).not.toContain("boxShadow");
    expect(card).not.toContain("BlurView");

    const tab = readFileSync(join(import.meta.dir, "../../src/features/shell/TabScreen.tsx"), "utf8");
    expect(tab).toContain("largeRow: { paddingHorizontal: PAGE_X, paddingTop: 10, paddingBottom: 8 }");
    expect(tab).toContain(
      "largeTitle: { fontFamily: DB_FONTES.titulo800, fontSize: 23, lineHeight: 28, letterSpacing: -0.55 }",
    );
  });
});

test("workspace folders follow saved positions, keep visible DMs and leave loose conversations outside", () => {
  const ada = dm("agent", "ada", null);
  const ben = dm("agent", "ben", null, "");
  const team = group("team", null);
  const folder = (id: string, position: number, parentId: string | null = null) => ({
    id,
    name: id,
    color: null,
    position,
    parentId,
  });
  const layout = {
    folders: [folder("last", 1), folder("sub", 0, "first"), folder("first", 0)],
    items: [
      { kind: "agent" as const, itemId: "ada", folderId: "sub", position: 1 },
      { kind: "channel" as const, itemId: "team", folderId: "sub", position: 0 },
      { kind: "agent" as const, itemId: "ben", folderId: "first", position: 0 },
      { kind: "agent" as const, itemId: "hidden", folderId: "first", position: 1 },
    ],
  };
  const before = structuredClone(layout);
  const other = group("other", null);
  const source = [ada, dm("agent", "ada", null, ""), team, other, ben];
  const { folders, loose } = workspaceTree(layout, source);
  expect(folders.map((b) => b.folder.id)).toEqual(["first", "last"]);
  expect(folders[0]?.rows).toEqual([ben]);
  expect(folders[0]?.children[0]?.rows).toEqual([team, ada]);
  expect(folders[0]?.count).toBe(3);
  expect(source.filter(loose)).toEqual([other]);
  expect(layout).toEqual(before);
});

test("Groups closes all categories including unread channels and restores them on reopening", () => {
  const channel = group("one", null);
  if (channel.kind !== "channel") throw new Error("expected channel");
  const blocks = homeLayout(
    [{ ...channel, categoryId: "work", unread: 2 }, group("two", null), dm("agent", "ada", null)],
    [{ id: "work", name: "Work" }],
  );
  const closed = toggleHomeCollapsed(["category:work"], "channels");
  expect(groupSections(blocks, closed).map((b) => b.key)).toEqual(["channels", "agents"]);
  const reopened = toggleHomeCollapsed(closed, "channels");
  expect(reopened).toEqual(["category:work"]);
  const shown = groupSections(blocks, reopened);
  expect(shown[0]?.total).toBe(2);
  expect(shown.flatMap((b) => b.rows.map((r) => r.key))).toEqual(["c:two", "c:one", "d:ch-ada"]);
});
