import { type Message, newClientId, useEditMessage, useShowVersion } from "@contobot/client";
import { errorText } from "@contobot/client/lib/errors";
import { versionsOfMessage } from "@contobot/client/lib/message-versions";
import { Button, Textarea } from "@contobot/ui";
import { createContext, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import "./message-versions.css";

/** The message of this conversation that has the pencil (`editableMessageId`). */
export const EditableMessageContext = createContext<string | null>(null);

/** The message's words in a box: Enter sends them again as a new version, Esc gives up (doug-0223). */
export function EditMessageBox({ message, onDone }: { message: Message; onDone: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const edit = useEditMessage(org.id);
  const [body, setBody] = useState(message.body);
  // One per box: pressing send again after a lost answer sends nothing twice.
  const [clientId] = useState(newClientId);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = box.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, []);
  const files = Array.isArray(message.meta?.artifacts) && message.meta.artifacts.length > 0;
  const ready = (body.trim() !== "" || files) && !edit.isPending;
  const send = () => {
    if (!ready) return;
    edit.mutate(
      { message, body, clientId },
      { onSuccess: onDone, onError: (error) => toast.show(errorText(t, error), "error") },
    );
  };
  return (
    <div className="msg-edit">
      <Textarea
        ref={box}
        autoGrow
        rows={1}
        aria-label={t("contextMenu.editField")}
        value={body}
        disabled={edit.isPending}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onDone();
          } else if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            send();
          }
        }}
      />
      <p className="msg-edit__note">{t("contextMenu.editNote")}</p>
      <div className="msg-edit__acts">
        <Button variant="ghost" size="sm" onClick={onDone} disabled={edit.isPending}>
          {t("common.cancel")}
        </Button>
        <Button variant="primary" size="sm" onClick={send} disabled={!ready} loading={edit.isPending}>
          {t("contextMenu.editSend")}
        </Button>
      </div>
    </div>
  );
}

/** ‹ 1/2 › under an edited message: the version on screen is the one agents read. */
export function VersionArrows({ message }: { message: Message }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const show = useShowVersion(org.id);
  const versions = versionsOfMessage(message.meta);
  if (!versions) return null;
  const go = (number: number) =>
    show.mutate({ message, number }, { onError: (error) => toast.show(errorText(t, error), "error") });
  return (
    <div className="msg-versions">
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon="chevronLeft"
        aria-label={t("contextMenu.versionPrevious")}
        title={t("contextMenu.versionPrevious")}
        disabled={show.isPending || versions.number <= 1}
        onClick={() => go(versions.number - 1)}
      />
      <span className="msg-versions__count">
        <span aria-hidden="true">
          {versions.number}/{versions.count}
        </span>
        <span className="ac-visually-hidden">
          {t("contextMenu.versionOf", { number: versions.number, count: versions.count })}
        </span>
      </span>
      <Button
        variant="ghost"
        size="sm"
        iconOnly
        icon="chevronRight"
        aria-label={t("contextMenu.versionNext")}
        title={t("contextMenu.versionNext")}
        disabled={show.isPending || versions.number >= versions.count}
        onClick={() => go(versions.number + 1)}
      />
    </div>
  );
}
