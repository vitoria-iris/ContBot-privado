import { expect, test } from "bun:test";
import type { DirectMessage } from "../src/api/types";
import { sidebarPeople } from "../src/lib/recent";

const dm = (id: string, type: "person" | "agent", at: string | null): DirectMessage => ({
  channelId: `dm-${id}`,
  with: { type, id, name: id, handle: null },
  lastMessage: at ? { id: `m-${id}`, body: "oi", createdAt: at, authorType: type } : null,
  unread: 0,
});

const member = (userId: string, name = userId) => ({ userId, name });
const ids = (rows: { member: { userId: string } }[]) => rows.map((r) => r.member.userId);

test("sidebarPeople: who I talked to by the latest message, then the others by name, never me nor an agent", () => {
  const members = ["zoe", "me", "joao", "bia", "ana"].map((id) => member(id));
  const dms = [
    dm("ana", "person", "2026-11-01T10:00:00.000Z"),
    dm("ada", "agent", "2026-11-03T09:00:00.000Z"),
    dm("joao", "person", "2026-11-02T11:00:00.000Z"),
  ];
  const people = sidebarPeople(members, dms, "me");
  expect(ids(people)).toEqual(["joao", "ana", "bia", "zoe"]);
  expect(people.map((p) => p.dm?.channelId ?? null)).toEqual(["dm-joao", "dm-ana", null, null]);
});

test("sidebarPeople: a DM with nothing said keeps its person by name; someone who left is gone, their DM too", () => {
  const dms = [
    { ...dm("zoe", "person", null), openedAt: "2026-11-02T10:00:00.000Z" },
    dm("gone", "person", "2026-11-02T11:00:00.000Z"),
  ];
  const people = sidebarPeople([member("zoe"), member("bia")], dms, "me");
  expect(ids(people)).toEqual(["bia", "zoe"]);
  expect(people[1]?.dm?.channelId).toBe("dm-zoe");
});
