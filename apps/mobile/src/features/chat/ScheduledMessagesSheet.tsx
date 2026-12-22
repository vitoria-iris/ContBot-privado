import {
  type ScheduledMessage,
  useCancelScheduledMessage,
  useScheduledMessages,
  useScheduleMessage,
  useUpdateScheduledMessage,
} from "@contobot/client";
import { errorText } from "@contobot/client/lib/errors";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, Card, EmptyState, IconButton, Text, useToast } from "@/ui";
import { DayTimePicker } from "../reminders/DayTimePicker";
import {
  atDayTime,
  type ClockTime,
  checkWhen,
  dayChoices,
  dayOffsetOf,
  deviceTimezone,
  isoWithOffset,
} from "../reminders/logic";
import { useOrgId, useWhen } from "../shared/hooks";
import { SheetTitle } from "../shared/PromptForm";
import { Tile } from "../shared/parts";
import { useSheet } from "../shared/SheetHost";
import { TextArea } from "../shared/TextArea";

interface Draft {
  id: string | null;
  body: string;
  pick: { dayOffset: number; time: ClockTime };
  timezone: string;
}

function draftFrom(s: ScheduledMessage, now: Date): Draft {
  const at = new Date(s.scheduledAt);
  return {
    id: s.id,
    body: s.body,
    // DayTimePicker edits in the device's local clock and isoWithOffset sends the device offset.
    timezone: deviceTimezone() || s.timezone || "UTC",
    pick: {
      dayOffset: Math.max(0, Math.min(dayOffsetOf(at, now), 60)),
      time: { hour: at.getHours(), minute: at.getMinutes() },
    },
  };
}

function defaultDraft(now: Date): Draft {
  const at = new Date(now.getTime() + 2 * 3600_000);
  at.setMinutes(0, 0, 0);
  const offset = Math.max(0, dayOffsetOf(at, now));
  return {
    id: null,
    body: "",
    timezone: deviceTimezone() || "UTC",
    pick: { dayOffset: offset, time: { hour: at.getHours(), minute: at.getMinutes() } },
  };
}

function formatTime(iso: string, timezone: string | undefined, locale: string) {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat(locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(date);
  }
}

function statusLabel(t: ReturnType<typeof useTranslation>["t"], status: ScheduledMessage["status"]): string {
  switch (status) {
    case "scheduled":
      return t("channel.schedule.status.scheduled");
    case "sent":
      return t("channel.schedule.status.sent");
    case "failed":
      return t("channel.schedule.status.failed");
    case "canceled":
      return t("channel.schedule.status.canceled");
  }
}

