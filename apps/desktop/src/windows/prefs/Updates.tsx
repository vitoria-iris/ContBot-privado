import { LICENSE_URL, PUBLIC_SOURCE_URL } from "@contobot/client/lib/about";
import { originOf } from "@contobot/client/lib/server";
import { DOCS_SITE } from "@contobot/i18n/docs";
import { Button } from "@contobot/ui";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { readableVersion } from "../../../electron/shared/contobot-version";
import { useHost } from "../../app";
import { type UpdateCheck, useAppInfo, useOnShown } from "../../hooks";
import { PrefCard, PrefHead, PrefRow } from "../../ui/settings";
import { useToast } from "../../ui/Toast";

export function Updates({ update }: { update: UpdateCheck }) {
  const { t } = useTranslation();
  const host = useHost();
  const toast = useToast();
  const details = useAppInfo()?.details;
  const copyDetails = async (line: string) => {
    try {
      await navigator.clipboard.writeText(line);
      toast(t("desktop.common.copied"), "copy");
    } catch {
      toast(t("desktop.common.error"), "alert");
    }
  };
  const [busy, setBusy] = useState(false);
  return (
    <>
      <PrefHead title={t("desktop.prefs.updates.title")} />
      <PrefCard padded>
        <div className="dk-ver">
          <span className="dk-ver__big ac-num">{update.version && readableVersion(update.version)}</span>
          <Button
            size="sm"
            loading={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await host.installUpdate();
              } finally {
                setBusy(false);
              }
            }}
          >
            {t("desktop.prefs.updates.checkNow")} · GitHub
          </Button>
        </div>
        {details && (
          <PrefRow
            title={t("desktop.prefs.updates.systemDetails")}
            desc={details}
            end={
              <Button variant="ghost" size="sm" icon="copy" onClick={() => void copyDetails(details)}>
                {t("desktop.common.copy")}
              </Button>
            }
          />
        )}
      </PrefCard>
      <About />
    </>
  );
}

/** An outside page, opened in the browser. */
function Out({ href, children }: { href: string; children?: ReactNode }) {
  const host = useHost();
  return (
    <button type="button" className="ac-link dk-link" onClick={() => void host.openExternal(href).catch(() => {})}>
      {children}
    </button>
  );
}

/**
 * Source URL offered by the active server's `/api/instance`, falling back to `PUBLIC_SOURCE_URL` when offline or
 * omitted. Starts `null` while loading so the user does not click the private repository link prematurely.
 */
function useServerSourceUrl(): string | null {
  const host = useHost();
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const live = useRef(true);

  const read = useCallback(() => {
    void (async () => {
      try {
        const list = await host.servers();
        const target = list.current ?? list.servers[0];
        if (!target) throw new Error("offline");
        const checked = await host.checkServer(target);
        const raw = checked.ok ? checked.instance.sourceUrl : undefined;
        const resolved = raw && originOf(raw) ? raw : PUBLIC_SOURCE_URL;
        if (live.current) setSourceUrl(resolved);
      } catch {
        if (live.current) setSourceUrl(PUBLIC_SOURCE_URL);
      }
    })();
  }, [host]);

  useEffect(() => {
    live.current = true;
    read();
    return () => {
      live.current = false;
    };
  }, [read]);

  useOnShown("prefs", read);

  return sourceUrl;
}

/**
 * AGPL-3.0's Appropriate Legal Notices and the attribution the section 7(b) term in NOTICE requires, with
 * no setting that hides them: a quiet footnote at the page's end (the owner, 2026-11-27: it drew too much
 * attention as a card), every part and link still there.
 */
function About() {
  const { t } = useTranslation();
  const source = useServerSourceUrl();
  return (
    <section className="dk-about" aria-label={t("settings.section.about")}>
      <p>ContoBot · Derivado de DougBot © 2026 ZIM INOVA SIMPLES (I.S.)</p>
      <p>
        <Trans i18nKey="settings.about.basedOn" components={{ site: <Out href={DOCS_SITE} /> }} /> ·{" "}
        {source ? <Out href={source}>{t("settings.about.source")}</Out> : <span>{t("settings.about.source")}</span>}
      </p>
      <p>
        <Trans i18nKey="settings.about.license" components={{ license: <Out href={LICENSE_URL} /> }} />{" "}
        {t("settings.about.copyright")}
      </p>
    </section>
  );
}
