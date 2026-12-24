/*
 * Editing one's last message (docs/adr/doug-0223-message-versions.md): which message has the pencil, and which have
 * arrows. The server decides again on each request.
 */
import type { Message } from "../api/types";

export interface MessageVersionsMeta {
  groupId: string;
  number: number;
  count: number;
}

export function versionsOfMessage(meta: Message["meta"]): MessageVersionsMeta | null {
  const v = meta?.versions as Partial<MessageVersionsMeta> | undefined;
  return v && typeof v.number === "number" && typeof v.count === "number" && v.count > 1
    ? (v as MessageVersionsMeta)
    : null;
}

/** Messages whose words aren't the person's own typed text, or that something else hangs on. */
const NOT_EDITABLE = ["voice", "media", "routine", "notice", "liveRef", "panelSession", "issueId"];

/**
 * The message the pencil is on, in a conversation or thread oldest first: the person's last one, while nobody else
 * wrote after it.
 */
export function editableMessageId(messages: readonly Message[], meId: string): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i] as Message;
    if (m.author.type !== "person") continue;
    if (m.author.id !== meId || m.local) return null;
    return NOT_EDITABLE.some((key) => m.meta?.[key] != null) ? null : m.id;
  }
  return null;
}
