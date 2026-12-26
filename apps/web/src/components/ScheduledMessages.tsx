import {
  type ScheduledMessage,
  useCancelScheduledMessage,
  useScheduledMessages,
  useScheduleMessage,
  useUpdateScheduledMessage,
} from "@contobot/client";
import { errorText } from "@contobot/client/lib/errors";
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  EmptyState,
  Field,
  Input,
  Locked,
  Textarea,
} from "@contobot/ui";
import type { TFunction } from "i18next";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";

const HOUR_MS = 3600_000;

function defaultLocal(now = new Date()) {
  const at = new Date(now.getTime() + HOUR_MS);
  at.setMinutes(0, 0, 0);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${p(at.getMonth() + 1)}-${p(at.getDate())}T${p(at.getHours())}:${p(at.getMinutes())}`;
}

export function validTimezone(timezone: string): boolean {
  const zone = timezone.trim();
  if (!zone || zone.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

function partsOf(date: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  return { year: get("year"), month: get("month"), day: get("day"), hour: get("hour"), minute: get("minute") };
}

export function toLocalInput(iso: string, timezone: string) {
  try {
    const p = partsOf(new Date(iso), timezone);
    return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
  } catch {
    return defaultLocal();
  }
}

/**
 * Converts a wall-clock datetime-local value in `timezone` to the actual instant.
 * Handles DST transitions deterministically: on a spring-forward gap where wall time does not exist,
 * settles on the post-transition instant (standard compatible behavior).
 */
export function fromLocalInput(value: string, timezone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
  if (!match) return null;
  const [, y, m, d, h, min] = match;
  const target = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(h), Number(min));
  if (!Number.isFinite(target)) return null;
  const zone = timezone.trim();
  if (!validTimezone(zone)) return null;
  try {
    let guess = target;
    let prev = Number.NaN;
    for (let i = 0; i < 6; i++) {
      const p = partsOf(new Date(guess), zone);
      const shown = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute));
      const diff = target - shown;
      if (diff === 0) break;
      const next = guess + diff;
      if (next === prev) {
        // Spring-forward DST gap: pick the later (post-transition) instant.
        guess = Math.max(guess, next);
        break;
      }
      prev = guess;
      guess = next;
    }
    const result = new Date(guess);
    return Number.isNaN(result.getTime()) ? null : result;
  } catch {
    return null;
  }
}

function deviceTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function formatScheduledTime(iso: string, timezone: string, locale: string) {
  const date = new Date(iso);
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: "short",
      timeStyle: "short",
      timeZone: timezone && validTimezone(timezone) ? timezone : undefined,
    }).format(date);
  } catch {
    return date.toLocaleString(locale);
  }
}

function statusLabel(t: TFunction, status: ScheduledMessage["status"]): string {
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

/**
 * The composer's calendar button: opens the person's own scheduled messages, with a form to schedule the current
 * draft (or a new message) and edit/cancel pending ones. Sent and failed ones stay listed as history.
 */
export function ScheduledMessagesButton({
  orgId,
  channelId,
  threadId,
  draft,
  disabled = false,
}: {
  orgId: string;
  channelId: string;
  threadId?: string;
  draft: string;
  disabled?: boolean;
}) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [when, setWhen] = useState(defaultLocal);
  const [timezone, setTimezone] = useState(deviceTimezone);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useScheduledMessages(orgId, channelId, { threadId, enabled: open });
  const create = useScheduleMessage(orgId, channelId);
  const update = useUpdateScheduledMessage(orgId, channelId);
  const cancel = useCancelScheduledMessage(orgId, channelId);
  const busy = create.isPending || update.isPending || cancel.isPending;
  const zones = useMemo(() => {
    try {
      return Intl.supportedValuesOf("timeZone");
    } catch {
      return [deviceTimezone(), "UTC"];
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setEditingId(null);
    setBody(draft);
    setWhen(defaultLocal());
    setTimezone(deviceTimezone());
  }, [open, draft]);

  const resetForm = () => {
    setEditingId(null);
    setBody(draft);
    setWhen(defaultLocal());
    setTimezone(deviceTimezone());
    setError(null);
  };

  const edit = (s: ScheduledMessage) => {
    setEditingId(s.id);
    setBody(s.body);
    const zone = s.timezone || deviceTimezone();
    setTimezone(zone);
    setWhen(toLocalInput(s.scheduledAt, zone));
    setError(null);
  };

  const fail = (e: unknown) => {
    if (e instanceof Error) setError(errorText(t, e));
    else setError(t("errors.said.input"));
  };

  const submit = async () => {
    const zone = timezone.trim();
    if (!validTimezone(zone)) {
      setError(t("errors.said.input"));
      return;
    }
    const at = fromLocalInput(when, zone);
    if (!at) {
      setError(t("errors.said.checkDate"));
      return;
    }
    if (at.getTime() <= Date.now()) {
      setError(t("errors.said.futureTime"));
      return;
    }
    if (!body.trim()) {
      setError(t("errors.said.fillIn"));
      return;
    }
    setError(null);
    try {
      if (editingId) {
        await update.mutateAsync({
          id: editingId,
          patch: { body, scheduledAt: at.toISOString(), timezone: zone },
        });
        resetForm();
      } else {
        await create.mutateAsync({
          body,
          scheduledAt: at.toISOString(),
          timezone: zone,
          ...(threadId ? { threadId } : {}),
        });
        setBody("");
        setWhen(defaultLocal());
      }
    } catch (e) {
      fail(e);
    }
  };

  return (
    <>
      <Button
        type="button"
        variant="ghost"
        iconOnly
        size="sm"
        icon="calendar"
        disabled={disabled}
        aria-label={t("channel.schedule.open")}
        title={t("channel.schedule.open")}
        onClick={() => setOpen(true)}
      />
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={t("channel.schedule.title")}
        description={t("channel.schedule.sub")}
        closeLabel={t("common.close")}
        width={560}
      >
        <form
          style={{ display: "contents" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void submit();
          }}
        >
          <Locked when={busy}>
            <DialogBody>
              <Field label={t("channel.schedule.message")} id="scheduled-message-body">
                <Textarea
                  id="scheduled-message-body"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={t("channel.schedule.placeholder")}
                  rows={4}
                  maxLength={100000}
                />
              </Field>
              <div className="scheduled-message__fields">
                <Field
                  label={t("channel.schedule.when")}
                  id="scheduled-message-when"
                  className="scheduled-message__field"
                >
                  <Input
                    id="scheduled-message-when"
                    type="datetime-local"
                    value={when}
                    onChange={(e) => setWhen(e.target.value)}
                    required
                  />
                </Field>
                <Field
                  label={t("channel.schedule.timezone")}
                  id="scheduled-message-timezone"
                  className="scheduled-message__field--tz"
                >
                  <Input
                    id="scheduled-message-timezone"
                    list="scheduled-message-timezones"
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    required
                  />
                  <datalist id="scheduled-message-timezones">
                    {zones.map((z) => (
                      <option key={z} value={z} />
                    ))}
                  </datalist>
                </Field>
              </div>
              {error && <Alert>{error}</Alert>}
              {list.data && list.data.length > 0 && (
                <section className="scheduled-messages" aria-label={t("channel.schedule.listLabel")}>
                  {list.data.map((s) => (
                    <div key={s.id} className="scheduled-message" data-status={s.status}>
                      <div className="scheduled-message__head">
                        <span className="scheduled-message__time">
                          {formatScheduledTime(s.scheduledAt, s.timezone, i18n.language)} <small>({s.timezone})</small>
                        </span>
                        <span className="scheduled-message__status">{statusLabel(t, s.status)}</span>
                      </div>
                      <p className="scheduled-message__body">{s.body}</p>
                      {s.status === "failed" && (s.failureMessage || s.failureCode) && (
                        <p className="scheduled-message__error" role="alert">
                          {s.failureMessage || s.failureCode}
                        </p>
                      )}
                      {s.status === "scheduled" && (
                        <div className="scheduled-message__actions">
                          <Button type="button" size="sm" onClick={() => edit(s)} disabled={busy}>
                            {t("lab.edit")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => {
                              setError(null);
                              cancel.mutate(s.id, { onError: fail });
                            }}
                            disabled={busy}
                          >
                            {t("common.cancel")}
                          </Button>
                        </div>
                      )}
                    </div>
                  ))}
                </section>
              )}
              {list.data && list.data.length === 0 && <EmptyState title={t("channel.schedule.empty")} />}
            </DialogBody>
          </Locked>
          <DialogFooter>
            {editingId && (
              <Button type="button" onClick={resetForm} disabled={busy}>
                {t("channel.schedule.new")}
              </Button>
            )}
            <Button type="button" onClick={() => setOpen(false)} disabled={busy}>
              {t("common.close")}
            </Button>
            <Button type="submit" variant="primary" loading={busy} disabled={busy || !body.trim()}>
              {editingId ? t("common.save") : t("channel.schedule.submit")}
            </Button>
          </DialogFooter>
        </form>
      </Dialog>
    </>
  );
}
