import { instanceQuery, type ServerUpdate, useRequestServerUpdate, useServerUpdate } from "@dougbot/client";
import { errorText } from "@dougbot/client/lib/errors";
import { CLOUD_SERVER, originOf } from "@dougbot/client/lib/server";
import { Alert, Button, Dialog, DialogBody, DialogFooter, GroupHeading } from "@dougbot/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { CommandBlock } from "./machine-bits";

/**
 * What the owner runs once in DougBot's folder on the server to turn the button on (`/install/doug-update.sh`). The
 * download too under `sudo`: an install made as the administrator keeps its folder (`/opt/dougbot`) to root.
 */
export function updaterCommand(serverOrigin?: string | null): string {
  const base = originOf(serverOrigin ?? "") ?? CLOUD_SERVER;
  return `sudo curl -fsSL ${base}/install/doug-update.sh -o doug-update.sh && sudo sh doug-update.sh install`;
}

const short = (commit: string | null) => (commit ? commit.slice(0, 7) : "");

/** The button shows while there is something to install or an update to follow. */
export const updateShown = (u: ServerUpdate | null | undefined): u is ServerUpdate =>
  Boolean(u && (u.available || u.state === "requested" || u.state === "updating" || u.state === "failed"));

/**
 * The sidebar foot's update button, the server's and the desktop app's alike: one look and one text, "Atualizar
 * ContBot" (`serverUpdate.title`), the words beside the icon on the open sidebar and the icon alone on the rail.
 */
export function UpdateFootButton({
  iconOnly = false,
  busy = false,
  percent = null,
  hint,
  className,
  state,
  onClick,
}: {
  iconOnly?: boolean;
  busy?: boolean;
  /** How far the busy update is, 0 to 100, when the app can tell: said after "Atualizando…". */
  percent?: number | null;
  /** The tooltip, when it says more than the label (the version). */
  hint?: string;
  className?: string;
  state?: string;
  onClick: () => void;
}) {
  const { t } = useTranslation();
  const label = !busy
    ? t("serverUpdate.title")
    : percent === null
      ? t("contbotUpdate.building")
      : t("contbotUpdate.buildingPercent", { percent });
  return (
    <Button
      variant="ghost"
      size="sm"
      icon="update"
      iconOnly={iconOnly}
      className={[className, !iconOnly && "sidebar__footbar-update--words"].filter(Boolean).join(" ")}
      loading={busy}
      data-state={state}
      aria-label={iconOnly ? label : undefined}
      title={busy ? label : (hint ?? label)}
      onClick={onClick}
    >
      {iconOnly ? undefined : label}
    </Button>
  );
}

/**
 * The owner's update button (docs/adr/doug-0063-update-from-the-app.md): at the sidebar's foot when a newer DougBot is
 * published, opening what it brings and "Atualizar agora". Nothing for anyone else (the server answers 404).
 */
export function ServerUpdateButton({ className, iconOnly = false }: { className?: string; iconOnly?: boolean }) {
  const update = useServerUpdate().data;
  const [open, setOpen] = useState(false);
  if (!updateShown(update)) return null;
  return (
    <>
      <UpdateFootButton iconOnly={iconOnly} className={className} state={update.state} onClick={() => setOpen(true)} />
      <ServerUpdateDialog open={open} onClose={() => setOpen(false)} update={update} />
    </>
  );
}

export function ServerUpdateDialog({
  open,
  onClose,
  update,
}: {
  open: boolean;
  onClose: () => void;
  update: ServerUpdate;
}) {
  const { t } = useTranslation();
  const ask = useRequestServerUpdate();
  const instance = useQuery(instanceQuery(useApi())).data;
  const command = updaterCommand(instance?.url ?? (typeof window === "undefined" ? null : window.location.origin));
  const busy = update.state === "requested" || update.state === "updating";
  const easypanel = update.via === "easypanel";
  const version = update.current
    ? t("serverUpdate.from", { from: short(update.current), to: short(update.latest) })
    : t("serverUpdate.to", { to: short(update.latest) });
  const stateLine =
    update.state === "requested"
      ? t("serverUpdate.requested")
      : update.state === "updating"
        ? t(easypanel ? "serverUpdate.updatingEasypanel" : "serverUpdate.updating")
        : null;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t("serverUpdate.title")}
      subtitle={update.latest ? version : undefined}
      description={t(easypanel ? "serverUpdate.viaEasypanel" : "serverUpdate.what")}
      closeLabel={t("common.close")}
      width={440}
    >
      <DialogBody className="server-update">
        {stateLine && <Alert tone="neutral">{stateLine}</Alert>}
        {update.state === "failed" && (
          <Alert>{t(easypanel ? "serverUpdate.failedEasypanel" : "serverUpdate.failed")}</Alert>
        )}
        {ask.error && <Alert>{errorText(t, ask.error)}</Alert>}
        {update.changes.length > 0 && (
          <section className="server-update__changes">
            <GroupHeading title={t("serverUpdate.changes")} level={3} />
            <ul>
              {update.changes.map((line, i) => (
                // Commit subjects repeat across merges at times: the place keeps the key unique.
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list read once
                <li key={i}>{line}</li>
              ))}
            </ul>
          </section>
        )}
        {!update.updater && (
          <section className="server-update__setup">
            <p>{t("serverUpdate.setup")}</p>
            <CommandBlock command={command} labelled />
          </section>
        )}
      </DialogBody>
      <DialogFooter>
        <Button type="button" onClick={onClose}>
          {t("common.close")}
        </Button>
        <Button
          type="button"
          variant="primary"
          icon="update"
          disabled={!update.updater || !update.available || busy || ask.isPending}
          loading={ask.isPending}
          onClick={() => ask.mutate()}
        >
          {t("serverUpdate.now")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
