import type { PlanAccountUsage } from "@contobot/client";
import { brandOf } from "@contobot/client/lib/plan-usage";
import { planWindows } from "@contobot/ui/plan-state";
import { labKeyOf } from "./lab-list";
import type { ConversationRow } from "./logic";

/** How Conversas orders its rows: latest message, or the name. */
export type ChatSort = "latest" | "name";

/** A conversation's name for the sort and the favorites strip. */
export function rowName(r: ConversationRow): string {
  if (r.kind === "channel") return r.displayName?.trim() || r.name;
  if (r.kind === "dm") return r.with.name;
  return r.title;
}

/** Latest first, or by name; a pin's order is kept by the caller. */
export function sortConversations(rows: readonly ConversationRow[], sort: ChatSort): ConversationRow[] {
  const copy = [...rows];
  if (sort === "name") {
    copy.sort((a, b) => rowName(a).localeCompare(rowName(b), undefined, { sensitivity: "base" }));
    return copy;
  }
  copy.sort((a, b) => (b.at ?? "").localeCompare(a.at ?? "") || rowName(a).localeCompare(rowName(b)));
  return copy;
}

/** The pinned conversations, in the person's pin order, the right hand first when it is pinned above. */
export function favoriteRows(
  rows: readonly ConversationRow[],
  pinOrder: readonly string[],
  pinnedId?: string,
): ConversationRow[] {
  const byKey = new Map<string, ConversationRow>();
  for (const r of rows) {
    const key = labKeyOf(r);
    if (key && !byKey.has(key)) byKey.set(key, r);
  }
  const out: ConversationRow[] = [];
  const seen = new Set<string>();
  if (pinnedId) {
    const pinned = byKey.get(`a:${pinnedId}`);
    if (pinned) {
      out.push(pinned);
      seen.add(`a:${pinnedId}`);
    }
  }
  for (const key of pinOrder) {
    if (seen.has(key)) continue;
    const row = byKey.get(key);
    if (!row) continue;
    out.push(row);
    seen.add(key);
  }
  return out;
}

const filed = (r: ConversationRow, filedKeys: ReadonlySet<string>) => {
  const key = labKeyOf(r);
  return Boolean(key && filedKeys.has(key));
};

/** Agents with no folder, the favorites left out so a face isn't twice. */
export function looseAgentRows(
  rows: readonly ConversationRow[],
  filedKeys: ReadonlySet<string>,
  favoriteKeys: ReadonlySet<string>,
): ConversationRow[] {
  return rows.filter((r) => {
    if (r.kind !== "dm" || r.with.type !== "agent") return false;
    const key = labKeyOf(r);
    return Boolean(key && !filedKeys.has(key) && !favoriteKeys.has(key));
  });
}

/** People with no folder, the favorites left out. */
export function loosePeopleRows(
  rows: readonly ConversationRow[],
  filedKeys: ReadonlySet<string>,
  favoriteKeys: ReadonlySet<string>,
): ConversationRow[] {
  return rows.filter((r) => {
    if (r.kind !== "dm" || r.with.type !== "person") return false;
    const key = labKeyOf(r);
    return Boolean(key && !filedKeys.has(key) && !favoriteKeys.has(key));
  });
}

/** Groups and clients with no folder, the favorites left out. */
export function looseChannelRows(
  rows: readonly ConversationRow[],
  filedKeys: ReadonlySet<string>,
  favoriteKeys: ReadonlySet<string>,
): ConversationRow[] {
  return rows.filter((r) => {
    if (r.kind !== "channel") return false;
    const key = labKeyOf(r);
    return Boolean(key && !filed(r, filedKeys) && !favoriteKeys.has(key));
  });
}

/** Keys already in a workspace folder. */
export function filedKeysOf(items: readonly { kind: string; itemId: string }[]): Set<string> {
  return new Set(items.map((i) => (i.kind === "agent" ? `a:${i.itemId}` : `c:${i.itemId}`)));
}