/** Schedule a message from this conversation, and see/edit/cancel your pending ones (and their history). */
export function ScheduledMessagesSheet({
  channelId,
  threadId,
}: {
  channelId: string;
  /** A thread's root: a new scheduled message goes into the thread. */
  threadId: string | null;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const sheet = useSheet();
  const when = useWhen();
  const now = useMemo(() => new Date(), []);
  const days = useMemo(() => dayChoices(now, 61), [now]);
  const list = useScheduledMessages(orgId, channelId, { threadId: threadId ?? undefined });
  const create = useScheduleMessage(orgId, channelId);
  const update = useUpdateScheduledMessage(orgId, channelId);
  const cancel = useCancelScheduledMessage(orgId, channelId);
  const [draft, setDraft] = useState<Draft | null>(null);
  const busy = create.isPending || update.isPending || cancel.isPending;
  const rows = list.data ?? [];

  const at = draft ? atDayTime(days[draft.pick.dayOffset] ?? now, draft.pick.time) : null;
  const check = at ? checkWhen(at, new Date()) : "ok";
  const localLabel = (d: Date) =>
    new Intl.DateTimeFormat(when.locale, {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);

  const closeAndToast = (title: string) => {
    setDraft(null);
    toast({ title, icon: "calendar" });
  };

  const submit = () => {
    if (!draft || !at || busy) return;
    if (check !== "ok") {
      toast({ title: t(check === "past" ? "mobile.remind.error.past" : "mobile.remind.error.tooFar"), icon: "x" });
      return;
    }
    if (!draft.body.trim()) {
      toast({ title: t("errors.said.fillIn"), icon: "x" });
      return;
    }
    const input = {
      body: draft.body,
      scheduledAt: isoWithOffset(at),
      timezone: draft.timezone || undefined,
    };
    const done = () => {
      sheet.close();
      closeAndToast(t("channel.schedule.status.scheduled"));
    };
    const fail = (e: unknown) => {
      toast({ title: errorText(t, e), icon: "x" });
    };
    if (draft.id) {
      update.mutate({ id: draft.id, patch: input }, { onSuccess: done, onError: fail });
    } else {
      create.mutate({ ...input, ...(threadId ? { threadId } : {}) }, { onSuccess: done, onError: fail });
    }
  };

  const remove = (s: ScheduledMessage) => {
    cancel.mutate(s.id, {
      onSuccess: () => toast({ title: t("channel.schedule.status.canceled"), icon: "calendar" }),
      onError: (e) => toast({ title: errorText(t, e), icon: "x" }),
    });
  };

  if (draft) {
    return (
      <>
        <SheetTitle
          leading={<IconButton icon="back" label={t("common.back")} onPress={() => setDraft(null)} disabled={busy} />}
          title={t("channel.schedule.title")}
          subtitle={t("channel.schedule.sub")}
        />
        <TextArea
          value={draft.body}
          onChangeText={(body) => setDraft({ ...draft, body })}
          placeholder={t("channel.schedule.placeholder")}
          accessibilityLabel={t("channel.schedule.message")}
          minHeight={80}
        />
        <Text variant="small" tone="muted">
          {t("channel.schedule.when")}
        </Text>
        <DayTimePicker days={days} value={draft.pick} onChange={(pick) => setDraft({ ...draft, pick })} />
        <Card>
          <View style={styles.zoneRow}>
            <Text variant="small" tone="muted">
              {t("channel.schedule.timezone")}
            </Text>
            <Text variant="small">
              {draft.timezone} ({localLabel(at ?? now)})
            </Text>
          </View>
        </Card>
        {check !== "ok" && (
          <Text variant="small" tone="danger">
            {t(check === "past" ? "mobile.remind.error.past" : "mobile.remind.error.tooFar")}
          </Text>
        )}
        <Button
          variant="primary"
          wide
          icon="calendar"
          label={draft.id ? t("common.save") : t("channel.schedule.submit")}
          loading={busy}
          disabled={busy || !draft.body.trim() || !at || check !== "ok"}
          onPress={submit}
        />
      </>
    );
  }

  return (
    <>
      <SheetTitle
        leading={<Tile icon="calendar" />}
        title={t("channel.schedule.title")}
        subtitle={t("channel.schedule.sub")}
      />
      <Button
        variant="primary"
        wide
        icon="calendar"
        label={t("channel.schedule.new")}
        disabled={busy}
        onPress={() => setDraft(defaultDraft(new Date()))}
      />
      {rows.length === 0 ? (
        <EmptyState title={t("channel.schedule.empty")} />
      ) : (
        <View style={styles.list}>
          {rows.map((s) => (
            <Card key={s.id}>
              <View style={styles.rowHead}>
                <Text variant="small" tone="muted">
                  {formatTime(s.scheduledAt, s.timezone, when.locale)} ({s.timezone})
                </Text>
                <Text variant="small" tone={s.status === "failed" ? "danger" : "muted"}>
                  {statusLabel(t, s.status)}
                </Text>
              </View>
              <Text variant="body" style={styles.body}>
                {s.body}
              </Text>
              {s.status === "failed" && (s.failureMessage || s.failureCode) && (
                <Text variant="small" tone="danger">
                  {s.failureMessage || s.failureCode}
                </Text>
              )}
              {s.status === "scheduled" && (
                <View style={styles.actions}>
                  <Button
                    variant="secondary"
                    label={t("lab.edit")}
                    disabled={busy}
                    onPress={() => setDraft(draftFrom(s, new Date()))}
                  />
                  <Button variant="secondary" label={t("common.cancel")} disabled={busy} onPress={() => remove(s)} />
                </View>
              )}
            </Card>
          ))}
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10 },
  rowHead: { flexDirection: "row", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
  body: { marginVertical: 8 },
  actions: { flexDirection: "row", gap: 8, marginTop: 8 },
  zoneRow: { flexDirection: "row", justifyContent: "space-between", gap: 8, flexWrap: "wrap" },
});
