import type { Message } from "@contobot/client";
import { Button, Icon, Popover } from "@contobot/ui";
import { useCallback, useEffect, useId, useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { quoteSelection } from "@/lib/quote-selection";

/** A passage of a message quoted for the next message from a conversation, with what the person says about it. */
export interface PendingQuote {
  id: number;
  message: Message;
  /** The words as they were on screen. */
  text: string;
  /** Blank: the passage alone. */
  comment: string;
  /** Where the words are, to keep them marked while the quote waits. */
  range: Range | null;
}
export type QuoteAsk = Omit<PendingQuote, "id" | "comment">;

/** The quotes first, each with its comment under it, then what was typed in the box. */
export const withQuotes = (quotes: readonly PendingQuote[], typed: string) =>
  [...quotes.flatMap((q) => [quoteSelection(q.text), q.comment.trim()]), typed.trim()].filter(Boolean).join("\n\n");

/** The message every quote is from, which the next message then answers; null with none, or with several. */
export function quotedMessage(quotes: readonly PendingQuote[]): Message | null {
  const first = quotes[0]?.message;
  return first && quotes.every((q) => q.message.id === first.id) ? first : null;
}

/** Unsent quotes by person and conversation: leaving a conversation and coming back finds them still waiting. */
const waiting = new Map<string, PendingQuote[]>();
let lastId = 0;

export function usePendingQuotes(key: string) {
  const [quotes, setQuotes] = useState<PendingQuote[]>(() => waiting.get(key) ?? []);
  const set = useCallback(
    (next: PendingQuote[]) => {
      if (next.length > 0) waiting.set(key, next);
      else waiting.delete(key);
      setQuotes(next);
    },
    [key],
  );
  return {
    quotes,
    set,
    add: (ask: QuoteAsk, comment: string) => {
      lastId += 1;
      set([...quotes, { ...ask, comment, id: lastId }]);
    },
    remove: (id: number) => set(quotes.filter((q) => q.id !== id)),
  };
}

/** The `::highlight()` name of the quoted passages (layout.css). */
const QUOTED = "pending-quote";
/** Each conversation on screen (a channel and the thread beside it) marks its own. */
const marked = new Map<string, Range[]>();
function paintMarks() {
  const g = globalThis as {
    CSS?: { highlights?: Map<string, unknown> };
    Highlight?: new (...ranges: Range[]) => unknown;
  };
  const highlights = g.CSS?.highlights;
  if (!highlights || !g.Highlight) return;
  const all = [...marked.values()].flat();
  if (all.length > 0) highlights.set(QUOTED, new g.Highlight(...all));
  else highlights.delete(QUOTED);
}

/** Keeps the quoted words marked in the conversation, the one being commented on included. */
export function useQuoteMarks(quotes: readonly PendingQuote[], asking: QuoteAsk | null) {
  const owner = useId();
  useEffect(() => {
    marked.set(
      owner,
      [...quotes, ...(asking ? [asking] : [])].flatMap((q) => (q.range ? [q.range] : [])),
    );
    paintMarks();
    return () => {
      marked.delete(owner);
      paintMarks();
    };
  }, [owner, quotes, asking]);
}

/** The quotes over the box's text, each with its × until the message goes. */
export function QuotePills({ quotes, onRemove }: { quotes: readonly PendingQuote[]; onRemove: (id: number) => void }) {
  const { t } = useTranslation();
  return quotes.map((q) => {
    const words = q.comment || q.text;
    return (
      <span key={q.id} className="ac-composer__pill composer-reply" title={q.text}>
        <Icon name={q.comment ? "message" : "quote"} size={14} />
        <span className="ac-composer__pill-text">{words}</span>
        <button
          type="button"
          className="composer-reply__close"
          aria-label={t("contextMenu.quoteRemove", { text: words })}
          onClick={() => onRemove(q.id)}
        >
          <Icon name="close" size={14} />
        </button>
      </span>
    );
  });
}

const boxOf = (range: Range | null) => {
  const box = typeof range?.getBoundingClientRect === "function" ? range.getBoundingClientRect() : null;
  return { left: box?.left ?? 0, top: box?.top ?? 0, width: box?.width ?? 0, height: box?.height ?? 0 };
};

/**
 * "Citar trecho": a card over the selected words, with them and a box for a comment. Enter or + leaves the quote
 * waiting in the conversation's own box. Esc or a click elsewhere quotes nothing.
 */
export function QuotePopover({
  ask,
  onAdd,
  onClose,
}: {
  ask: QuoteAsk;
  onAdd: (comment: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [comment, setComment] = useState("");
  const [at, setAt] = useState(() => boxOf(ask.range));
  // It stays on its words while the conversation moves under it (a reply being written, a scroll).
  useLayoutEffect(() => {
    let frame = 0;
    const follow = () => {
      setAt((was) => {
        const now = boxOf(ask.range);
        return was.left === now.left && was.top === now.top && was.width === now.width && was.height === now.height
          ? was
          : now;
      });
      frame = requestAnimationFrame(follow);
    };
    frame = requestAnimationFrame(follow);
    return () => cancelAnimationFrame(frame);
  }, [ask]);
  const add = () => onAdd(comment.trim());
  return createPortal(
    <Popover
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      label={t("contextMenu.quote")}
      className="quote-card"
      trigger={<span aria-hidden="true" className="quote-card__at" style={at} />}
    >
      <p className="quote-card__text">{ask.text}</p>
      <div className="quote-card__row">
        <textarea
          rows={1}
          value={comment}
          aria-label={t("contextMenu.quoteComment")}
          placeholder={t("contextMenu.quoteComment")}
          onChange={(e) => setComment(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            add();
          }}
        />
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          icon="plus"
          aria-label={t("contextMenu.quoteAdd")}
          title={t("contextMenu.quoteAdd")}
          onClick={add}
        />
      </div>
    </Popover>,
    document.body,
  );
}
