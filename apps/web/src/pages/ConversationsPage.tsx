import { useArchivedChannels, useChannels, useDms, useMarkChannelRead, usePlanUsage } from "@contobot/client";
import { marketplaceWords } from "@contobot/client/lib/marketplace-words";
import { can, makesAgents } from "@contobot/client/lib/permissions";
import { groupUsageAccounts } from "@contobot/client/lib/plan-usage";
import { Button, Dialog, DialogBody, DialogFooter, Icon, Meter, ProviderLogo } from "@contobot/ui";
import { planWindows } from "@contobot/ui/plan-state";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArchivedChannelsDialog } from "@/components/ArchivedChannelsDialog";
import { QgNewFolder } from "@/components/lab/QgTree";
import { useNavDrawer } from "@/components/NavDrawer";
import { NewChannelDialog } from "@/components/NewChannelDialog";
import { useOrg } from "@/components/org-context";
import { openPalette } from "@/components/shell-events";
import { HomeRoster } from "@/components/widgets/HomeRoster";
import "./conversations-page.css";

/**
 * Conversas on a phone: agents in folders and out of them, and the groups, with the workspace folder tree kept as
 * the sidebar draws it. The summary (greeting, day, Personalizar, Widget) lives on Início (`/home`).
 */
export function ConversationsPage() {
  const { t, i18n } = useTranslation();
  const drawer = useNavDrawer();
  const { org, me } = useOrg();
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [more, setMore] = useState(false);
  const [places, setPlaces] = useState(false);
  const [limits, setLimits] = useState(false);
  const [newFolder, setNewFolder] = useState(false);
  const [newChannel, setNewChannel] = useState(false);
  const [archivedOpen, setArchivedOpen] = useState(false);
  const [sort, setSort] = useState<"latest" | "name">("latest");
  const archived = useArchivedChannels(org.id).data?.length ?? 0;
  const channels = useChannels(org.id).data ?? [];
  const dms = useDms(org.id).data ?? [];
  const mark = useMarkChannelRead(org.id);
  const usage = usePlanUsage(org.id);
  const mention = query.trim().startsWith("@");
  const words = mention ? query.trim().slice(1).trim() : query.trim();
  const bars = useMemo(() => {
    const accounts = usage.data ? groupUsageAccounts(usage.data.accounts, undefined) : [];
    return accounts
      .filter((a) => !a.signedOut)
      .map((a) => {
        const first = a.usage ? planWindows(a.usage)[0] : undefined;
        const used = first ? Math.max(0, Math.min(100, first.used)) : null;
        return {
          id: a.key,
          name: a.label ?? a.machineName,
          logo: a.provider ?? a.kind,
          remaining: used === null ? null : 100 - used,
        };
      });
  }, [usage.data]);
  if (!drawer?.compact) {
    return (
      <div className="page page--list">
        <HomeRoster listLooseAgents />
      </div>
    );
  }
  const markAll = () => {
    for (const c of channels) if (c.isMember && (c.unreadCount ?? 0) > 0) mark.mutate(c.id);
    for (const d of dms) if ((d.unread ?? 0) > 0 && d.channelId) mark.mutate(d.channelId);
  };
  return (
    <div className="page page--list vd-clean">
      <h1 className="ac-visually-hidden">{t("places.conversations")}</h1>
      <div className="vd-clean__bar">
        <Button
          variant="ghost"
          iconOnly
          icon="menu"
          aria-label={t("places.clean.menu")}
          onClick={() => setPlaces(true)}
        />
        <span className="vd-clean__title">{t("places.conversations")}</span>
        <Button
          variant="ghost"
          iconOnly
          icon="more"
          aria-label={t("places.clean.more")}
          onClick={() => setMore(true)}
        />
      </div>
      {words ? (
        <p className="vd-clean__find">
          {t("places.search")}: {words}
        </p>
      ) : null}
      <HomeRoster listLooseAgents clean sort={sort} filter={words} />
      <form
        className="vd-clean__search"
        onSubmit={(e) => {
          e.preventDefault();
          if (mention) openPalette();
          else if (words) void navigate({ to: "/org/$orgId/search", params: { orgId: org.id }, search: { q: words } });
        }}
      >
        <Icon name="search" size={16} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("places.clean.search")}
          aria-label={t("places.clean.search")}
        />
      </form>
      <Dialog open={more} onOpenChange={setMore} title={t("places.clean.more")} closeLabel={t("common.close")}>
        <DialogBody>
          <div className="vd-clean__menu">
            {makesAgents(org) ? (
              <Link to="/org/$orgId/agents/new" params={{ orgId: org.id }} onClick={() => setMore(false)}>
                {t("places.clean.addAgent")}
              </Link>
            ) : null}
            {can(org, "administrator") ? (
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setNewFolder(true);
                }}
              >
                {t("places.clean.newFolder")}
              </button>
            ) : null}
            {can(org, "create_channels") ? (
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setNewChannel(true);
                }}
              >
                {t("places.clean.newChannel")}
              </button>
            ) : null}
            <button type="button" onClick={() => setSort((s) => (s === "latest" ? "name" : "latest"))}>
              {sort === "latest" ? t("places.clean.sortName") : t("places.clean.sortLatest")}
            </button>
            <button
              type="button"
              onClick={() => {
                markAll();
                setMore(false);
              }}
            >
              {t("places.clean.markRead")}
            </button>
            {archived > 0 ? (
              <button
                type="button"
                onClick={() => {
                  setMore(false);
                  setArchivedOpen(true);
                }}
              >
                {t("places.clean.archived")}
              </button>
            ) : null}
          </div>
        </DialogBody>
      </Dialog>
      {newFolder ? <QgNewFolder onClose={() => setNewFolder(false)} /> : null}
      <NewChannelDialog open={newChannel} onOpenChange={setNewChannel} />
      <ArchivedChannelsDialog open={archivedOpen} onClose={() => setArchivedOpen(false)} />
      {places ? (
        <div className="vd-clean__drawer" role="dialog" aria-label={t("places.clean.drawer")}>
          <button
            type="button"
            className="vd-clean__scrim"
            aria-label={t("common.close")}
            onClick={() => setPlaces(false)}
          />
          <nav className="vd-clean__panel">
            <Link to="/org/$orgId/issues" params={{ orgId: org.id }}>
              {t("shell.issues")}
            </Link>
            <Link to="/org/$orgId/calendar" params={{ orgId: org.id }}>
              {t("places.tiles.calendar")}
            </Link>
            <Link to="/org/$orgId/routines" params={{ orgId: org.id }}>
              {t("places.tiles.routines")}
            </Link>
            <Link to="/org/$orgId/dashboards" params={{ orgId: org.id }}>
              {t("shell.dashboards")}
            </Link>
            <Link to="/org/$orgId/marketplace" params={{ orgId: org.id }}>
              {marketplaceWords(i18n.language).title}
            </Link>
            <Link to="/org/$orgId/settings/$section" params={{ orgId: org.id, section: "usage" }}>
              {t("places.clean.usage")}
            </Link>
            <Link to="/org/$orgId/wiki" params={{ orgId: org.id }}>
              {t("wiki.title")}
            </Link>
            <Link to="/org/$orgId/settings/$section" params={{ orgId: org.id, section: "devices" }}>
              {t("places.clean.computer")}
            </Link>
            <Link to="/org/$orgId/members" params={{ orgId: org.id }}>
              {t("shell.members")}
            </Link>
            <button type="button" className="vd-clean__usage" onClick={() => setLimits(true)}>
              {t("places.clean.limitsTitle")}
            </button>
            <span>{me.user.name}</span>
          </nav>
        </div>
      ) : null}
      <Dialog
        open={limits}
        onOpenChange={setLimits}
        title={t("places.clean.limitsTitle")}
        closeLabel={t("common.close")}
      >
        <DialogBody>
          {bars.filter((b) => b.remaining !== null).length === 0 ? <p>{t("places.clean.limitsEmpty")}</p> : null}
          {bars.map((bar) => (
            <div key={bar.id} className="vd-clean__limit">
              <ProviderLogo id={bar.logo} size="sm" />
              <span>{bar.name}</span>
              <span>
                {bar.remaining === null
                  ? t("places.clean.limitsUnknown")
                  : t("places.clean.limitsLeft", { percent: Math.round(bar.remaining) })}
              </span>
              {bar.remaining !== null ? <Meter value={bar.remaining} max={100} label={bar.name} /> : null}
            </div>
          ))}
        </DialogBody>
        <DialogFooter>
          <Button onClick={() => setLimits(false)}>{t("common.close")}</Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}
