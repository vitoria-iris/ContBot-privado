import { useAutoUpdate, useSetAutoUpdate } from "@contobot/client";
import { Card, CardHeader, Field, Input, Switch } from "@contobot/ui";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/lib/toast";

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Configurações › Geral: the daily update (docs/adr/doug-0174-contobot-daily-update.md), on at 10:00 on Brasília's clock
 * by default. Only the installation's owner sees and changes it; the server and the desktop apps follow it.
 */
export function AutoUpdateCard() {
  const { t } = useTranslation();
  const view = useAutoUpdate().data;
  const set = useSetAutoUpdate();
  const toast = useToast();
  const [at, setAt] = useState("");
  useEffect(() => setAt(view?.at ?? ""), [view?.at]);
  if (!view?.canEdit) return null;
  const failed = () => toast.show(t("autoUpdate.failed"), "error");
  const save = (next: { on: boolean; at: string }) => set.mutate(next, { onError: failed });
  const flushAt = () => {
    if (at === view.at) return;
    if (!TIME.test(at)) {
      setAt(view.at);
      failed();
      return;
    }
    save({ on: view.on, at });
  };
  const title = t("autoUpdate.title");
  return (
    <Card aria-labelledby="sec-auto-update">
      <CardHeader
        id="sec-auto-update"
        icon="refresh"
        title={title}
        hint={{ name: t("common.about", { label: title }), text: t("autoUpdate.help") }}
      />
      <div className="settings-rows">
        <div className="settings-row ac-actrow">
          <div className="settings-row__text ac-actrow__text">
            <span className="ac-hintline">
              <label className="settings-row__label" htmlFor="set-auto-update">
                {t("autoUpdate.switch")}
              </label>
            </span>
          </div>
          <div className="settings-row__control">
            <Switch
              id="set-auto-update"
              checked={view.on}
              onCheckedChange={(on) => save({ on, at: view.at })}
              disabled={set.isPending}
            />
          </div>
        </div>
      </div>
      {view.on && (
        <Field
          label={t("autoUpdate.at")}
          hint={{ name: t("common.about", { label: t("autoUpdate.at") }), text: t("autoUpdate.atHelp") }}
        >
          <Input
            type="time"
            step={60}
            value={at}
            onChange={(e) => setAt(e.target.value)}
            onBlur={flushAt}
            disabled={set.isPending}
          />
        </Field>
      )}
    </Card>
  );
}