/** Folders start closed: the opened ids are the ones the person opened. */
export function folderIsOpen(opened: readonly string[], id: string): boolean {
  return opened.includes(id);
}

export function toggleFolderOpen(opened: readonly string[], id: string): string[] {
  return opened.includes(id) ? opened.filter((x) => x !== id) : [...opened, id];
}

/** `@` at the start asks to start a topic: the words after it. */
export function mentionQuery(q: string): { mention: boolean; words: string } {
  const trimmed = q.trim();
  if (!trimmed.startsWith("@")) return { mention: false, words: trimmed };
  return { mention: true, words: trimmed.slice(1).trim() };
}

/** Channel ids of conversations that still look unread, for marking them all read. */
export function unreadChannelIds(rows: readonly ConversationRow[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.unread <= 0 || !r.channelId || seen.has(r.channelId)) continue;
    seen.add(r.channelId);
    ids.push(r.channelId);
  }
  return ids;
}

export interface PlanLimitBar {
  id: string;
  name: string;
  brand: string;
  logoId: string;
  /** Remaining share of the tightest window, 0–100; null when the account has no window. */
  remaining: number | null;
  used: number | null;
  window: string | null;
}

/**
 * One bar per plan account the usage read knows: remaining percent of the tightest window. No invented numbers:
 * an account with no window is listed with remaining null, and an empty list is the empty state.
 */
export function planLimitBars(
  accounts: readonly Pick<
    PlanAccountUsage,
    "key" | "label" | "machineName" | "mine" | "kind" | "provider" | "usage" | "signedOut"
  >[],
  now = Date.now(),
): PlanLimitBar[] {
  const bars: PlanLimitBar[] = [];
  for (const account of accounts) {
    if (account.signedOut) continue;
    const windows = account.usage ? planWindows(account.usage, now) : [];
    const first = windows[0];
    const used = first ? Math.max(0, Math.min(100, first.used)) : null;
    bars.push({
      id: account.key,
      name: account.label ?? account.machineName ?? brandOf(account),
      brand: brandOf(account),
      logoId: account.provider ?? account.kind,
      remaining: used === null ? null : Math.max(0, 100 - used),
      used,
      window: first?.label ?? first?.kind ?? null,
    });
  }
  return bars;
}

export type MoreActionId = "agent" | "folder" | "channel" | "sort" | "read" | "archived";

/** The "…" actions that have a real counterpart; a missing permission or empty archive leaves the row out. */
export function moreActionIds(input: {
  canAgent: boolean;
  canFolder: boolean;
  canChannel: boolean;
  archived: number;
}): MoreActionId[] {
  const ids: MoreActionId[] = [];
  if (input.canAgent) ids.push("agent");
  if (input.canFolder) ids.push("folder");
  if (input.canChannel) ids.push("channel");
  ids.push("sort", "read");
  if (input.archived > 0) ids.push("archived");
  return ids;
}

export type DrawerPlaceId =
  | "tasks"
  | "calendar"
  | "routines"
  | "dashboards"
  | "marketplace"
  | "usage"
  | "wiki"
  | "computer"
  | "members";

/** Drawer entries that open a real screen; a hidden tool is left out. */
export function drawerPlaceIds(hidden: readonly string[] = []): DrawerPlaceId[] {
  const all: { id: DrawerPlaceId; tool?: string }[] = [
    { id: "tasks", tool: "issues" },
    { id: "calendar", tool: "calendar" },
    { id: "routines", tool: "routines" },
    { id: "dashboards", tool: "dashboards" },
    { id: "marketplace", tool: "marketplace" },
    { id: "usage" },
    { id: "wiki", tool: "wiki" },
    { id: "computer" },
    { id: "members" },
  ];
  return all.filter((p) => !p.tool || !hidden.includes(p.tool)).map((p) => p.id);
}
