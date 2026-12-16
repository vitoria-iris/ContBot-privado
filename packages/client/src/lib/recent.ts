import type { Channel, DirectMessage } from "../api/types";

/**
 * The conversations to load as soon as the app opens: unread ones first, then
 * the latest activity (channels I'm in and DMs), at most `count` channel ids.
 */
export function recentConversations(
  channels: readonly Channel[],
  dms: readonly DirectMessage[],
  count: number,
): string[] {
  const all = new Map<string, { at: string; unread: number }>();
  for (const c of channels) {
    if (c.isMember && c.lastMessage)
      all.set(c.id, { at: c.lastMessage.createdAt, unread: c.muted ? 0 : (c.unreadCount ?? 0) });
  }
  for (const d of dms) {
    if (d.lastMessage) all.set(d.channelId, { at: d.lastMessage.createdAt, unread: d.unread });
  }
  return [...all]
    .sort(([, a], [, b]) => Number(b.unread > 0) - Number(a.unread > 0) || b.at.localeCompare(a.at))
    .slice(0, count)
    .map(([id]) => id);
}

/** Where a DM sorts: its latest message, or when it began while it has none, so a new DM lands on top. */
export const dmActivityAt = (d: Pick<DirectMessage, "lastMessage" | "openedAt">) =>
  d.lastMessage?.createdAt ?? d.openedAt ?? null;

/**
 * The sidebar's people: every other member of the workspace, each once, with their DM when there is one (`dm`). Who
 * something was said with first, the latest message on top; then everyone else by name. A DM opened with nothing said in
 * it counts as none, so a click on a name doesn't move it. Someone who left is no member, so they are not here.
 */
export function sidebarPeople<
  M extends { userId: string; name: string },
  D extends Pick<DirectMessage, "with" | "lastMessage">,
>(members: readonly M[], dms: readonly D[], me: string): { member: M; dm: D | null }[] {
  const dmOf = new Map(dms.filter((d) => d.with.type === "person").map((d) => [d.with.id, d]));
  const at = (p: { dm: D | null }) => p.dm?.lastMessage?.createdAt ?? "";
  return members
    .filter((m) => m.userId !== me)
    .map((member) => ({ member, dm: dmOf.get(member.userId) ?? null }))
    .sort((a, b) => at(b).localeCompare(at(a)) || a.member.name.localeCompare(b.member.name));
}
