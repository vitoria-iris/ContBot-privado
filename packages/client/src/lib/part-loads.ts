import { createContext } from "react";
import type { Message } from "../api/types";

const PARTS = ["instructions", "memory", "skills", "apps", "computer"] as const;
const REASONS = ["unavailable", "timeout", "access", "reconnect", "offline", "missing"] as const;
export type AgentPart = (typeof PARTS)[number];
export interface LoadIssue {
  part: AgentPart;
  reason: (typeof REASONS)[number];
  at: number;
}

function knownIssue(value: unknown): value is LoadIssue {
  const i = value as Partial<LoadIssue> | null;
  return !!i?.part && PARTS.includes(i.part) && !!i.reason && REASONS.includes(i.reason) && Number.isFinite(i.at);
}

/**
 * Process replies oldest first (docs/adr/doug-0209-part-load-notice.md). An empty snapshot clears the notice. A
 * message without a snapshot (an ack, a card, an older server) says nothing about recovery. Each part stays under the first affected reply until
 * it works again, even after reopening a conversation or receiving another reply while a thread is open.
 */
export function activeLoadNotes(messages: readonly Message[]): ReadonlyMap<string, LoadIssue[]> {
  const active = new Map<string, Map<AgentPart, { id: string; issue: LoadIssue }>>();
  for (const m of messages) {
    const issues = m.meta?.loadIssues;
    if (m.author.type !== "agent" || !m.author.id || m.local || !Array.isArray(issues)) continue;
    const key = `${m.channelId}/${m.threadId ?? ""}/${m.author.id}`;
    if (!issues.length) {
      active.delete(key);
      continue;
    }
    const previous = active.get(key);
    const next = new Map<AgentPart, { id: string; issue: LoadIssue }>();
    for (const issue of issues) {
      if (knownIssue(issue)) next.set(issue.part, { id: previous?.get(issue.part)?.id ?? m.id, issue });
    }
    if (next.size) active.set(key, next);
  }
  const notes = new Map<string, LoadIssue[]>();
  for (const parts of active.values()) {
    for (const { id, issue } of parts.values()) {
      const line = notes.get(id) ?? [];
      line.push(issue);
      notes.set(id, line);
    }
  }
  return notes;
}

export const LoadNotesContext = createContext<ReadonlyMap<string, LoadIssue[]>>(new Map());
